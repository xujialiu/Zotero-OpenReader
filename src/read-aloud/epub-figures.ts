import { finishSteps } from './startup-work';
import { createEpubSourcePaths } from './epub-source-paths';
import { rawBoundaries } from './long-segments';
import type { SpeechSegment } from '../core/text-cleaning';

interface SourceBook { spine?: { spineItems?: ArrayLike<{ document?: Document; cfiBase?: string; canonical?: string }> } }

function isGroup(el: Element) {
  return el.localName === 'figure' || el.getAttribute('role') === 'figure';
}

function protectedContent(el: Element) {
  return ['table', 'pre', 'code', 'math'].includes(el.localName) || ['table', 'math'].includes(el.getAttribute('role') ?? '');
}

const flowBlocks = new Set(['body', 'section', 'article', 'main', 'div', 'p', 'li', 'aside', 'figure',
  'table', 'pre', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'header', 'footer']);

function inlineNeighbor(node: Node | null, direction: 'nextSibling' | 'previousSibling') {
  for (; node; node = node[direction]) {
    if (node.nodeType === 8) continue; // A comment contributes no text and does not end the inline run.
    if (node.nodeType === 1 && flowBlocks.has((node as Element).localName)) break;
    if (node.textContent?.trim() || (node.nodeType === 1 && ['img', 'svg', 'math'].includes((node as Element).localName))) return true;
  }
  return false;
}

// The picture can be wrapped in a link between two paragraphs. Examine its
// own run of inline siblings, including bare text directly under the body.
function standalone(el: Element) {
  for (let item = el; item.parentElement; item = item.parentElement) {
    if (inlineNeighbor(item.previousSibling, 'previousSibling') || inlineNeighbor(item.nextSibling, 'nextSibling')) return false;
    if (flowBlocks.has(item.parentElement.localName)) return true;
  }
  return false;
}

function fragment(value: string) {
  const hash = value.lastIndexOf('#');
  if (hash < 0) return [];
  try { return [decodeURIComponent(value.slice(hash + 1))]; }
  catch { return []; }
}

function chapterPath(canonical?: string, href = '') {
  if (!canonical) return;
  try {
    const url = new URL(href, new URL(canonical, 'https://epub.invalid/'));
    return url.origin + decodeURI(url.pathname);
  } catch { return; }
}

// aria-details can show that a passage is shared, but alone cannot make it a figure caption.
const referenceAttributes = ['aria-describedby', 'aria-labelledby', 'aria-details', 'href', 'longdesc'];
const candidateSelector = ['img', 'svg', 'image', ...referenceAttributes.map(name => '[' + name + ']')].join(', ');

/** Index source ownership without consulting mounted pages or rewritten image labels. */
export function epubFigurePaths(book?: SourceBook): Set<string> {
  return finishSteps(epubFigurePathsSteps(book));
}

export function* epubFigurePathsSteps(book?: SourceBook) {
  const result = new Set<string>();
  const sections = book?.spine?.spineItems;
  const references = new Map<Element, number>();
  const documents = new Map<string, Document | null>();
  const unresolved = new Set<string>();
  const { register, pathOf } = createEpubSourcePaths();
  const owners = new Set<Element>();
  let complete = true;

  function inspect(el: Element, canonical?: string) {
    for (const attr of referenceAttributes) {
      const value = el.getAttribute(attr)?.trim();
      if (!value) continue;
      const aria = attr.startsWith('aria-');
      const ids = aria ? value.split(/\s+/) : fragment(value);
      if (!ids.length) continue;
      // ID references belong to one chapter. A link to an unknown chapter
      // still protects every matching ID from being treated as exclusive.
      const local = aria || value.startsWith('#');
      const doc = local ? el.ownerDocument : documents.get(chapterPath(canonical, value) ?? '');
      for (const id of ids) {
        if (!id) continue;
        if (!doc) { unresolved.add(id); continue; }
        const target = doc.getElementById(id);
        if (target) references.set(target, (references.get(target) ?? 0) + 1);
      }
    }

    if (['img', 'svg', 'image'].includes(el.localName)) {
      let group: Element | undefined;
      let protectedAncestor = false;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (protectedContent(p) || p.localName === 'svg') protectedAncestor = true;
        if (!group && isGroup(p)) group = p;
      }
      if (!protectedAncestor && (group || standalone(el))) {
        owners.add(el);
        if (group) owners.add(group);
      }
    }
  }

  for (let i = 0; i < (sections?.length ?? 0); i++) {
    yield;
    const { document: doc, cfiBase, canonical } = sections![i];
    if (!doc?.documentElement || !cfiBase) { complete = false; continue; }
    register(doc.documentElement, cfiBase);
    const path = chapterPath(canonical);
    if (path) documents.set(path, documents.has(path) ? null : doc);
  }
  for (let i = 0; i < (sections?.length ?? 0); i++) {
    yield;
    const { document: doc, cfiBase, canonical } = sections![i];
    if (!doc?.documentElement || !cfiBase) continue;
    const candidates = doc.querySelectorAll?.(candidateSelector)
      ?? doc.getElementsByTagName('*');
    for (let j = 0; j < candidates.length; j++) { yield; inspect(candidates[j], canonical); }
  }

  for (const el of owners) {
    yield;
    // Mixed table/illustration wrappers have no reliable caption owner.
    if (isGroup(el) && (el.getElementsByTagName('table').length || el.getElementsByTagName('pre').length
      || el.getElementsByTagName('code').length || el.querySelector?.('[role="table"]'))) continue;
    const path = pathOf(el);
    if (path) result.add(path);
  }
  if (!complete) return result;
  const referenced = (el: Element) => references.has(el) || unresolved.has(el.getAttribute('id') ?? '');
  for (const owner of owners) {
    yield;
    if (!result.has(pathOf(owner) ?? '')) continue;
    for (const attr of ['aria-describedby', 'aria-labelledby', 'longdesc']) {
      const value = owner.getAttribute(attr)?.trim();
      if (!value || (attr === 'longdesc' && !value.startsWith('#'))) continue;
      for (const id of (attr === 'longdesc' ? fragment(value) : value.split(/\s+/))) {
        if (!id || unresolved.has(id)) continue;
        const target = owner.ownerDocument.getElementById(id);
        if (!target || references.get(target) !== 1 || !['p', 'figcaption', 'aside', 'span'].includes(target.localName)) continue;
        if (target.contains(owner) || target.getElementsByTagName('table').length
          || target.getElementsByTagName('pre').length || target.getElementsByTagName('figure').length) continue;
        const descendants = target.getElementsByTagName('*');
        let safe = true;
        for (let i = 0; i < descendants.length; i++) {
          yield;
          if (referenced(descendants[i])) safe = false;
        }
        for (let p: Element | null = target; p; p = p.parentElement) {
          // A link to the enclosing passage also uses the description inside it.
          if (p !== target && referenced(p)) safe = false;
          if (protectedContent(p) || (isGroup(p) && !owners.has(p))) safe = false;
        }
        const path = pathOf(target);
        if (safe && path) result.add(path);
      }
    }
  }
  return result;
}

function owned(paths: Set<string>, path: string): boolean {
  for (let p = path; p.includes('/'); p = p.slice(0, p.lastIndexOf('/'))) {
    if (paths.has(p)) return true;
  }
  return false;
}

/** Resolve selector runs on a merged text node. A whole block needs only its
 * block CFI (standalone alt text often has no character selector at all). */
export function figureTextRanges(paths: Set<string>, base: string, selectors: string, text: string): number[][] {
  if (!base || !text) return [];
  if (owned(paths, base)) return [[0, text.length]];
  if (!selectors) return [];
  let at = 0;
  const ranges: number[][] = [];
  for (const line of selectors.split('\n')) {
    const match = /^(?:(\d+) )?(\/\d+(?:\/\d+)*)$/.exec(line);
    if (!match) return [];
    const end = at + (match[1] ? Number(match[1]) : text.length);
    if (end > text.length) return [];
    if (owned(paths, base + match[2])) ranges.push([at, end]);
    at = end;
  }
  return at === text.length ? ranges : [];
}

interface Block {
  type?: string;
  anchor?: { selectorMap?: string };
  content?: ArrayLike<Block>;
}
interface Mapping {
  block: Block; blockRef: ArrayLike<number>; node: Block & { text: string };
  start: number; end: number; absStart: number; absEnd: number;
}
interface Chain { text: string; mappings: ArrayLike<Mapping> }
interface Source { chain: Chain; rawStart: number; rawEnd: number }
interface Segment extends SpeechSegment {
  anchor: string | null; granularity: string;
  position: Position; sourcePosition?: unknown; paragraphSourcePosition?: unknown;
  openReaderContinuesSentence?: boolean;
}
interface Collection {
  segments: Segment[];
  _sources?: { get(segment: Segment): Source | undefined };
  addSegment(chain: Chain, start: number, end: number, granularity: string): boolean;
  getSegmentTextSpans(segment: Segment): ArrayLike<{ node: Block }>;
}
interface Position { start: ArrayLike<number>; end: ArrayLike<number> }
interface Mapper {
  textNodeSpansToSourcePosition(spans: unknown): unknown;
  sourceToSDTPosition(position: unknown): Position | null;
}

function samePoint(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function* sourceRanges(chain: Chain, paths: Set<string>, content: ArrayLike<Block>) {
  const ranges: number[][] = [];
  let mappedEnd = 0;
  for (let i = 0; i < chain.mappings.length; i++) {
    yield;
    const m = chain.mappings[i];
    let children: ArrayLike<Block> | undefined = content;
    let block: Block | undefined;
    let table = false;
    for (let j = 0; j < m.blockRef.length; j++) {
      block = children?.[m.blockRef[j]];
      if (block?.type === 'table') table = true;
      children = block?.content;
    }
    if (!block || block !== m.block || m.absStart < mappedEnd
      || chain.text.slice(m.absStart, m.absEnd) !== m.node.text.slice(m.start, m.end)) return [];
    mappedEnd = m.absEnd;
    if (table) continue;
    const base = block.anchor?.selectorMap;
    if (!base) continue;
    for (const [a, b] of figureTextRanges(paths, base, m.node.anchor?.selectorMap ?? '', m.node.text)) {
      const start = Math.max(a, m.start), end = Math.min(b, m.end);
      if (start >= end) continue;
      const from = m.absStart + start - m.start, to = m.absStart + end - m.start;
      const last = ranges.at(-1);
      if (last && !chain.text.slice(last[1], from).trim()) last[1] = to;
      else ranges.push([from, to]);
    }
  }
  return ranges;
}

/** Build native pieces for a mixed sentence. All pieces must round-trip to
 * displayable positions before any part can enter the retained list. */
function splitMixed(collection: Collection, segment: Segment, source: Source, ranges: number[][], mapper?: Mapper) {
  if (!mapper?.sourceToSDTPosition || typeof collection.addSegment !== 'function') return;
  const pieces: Array<{ segment: Segment; skip: boolean }> = [];
  const length = collection.segments.length;
  const raw = rawBoundaries(source);
  let offset = 0;
  let hasProse = false;
  function add(start: number, end: number, skip: boolean) {
    while (start < end && /\s/u.test(source.chain.text[start])) start++;
    while (start < end && /\s/u.test(source.chain.text[end - 1])) end--;
    const text = source.chain.text.slice(start, end).replace(/\s+/g, ' ').trim();
    if (!text) return true;
    if (!collection.addSegment(source.chain, start, end, segment.granularity)) return false;
    const piece = collection.segments[collection.segments.length - 1];
    if (piece.text !== text) return false;
    const spans = collection.getSegmentTextSpans(piece);
    for (let i = 0; i < spans.length; i++) if (!spans[i].node.anchor?.selectorMap) return false;
    piece.sourcePosition = mapper!.textNodeSpansToSourcePosition(spans);
    if (!piece.sourcePosition) return false;
    const mapped = mapper!.sourceToSDTPosition(piece.sourcePosition);
    if (!mapped || !samePoint(mapped.start, piece.position.start) || !samePoint(mapped.end, piece.position.end)) return false;
    piece.paragraphSourcePosition = piece.sourcePosition;
    if (!skip) {
      // Match on the original Segment, even if this passage is later
      // subdivided. Keep navigation and note positions passage-local.
      while (raw[offset] < start) offset++;
      if (raw[offset] !== start || segment.text.slice(offset, offset + text.length) !== text) return false;
      piece.openReaderOriginal = segment.text;
      piece.openReaderProseStart = offset;
      piece.openReaderProseEnd = offset + text.length;
      if (hasProse) piece.openReaderContinuesSentence = true;
      hasProse = true;
    }
    piece.anchor = pieces.length ? null : segment.anchor;
    pieces.push({ segment: piece, skip });
    return true;
  }
  try {
    let cursor = source.rawStart;
    for (const [from, to] of ranges) {
      if (!add(cursor, from, false) || !add(from, to, true)) return;
      cursor = to;
    }
    if (add(cursor, source.rawEnd, false)) return pieces;
  } finally {
    collection.segments.length = length;
  }
}

export function inspectEpubFigures(collection: Collection, content: ArrayLike<Block>, paths: Set<string>,
  omitted: Set<{ text: string }>, mapper?: Mapper) {
  return finishSteps(inspectEpubFiguresSteps(collection, content, paths, omitted, mapper));
}

export function* inspectEpubFiguresSteps(collection: Collection, content: ArrayLike<Block>, paths: Set<string>,
  omitted: Set<{ text: string }>, mapper?: Mapper) {
  let skipped = 0, mixed = 0;
  if (!paths.size) return { skipped, mixed };
  const chains = new WeakMap<Chain, number[][]>();
  const expanded: Segment[] = [];
  for (let i = 0; i < collection.segments.length; i++) {
    yield;
    const segment = collection.segments[i];
    expanded.push(segment);
    const source = !omitted.has(segment) && collection._sources?.get(segment);
    if (!source) continue;
    const { chain, rawStart, rawEnd } = source;
    let ranges = chains.get(chain);
    if (!ranges) { ranges = yield* sourceRanges(chain, paths, content); chains.set(chain, ranges); }
    if (!ranges.length) continue;
    let lo = 0, hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ranges[mid][1] <= rawStart) lo = mid + 1;
      else hi = mid;
    }
    if (!ranges[lo] || ranges[lo][0] >= rawEnd) continue;
    if (chain.text.slice(rawStart, rawEnd).replace(/\s+/g, ' ').trim() !== segment.text) continue;
    const clipped: number[][] = [];
    for (; lo < ranges.length && ranges[lo][0] < rawEnd; lo++) {
      clipped.push([Math.max(rawStart, ranges[lo][0]), Math.min(rawEnd, ranges[lo][1])]);
    }
    if (clipped.length === 1 && !chain.text.slice(rawStart, clipped[0][0]).trim()
      && !chain.text.slice(clipped[0][1], rawEnd).trim()) {
      skipped++;
      omitted.add(segment);
      continue;
    }
    const pieces = splitMixed(collection, segment, source, clipped, mapper);
    if (!pieces) continue;
    expanded.pop();
    for (const piece of pieces) {
      expanded.push(piece.segment);
      if (piece.skip) omitted.add(piece.segment);
    }
    mixed++;
  }
  if (mixed) {
    for (let i = 0; i < expanded.length; i++) { yield; collection.segments[i] = expanded[i]; }
  }
  return { skipped, mixed };
}
