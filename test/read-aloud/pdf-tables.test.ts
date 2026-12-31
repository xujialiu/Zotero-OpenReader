import { describe, expect, it, vi } from 'vitest';
import { EngineSession } from '../../src/core/engine/session';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { createSelectionStart } from '../../src/read-aloud/selection-start';
import { FakeAudio, FakeFetch, VirtualClock, voice } from '../core/engine/harness';

interface Block {
  type: string;
  flowClass?: string;
  anchor?: { pageRects: number[][] };
  content?: { text: string; refs?: number[][]; anchor?: { textMap: string } }[];
  backRefs?: number[][];
}
interface Item {
  text: string; index: number; anchor: string;
  spans: { block?: Block; blockRef?: number[] }[];
  position?: { start: number[]; end: number[] };
}

function legacySegments(): Item[] {
  const entries = [
    ['See Table 2.', 'paragraph'],
    ['Table 2. Results.', 'caption'],
    ['Model Accuracy ' + '0.95 '.repeat(150), 'table'],
    ['Second page', 'table', 'table'],
    ['Higher is better.', 'paragraph'],
    ['x² = 4', 'math'],
    ['Mixed prose and cells.', 'table', 'paragraph'],
    ['Unknown.'],
    ['Unresolved.', 'table', undefined],
    ['Last table', 'table'],
  ];
  return entries.map(([text, ...types], index) => ({
    text: text!, index, anchor: 'paragraphStart',
    spans: types.map(type => ({ block: type ? { type, flowClass: 'auxiliary' } : undefined })),
  }));
}

function setup(enabled = true, type = 'pdf', original = legacySegments(), content?: Block[], figures = false) {
  const list = original.slice();
  const getSegmentTextSpans = vi.fn((s: Item) => Object.assign(s.spans, { every: () => false }));
  const sources = { get: vi.fn() };
  class Manager {
    active = true;
    segmentGranularity = 'sentence';
    segments: Item[] | null = null;
    start = -1;
    end: number | null = null;
    setSegments(items: Item[], start: number, end: number | null) {
      this.segments = items;
      this.start = start;
      this.end = end;
    }
  }
  class Reader {
    _type = type;
    _readAloudManager = new Manager();
    _readAloudSegments = { segments: list, getSegmentTextSpans, _sources: sources, addSegment: vi.fn() };
    _sdt = { structure: { content, catalog: { pages: [0, 1].map(() => ({ viewRect: [0, 0, 612, 792] })) } },
      mapper: { sourceToSDTPosition: (target: Item) => target.position } };
    _activePrimaryView = { getVisibleBlockIndex: () => 2 };
    _requestReadAloudSegments() {}
    _materializeSourcePositions(_items: Item[]) {}
    _findReadAloudStartIndex(items: Item[], target: Item) {
      if (!target?.position) return items.indexOf(target);
      const [block, offset] = target.position.start;
      return items.findIndex(({ position: p }) => p!.end[0] > block || (p!.end[0] === block && p!.end[1] >= offset));
    }
    _findFirstVisibleSegmentIndex(items: Item[]) { return items.findIndex(s => s.position!.end[0] >= 2); }
    toggleReadAloudPopup(open: boolean) { this._readAloudManager.active = open; }
  }
  const ir = new Reader();
  const patch = createSegmentPreparation({ skipPdfTables: () => enabled, skipPdfFigures: () => figures, error: e => { throw e; } });
  const reader = { _internalReader: ir };
  createSelectionStart({ error: e => { throw e; } }).attach(reader);
  patch.attach(reader);
  const manager = ir._readAloudManager;
  const locate = (index: number) => ir._findReadAloudStartIndex(list, original[index]);
  function start(index: number, end: number | null = null) {
    ir._materializeSourcePositions(list);
    manager.setSegments(list, locate(index), end);
  }
  return { original, list, manager, start, locate, getSegmentTextSpans, sources, inspect: () => patch.inspect(reader),
    visible() { ir._materializeSourcePositions(list); return ir._findFirstVisibleSegmentIndex(list); } };
}

describe('Skip PDF tables (#307)', () => {
  it('drops only whole tables before subdivision and maps starts and jumps onto the original retained objects', () => {
    const f = setup();
    f.start(2);
    expect(f.manager.segments?.map(s => s.index)).toEqual([0, 1, 4, 5, 6, 7, 8]);
    expect(f.manager.segments).toBe(f.list);
    expect(f.sources.get).not.toHaveBeenCalled();
    expect(f.list[f.manager.start]).toBe(f.original[4]);
    expect(f.locate(3)).toBe(2);
    expect(f.locate(5)).toBe(3);
    expect(f.inspect()).toMatchObject({ pdfTables: { skipped: 3 }, footnotes: null });
    expect(f.locate(9)).toBeNull();
    expect(f.manager.active).toBe(false);
  });

  it.each([[false, 'pdf'], [true, 'epub'], [true, 'snapshot']] as const)('leaves other readings unchanged (%s, %s)', (on, type) => {
    const f = setup(on, type);
    f.start(2);
    expect(f.list).toEqual(f.original);
    expect(f.manager.start).toBe(2);
    expect(f.getSegmentTextSpans).not.toHaveBeenCalled();
  });

  it('maps both ends of a bounded reading without reaching beyond it', () => {
    const f = setup();
    f.start(1, 5);
    expect([f.manager.start, f.manager.end]).toEqual([1, 3]);
    const tableOnly = setup();
    tableOnly.start(2, 4);
    expect(tableOnly.manager.active).toBe(false);
    expect(tableOnly.manager.segments).toBeNull();
  });

  it.each([['English', detached], ['Chinese', chinese]] as const)('prefetches and hands off without requesting %s table labels', async (_lang, fixture) => {
    const f = fromBlocks(fixture());
    f.start(0);
    const clock = new VirtualClock();
    const audio = new FakeAudio(clock);
    const provider = new FakeFetch();
    const session = new EngineSession({
      clock, audio, fetch: provider.fetch, emit() {},
      pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    });
    const first = voice('system::first'), next = voice('system::next');
    const segments = f.manager.segments!;
    session.bind({ voice: first, segments, backwardStopIndex: f.manager.start, forwardStopIndex: null });
    session.setPaused(false);
    await clock.advance(100);
    expect(provider.of(first.id).slice(0, 2)).toEqual([f.original[0].text, f.original[7].text]);
    session.prepareHandoff({
      target: next,
      notice() {},
      report: { pending: next.id, stage: 'preparing', prepared: [], last: null, wordDecision: null, audioReady: [] },
      commit() {
        session.bind({ voice: next, segments, backwardStopIndex: session.position, forwardStopIndex: null });
        session.setPaused(false);
      },
    });
    await clock.advance(10_000);
    expect(provider.of(next.id)).toContain(f.original[7].text);
    expect(audio.started[1].clip.name).toBe('system::next:' + f.original[7].text);
    for (const i of [1, 2, 3, 4, 5, 6, 10]) expect(provider.texts()).not.toContain(f.original[i].text);
  });

  it.each(['tail', 'whole document'])('ends instead of replaying text for a table-only %s', scope => {
    const f = setup();
    if (scope === 'whole document') f.list.splice(0, 9);
    f.start(9);
    expect(f.manager.active).toBe(false);
    expect(f.manager.segments).toBeNull();
  });
});

// Block order, roles, refs and page coordinates from the --detached-header PDF.
// The table text and per-glyph run are shortened for the negative controls.
function detached(header = 'Model Accuracy Latency Precision Recall'): Block[] {
  const block = (type: string, text: string, page: number, bottom: number, top: number): Block => ({
    type, flowClass: 'auxiliary', content: [{ text }],
    anchor: { pageRects: [[page, 74, bottom, type === 'table' ? 520 : 300, top]] },
  });
  const table = block('table', header + ' Method 1 95', 0, 341, 661);
  const run = [0, 0, 78, 643.5, 483.6, 653.5, ...Array(header.replaceAll(' ', '').length).fill(5)];
  table.content![0].anchor = { textMap: JSON.stringify([run, [0, 0, 78, 628.5, 480, 638.5, 5]]) };
  const continuation = block('caption', '', 1, 691.5, 701.5);
  continuation.content = [{ text: 'Table 2', refs: [[1]] }, { text: ' continued' }];
  return [
    block('paragraph', 'Table 2 shows the results.', 0, 717, 728),
    block('caption', 'Table 2: Accuracy by model.', 0, 673.5, 683.5),
    table, continuation, block('caption', header, 1, 664.5, 674.5),
    block('table', 'Method 1 95', 1, 565, 645),
    block('paragraph', 'Note: Latency is measured in milliseconds.', 1, 547.75, 556.75),
    block('paragraph', 'The next paragraph discusses the model.', 1, 523, 534),
    block('paragraph', '1 Supporting information.', 1, 473, 482),
    block('caption', 'The last comparison follows.', 1, 420, 431),
    block('table', 'Last table', 1, 247, 387),
  ];
}

function fromBlocks(content: Block[], tables = true, figures = false) {
  return setup(tables, 'pdf', content.map((block, index) => ({
    text: block.content!.map(n => n.text).join(''), index, anchor: 'paragraphStart',
    spans: [{ block, blockRef: [index] }],
  })), content, figures);
}

describe('PDF table inside a continuing sentence (#417)', () => {
  function crossing(variant = 'normal', enabled = true, figures = false) {
    const blocks = detached().slice(0, 4);
    blocks[3] = { type: 'paragraph', content: [{ text: 'continued. Discussion.' }] };
    const original: Item[] = blocks.map((block, index) => ({
      text: block.content![0].text, index, anchor: 'paragraphStart', spans: [{ block, blockRef: [index] }],
      position: { start: [index, 1], end: [index, 20] },
    }));
    // The first Segment ends on the next page, after both the title and table.
    original[0].position!.end = [3, 10];
    original[0].spans.push({ block: blocks[3], blockRef: [3] });
    original[3].position!.start = [3, 11];
    if (variant === 'tail') original.pop();
    if (variant === 'mixed') original[0].spans.push({ block: blocks[2], blockRef: [2] });
    if (variant === 'unmapped') original[0].spans.push({ block: blocks[2] });
    if (variant === 'stale') original[2].spans[0].blockRef = [0];
    if (variant === 'ambiguous') original.push({ ...original[2], text: 'More rows' });
    return setup(enabled, 'pdf', original, blocks, figures);
  }

  it.each([false, true])('maps selection, visible start and Jump past a title and rows with figures %s', figures => {
    const f = crossing('normal', true, figures);
    expect(crossing('normal', true, figures).visible()).toBe(2);
    f.start(1);
    expect(f.list).toEqual([f.original[0], f.original[3]]);
    expect(f.list[f.manager.start]).toBe(f.original[3]);
    expect(f.locate(2)).toBe(1);
    expect(f.locate(0)).toBe(0);
  });

  it('ends when no readable Segment follows the selected table or Jump', () => {
    const selected = crossing('tail');
    selected.start(2);
    expect(selected.manager.active).toBe(false);
    const jumped = crossing('tail');
    jumped.start(0);
    expect(jumped.locate(1)).toBeNull();
    expect(jumped.manager.active).toBe(false);
  });

  it.each(['off', 'mixed', 'unmapped', 'stale', 'ambiguous'])('preserves native lookup for %s evidence', variant => {
    const f = crossing(variant, variant !== 'off');
    expect(crossing(variant, variant !== 'off').visible()).toBe(0);
    f.start(2);
    expect(f.manager.start).toBe(0);
    expect(f.locate(2)).toBe(0);
  });
});

describe('PDF table labels (#409)', () => {
  it.each(['Tbl. 2', 'Table 2'])('keeps a linked %s sentence beside an image at start and Jump (#679)', label => {
    const blocks = detached();
    blocks.splice(3, 4,
      { type: 'caption', flowClass: 'auxiliary', anchor: { pageRects: [[1, 74, 704, 300, 714]] },
        content: [{ text: 'Figure 3. Response.' }] },
      { type: 'image', flowClass: 'auxiliary', anchor: { pageRects: [[1, 74, 575, 300, 695]] },
        content: [{ text: 'Chart' }] },
      { type: 'caption', flowClass: 'auxiliary', anchor: { pageRects: [[1, 74, 555, 300, 565]] },
        content: [{ text: label, refs: [[1]] }, { text: ' compares both groups.' }] });
    blocks[1].backRefs = [[5, 0]];
    for (const tables of [false, true]) for (const figures of [false, true]) {
      const f = fromBlocks(blocks, tables, figures);
      f.start(5);
      expect(f.list[f.manager.start]).toBe(f.original[5]);
      expect(f.list[f.locate(5)]).toBe(f.original[5]);
      expect(f.list[f.locate(3)]).toBe(f.original[figures ? 5 : 3]);
      for (const i of [1, 2]) expect(f.list.includes(f.original[i])).toBe(!tables);
      for (const i of [3, 4]) expect(f.list.includes(f.original[i])).toBe(!figures);
    }
  });

  it.each(['Tbl. 2 continued', '表２（续）', 'Table 2 continued'])(
    'keeps “%s” with the table when a Figure immediately precedes it', text => {
      const blocks = detached().slice(0, 8);
      blocks[3].content = [{ text, refs: [[1]] }];
      blocks.splice(3, 0, { type: 'image', flowClass: 'auxiliary', content: [{ text: 'Chart' }],
        anchor: { pageRects: [[1, 74, 710, 300, 780]] } });
      for (const tables of [false, true]) for (const figures of [false, true]) {
        const f = fromBlocks(blocks, tables, figures);
        f.start(4);
        const ids = f.list.map(s => s.index);
        expect(ids.includes(3)).toBe(!figures);
        for (const id of [1, 2, 4, 5, 6, 7]) expect(ids.includes(id)).toBe(!tables);
        expect(f.list[f.manager.start]).toBe(f.original[tables ? 8 : 4]);
        expect(f.list[f.locate(4)]).toBe(f.original[tables ? 8 : 4]);
      }
    });

  it.each([
    { lang: 'en', refs: [[], [[1]]], omit: true },
    { lang: 'en', refs: [[[1]], [[1]]], omit: true },
    { lang: 'en', refs: [[], []], omit: false },
    { lang: 'en', refs: [[[1]], [[0]]], omit: false },
    { lang: 'zh', refs: [[], []], omit: true },
    { lang: 'zh', refs: [[], [[0]]], omit: false },
    { lang: 'zh', refs: [[], [[1, 0]]], omit: false },
    { lang: 'zh', refs: [[[1]], [[0]]], omit: false },
    { lang: 'zh', refs: [[], [[1], [1]]], omit: true },
  ])('checks every source link on a split $lang continuation with $refs (#419)', ({ lang, refs, omit }) => {
    const blocks = lang === 'zh' ? chinese() : detached();
    const text = lang === 'zh' ? ['表 ', '2', '（续）'] : ['Table ', '2', ' continued'];
    blocks[3].content = text.map((part, i) => ({ text: part, refs: refs[i] }));
    const f = fromBlocks(blocks);
    f.start(3);
    expect(f.list.includes(f.original[3])).toBe(!omit);
    expect(f.list.includes(f.original[4])).toBe(!omit);
    expect(f.list[f.manager.start]).toBe(f.original[omit ? 7 : 3]);
    expect(f.list[f.locate(4)]).toBe(f.original[omit ? 7 : 4]);
    expect(f.list).not.toContain(f.original[5]);
  });

  it('maps every omitted start and Jump through the continuation and note', () => {
    for (let at = 0; at < 10; at++) {
      const f = fromBlocks(detached());
      f.start(at);
      expect(f.list.map(s => s.index)).toEqual([0, 7, 8, 9]);
      const next = f.list.findIndex(s => s.index >= at);
      expect(f.manager.start).toBe(next);
      expect(f.locate(at)).toBe(next);
      expect(f.inspect()?.pdfTables?.skipped).toBe(7);
    }
    const bounded = fromBlocks(detached());
    bounded.start(1, 7);
    expect(bounded.manager.active).toBe(false);
  });

  it.each([
    [1, 'caption', 'Figure 2: Accuracy by model.'],
    [1, 'paragraph', 'Table 2 shows the results.'],
    [1, 'caption', 'Table 2 shows the results.'],
    [4, 'caption', 'Model accuracy improved.'],
    [6, 'paragraph', 'Latency is measured in milliseconds.'],
    [6, 'paragraph', 'Note: Enrollment begins tomorrow.'],
    [6, 'note', 'Note: Latency is measured in milliseconds.'],
  ] as const)('retains ambiguous or unrelated %s %s %s', (i, type, text) => {
    const blocks = detached();
    Object.assign(blocks[i], { type, content: [{ text }] });
    const f = fromBlocks(blocks);
    f.start(0);
    expect(f.list).toContain(f.original[i]);
  });

  it('accepts a labeled table note and a source-linked repeated heading in a paragraph', () => {
    const blocks = detached();
    blocks[4].type = 'paragraph';
    blocks[6].content = [{ text: 'Table note: Only complete responses were included.' }];
    const f = fromBlocks(blocks);
    f.start(0);
    expect(f.list.map(s => s.index)).toEqual([0, 7, 8, 9]);
  });

  it('keeps an unconfirmed repetition and a note sharing its block with another sentence', () => {
    const blocks = detached();
    blocks[3].content![0].refs = [[0]];
    blocks[6].content![0].text += ' The discussion resumes.';
    const f = fromBlocks(blocks);
    f.original[6].text = 'The discussion resumes.';
    f.start(0);
    for (const i of [4, 6]) expect(f.list).toContain(f.original[i]);
  });

  it('retains a table span with a stale path in an available structure', () => {
    const f = fromBlocks(detached());
    f.original[5].spans[0].blockRef = [0];
    f.start(0);
    expect(f.list).toContain(f.original[5]);
  });

  it('keeps a distant note, a footnote destination, mixed spans and stale label paths', () => {
    for (const change of ['page', 'distance', 'column', 'footnote', 'mixed', 'stale']) {
      const blocks = detached();
      const f = fromBlocks(blocks);
      const note = blocks[6], rect = note.anchor!.pageRects[0];
      if (change === 'page') rect[0] = 2;
      if (change === 'distance') { rect[2] -= 100; rect[4] -= 100; }
      if (change === 'column') { rect[1] += 520; rect[3] += 520; }
      if (change === 'footnote') note.backRefs = [[0, 1]];
      if (change === 'mixed') f.original[6].spans.push({ block: blocks[7], blockRef: [7] });
      if (change === 'stale') f.original[6].spans[0].blockRef = [7];
      f.start(0);
      expect(f.list, change).toContain(f.original[6]);
    }
  });
});

function chinese() {
  const header = '模型 准确率 延迟 精度 召回率';
  const blocks = detached(header);
  const first = blocks[2].content![0];
  const [heading, row] = JSON.parse(first.anchor!.textMap);
  // The native worker splits the Chinese header and Latin rows by font.
  blocks[2].content = [
    { text: header, anchor: { textMap: JSON.stringify([heading]) } },
    { text: ' ' },
    { text: 'Method 1 95', anchor: { textMap: JSON.stringify([row]) } },
  ];
  blocks[0].content = [{ text: '表2显示各模型在三次试验中均表现稳定。' }];
  blocks[1].content = [{ text: '表 2. 各模型准确率' }];
  // The native worker supplies no table reference on the Chinese caption.
  blocks[3].content = [{ text: '表 2（续）' }];
  blocks[6].content = [{ text: '注：延迟以毫秒计。' }];
  return blocks;
}

describe('Chinese PDF table labels (#409)', () => {
  it.each(['续表 2', '表２（续）', '續表２', '表2（續表）'])('skips %s, its exact repeated heading and the field note', text => {
    const blocks = chinese();
    blocks[3].content = [{ text }];
    const f = fromBlocks(blocks);
    f.start(1);
    expect(f.list.map(s => s.index)).toEqual([0, 7, 8, 9]);
    expect(f.list[f.manager.start]).toBe(f.original[7]);
  });
  it.each(['表注：仅纳入完整结果。', '表註: 僅列完整結果。'])('accepts an explicit table note %s', text => {
    const blocks = chinese();
    blocks[6].content = [{ text }];
    const f = fromBlocks(blocks);
    f.start(0);
    expect(f.list).not.toContain(f.original[6]);
  });
  it.each([
    [1, '表2显示两组的差异。'], [1, '表2.5显示两组的差异。'], [1, '图2：各模型准确率'],
    [1, '续表2列出了下一组结果。'], [6, '注：招募按月进行。'],
    [6, '注：生存期以月计。'], [6, '延迟以毫秒计。'],
    [6, '注：延迟以外还应改进设计。'],
  ] as const)('keeps adjacent prose or an unrelated label %s %s', (at, text) => {
    const blocks = chinese();
    blocks[at].content = [{ text }];
    const f = fromBlocks(blocks);
    f.start(0);
    expect(f.list).toContain(f.original[at]);
  });
  it('passes a detached header on a third page of the same numbered table', () => {
    const blocks = chinese();
    const third = structuredClone(blocks.slice(3, 6));
    for (const block of third) block.anchor!.pageRects[0][0] = 2;
    blocks.splice(6, 0, ...third);
    const f = fromBlocks(blocks);
    f.start(0);
    expect(f.list).not.toContain(f.original[7]);
  });
  it.each(['different table', 'different headings', 'wrong page', 'stale reference'])('keeps an unproven detached heading with %s', mismatch => {
    const blocks = chinese();
    if (mismatch === 'different table') blocks[3].content = [{ text: '表3（续）' }];
    if (mismatch === 'different headings') blocks[4].content = [{ text: '准确率 延迟' }];
    if (mismatch === 'wrong page') blocks[2].anchor!.pageRects[0][0] = 1;
    if (mismatch === 'stale reference') blocks[3].content![0].refs = [[0]];
    const f = fromBlocks(blocks);
    f.start(0);
    expect(f.list).toContain(f.original[4]);
  });
});
