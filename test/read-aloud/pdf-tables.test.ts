import { describe, expect, it, vi } from 'vitest';
import { EngineSession } from '../../src/core/engine/session';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { FakeAudio, FakeFetch, VirtualClock, voice } from '../core/engine/harness';

function setup(enabled = true, type = 'pdf') {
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
  const original = entries.map(([text, ...types], index) => ({
    text: text!, index, anchor: 'paragraphStart',
    spans: types.map(type => ({ block: type ? { type, flowClass: 'auxiliary' } : undefined })),
  }));
  type Item = typeof original[number];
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
    _sdt = { structure: {}, mapper: {} };
    _requestReadAloudSegments() {}
    _materializeSourcePositions(_items: Item[]) {}
    _findReadAloudStartIndex(items: Item[], target: Item) { return items.indexOf(target); }
    toggleReadAloudPopup(open: boolean) { this._readAloudManager.active = open; }
  }
  const ir = new Reader();
  const patch = createSegmentPreparation({ skipPdfTables: () => enabled, error: e => { throw e; } });
  const reader = { _internalReader: ir };
  patch.attach(reader);
  const manager = ir._readAloudManager;
  const locate = (index: number) => ir._findReadAloudStartIndex(list, original[index]);
  function start(index: number, end: number | null = null) {
    ir._materializeSourcePositions(list);
    manager.setSegments(list, locate(index), end);
  }
  return { original, list, manager, start, locate, getSegmentTextSpans, sources, inspect: () => patch.inspect(reader) };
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

  it('prefetches and hands off directly from the caption to the note without requesting table text', async () => {
    const f = setup();
    f.start(1);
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
    expect(provider.of(first.id).slice(0, 2)).toEqual(['Table 2. Results.', 'Higher is better.']);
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
    expect(provider.of(next.id)).toContain('Higher is better.');
    expect(audio.started[1].clip.name).toBe('system::next:Higher is better.');
    for (const i of [2, 3, 9]) expect(provider.texts()).not.toContain(f.original[i].text);
  });

  it.each(['tail', 'whole document'])('ends instead of replaying text for a table-only %s', scope => {
    const f = setup();
    if (scope === 'whole document') f.list.splice(0, 9);
    f.start(9);
    expect(f.manager.active).toBe(false);
    expect(f.manager.segments).toBeNull();
  });
});
