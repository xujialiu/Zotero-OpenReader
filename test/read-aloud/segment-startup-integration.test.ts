import { describe, expect, it, vi } from 'vitest';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { createLazySourcePositions } from '../../src/read-aloud/lazy-source-positions';
import { buildBatchedSegments } from '../../src/read-aloud/batched-segmentation';

// A stand-in only for Zotero's private Segmentation entry point. The real
// batching, lazy position, source lookup and filter implementations run.
class Collection {
  segments: any[] = [];
  _sources = new WeakMap<object, any>();
  addSegment(chain: any, start: number, end: number, granularity: string) {
    const { ref } = chain.mappings[0];
    const segment = { text: chain.text.slice(start, end), granularity, anchor: 'paragraphStart',
      position: { start: [...ref, start], end: [...ref, end] } };
    this._sources.set(segment, { chain, rawStart: start, rawEnd: end });
    this.segments.push(segment);
    return true;
  }
  getSegmentTextSpans(segment: any) { return this._sources.get(segment).chain.mappings; }
  getParagraphTextSpans(segment: any) { return this.getSegmentTextSpans(segment); }
  getWordTextSpans(segment: any) { return this.getSegmentTextSpans(segment); }
}

describe('Reading startup with Segmentation and lazy source positions', () => {
  it.each(['pdf', 'epub'])('publishes one %s list after long sentence division and table omission', async type => {
    const content = Array.from({ length: 320 }, (_, i) => ({
      type: i === 100 ? 'table' : 'paragraph',
      content: [{ text: i === 3 ? 'a'.repeat(720) : 'Ordinary text.' }],
      anchor: { pageRects: [[i, 1, 2, 3, 4]], selectorMap: '/6/2!/4/' + (i + 1) * 2 },
    }));
    const geometry: number[] = [];
    const mapper = {
      textNodeSpansToSourcePosition(spans: any) {
        const pageIndex = spans[0].blockRef[0];
        geometry.push(pageIndex);
        return { pageIndex, rects: [[1, 2, 3, 4]] };
      },
    };
    const batches: number[] = [], starts: number[] = [];
    class Manager {
      active = true;
      lang = 'en';
      segments: any;
      segmentGranularity = 'sentence';
      setSegments(list: any[], start: number) { this.segments = list; starts.push(start); }
      clearSegments() { this.segments = null; }
      deactivate() { this.active = false; this.clearSegments(); }
    }
    class Reader {
      _type = type;
      _sdt = { structure: { content }, mapper };
      _readAloudManager = new Manager();
      _readAloudSegments!: Collection;
      async _loadSDT() { return this._sdt; }
      _captureReadAloudStart() { return { index: 100 }; }
      _findReadAloudStartIndex(list: any[], target: { index: number }) {
        return list.findIndex(segment => segment.position.start[0] === target.index);
      }
      _findFirstVisibleSegmentIndex() { return 1; }
      _materializeSourcePositions() { throw Error('Unexpected full-book materialization'); }
      async _requestReadAloudSegments() {
        const { structure } = await this._loadSDT();
        batches.push(structure.content.length);
        const collection = this._readAloudSegments = new Collection();
        for (let i = 0; i < structure.content.length; i++) {
          const block = structure.content[i], node = block.content[0];
          const chain = { text: node.text, mappings: [{ block, node, blockRef: [i], ref: [i, 0],
            start: 0, end: node.text.length, absStart: 0, absEnd: node.text.length }] };
          collection.addSegment(chain, 0, node.text.length, this._readAloudManager.segmentGranularity);
        }
        this._materializeSourcePositions();
        this._readAloudManager.setSegments(collection.segments, this._findFirstVisibleSegmentIndex());
      }
    }
    const ir = new Reader();
    const manager = ir._readAloudManager;
    const reader = { _internalReader: ir, _iframeWindow: { Promise } };
    const lazy = createLazySourcePositions();
    const index = vi.spyOn(lazy, 'index');
    const error = vi.fn();
    const patch = createSegmentPreparation({
      buildBatchedSegments, lazy, error,
      readerPromise: (_reader, executor) => new Promise((resolve, reject) => executor(resolve, reject)),
      clone: value => structuredClone(value),
      skipPdfTables: () => true, skipEpubTables: () => true, skipPdfFigures: () => true,
      skipEpubFigures: () => true, epubChoices: () => ({ notes: true, markers: true, citations: true }),
    });
    patch.attach(reader);
    await ir._requestReadAloudSegments();
    expect(error).not.toHaveBeenCalled();
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.reduce((a, b) => a + b)).toBe(320);
    expect(starts).toEqual([102]);
    expect(index.mock.calls.map(([list]) => list.length)).toEqual([322, 321]);
    expect(ir._readAloudSegments.segments).toBe(manager.segments);
    expect(manager.segments[102].position.start).toEqual([101, 0, 0]);
    expect(ir._findReadAloudStartIndex(manager.segments, { index: 280 })).toBe(281);
    expect(ir._readAloudSegments.getWordTextSpans(manager.segments[281])[0].block).toBe(content[280]);
    expect([...new Set(geometry)]).toEqual([3, 101]);
    expect(patch.inspect(reader)).toMatchObject({ path: 'batched', positions: 'lazy', segments: 321 });
    manager.deactivate();
    manager.active = true;
    await ir._requestReadAloudSegments();
    expect(starts).toEqual([102, 102]);
    expect(index).toHaveBeenCalledTimes(2);
    expect(patch.inspect(reader)).toMatchObject({ path: 'cache', reused: 1 });
    manager.deactivate();
    patch.dispose();
  });
});
