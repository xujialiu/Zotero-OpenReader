import { describe, expect, it, vi } from 'vitest';
import { buildBatchedSegments, type PreparationContext } from '../../src/read-aloud/batched-segmentation';

const paragraph = (text: string) => ({ content: [{ text }] });

// The reader owns sentence boundaries and keeps the source under the exact
// Segment it created. This fixture uses one sentence per paragraph.
class Reading {
  segments: any[] = [];
  _sources = new WeakMap<object, any>();
  addSegment(chain: any, rawStart: number, rawEnd: number, granularity: string) {
    const first = chain.mappings[0], last = chain.mappings.at(-1);
    const segment = {
      text: chain.text.slice(rawStart, rawEnd), granularity, anchor: 'paragraphStart',
      position: { start: [...first.ref, rawStart], end: [...last.ref, rawEnd - last.absStart] },
    };
    this.segments.push(segment);
    this._sources.set(segment, { chain, rawStart, rawEnd });
    return true;
  }
  getParagraphTextSpans(segment: object) { return this._sources.get(segment).chain.mappings; }
  getSegmentTextSpans(segment: object) { return this.getParagraphTextSpans(segment); }
  getWordTextSpans(segment: object) { return this.getSegmentTextSpans(segment); }
}

function nativeRequest() {
  const built: object[] = [], sizes: number[] = [];
  async function original(this: any) {
    const { structure: { content } } = await this._loadSDT();
    const result = this._readAloudSegments = new Reading();
    const manager = this._readAloudManager;
    sizes.push(content.length);
    for (let i = 0; i < content.length; i++) {
      if (content[i].previousPart || content[i].flowClass === 'excluded') continue;
      const chain = { text: '', mappings: [] as any[] };
      for (let k = i; k != null; k = content[k].nextPart?.[0]) {
        const block = content[k];
        for (let j = 0; j < block.content.length; j++) {
          const node = block.content[j];
          if (node.refs && node.style?.sup) continue;
          chain.mappings.push({ block, node, blockRef: [k], ref: [k, j], absStart: chain.text.length });
          chain.text += node.text;
        }
      }
      if (chain.text) result.addSegment(chain, 0, chain.text.length, manager.segmentGranularity);
    }
    built.push(...result.segments);
    this._materializeSourcePositions(result.segments);
    this._captureReadAloudStart();
    manager.setSegments(result.segments, this._findFirstVisibleSegmentIndex(result.segments), null);
  }
  return { original, built, sizes };
}

function input<T extends object>(content: T[]) {
  const untouched = vi.fn(() => { throw new Error('Unexpected live reader access'); });
  const internal = Object.freeze({
    _type: 'epub',
    _readAloudManager: Object.freeze({ setSegments: untouched, clearSegments: untouched }),
    _readAloudSegments: Object.freeze({}),
    _materializeSourcePositions: untouched,
    _captureReadAloudStart: untouched,
  });
  const context: PreparationContext = {
    alive: () => true,
    checkpoint: () => undefined,
    waive: value => value,
    clone: value => structuredClone(value),
    expose: fn => fn,
  };
  return { internal, sdt: { structure: { content } }, context, granularity: 'sentence', lang: 'en' };
}

describe('batched Segmentation', () => {
  it('gives the reader its own objects and exports callbacks, including the request continuations', async () => {
    const book = input([paragraph('Body.')]);
    const native = nativeRequest();
    const exported = new WeakSet<object>(), owned = new WeakSet<object>();
    const wrappers = new WeakMap<object, object>();
    book.context.waive = <T>(value: T) => (wrappers.get(value as object) ?? value) as T;
    book.context.clone = <T extends object>(value: T, target: object) => {
      expect(target).toBe(book.internal);
      const result = structuredClone(value);
      owned.add(result);
      const wrapper = {} as T;
      wrappers.set(wrapper, result);
      return wrapper;
    };
    book.context.expose = fn => { exported.add(fn); return fn; };
    const original = function (this: any) {
      expect(owned.has(this)).toBe(true);
      for (const callback of [this._loadSDT, this._materializeSourcePositions, this._captureReadAloudStart,
        this._findFirstVisibleSegmentIndex, this._readAloudManager.setSegments, this._readAloudManager.clearSegments]) {
        expect(exported.has(callback)).toBe(true);
      }
      const done = Reflect.apply(native.original, this, []);
      return {
        then(resolve: () => void, reject: (error: unknown) => void) {
          if (!exported.has(resolve) || !exported.has(reject)) throw new Error('Unexported callback');
          return done.then(resolve, reject);
        },
      };
    };
    const collection = await buildBatchedSegments({ ...book, original });
    expect(collection?.segments[0].text).toBe('Body.');
  });

  it('leaves language detection to the reader and declines missing capabilities', async () => {
    const book = input([paragraph('Body.')]);
    const original = vi.fn();
    expect(await buildBatchedSegments({ ...book, original, lang: '' })).toBeNull();
    expect(await buildBatchedSegments({ ...book, original, granularity: '' })).toBeNull();
    expect(await buildBatchedSegments({ ...book, original, sdt: {} })).toBeNull();
    const unavailable = { ...book.context, expose: () => undefined };
    expect(await buildBatchedSegments({ ...book, original, context: unavailable })).toBeNull();
    expect(original).not.toHaveBeenCalled();
    expect(await buildBatchedSegments({ ...book, original: function (this: any) {
      this._readAloudSegments = { segments: [] };
    } })).toBeNull();
  });

  it('declines the whole result if a later request fails to supply a new collection', async () => {
    const book = input(Array.from({ length: 300 }, () => paragraph('Body.')));
    const native = nativeRequest();
    const original = async function (this: any) {
      if (!native.built.length) await Reflect.apply(native.original, this, []);
    };
    expect(await buildBatchedSegments({ ...book, original })).toBeNull();
  });

  it('stops before the next native range if the preparation was canceled at a checkpoint', async () => {
    const book = input(Array.from({ length: 1000 }, () => paragraph('Dense text. '.repeat(500))));
    const native = nativeRequest();
    const canceled = new Error('Canceled');
    book.context.checkpoint = () => native.built.length ? Promise.reject(canceled) : undefined;
    await expect(buildBatchedSegments({ ...book, original: native.original })).rejects.toBe(canceled);
    expect(native.sizes).toHaveLength(1);
    expect(native.sizes[0]).toBeLessThanOrEqual(8);
    expect(book.internal._readAloudManager.setSegments).not.toHaveBeenCalled();
  });

  it('can cancel during a long run of excluded blocks before reaching any reader work', async () => {
    const blocks = Array.from({ length: 4000 }, () => ({ flowClass: 'excluded' }));
    const book = input(blocks);
    const native = nativeRequest();
    let alive = true;
    book.context.alive = () => alive;
    book.context.checkpoint = async () => { alive = false; };
    expect(await buildBatchedSegments({ ...book, original: native.original })).toBeNull();
    expect(native.sizes).toHaveLength(0);
  });

  it('discards an in-flight result if the reader closes during the native await', async () => {
    const book = input([paragraph('Read me.')]);
    const native = nativeRequest();
    let alive = true;
    book.context.alive = () => alive;
    const original = async function (this: any) {
      await Reflect.apply(native.original, this, []);
      alive = false;
    };
    expect(await buildBatchedSegments({ ...book, original })).toBeNull();
  });

  it('uses the resolved document language even for an empty native result and leaves the live start alone', async () => {
    const book = input([paragraph(' ')]);
    const empty = new Reading();
    const original = async function (this: any) {
      const manager = this._readAloudManager;
      const sdt = await this._loadSDT();
      expect(sdt.structure.content[0].content[0]).toBe(book.sdt.structure.content[0].content[0]);
      expect(manager).toMatchObject({ active: true, lang: 'pt', segmentGranularity: 'paragraph' });
      this._readAloudSegments = empty;
      manager.clearSegments();
    };
    expect(await buildBatchedSegments({ ...book, lang: 'pt', granularity: 'paragraph', original })).toBe(empty);
    expect(book.internal._readAloudManager.clearSegments).not.toHaveBeenCalled();
  });

  it('bounds a single EPUB chapter and preserves absolute paths, identities and the native registry', async () => {
    const leaves = Array.from({ length: 2000 }, (_, i) => paragraph(`Paragraph ${i}.`));
    const book = input([{ flowClass: 'excluded', content: [paragraph('Header')] }, { content: [{ content: leaves }] }]);
    const native = nativeRequest();
    const collection = await buildBatchedSegments({ ...book, original: native.original });
    expect.assert(collection);
    expect(collection).toBeInstanceOf(Reading);
    expect(Math.max(...native.sizes)).toBeLessThan(256);
    expect(native.sizes.reduce((total, n) => total + n, 0)).toBe(2000);
    expect(collection.segments).toHaveLength(2000);
    expect(collection.segments.every((s: any, i: number) => s === native.built[i])).toBe(true);
    const last = collection.segments.at(-1);
    expect(last).toMatchObject({
      text: 'Paragraph 1999.', anchor: 'paragraphStart', granularity: 'sentence',
      position: { start: [1, 0, 1999, 0, 0], end: [1, 0, 1999, 0, 15] },
    });
    const [span] = collection.getWordTextSpans(last, 0, 2);
    expect(span.blockRef).toEqual([1, 0, 1999]);
    expect(span.ref).toEqual([1, 0, 1999, 0]);
    expect(span.block).toBe(leaves[1999]);
    expect(span.node).toBe(leaves[1999].content[0]);
    const { chain } = collection._sources.get(last);
    expect(collection.addSegment(chain, 0, 9, 'sentence')).toBe(true);
    expect(collection.segments.at(-1).position.end).toEqual([1, 0, 1999, 0, 9]);
    expect(book.internal._captureReadAloudStart).not.toHaveBeenCalled();
    expect(book.internal._materializeSourcePositions).not.toHaveBeenCalled();
    expect(book.internal._readAloudManager.setSegments).not.toHaveBeenCalled();
  });

  it('can yield within a chapter packed into one plain text node without adding paragraph starts', async () => {
    const text = 'Today is bright. '.repeat(4000);
    const block = paragraph(text);
    const book = input([{ content: [block, { content: [] }] }]);
    const windows: number[] = [];
    let turns = 0;
    book.context.checkpoint = async () => { turns++; };
    const original = async function (this: any) {
      const local = (await this._loadSDT()).structure.content[0];
      const result = this._readAloudSegments = new Reading();
      if (!local.content.length) return;
      const node = local.content[0];
      const sample = node.text;
      windows.push(sample.length);
      const chain = { text: sample, mappings: [{
        block: local, node, blockRef: [0], ref: [0, 0], absStart: 0, start: 0, end: sample.length, absEnd: sample.length,
      }] };
      for (const part of sample.matchAll(/[^.]+(?:\. |\.?$)/g)) {
        result.addSegment(chain, part.index, part.index + part[0].length, 'sentence');
        if (part.index) result.segments.at(-1).anchor = null;
      }
    };
    const collection = await buildBatchedSegments({ ...book, original });
    expect.assert(collection);
    expect(Math.max(...windows)).toBeLessThan(5000);
    expect(turns).toBeGreaterThan(2);
    expect(collection.segments).toHaveLength(4000);
    const first = collection.segments[0], last = collection.segments.at(-1);
    expect(collection.segments.filter(s => s.anchor)).toEqual([first]);
    expect(last.position.end).toEqual([0, 0, 0, text.length]);
    const source = collection._sources.get(last);
    expect(source.chain).toBe(collection._sources.get(first).chain);
    expect(source.rawStart).toBe(text.length - 17);
    expect(source.rawEnd).toBe(text.length);
    expect(source.chain.text).toBe(text);
    const span = collection.getParagraphTextSpans(last)[0];
    expect(span.end).toBe(text.length);
    expect(span.node).toBe(block.content[0]);
  });

  it('maps both sides of an elided marker and every sentence sharing their paragraph exactly once', async () => {
    const block = paragraph('A[1]B.');
    const book = input([{ content: [block], flowClass: 'body' }]);
    const original = async function (this: any) {
      const sdt = await this._loadSDT();
      const source = sdt.structure.content[0];
      // Zotero makes two mappings with shared path arrays when compacting a node.
      const first = { block: source, node: source.content[0], blockRef: [0], ref: [0, 0], absStart: 0, start: 0 };
      const chain = { text: 'AB.', mappings: [first, { ...first, absStart: 1, start: 4 }] };
      const result = this._readAloudSegments = new Reading();
      result.addSegment(chain, 0, 1, 'sentence');
      result.addSegment(chain, 1, 3, 'sentence');
      result.segments[1].anchor = null;
    };
    const collection = await buildBatchedSegments({ ...book, original });
    expect.assert(collection);
    const [a, b] = collection.segments;
    expect(collection._sources.get(b).chain).toBe(collection._sources.get(a).chain);
    expect(b.anchor).toBeNull();
    expect(collection.getSegmentTextSpans(b)).toMatchObject([
      { blockRef: [0, 0], ref: [0, 0, 0], start: 0 },
      { blockRef: [0, 0], ref: [0, 0, 0], start: 4 },
    ]);
  });

  it('keeps a PDF paragraph together across columns, a header and unrelated intervening blocks', async () => {
    const start = Object.freeze({ content: [{ text: 'T' }, { text: 'he ' }], nextPart: [501] });
    const middle = Object.freeze({
      previousPart: [0], nextPart: [502], content: [{ text: 'book' }, { text: '7', style: { sup: true }, refs: [[1]] }],
    });
    const end = Object.freeze({ ...paragraph(' ends.'), previousPart: [501] });
    const content = [start, { ...paragraph('Header'), flowClass: 'excluded' },
      ...Array.from({ length: 499 }, () => paragraph('Side note.')), middle, end];
    const native = nativeRequest();
    const collection = await buildBatchedSegments({ ...input(content), original: native.original });
    expect.assert(collection);
    expect(collection.segments).toHaveLength(500);
    const [first, second] = collection.segments;
    expect(first.text).toBe('The book ends.');
    expect(first.position).toEqual({ start: [0, 0, 0], end: [502, 0, 6] });
    const spans = collection.getParagraphTextSpans(first);
    expect(spans.map((s: any) => s.ref)).toEqual([[0, 0], [0, 1], [501, 0], [502, 0]]);
    expect(spans[1].block).toBe(start);
    expect(spans[2].node).toBe(middle.content[0]);
    expect(spans[3].block).toBe(end);
    expect(second.position.start).toEqual([2, 0, 0]);
    expect(start.nextPart).toEqual([501]);
  });
});
