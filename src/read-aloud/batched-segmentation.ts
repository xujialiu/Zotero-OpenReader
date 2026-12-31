/** Cooperative preparation of one unpublished Read Aloud collection (#666). */
export interface PreparationContext {
  alive(): boolean;
  checkpoint(): Promise<void> | undefined;
  waive<T>(value: T): T;
  clone<T extends object>(value: T, target: object): T;
  expose(fn: (...args: any[]) => any, target: object): any;
}

interface Input {
  internal: any;
  sdt: any;
  granularity: string;
  lang: string;
  original: (...args: any[]) => any;
  context: PreparationContext;
}

interface Leaf {
  block: any;
  path: number[];
}

interface Collection {
  segments: any[];
  _sources: WeakMap<object, any>;
  addSegment(chain: any, start: number, end: number, granularity: string): boolean;
  getSegmentTextSpans(segment: any): any[];
  getParagraphTextSpans(segment: any): any[];
  getWordTextSpans(segment: any, start: number, end: number): any[];
}

function supports(collection: any): collection is Collection {
  return Array.isArray(collection?.segments) && typeof collection._sources?.get === 'function'
    && typeof collection._sources.set === 'function' && typeof collection.addSegment === 'function'
    && typeof collection.getSegmentTextSpans === 'function' && typeof collection.getParagraphTextSpans === 'function'
    && typeof collection.getWordTextSpans === 'function';
}

// Charge short inline nodes as well as characters. Reserve a whole batch
// for a large paragraph, including when its neighbors are empty.
const MAX_LEAVES = 64;
const TEXT_BUDGET = 16_384;
const LONG_PARAGRAPH = 8192;

function paragraphCost(chain: Leaf[]) {
  let cost = 0;
  for (const { block } of chain) {
    const nodes = block.content;
    for (let i = 0; i < (nodes?.length ?? 0); i++) {
      cost += Math.max(32, nodes[i]?.text?.length ?? 0);
      if (cost > LONG_PARAGRAPH) return TEXT_BUDGET;
    }
  }
  return Math.max(1, cost);
}

// Walk the document once. A chapter, table or other container can hold the
// entire book. The reader checks flowClass on the top-level ancestor only.
function* leaves(content: any[], parent: number[] = []): Generator<Leaf | undefined> {
  for (let i = 0; i < content.length; i++) {
    if (i && i % MAX_LEAVES === 0) yield;
    const block = content[i];
    if (!block || typeof block.text === 'string' || (!parent.length && block.flowClass === 'excluded')) continue;
    const path = [...parent, i];
    const children = block.content;
    let container = false;
    if (Array.isArray(children)) {
      for (let j = 0; j < children.length; j++) {
        if (j && j % 128 === 0) yield;
        const child = children[j];
        if (child && typeof child.text !== 'string') { container = true; break; }
      }
    }
    if (container) yield* leaves(children, path);
    else yield { block, path };
  }
}

function part(content: any[], path: number[]): Leaf | undefined {
  let block = content[path[0]];
  for (let i = 1; i < path.length; i++) block = block?.content?.[path[i]];
  if (block) return { block, path };
}

// Match the reader's order of first encounter, even if a continuation
// jumps over another paragraph. Leave joining, hyphens and markers to it.
function* paragraphs(content: any[]) {
  const emitted = new Set<string>();
  for (const leaf of leaves(content)) {
    if (!leaf) { yield; continue; }
    const key = leaf.path.join(',');
    if (emitted.has(key)) continue;
    if (!Array.isArray(leaf.block.previousPart) && !Array.isArray(leaf.block.nextPart)) {
      emitted.add(key);
      yield [leaf];
      continue;
    }
    const seen = new Set<string>();
    let current: Leaf | undefined = leaf;
    while (current && Array.isArray(current.block.previousPart)) {
      if (seen.size && seen.size % MAX_LEAVES === 0) yield;
      const id = current.path.join(',');
      if (seen.has(id)) break;
      seen.add(id);
      current = part(content, current.block.previousPart);
    }
    const chain: Leaf[] = [];
    seen.clear();
    while (current && content[current.path[0]].flowClass !== 'excluded') {
      if (seen.size && seen.size % MAX_LEAVES === 0) yield;
      const id = current.path.join(',');
      if (emitted.has(id)) { chain.length = 0; break; }
      if (seen.has(id)) break;
      seen.add(id);
      chain.push(current);
      if (!Array.isArray(current.block.nextPart)) break;
      current = part(content, current.block.nextPart);
    }
    if (!chain.length) continue;
    for (const id of seen) emitted.add(id);
    yield chain;
  }
}

function append(chain: Leaf[], local: any[], { internal, context }: Input) {
  for (let i = 0; i < chain.length; i++) {
    const { block } = chain[i];
    if (!block.previousPart && !block.nextPart && block.flowClass !== 'excluded') {
      local.push(block);
      continue;
    }
    // Only the envelope changes. Keep node identity through the native walk
    // and put the original block back into every returned source mapping.
    const copy: any = context.waive(context.clone({
      previousPart: i ? [local.length - 1] : null,
      nextPart: i + 1 < chain.length ? [local.length + 1] : null,
    }, internal));
    copy.content = block.content;
    local.push(copy);
  }
}

// The splitter lives inside the reader bundle. Its only entry point awaits
// _loadSDT, builds a collection, then does geometry, start and publication
// (reader.js 10.0.11:84121–84144, 11.0.1:89780–89803). Supply only the
// inputs for the first two steps. No live manager, selection or view here.
function isolatedReader({ internal, granularity, lang, context }: Input) {
  const reader: any = context.waive(context.clone({
    _readAloudManager: { active: true, segmentGranularity: granularity, lang },
    _sdt: { structure: { content: [] } },
  }, internal));
  if (!reader?._readAloudManager || !Array.isArray(reader._sdt?.structure?.content)) return null;
  const ignore = context.expose(() => undefined, internal);
  reader._loadSDT = context.expose(() => reader._sdt, internal);
  if (typeof ignore !== 'function' || typeof reader._loadSDT !== 'function') return null;
  reader._materializeSourcePositions = ignore;
  reader._captureReadAloudStart = ignore;
  reader._findFirstVisibleSegmentIndex = ignore;
  reader._readAloudManager.clearSegments = ignore;
  reader._readAloudManager.setSegments = ignore;
  return reader;
}

// Some chapters are a single paragraph in one text node. For plain prose,
// request overlapping excerpts and retain only complete native sentences.
// In 11.0.1 reader.js:62169–62229 the splitter looks at the previous word
// and 30 characters ahead. Avoid quotes, groups, links, superscripts,
// paragraph breaks and non-BMP offsets, which need wider context. Keep an
// excerpt below the reader's 5000-byte hard split (69523–69550).
async function plainParagraph(node: any, local: any[], { internal, context }: Input,
  request: () => Promise<Collection | null>): Promise<Collection | null> {
  const text: string = node.text;
  const excerpt = context.waive(context.clone({ content: [{ text: '' }] }, internal));
  local[0] = excerpt;
  let whole: Collection | undefined;
  let chain;
  for (let base = 0; base < text.length;) {
    const pause = context.checkpoint();
    if (pause) await pause;
    if (!context.alive()) return null;
    const sample = text.slice(base, base + 1536);
    if (!/^[\p{L}\p{M}\p{Nd} \t.,;?!:，。！？：；、-]+$/u.test(sample) || /[\ud800-\udfff]/.test(sample)) return null;
    const han = /^[\p{Script=Han}\p{Nd} \t，。！？：；、]+$/u.test(sample);
    if (base && !han && !/[ \t.]/.test(text[base - 1])) return null;
    excerpt.content[0].text = sample;
    const current = await request();
    if (!current?.segments.length) return null;
    const { segments, _sources } = current;
    let count = segments.length;
    const last = base + sample.length === text.length;
    while (!last && count) {
      const end = _sources.get(segments[count - 1])?.rawEnd;
      if (end <= sample.length - 64 && (han || /[ \t.]/.test(sample[end - 1]))
        && /[\p{L}\p{Nd}]/u.test(sample[end])) break;
      count--;
    }
    if (!count) return null;
    const consumed = _sources.get(segments[count - 1])?.rawEnd;
    if (!(consumed > 0)) return null;
    if (!whole) {
      whole = current;
      segments.length = count;
      chain = _sources.get(segments[0])?.chain;
      if (chain?.mappings?.length !== 1) return null;
      chain.text = text;
      const mapping = chain.mappings[0];
      mapping.node = node;
      mapping.end = mapping.absEnd = text.length;
    } else {
      for (let i = 0; i < count; i++) {
        const segment = segments[i];
        const source = _sources.get(segment);
        source.chain = chain;
        source.rawStart += base;
        source.rawEnd += base;
        segment.position.start[2] += base;
        segment.position.end[2] += base;
        segment.anchor = null;
        whole.segments.push(segment);
        whole._sources.set(segment, source);
      }
    }
    if (last) break;
    base += consumed;
  }
  return whole ?? null;
}

// A batch is a dense list of leaves. Replace only its local prefix, keeping
// the reader's own arrays, inline indices and character offsets.
function expand(ref: number[], path: number[]) {
  if (path.length === 1) ref[0] = path[0];
  else ref.splice(0, 1, ...path);
}

async function merge(result: Collection, current: Collection, batch: Leaf[], context: PreparationContext) {
  let previous;
  const { segments, _sources } = current;
  for (let i = 0; i < segments.length; i++) {
    if (i % 64 === 0) {
      const pause = context.checkpoint();
      if (pause) await pause;
      if (!context.alive()) return false;
    }
    const segment = segments[i];
    const source = _sources.get(segment);
    if (!source?.chain) return false;
    if (source.chain !== previous) {
      previous = source.chain;
      const mappings = source.chain.mappings;
      if (!Array.isArray(mappings) || !mappings.length) return false;
      for (let j = 0; j < mappings.length; j++) {
        if (j && j % 128 === 0) {
          const pause = context.checkpoint();
          if (pause) await pause;
          if (!context.alive()) return false;
        }
        const mapping = mappings[j];
        // Eliding a linked marker can leave adjacent slices of the same
        // node sharing both arrays (11.0.1 reader.js:70017–70032).
        if (j && mapping.ref === mappings[j - 1].ref) {
          mapping.block = mappings[j - 1].block;
          continue;
        }
        const leaf = batch[mapping.blockRef?.[0]];
        if (!leaf || mapping.blockRef.length !== 1 || mapping.ref?.length !== 2
          || mapping.ref[0] !== mapping.blockRef[0] || mapping.node !== leaf.block.content?.[mapping.ref[1]]) return false;
        mapping.block = leaf.block;
        expand(mapping.blockRef, leaf.path);
        expand(mapping.ref, leaf.path);
      }
    }
    const { start, end } = segment.position ?? {};
    if (start?.length !== 3 || end?.length !== 3 || !batch[start[0]] || !batch[end[0]]) return false;
    expand(start, batch[start[0]].path);
    expand(end, batch[end[0]].path);
    if (current !== result) {
      result.segments.push(segment);
      result._sources.set(segment, source);
    }
  }
  return true;
}

/** Return the reader's collection with absolute source paths. A null result
 * means unavailable or canceled. Check liveness before a native fallback. */
export async function buildBatchedSegments(input: Input): Promise<Collection | null> {
  const { context, internal, original, sdt, lang, granularity } = input;
  // Resolving language on a subset could give each batch a different one.
  if (!internal || !sdt || !lang || !granularity || typeof original !== 'function'
    || typeof context?.clone !== 'function' || typeof context.expose !== 'function'
    || typeof context.waive !== 'function' || typeof context.checkpoint !== 'function' || !context.alive?.()) return null;
  const content = context.waive(sdt)?.structure?.content;
  if (!Array.isArray(content)) return null;
  const reader = isolatedReader(input);
  if (!reader) return null;
  const local = reader._sdt.structure.content;
  const batch: Leaf[] = [];
  let cost = 0;
  let result: Collection | null = null;
  async function request() {
    reader._readAloudSegments = null;
    const pending = context.waive(Reflect.apply(original, reader, []));
    // The reader Promise cannot call sandbox await continuations. Its
    // fulfillment value is unused: it writes to our isolated receiver.
    if (pending?.then) await new Promise<void>((resolve, reject) => {
      Reflect.apply(pending.then, pending, [
        context.expose(() => resolve(), internal),
        context.expose((reason: unknown) => reject(reason), internal),
      ]);
    });
    if (!context.alive()) return null;
    const current = context.waive(reader._readAloudSegments);
    return supports(current) && current !== result ? current : null;
  }
  async function flush() {
    const block = local[0];
    const node = block?.content?.[0];
    let current;
    if (batch.length === 1 && granularity === 'sentence' && block?.content?.length === 1
      && node?.text?.length > LONG_PARAGRAPH && !node.refs?.length && !node.style?.sup) {
      current = await plainParagraph(node, local, input, request);
      if (!context.alive()) return false;
      local[0] = block;
    }
    // Context-sensitive paragraphs stay intact. This includes a long
    // excerpt with no safely reusable native boundary.
    current ??= await request();
    if (!current) return false;
    result ??= current;
    if (!await merge(result, current, batch, context) || !context.alive()) return false;
    local.length = batch.length = 0;
    cost = 0;
    return true;
  }
  for (const chain of paragraphs(content)) {
    const pause = context.checkpoint();
    if (pause) {
      await pause;
      if (!context.alive()) return null;
    }
    if (!chain) continue;
    const size = paragraphCost(chain);
    if (batch.length && (batch.length + chain.length > MAX_LEAVES || cost + size > TEXT_BUDGET)) {
      if (!await flush()) return null;
    }
    append(chain, local, input);
    for (const leaf of chain) batch.push(leaf);
    cost += size;
  }
  if ((batch.length || !result) && !await flush()) return null;
  return result;
}
