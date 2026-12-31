/**
 * A page's first line that Zotero's document analysis threw out of the
 * reading order, put back before the sentences are cut (issue #87).
 *
 * Zotero reads a PDF from its structure pack (`.zotero-sdt-cache` beside
 * the attachment): the document worker's block classifier labels every
 * block `body`, `auxiliary` or `excluded` (`applyBlockClassifierPredictions`,
 * document-worker/worker.js:144026 in 10.0.2-beta.9) and links the parts
 * of a paragraph split across pages or columns by `nextPart` /
 * `previousPart` refs, skipping the excluded. `collectChainTexts`
 * (reader.js:71329) then walks the leaf blocks, drops every block whose
 * `flowClass` is `excluded` (71332) and joins each chain's text
 * (`getPartChain`, 70938) into the paragraph the sentences are cut from.
 *
 * The classifier takes a single line in the top band of a page for a
 * running head now and then — measured over the owner's library: 4 of 96
 * documents, every one a line continuing a sentence from the page before,
 * two of them starting with a number. Such a line is in no chain, so in
 * no sentence: the voice reads straight from the foot of one page to the
 * second line of the next, and the join sounds like a sentence.
 *
 * This module shadows `_loadSDT` on the reader-realm Reader's prototype
 * per tab (proto-patches.ts; `_loadSDT` is reader.js:84023, the one place
 * the structure is materialized for Read Aloud and Reading Mode alike) and,
 * when the structure resolves, scans its top-level blocks in batches. A block
 * that fails the `excluded` label by the five tests of `findSkippedLines`
 * is linked back into the chain that jumps over it and given the `body`
 * flow. Zotero's own code does the rest — the chain text, the sentence
 * cut, the rects on both pages (`_materializeSourcePositions`, 84105), the
 * highlights and the follow. The position mapper is built from the same
 * block objects and resolves spans by node, not by flow
 * (`PDFPositionMapper.textNodeSpansToSourcePosition`, 61868), so patching
 * after it exists is safe; `_loadSDT` caches its result, so the walk runs
 * once per tab and a second call finds nothing left to do.
 *
 * Compartments: the shadow runs exported into the reader's compartment,
 * `this` and the resolved structure arrive behind Xray wrappers and are
 * waived before they are read or written — an assignment through an Xray
 * lands on the wrapper. The ref arrays are built in the reader's window
 * (`cloneInto`): a sandbox array stored in a reader object is one the
 * reader may not read. The promise handed back is the reader window's own
 * (`new win.Promise`), the way the remote interface answers Zotero, and
 * the callbacks are exported, since the reader's promise calls them.
 */

import { createProtoPatches, type AnyFn } from './proto-patches';
import { joinSteps, splitParagraphSteps } from './paragraph-parts';
import { readerGone } from './reader-access';
import { cancelled, finishSteps, workBudget } from './startup-work';

/** A block of the structure pack as this module reads it; refs are index paths, `[15]` for a top-level block. */
export interface BlockLike {
  type?: unknown;
  flowClass?: unknown;
  /** Text nodes (`{ text }`) for a leaf block, child blocks for a container. */
  content?: unknown;
  /** `[pageIndex, x0, y0, x1, y1]` per line run, PDF points, y up. */
  pageRects?: unknown;
  anchor?: { pageRects?: unknown } | null;
  previousPart?: unknown;
  nextPart?: unknown;
}

/** A line the sieve found: the block's top-level index, the blocks the chain jumps from and to, its page and text. */
export interface SkippedLine {
  index: number;
  after: number;
  before: number;
  page: number;
  text: string;
}

export interface StructureMetadata {
  processor?: { type?: unknown } | null;
}

/** A single line: one rect no taller than this, in PDF points (a 12 pt line measures 11; two lines of 9 pt at single spacing about 22). */
export const MAX_LINE_HEIGHT_PT = 24;
/** And no longer than this: a full-width line of body text holds about 120 characters. */
export const MAX_LINE_CHARS = 200;
/** Prose has at least this much: a page number, a year or a section label does not. */
export const MIN_LINE_CHARS = 30;
export const MIN_LINE_WORDS = 5;
/** The line's left edge against the landing block's: the same column. */
export const COLUMN_TOLERANCE_PT = 12;

const ADDRESS = /https?:\/\/|www\.|doi\.org|\b10\.\d{4,}\/|\S@\S/i;
/** A sentence's end: a terminator, then any closing quotes or brackets, then nothing. */
const SENTENCE_END = /[.!?…。！？][)\]}"'”’»」』）】》〉〕］｝]*\s*$/u;

/** The text of a leaf block: its text nodes joined, read by index (a reader-side array's `map` may not take our callback). */
export function blockText(block: BlockLike | null | undefined): string {
  const nodes = block?.content as ArrayLike<{ text?: unknown } | null> | undefined;
  const length = nodes && typeof nodes.length === 'number' ? nodes.length : 0;
  let text = '';
  for (let i = 0; i < length; i++) {
    const t = nodes![i]?.text;
    if (typeof t === 'string') text += t;
  }
  return text;
}

/** Zotero's own notion (reader.js `isLeafBlock`): a block whose content is text nodes, or empty. */
export function isLeafBlock(block: BlockLike | null | undefined): boolean {
  return finishSteps(leafTextSteps(block)) !== null;
}

/** Check the leaf and collect its text in one walk across the reader boundary. */
export function* leafTextSteps(block: BlockLike | null | undefined): Generator<void, string | null> {
  if (!block || typeof block !== 'object') return null;
  const nodes = block.content as ArrayLike<{ text?: unknown } | null> | undefined;
  if (!nodes || typeof nodes.length !== 'number') return '';
  let text = '';
  for (let i = 0, length = nodes.length; i < length; i++) {
    if (i && i % 64 === 0) yield;
    const node = nodes[i];
    if (!node) continue;
    const t = node.text;
    if (typeof t !== 'string') return null;
    text += t;
  }
  return text;
}

/** The block's page rects, each `[pageIndex, x0, y0, x1, y1]` of finite numbers; null when there are none. */
export function pageRectsOf(block: BlockLike | null | undefined): number[][] | null {
  return finishSteps(pageRectSteps(block));
}

export function* pageRectSteps(block: BlockLike | null | undefined): Generator<void, number[][] | null> {
  const raw = (block?.pageRects ?? block?.anchor?.pageRects) as ArrayLike<ArrayLike<unknown>> | undefined;
  const length = raw && typeof raw.length === 'number' ? raw.length : 0;
  if (!length) return null;
  const rects: number[][] = [];
  for (let i = 0; i < length; i++) {
    if (i && i % 64 === 0) yield;
    const r = raw![i];
    if (!r || typeof r.length !== 'number' || r.length < 5) return null;
    const rect: number[] = [];
    for (let j = 0; j < 5; j++) {
      const n = Number(r[j]);
      if (!Number.isFinite(n)) return null;
      rect.push(n);
    }
    rects.push(rect);
  }
  return rects;
}

/** Whether the text stops short of a sentence's end. Empty text continues nothing. */
export function endsMidSentence(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && !SENTENCE_END.test(t);
}

function startsWith(text: string, re: RegExp): boolean {
  return re.test(text.trim());
}

/** Running prose, as against page furniture: long enough, words enough, no address, not mostly capitals. */
export function looksLikeProse(text: string): boolean {
  const t = text.trim();
  if (t.length < MIN_LINE_CHARS || t.length > MAX_LINE_CHARS) return false;
  if (t.split(/\s+/).length < MIN_LINE_WORDS) return false;
  if (ADDRESS.test(t)) return false;
  const letters = t.match(/\p{L}/gu) ?? [];
  const capitals = t.match(/\p{Lu}/gu) ?? [];
  return letters.length > 0 && capitals.length <= letters.length / 2;
}

/** What a running head keeps from page to page: every run of digits one mask, whitespace folded, case dropped. */
export function furnitureKey(text: string): string {
  return text.replace(/\p{Nd}+/gu, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A top-level ref `[n]` as its index, anything else null. */
function topIndex(ref: unknown): number | null {
  const r = ref as ArrayLike<unknown> | null;
  if (!r || typeof r.length !== 'number' || r.length !== 1) return null;
  const n = Number(r[0]);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

interface Seen {
  block: BlockLike;
  leaf: boolean;
  excluded: boolean;
  text: string;
  rects: number[][] | null;
  page: number | null;
}

/**
 * The lines to put back, in reading order. Five tests, all of which a block
 * must pass (the sieve on the issue's 942 jumped blocks over 96 documents
 * gave the 4 real losses and 13 look-alikes on two of them; these are those
 * two, the geometry and the join):
 *
 * 1. a leaf block typed `paragraph` with `flowClass: 'excluded'`, one rect
 *    no taller than MAX_LINE_HEIGHT_PT, at most MAX_LINE_CHARS long;
 * 2. a chain jumps over it — a block A before it, not excluded, whose
 *    `nextPart` names a block B after it, a leaf and not excluded;
 * 3. it sits on B's page, above B, in B's column;
 * 4. its text reads as prose (`looksLikeProse`) and its digit-masked text
 *    is not that of a block on another page — the running head's signature;
 * 5. a join proves it belongs: A ends mid-sentence and the line starts with
 *    a lowercase letter or a digit, or A ends a sentence while the line
 *    ends mid-sentence and B starts with a lowercase letter. Several lines
 *    between A and B are judged as one run, first against A and last
 *    against B.
 *
 * Only a PDF's structure is walked; an EPUB's or a snapshot's is left alone.
 */
export function findSkippedLines(content: ArrayLike<BlockLike> | null | undefined, metadata?: StructureMetadata | null): SkippedLine[] {
  return finishSteps(skippedLineSteps(content, metadata));
}

function* skippedLineSteps(content: ArrayLike<BlockLike> | null | undefined, metadata?: StructureMetadata | null): Generator<void, SkippedLine[]> {
  const type = metadata?.processor?.type;
  if (type !== undefined && type !== null && type !== 'pdf') return [];
  const length = content && typeof content.length === 'number' ? content.length : 0;
  if (!length) return [];

  // Without a link over an excluded paragraph there is nothing to
  // restore. Only then is it worth normalizing every possible running
  // head (including body blocks on other pages) and reading its rects.
  let landingIndex = 0;
  let candidate = false;
  for (let i = 0; i < length; i++) {
    yield;
    const block = content![i];
    if (block?.flowClass === 'excluded') {
      if (i < landingIndex && block.type === 'paragraph') { candidate = true; break; }
      continue;
    }
    const b = topIndex(block?.nextPart);
    if (b !== null && b < length && b > landingIndex) landingIndex = b;
  }
  if (!candidate) return [];

  const seen: Seen[] = [];
  const pagesByKey = new Map<string, Set<number>>();
  for (let i = 0; i < length; i++) {
    yield;
    const block = content![i];
    const value = yield* leafTextSteps(block);
    const leaf = value !== null;
    const text = value ?? '';
    const rects = leaf ? yield* pageRectSteps(block) : null;
    const page = rects ? rects[0][0] : null;
    seen.push({ block, leaf, excluded: !!block && block.flowClass === 'excluded', text, rects, page });
    if (leaf && text.trim() && page !== null) {
      const key = furnitureKey(text);
      let pages = pagesByKey.get(key);
      if (!pages) pagesByKey.set(key, (pages = new Set()));
      pages.add(page);
    }
  }

  const found: SkippedLine[] = [];
  for (let a = 0; a < length; a++) {
    yield;
    const A = seen[a];
    if (!A.leaf || A.excluded) continue;
    const b = topIndex(A.block.nextPart);
    if (b === null || b <= a + 1 || b >= length) continue;
    const B = seen[b];
    if (!B.leaf || B.excluded || !B.rects || B.page === null) continue;
    const landing = B.rects[0];
    const run: SkippedLine[] = [];
    for (let x = a + 1; x < b; x++) {
      yield;
      const X = seen[x];
      // 1. a single short line the classifier itself calls a paragraph
      if (!X.excluded || !X.leaf || X.block.type !== 'paragraph' || !X.rects || X.rects.length !== 1) continue;
      const rect = X.rects[0];
      if (Math.abs(rect[4] - rect[2]) > MAX_LINE_HEIGHT_PT) continue;
      // 3. on B's page, above B, in B's column
      if (rect[0] !== B.page || rect[2] < landing[4] - 2 || Math.abs(rect[1] - landing[1]) > COLUMN_TOLERANCE_PT) continue;
      // 4. prose, and not a running head's text
      if (!looksLikeProse(X.text)) continue;
      const pages = pagesByKey.get(furnitureKey(X.text));
      if (pages && (pages.size > 1 || !pages.has(rect[0]))) continue;
      run.push({ index: x, after: a, before: b, page: rect[0], text: X.text });
    }
    if (!run.length) continue;
    // 5. the join, at either end of the run. B's lowercase start proves the
    // run only when A cannot explain it: with A mid-sentence too, Zotero's
    // own A → B join is as good an explanation, and a banner between them
    // would ride on it.
    const first = run[0].text;
    const last = run[run.length - 1].text;
    const fromA = endsMidSentence(A.text) && startsWith(first, /^[\p{Ll}\p{Nd}]/u);
    const intoB = !endsMidSentence(A.text) && endsMidSentence(last) && startsWith(B.text, /^\p{Ll}/u);
    if (fromA || intoB) {
      for (const line of run) {
        yield;
        found.push(line);
      }
    }
  }
  return found;
}

/**
 * Links each run back into its chain — `A.nextPart → X₁`, `Xₙ.nextPart → B`,
 * the `previousPart`s the other way — and gives every line the `body`
 * flow. `makeRef` builds the ref arrays where the structure lives (the
 * reader's window); the blocks are written as given, so hand this the
 * waived structure. Returns how many lines were put back.
 */
export function restoreSkippedLines(content: ArrayLike<BlockLike>, lines: SkippedLine[], makeRef: (ref: number[]) => unknown): number {
  return finishSteps(restoreSteps(i => content[i], lines, makeRef));
}

function* restoreSteps(edit: (index: number) => BlockLike, lines: SkippedLine[], makeRef: (ref: number[]) => unknown) {
  let i = 0;
  while (i < lines.length) {
    const { after, before } = lines[i];
    let previous = after;
    while (i < lines.length && lines[i].after === after && lines[i].before === before) {
      yield;
      const line = lines[i++];
      const block = edit(line.index);
      edit(previous).nextPart = makeRef([line.index]);
      block.previousPart = makeRef([previous]);
      block.flowClass = 'body';
      previous = line.index;
    }
    edit(previous).nextPart = makeRef([before]);
    edit(before).previousPart = makeRef([previous]);
  }
  return i;
}

export interface SkippedLinesDeps {
  /** Makes a sandbox function callable from the reader's compartment (Components.utils.exportFunction). Optional for tests. */
  exportFunction?(fn: AnyFn, target: object): AnyFn;
  /** Components.utils.waiveXrays: `this` and the resolved structure arrive behind Xray wrappers. Optional for tests. */
  waiveXrays?(value: unknown): unknown;
  /** A ref array built in the reader's own window (Components.utils.cloneInto). Optional for tests. */
  cloneInto?(reader: unknown, value: unknown): unknown;
  /** A promise of the reader's own window, the way the remote interface answers Zotero. Optional for tests. */
  readerPromise?(reader: unknown, executor: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => void): unknown;
  /** A callback the reader's promise may call (Components.utils.exportFunction into the reader's window). Optional for tests. */
  exportTo?(reader: unknown, fn: AnyFn): AnyFn;
  /** Components.utils.isDeadWrapper. Optional for tests. */
  isDead?(value: unknown): boolean;
  /** The switch: `readAloud.restoreSkippedLines`, captured when the reader attaches. */
  enabled(): boolean;
  /** The second switch, `readAloud.joinSplitSentences`: join the paragraphs Zotero cut mid-sentence (paragraph-parts.ts, issue #104). Off when absent. */
  joinEnabled?(): boolean;
  error(e: unknown): void;
  debug?(message: string): void;
}

export interface SkippedLines {
  /** Shadow `_loadSDT` on this reader's internal reader; true once it is. */
  attach(reader: any): boolean;
  /** Settle loads before the tab's realm disappears. */
  detach(reader: object): void;
  /** For diagnostics.skippedLines(): the patch, the two switches, whether the structure is loaded, every line put back and every paragraph joined. */
  inspect(reader: any): Record<string, unknown>;
  patchCounts(): { total: number; live: number };
  dispose(): void;
}

interface Repair {
  at: number;
  restored: Array<{ index: number; after: number; before: number; page: number; chars: number; head: string }>;
  /** The paragraphs joined back (issue #104): the blocks, the page the first ends on, and the join's two ends. */
  joined: Array<{ after: number; before: number; page: number; chars: number; head: string }>;
}

function ownerOf(obj: unknown, name: string): any {
  let proto = obj && typeof obj === 'object' ? Object.getPrototypeOf(obj) : null;
  for (let depth = 0; depth < 8 && proto && proto !== Object.prototype; depth++) {
    if (Object.prototype.hasOwnProperty.call(proto, name) && typeof proto[name] === 'function') return proto;
    proto = Object.getPrototypeOf(proto);
  }
  return null;
}

type Settings = { enabled: boolean | null; joinEnabled: boolean | null };
type Field = 'previousPart' | 'nextPart' | 'flowClass';
interface Change {
  block: BlockLike;
  key: Field;
  value: unknown;
  original: unknown;
  present: boolean;
}

/** Only the final writes are synchronous. Keep block identities for the
 * mapper and roll back even those writes if a reader property rejects one. */
function publish(changes: Change[]) {
  let written = 0;
  try {
    for (const { block, key, value } of changes) {
      block[key] = value;
      written++;
    }
  } catch (error) {
    while (written) {
      const { block, key, original, present } = changes[--written];
      if (present) block[key] = original;
      else delete block[key];
    }
    throw error;
  }
}

interface RepairPlan {
  record: Repair;
  changes: Change[];
  messages: string[];
  makeRef(ref: number[]): unknown;
}

/** The reader caches the structure before our promise resolves. Keep
 * intermediate links private even to code reading that cache directly. */
function* planRepairs(content: ArrayLike<BlockLike>, metadata: StructureMetadata | null, settings: Settings, plan: RepairPlan) {
  const { record, changes, messages, makeRef } = plan;
  const type = metadata?.processor?.type;
  if (!content || (type != null && type !== 'pdf')) return;
  const drafts: BlockLike[] = [];
  const edited = new Map<number, BlockLike>();
  // Most books need no writes. Copy the index only on the first repair
  // and give just the affected blocks a private copy of the fields we use.
  function* prepareEdits() {
    if (drafts.length) return;
    for (let i = 0, length = content.length; i < length; i++) {
      yield;
      drafts.push(content[i]);
    }
  }
  function edit(i: number) {
    const existing = edited.get(i);
    if (existing) return existing;
    const { type, flowClass, previousPart, nextPart, anchor, pageRects, content: nodes } = drafts[i];
    const draft = { type, flowClass, previousPart, nextPart, anchor, pageRects, content: nodes };
    edited.set(i, draft);
    drafts[i] = draft;
    return draft;
  }
  const localRef = (ref: number[]) => ref;
  function* restore() {
    const lines = yield* skippedLineSteps(drafts.length ? drafts : content);
    if (!lines.length) return;
    yield* prepareEdits();
    yield* restoreSteps(edit, lines, localRef);
    for (const line of lines) {
      yield;
      record.restored.push({ index: line.index, after: line.after, before: line.before, page: line.page, chars: line.text.length, head: line.text.slice(0, 60) });
      messages.push(`skipped line restored on page ${line.page + 1}: "${line.text}" (${line.text.length} chars) between blocks ${line.after} and ${line.before}`);
    }
  }
  if (settings.enabled) yield* restore();
  if (settings.joinEnabled) {
    const joins = yield* splitParagraphSteps(drafts.length ? drafts : content);
    if (joins.length) {
      yield* prepareEdits();
      yield* joinSteps(edit, joins, localRef);
      // A join across an excluded line can supply new chain evidence (#382).
      let jumped = false;
      for (const join of joins) {
        yield;
        if (join.before > join.after + 1) { jumped = true; break; }
      }
      if (settings.enabled && jumped) yield* restore();
      for (const join of joins) {
        yield;
        const tail = join.textA.trim().slice(-30);
        const headText = join.textB.trim().slice(0, 30);
        record.joined.push({ after: join.after, before: join.before, page: join.page, chars: join.textA.length + join.textB.length, head: `${tail} | ${headText}` });
        messages.push(`paragraph parts joined on page ${join.page + 1}: "…${tail}" + "${headText}…" (blocks ${join.after} and ${join.before})`);
      }
    }
  }
  // Clone only the final links, before writing anything into the reader.
  for (const [index, draft] of edited) {
    yield;
    const block = content[index];
    for (const key of ['previousPart', 'nextPart', 'flowClass'] as const) {
      const original = block[key];
      if (draft[key] === original) continue;
      const value = key === 'flowClass' ? draft[key] : makeRef(draft[key] as number[]);
      changes.push({ block, key, value, original, present: Object.prototype.hasOwnProperty.call(block, key) });
    }
  }
}

export function createSkippedLines(deps: SkippedLinesDeps): SkippedLines {
  const patches = createProtoPatches({ exportFunction: deps.exportFunction, isDead: deps.isDead, error: deps.error });
  const choices = new WeakMap<object, Settings>();
  const pending = new Map<object, { reader: object; waiting: Array<() => void> }>();
  const detached = new WeakSet<object>();
  let disposed = false;
  const repaired = new WeakSet<object>();
  const repairs = new WeakMap<object, Repair>();
  const waive = (value: unknown): any => (deps.waiveXrays ? deps.waiveXrays(value) : value);
  const exportTo = (reader: unknown, fn: AnyFn): AnyFn => (deps.exportTo ? deps.exportTo(reader, fn) : fn);

  function settle(structure: object) {
    const scan = pending.get(structure);
    if (!scan) return;
    pending.delete(structure);
    for (const done of scan.waiting) done();
  }

  function live(reader: any, internal: any) {
    return !disposed && !detached.has(reader) && !readerGone(reader, deps.isDead ?? (() => false))
      && reader._internalReader === internal && !reader._iframeWindow?.closed;
  }

  async function repair(reader: any, internal: any, structure: any, settings: Settings) {
    try {
      const record: Repair = { at: Date.now(), restored: [], joined: [] };
      if (!settings.enabled && !settings.joinEnabled) {
        repaired.add(structure);
        repairs.set(reader, record);
        return;
      }
      const content = waive(structure.content);
      const alive = () => live(reader, internal) && waive(waive(internal._sdt)?.structure) === structure
        && waive(structure.content) === content;
      if (!alive()) return;
      const budget = workBudget(alive, { batches: 0, yields: 0, longestBatchMs: 0 });
      const plan: RepairPlan = {
        record, changes: [], messages: [],
        makeRef: ref => deps.cloneInto ? deps.cloneInto(reader, ref) : ref,
      };
      for (const _ of planRepairs(content, waive(structure.metadata), settings, plan)) {
        const wait = budget.checkpoint();
        if (wait) await wait;
      }
      if (!alive()) return;
      publish(plan.changes);
      repaired.add(structure);
      repairs.set(reader, record);
      for (const message of plan.messages) {
        deps.debug?.(message);
        const wait = budget.checkpoint();
        if (wait) await wait;
      }
    } catch (error) {
      if (error !== cancelled) deps.error(error);
    } finally {
      if (pending.get(structure)?.reader === reader) settle(structure);
    }
  }

  /** Each caller keeps its own reader promise and the exact SDT it loaded.
   * Register the shared scan before the first step, including on reentry. */
  function loaded(reader: any, internal: any, sdt: unknown, done: () => void) {
    try {
      if (!sdt || !live(reader, internal)) return done();
      const structure = waive(waive(sdt).structure);
      const settings = choices.get(internal);
      if (!structure || !settings) return done();
      const scan = pending.get(structure);
      if (scan) {
        scan.waiting.push(done);
        return;
      }
      if (repaired.has(structure)) return done();
      pending.set(structure, { reader, waiting: [done] });
      void repair(reader, internal, structure, settings);
    } catch (error) {
      deps.error(error);
      done();
    }
  }

  /** Only the original load may reject. The reader must be able to call
   * both continuations, and neither hands a sandbox promise back to it. */
  function follow(reader: any, internal: any, loading: any): unknown {
    const executor = (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
      const finish = (callback: (value: unknown) => void, value: unknown) => {
        try { callback(value); } catch (error) { if (live(reader, internal)) deps.error(error); }
      };
      const promise = waive(loading);
      Reflect.apply(promise.then, promise, [
        exportTo(reader, (sdt: unknown) => {
          loaded(reader, internal, sdt, () => finish(resolve, sdt));
        }),
        exportTo(reader, (e: unknown) => finish(reject, e)),
      ]);
    };
    return deps.readerPromise ? deps.readerPromise(reader, exportTo(reader, executor)) : new Promise(executor);
  }

  function attach(reader: any): boolean {
    if (disposed || detached.has(reader)) return false;
    const internal = reader?._internalReader;
    if (!internal || typeof internal !== 'object') return false;
    if (choices.has(internal)) return true;
    try {
      const proto = ownerOf(internal, '_loadSDT');
      if (!proto) return false;
      patches.shadow(proto, '_loadSDT', (original) =>
        function (this: any) {
          return follow(reader, internal, Reflect.apply(original, this, []));
        },
      );
      choices.set(internal, { enabled: safeEnabled(), joinEnabled: safeJoinEnabled() });
      deps.debug?.('skipped lines attached to a reader');
      return true;
    } catch (e) {
      deps.error(e);
      return false;
    }
  }

  function inspect(reader: any): Record<string, unknown> {
    const internal = reader?._internalReader;
    if (!internal || typeof internal !== 'object') return { patched: false, enabled: safeEnabled(), joinEnabled: safeJoinEnabled(), loaded: false, restored: [], joined: [] };
    const proto = ownerOf(internal, '_loadSDT');
    const patched = !!proto && patches.has(proto, '_loadSDT');
    let loaded = false;
    let excluded: number | null = null;
    try {
      const content = waive(waive(waive(internal._sdt)?.structure)?.content);
      loaded = !!content;
      if (content && typeof content.length === 'number') {
        excluded = 0;
        for (let i = 0; i < content.length; i++) if (content[i]?.flowClass === 'excluded') excluded += 1;
      }
    } catch (e) {
      deps.error(e);
    }
    const repair = repairs.get(reader);
    const settings = choices.get(internal) ?? { enabled: safeEnabled(), joinEnabled: safeJoinEnabled() };
    return { patched, ...settings, loaded, excluded, restored: repair?.restored ?? [], joined: repair?.joined ?? [], at: repair?.at ?? null };
  }

  function safeEnabled(): boolean | null {
    try {
      return deps.enabled();
    } catch {
      return null;
    }
  }

  function safeJoinEnabled(): boolean | null {
    try {
      return deps.joinEnabled ? deps.joinEnabled() : false;
    } catch {
      return null;
    }
  }

  return {
    attach,
    detach(reader) {
      detached.add(reader);
      for (const [structure, scan] of pending) {
        if (scan.reader === reader) settle(structure);
      }
    },
    inspect,
    patchCounts: () => patches.counts(),
    dispose() {
      disposed = true;
      for (const structure of pending.keys()) settle(structure);
      patches.restoreAll();
    },
  };
}
