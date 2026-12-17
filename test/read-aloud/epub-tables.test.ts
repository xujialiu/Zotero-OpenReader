import { describe, expect, it, vi } from 'vitest';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';

function setup({ tables = true, notes = false, type = 'epub' } = {}) {
  const paragraph = { type: 'paragraph' };
  const cell = { type: 'tablecell', content: [paragraph] };
  const table = { type: 'table', content: [{ type: 'tablerow', content: [{ ...cell, header: true }, cell] }] };
  const content = [paragraph, table, { type: 'note', content: [paragraph] }, paragraph,
    { type: 'blockquote', content: [table] }];
  const header = [1, 0, 0, 0], value = [1, 0, 1, 0];
  function item(text: string, ...refs: number[][]) {
    return { text, anchor: 'paragraphStart', spans: refs.map(blockRef => ({ block: paragraph, blockRef })) };
  }
  const original = [
    item('See Table 1.', [0]),
    item('City', header),
    item('Paris '.repeat(90).trim(), value),
    item('Row total', header, value),
    item('Footnote.', [2, 0]),
    item('After the table.', [3]),
    item('Mixed.', value, [3]),
    item('Unknown.'),
    item('Unresolved.', value, [1, 0, 8, 0]),
    item('Last cell.', [4, 0, 0, 1, 0]),
  ];
  type Item = typeof original[number];
  const list = original.slice();
  const getSegmentTextSpans = vi.fn((s: Item) => Object.assign(s.spans, { every: () => false }));
  const get = vi.fn((s: Item) => {
    const mappings = s.spans.map(span => ({ ...span, node: { text: s.text }, start: 0, end: s.text.length,
      absStart: 0, absEnd: s.text.length }));
    return { chain: { text: s.text, mappings }, rawStart: 0, rawEnd: s.text.length };
  });
  class Manager {
    active = true;
    segmentGranularity = 'sentence';
    segments: Item[] | null = null;
    start = -1;
    setSegments(items: Item[], start: number) { this.segments = items; this.start = start; }
  }
  class Reader {
    _type = type;
    _readAloudManager = new Manager();
    _readAloudSegments = { segments: list, getSegmentTextSpans, _sources: { get }, addSegment: vi.fn() };
    _sdt = { structure: { content }, mapper: {} };
    _requestReadAloudSegments() {}
    _materializeSourcePositions(_items: Item[]) {}
    _findReadAloudStartIndex(items: Item[], target: Item) { return items.indexOf(target); }
    toggleReadAloudPopup(open: boolean) { this._readAloudManager.active = open; }
  }
  const ir = new Reader();
  const reader = { _internalReader: ir };
  const patch = createSegmentPreparation({
    skipEpubTables: () => tables, epubChoices: () => ({ markers: false, notes }), error: e => { throw e; },
  });
  patch.attach(reader);
  const manager = ir._readAloudManager;
  const locate = (index: number) => ir._findReadAloudStartIndex(list, original[index]);
  function start() {
    ir._materializeSourcePositions(list);
    manager.setSegments(list, locate(1));
  }
  return { original, list, manager, start, locate, get, getSegmentTextSpans, inspect: () => patch.inspect(reader) };
}

describe('Skip EPUB tables (#308)', () => {
  it('omits only fully resolved table text before subdivision and preserves the following source', () => {
    const f = setup();
    f.start();
    expect(f.manager.segments).toEqual([0, 4, 5, 6, 7, 8].map(i => f.original[i]));
    expect(f.get).not.toHaveBeenCalled();
    expect(f.list[f.manager.start]).toBe(f.original[4]);
    expect(f.locate(2)).toBe(1);
    expect(f.inspect()).toMatchObject({ epubTables: { skipped: 4 }, footnotes: null, pdfTables: null });
    expect(f.locate(9)).toBeNull();
    expect(f.manager.active).toBe(false);
  });

  it('passes a table and a consecutive footnote in one step and counts them separately', () => {
    const f = setup({ notes: true });
    f.start();
    expect(f.list[f.manager.start]).toBe(f.original[5]);
    expect(f.locate(3)).toBe(1);
    expect(f.locate(4)).toBe(1);
    expect(f.get).not.toHaveBeenCalledWith(f.original[2]);
    expect(f.inspect()).toMatchObject({ epubTables: { skipped: 4 }, footnotes: { skipped: 1, marked: 0 } });
  });

  it('keeps a cell when its source path resolves to a different block', () => {
    const f = setup();
    f.original[1].spans[0].block = { type: 'paragraph' };
    f.start();
    expect(f.list[f.manager.start]).toBe(f.original[1]);
    expect(f.inspect()?.epubTables?.skipped).toBe(3);
  });

  it.each([{ tables: false }, { type: 'pdf' }, { type: 'snapshot' }])('leaves unrelated readings alone %j', options => {
    const f = setup(options);
    f.start();
    expect(f.list).toEqual(f.original);
    expect(f.manager.start).toBe(1);
    expect(f.getSegmentTextSpans).not.toHaveBeenCalled();
  });

  it('ends an all-table reading without publishing an empty list', () => {
    const f = setup();
    f.list.splice(4);
    f.list.shift();
    f.start();
    expect(f.manager.active).toBe(false);
    expect(f.manager.segments).toBeNull();
  });
});
