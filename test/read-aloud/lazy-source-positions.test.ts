import { describe, expect, it, vi } from 'vitest';
import type { PreparationContext } from '../../src/read-aloud/batched-segmentation';
import { createLazySourcePositions } from '../../src/read-aloud/lazy-source-positions';
import { createPdfFootnotes } from '../../src/read-aloud/pdf-footnotes';
import { createSelectionStart } from '../../src/read-aloud/selection-start';

// The PDF view indexes each new list before looking at the active Highlight.
// Use real segment identities in both the view and the mapper, including after
// filtering. The secondary pane can be created after the initial publication.
class PdfView {
  _readAloudState: any;
  _readAloudParagraphIndex: any[] = [];
  highlight: any;
  _buildReadAloudParagraphIndex(list: any[] | null) {
    this._readAloudParagraphIndex = [];
    let paragraph;
    for (const segment of list ?? []) {
      if (segment.anchor === 'paragraphStart') paragraph = segment;
      const pos = segment.sourcePosition;
      if (pos) this._readAloudParagraphIndex.push({ pageIndex: pos.pageIndex, rect: pos.rects[0], segment: paragraph });
    }
  }
  setReadAloudState(state: any) {
    const old = this._readAloudState;
    this._readAloudState = state;
    if (old?.segments !== state.segments) this._buildReadAloudParagraphIndex(state.segments);
    const segment = state.activeSegment;
    this.highlight = state.word ?? (state.paragraph ? segment.paragraphSourcePosition : segment.sourcePosition);
  }
  _updateReadAloudJumpButton({ pageIndex, x }: any) {
    return this._readAloudParagraphIndex.find(row => row.pageIndex === pageIndex && row.rect[0] === x)?.segment;
  }
}

function fixture(type = 'pdf', length = 200) {
  class Pane extends PdfView {
    _buildReadAloudParagraphIndex(s: any) { super._buildReadAloudParagraphIndex(s); }
    _updateReadAloudJumpButton(p: any) { return super._updateReadAloudJumpButton(p); }
  }
  const list: any[] = Array.from({ length }, (_, i) => ({
    text: '4', anchor: i % 2 ? null : 'paragraphStart',
    position: { start: [i, 0, 0], end: [i, 0, 1] },
  }));
  Object.assign(list, { find: () => undefined, some: () => false, map: () => [] });
  const content = Array.from(list, (_, i) => ({
    type: 'paragraph',
    anchor: { pageRects: [[i >> 1, 0, 0, 20, 10]], selectorMap: '/6/2!/4/' + 2 * (i + 1) },
  }));
  const pages = Array.from({ length: length / 2 }, (_, n) => ({ contentRange: [[n * 2], [n * 2 + 1]] }));
  const getSegmentTextSpans = vi.fn((segment: any) => [segment.position.start[0]]);
  const getParagraphTextSpans = vi.fn((segment: any) => [segment.position.start[0], true]);
  const collection = { segments: list, getSegmentTextSpans, getParagraphTextSpans, getWordTextSpans: (s: any) => [s.position.start[0]] };
  const positions: any[] = Array.from(list, (_, i) => ({
    pageIndex: i >> 1, rects: [[10 * (i % 2), 0, 10 * (i % 2) + 4, 10]],
  }));
  const mapper = {
    textNodeSpansToSourcePosition: vi.fn(([id, paragraph]) => paragraph ? { id } : positions[id]),
    sourceToSDTPosition: vi.fn(() => list[190].position),
  };
  const sdt = { mapper, structure: { content, catalog: { pages } } };
  class Reader {
    _type = type;
    _primaryView: any = new Pane();
    _secondaryView: any;
    _readAloudManager: any = {};
    _readAloudSegments: any;
    _sdt = sdt;
    _findReadAloudStartIndex(_list: any, _target: any): number | null { return null; }
  }
  const internal = new Reader();
  const exposed = vi.fn((fn: Function) => fn);
  const checkpoint = vi.fn<PreparationContext['checkpoint']>(() => undefined);
  const context: PreparationContext = { alive: () => true, checkpoint, waive: v => v, expose: exposed, clone: v => structuredClone(v) };
  const error = vi.fn();
  const lazy = createLazySourcePositions();
  const prepare = () => lazy.prepare({ internal, sdt, collection, context, error });
  const state = { popupOpen: true, segments: list, activeSegment: list[0] };
  return { lazy, prepare, internal, Pane, list, positions, collection, context, exposed, checkpoint, mapper, content, pages, state, error };
}

describe('source positions during preparation and navigation (#666)', () => {
  it('shares two getters, memoizes null and uses the original paragraph after compaction', async () => {
    const f = fixture();
    const { list, collection, mapper } = f;
    f.positions[191] = null;
    expect(await f.prepare()).toBe(true);
    expect(f.exposed.mock.calls.length).toBeLessThan(10);
    expect(f.checkpoint).toHaveBeenCalled();
    expect(collection.getSegmentTextSpans).not.toHaveBeenCalled();
    expect(mapper.textNodeSpansToSourcePosition).not.toHaveBeenCalled();
    const original = list.slice();
    list.splice(190, 1);
    list[190].anchor = 'paragraphStart';
    await f.lazy.index(list, f.context);
    await f.lazy.index(original, f.context);
    expect(list[190].sourcePosition).toBeNull();
    expect(list[190].sourcePosition).toBeNull();
    expect(list[190].paragraphSourcePosition).toBe(original[190].paragraphSourcePosition);
    expect(collection.getParagraphTextSpans).toHaveBeenCalledExactlyOnceWith(original[190]);
    expect(mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(2);
    const view = f.internal._primaryView;
    view.setReadAloudState({ ...f.state, segments: original });
    expect(view._updateReadAloudJumpButton({ pageIndex: 95, x: 0 })).toBe(original[190]);
    view.setReadAloudState(f.state);
    expect(view._updateReadAloudJumpButton({ pageIndex: 95, x: 0 })).toBeUndefined();
    expect(f.error).not.toHaveBeenCalled();
    f.lazy.dispose();
  });

  it('keeps Jump, word and paragraph Highlights local to each pane, including a late split and a continuation', async () => {
    const f = fixture();
    const { internal, list, state, mapper, positions } = f;
    positions[175].nextPageRects = [[22, 0, 26, 10]];
    f.pages[88].contentRange = [[175, 0, 1], [177, 0, 0]];
    const primary = internal._primaryView;
    const original = primary._buildReadAloudParagraphIndex;
    await f.prepare();
    primary.setReadAloudState(state);
    expect(primary.highlight).toBe(positions[0]);
    const secondary = internal._secondaryView = new f.Pane();
    secondary.setReadAloudState(state);
    expect(mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(1);
    expect(secondary._updateReadAloudJumpButton({ pageIndex: 88, x: 22 })).toBe(list[174]);
    expect(secondary._updateReadAloudJumpButton({ pageIndex: 88, x: 10 })).toBe(list[176]);
    expect(primary._updateReadAloudJumpButton({ pageIndex: 4, x: 0 })).toBe(list[8]);
    expect(secondary._updateReadAloudJumpButton({ pageIndex: 88, x: 22 })).toBe(list[174]);
    const word = { pageIndex: 88 };
    primary.setReadAloudState({ ...state, activeSegment: list[177], word });
    secondary.setReadAloudState({ ...state, activeSegment: list[177], paragraph: true });
    expect(primary.highlight).toBe(word);
    expect(secondary.highlight).toEqual({ id: 176 });
    expect(mapper.textNodeSpansToSourcePosition.mock.calls.length).toBeLessThan(12);
    f.lazy.dispose();
    expect(primary._buildReadAloudParagraphIndex).toBe(original);
  });

  it('preserves a unique saved point, rejects overlaps and leaves unrelated pages untouched', async () => {
    const f = fixture();
    const { internal, list } = f;
    const patch = createSelectionStart({ error: f.error });
    patch.attach({ _internalReader: internal });
    // A paragraph starting much earlier reaches past the start of this page.
    list[18].position.end = [192, 0, 1];
    f.positions[18] = { pageIndex: 95, rects: [[0, 0, 4, 10]] };
    await f.prepare();
    const target = { pageIndex: 95, rects: [[2, 5, 2, 5]] };
    patch.markStoredTarget(target);
    expect(internal._findReadAloudStartIndex(list, target)).toBeNull();
    const compact = list.slice();
    compact.splice(18, 1);
    await f.lazy.index(compact, f.context);
    expect(internal._findReadAloudStartIndex(compact, target)).toBe(189);
    expect(internal._findReadAloudStartIndex(compact, { ...target })).toBeNull();
    expect(f.mapper.textNodeSpansToSourcePosition.mock.calls.length).toBeLessThan(8);
    expect(f.error).not.toHaveBeenCalled();
    patch.dispose();
    f.lazy.dispose();
  });

  it('reads page hints once for a block shared by many sentences', async () => {
    const f = fixture();
    const rects = f.pages.map((_, page) => [page, 0, 0, 10, 10]);
    const hints = vi.fn(() => rects);
    Object.defineProperty(f.content[0].anchor, 'pageRects', { get: hints });
    for (const s of f.list) s.position = { start: [0, 0, 0], end: [0, 0, 1] };
    expect(await f.prepare()).toBe(true);
    expect(hints).toHaveBeenCalledOnce();
    expect(f.mapper.textNodeSpansToSourcePosition).not.toHaveBeenCalled();
    f.lazy.dispose();
  });

  it('does not map the book for PDF notes at bind, on a plain page or on a distant tagged page', async () => {
    const f = fixture();
    await f.prepare();
    const getPage = vi.fn(async (n: number) => ({
      getAnnotations: async () => [],
      getStructTree: async () => n === 96 ? { role: 'Note', children: [{ type: 'content', id: 'n' }] } : null,
      getTextContent: async () => ({ items: [{ type: 'beginMarkedContentProps', id: 'n' },
        { chars: [{ c: '4', rect: [0, 0, 4, 10] }] }] }),
    }));
    const { collection, mapper, content } = f;
    const notes = createPdfFootnotes({ collection, mapper, content, choices: { markers: true, notes: true },
      pdf: { numPages: 100, getMetadata: async () => ({ hasStructTree: true }), getPage },
      waive: x => x, clone: x => x, alive: () => true, schedule() {}, changed() {}, error: f.error });
    expect(mapper.textNodeSpansToSourcePosition).not.toHaveBeenCalled();
    await notes.prepare(0);
    expect(mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(1);
    await notes.prepare(191);
    expect(getPage.mock.calls).toEqual([[1], [96]]);
    expect(notes.omitted(190)).toBe(true);
    expect(notes.omitted(191)).toBe(false);
    expect(mapper.textNodeSpansToSourcePosition.mock.calls.length).toBeLessThan(7);
    expect(f.error).not.toHaveBeenCalled();
    notes.dispose();
    f.lazy.dispose();
  });

  it('checks both pages of a divided sentence after reindexing and skips an unmapped neighbor', async () => {
    const f = fixture();
    const { collection, content, list, mapper, positions } = f;
    positions[192] = null;
    content[192].type = 'note';
    await f.prepare();
    const pieces = [95, 96].map((pageIndex, offset) => ({
      text: '4', openReaderOffset: offset, openReaderOriginal: '44',
      position: { start: [pageIndex * 2, 0, 0], end: [pageIndex * 2, 0, 1] },
      sourcePosition: { pageIndex, rects: [[0, 0, 4, 10]] },
    }));
    list.splice(191, 1, ...pieces);
    await f.lazy.index(list, f.context);
    const getPage = vi.fn(async (_n: number) => ({ getAnnotations: async () => [] }));
    const notes = createPdfFootnotes({ collection, mapper, content, choices: { markers: false, notes: true },
      pdf: { numPages: 100, getMetadata: async () => ({ hasStructTree: false }), getPage },
      waive: x => x, clone: x => x, alive: () => true, schedule() {}, changed() {}, error: f.error });
    await notes.prepare(192);
    expect(getPage.mock.calls).toEqual([[96], [97]]);
    expect(notes.omitted(191)).toBe(false);
    expect(notes.omitted(192)).toBe(true);
    expect(notes.omitted(193)).toBe(false);
    expect(notes.revision(191)).toBe(1);
    expect(mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(1);
    expect(f.error).not.toHaveBeenCalled();
    notes.dispose();
    f.lazy.dispose();
  });

  it('resolves only the hovered EPUB block and keeps its paragraph start', async () => {
    const f = fixture('epub');
    const blocks = f.content.map(b => ({ path: b.anchor.selectorMap, nodeType: 1 }));
    class Helper {
      state = f.state;
      _view = {
        getCFI: (el: any) => 'epubcfi(' + el.path + ')',
        getReadAloudBlock: (el: any) => el,
        toDisplayedRange: (pos: any) => ({ startContainer: blocks[pos.index] }),
      };
      _positionToSelector(position: any) { return position; }
      _populateBlockSegmentCache() { for (const s of this.state.segments) void s.sourcePosition; }
      getSegmentForBlock(_block: any): any { this._populateBlockSegmentCache(); return null; }
    }
    const helper = new Helper();
    f.internal._primaryView = { _readAloud: helper };
    f.positions.forEach((p, i) => p.index = i);
    await f.prepare();
    expect(helper.getSegmentForBlock(blocks[191])).toBe(f.list[190]);
    expect(new Helper().getSegmentForBlock(blocks[1])).toBe(f.list[0]);
    expect(f.mapper.textNodeSpansToSourcePosition.mock.calls.length).toBeLessThan(7);
    expect(f.error).not.toHaveBeenCalled();
    f.lazy.dispose();
  });

  it('keeps Reading Mode local when enabled in a PDF after publication', async () => {
    const f = fixture();
    const target = { dataset: { refPath: '191' }, nodeType: 1 };
    class Helper {
      state = f.state;
      _view = {
        getReadAloudBlock: (el: any) => el,
        toDisplayedRange: (pos: any) => pos === f.positions[191] ? { startContainer: target } : null,
      };
      _positionToSelector(position: any) { return position; }
      _populateBlockSegmentCache() { for (const s of this.state.segments) void s.sourcePosition; }
      getSegmentForBlock(_block: any): any { this._populateBlockSegmentCache(); return null; }
    }
    const original = () => ({ _readAloud: new Helper() });
    const reader = Object.assign(f.internal, { _createView: original });
    await f.prepare();
    const view = reader._createView();
    expect(view._readAloud.getSegmentForBlock(target)).toBe(f.list[190]);
    expect(f.mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(1);
    f.lazy.dispose();
    expect(reader._createView).toBe(original);
  });

  it('unwraps exported getter receivers and preserves reader-owned positions including null paragraphs', async () => {
    const f = fixture();
    const wrappers = new WeakMap<object, object>();
    const expose = vi.fn((fn: Function) => function (this: object, ...args: any[]) {
      const wrapper = {};
      wrappers.set(wrapper, this);
      return Reflect.apply(fn, wrapper, args);
    });
    f.context.waive = <T>(x: T) => (wrappers.get(x as object) ?? x) as T;
    f.context.expose = expose;
    await f.prepare();
    expect(f.list[199].sourcePosition).toBe(f.positions[199]);
    f.mapper.textNodeSpansToSourcePosition.mockReturnValue(null);
    expect(f.list[199].paragraphSourcePosition).toBeNull();
    expect(f.list[198].paragraphSourcePosition).toBeNull();
    expect(f.mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(2);
    f.lazy.dispose();
    expect(f.list[0]).not.toHaveProperty('sourcePosition');
    expect(f.list[0]).not.toHaveProperty('paragraphSourcePosition');
    expect(f.mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(2);
  });

  it('lets the caller use eager mapping if the compartment rejects an exported accessor', async () => {
    const f = fixture();
    f.context.expose = () => { throw Error('unsupported'); };
    expect(await f.prepare()).toBe(false);
    expect(f.list[0]).not.toHaveProperty('sourcePosition');
    f.lazy.dispose();
  });

  it('hands an open list back without exported getters after an upgrade', async () => {
    const f = fixture();
    await f.prepare();
    f.internal._readAloudSegments = f.collection;
    f.internal._readAloudManager = { active: true, segments: f.list };
    const view = f.internal._primaryView;
    view.setReadAloudState(f.state);
    await f.lazy.dispose();
    expect(f.list[199].sourcePosition).toBe(f.positions[199]);
    expect(f.list[199].paragraphSourcePosition).toBe(f.list[198].paragraphSourcePosition);
    expect(view._updateReadAloudJumpButton({ pageIndex: 99, x: 10 })).toBe(f.list[198]);
    expect(f.error).not.toHaveBeenCalled();
  });

  it('detaches synchronously on application exit without reading more positions or building Jump indexes', async () => {
    const f = fixture();
    const build = vi.spyOn(f.Pane.prototype, '_buildReadAloudParagraphIndex');
    const view = f.internal._primaryView;
    await f.prepare();
    f.internal._readAloudManager = { active: true, segments: f.list };
    view.setReadAloudState(f.state);
    build.mockClear();
    expect(f.lazy.dispose(true)).toBeUndefined();
    expect(f.mapper.textNodeSpansToSourcePosition).toHaveBeenCalledTimes(1);
    expect(build).not.toHaveBeenCalled();
    expect(view._buildReadAloudParagraphIndex).toBe(build);
    expect(f.list[199]).not.toHaveProperty('sourcePosition');
    const stopped = fixture();
    await stopped.prepare();
    stopped.internal._readAloudManager = { active: false, segments: stopped.list };
    expect(stopped.lazy.dispose()).toBeUndefined();
    expect(stopped.mapper.textNodeSpansToSourcePosition).not.toHaveBeenCalled();
  });

  it('keeps both panes navigable between upgrade batches and returns a native index at the paused Segment', async () => {
    const f = fixture('pdf', 5000);
    const { internal, list, state, Pane } = f;
    const build = vi.spyOn(Pane.prototype, '_buildReadAloudParagraphIndex');
    const primary = internal._primaryView;
    await f.prepare();
    const manager = internal._readAloudManager = { active: true, paused: true, activeSegment: list[120], segments: list };
    internal._readAloudSegments = f.collection;
    primary.setReadAloudState(state);
    build.mockClear();
    const progress: number[] = [];
    const timer = setInterval(() => { progress.push(f.collection.getSegmentTextSpans.mock.calls.length); }, 0);
    const done = f.lazy.dispose();
    try {
      expect(done).toBeInstanceOf(Promise);
      expect(f.lazy.dispose()).toBe(done);
      const split = internal._secondaryView = new Pane();
      split.setReadAloudState(state);
      expect(split._updateReadAloudJumpButton({ pageIndex: 2460, x: 10 })).toBe(list[4920]);
      expect(primary._updateReadAloudJumpButton({ pageIndex: 100, x: 0 })).toBe(list[200]);
      expect(f.collection.getSegmentTextSpans.mock.calls.length).toBeLessThan(list.length);
      await done;
      expect(progress.filter(n => n > 0 && n < list.length).length).toBeGreaterThan(1);
      expect(f.collection.getSegmentTextSpans).toHaveBeenCalledTimes(list.length);
      expect(f.collection.getParagraphTextSpans).toHaveBeenCalledTimes(list.length / 2);
      expect(manager.paused).toBe(true);
      expect(manager.activeSegment).toBe(list[120]);
      expect(manager.segments).toBe(list);
      expect(Object.getPrototypeOf(list[0])).not.toHaveProperty('sourcePosition');
      expect(build.mock.calls.every(([rows]) => !rows || rows.length < list.length)).toBe(true);
      for (const view of [primary, split]) {
        expect(view._buildReadAloudParagraphIndex).toBe(build);
        expect(view._updateReadAloudJumpButton({ pageIndex: 2499, x: 0 })).toBe(list[4998]);
        expect(view._updateReadAloudJumpButton({ pageIndex: 0, x: 0 })).toBe(list[0]);
      }
    } finally { clearInterval(timer); await done; }
  });

  it.each(['close', 'native', 'lazy'])('rechecks the retained list after a yield on a %s transition', async action => {
    const f = fixture('pdf', 5000);
    const { internal, list, state, context } = f;
    const view = internal._primaryView;
    const original = view._buildReadAloudParagraphIndex;
    await f.prepare();
    const other = fixture();
    if (action === 'lazy') {
      await f.lazy.prepare({ internal, context, sdt: other.internal._sdt, collection: other.collection, error: f.error });
    }
    const manager = internal._readAloudManager = { active: true, paused: true, segments: list };
    view.setReadAloudState(state);
    const next = action === 'lazy' ? other.list : [{ anchor: 'paragraphStart', sourcePosition: other.positions[0] }];
    setTimeout(() => {
      if (action === 'close') {
        Object.defineProperty(internal, '_readAloudManager', { get() { throw Error('dead wrapper'); } });
      } else {
        manager.segments = next;
        view.setReadAloudState({ ...state, segments: next, activeSegment: next[0] });
      }
    }, 0);
    await f.lazy.dispose();
    expect(f.collection.getSegmentTextSpans.mock.calls.length).toBeLessThan(list.length);
    expect(view._buildReadAloudParagraphIndex).toBe(original);
    expect(list.at(-1)).not.toHaveProperty('sourcePosition');
    if (action !== 'close') expect(view._updateReadAloudJumpButton({ pageIndex: 0, x: 0 })).toBe(next[0]);
    if (action === 'lazy') {
      expect(other.collection.getSegmentTextSpans).toHaveBeenCalledTimes(next.length);
      expect(view._updateReadAloudJumpButton({ pageIndex: 99, x: 10 })).toBe(next[198]);
    }
  });

  it('keeps multi-page paragraphs together and cuts between distinct hit pages during handback', async () => {
    const f = fixture('pdf', 1500);
    const build = vi.spyOn(f.Pane.prototype, '_buildReadAloudParagraphIndex');
    const view = f.internal._primaryView;
    f.positions.forEach((position, i) => { position.pageIndex = i; });
    // The next paragraph starts on the preceding hit page. Native line
    // merging must still be able to compare the hits across its boundary.
    f.positions[512].pageIndex = 511;
    await f.prepare();
    f.internal._readAloudManager = { active: true, segments: f.list };
    view.setReadAloudState(f.state);
    build.mockClear();
    await f.lazy.dispose();
    expect(build.mock.calls.length).toBeGreaterThan(1);
    const batches = build.mock.calls.map(([rows]) => rows);
    expect(batches.every(batch => batch[0].anchor === 'paragraphStart')).toBe(true);
    for (let i = 1; i < batches.length; i++) {
      expect(batches[i - 1].at(-1).sourcePosition.pageIndex).not.toBe(batches[i][0].sourcePosition.pageIndex);
    }
    expect(view._readAloudParagraphIndex).toHaveLength(f.list.length);
  });

  it('detaches pending accessors before the sandbox goes away and preserves newer view hooks', async () => {
    const f = fixture();
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    f.checkpoint.mockImplementationOnce(() => undefined).mockImplementationOnce(() => gate);
    const pending = f.prepare();
    f.lazy.dispose();
    expect(f.list[0]).not.toHaveProperty('sourcePosition');
    resume();
    expect(await pending).toBe(false);
    expect(f.list[199]).not.toHaveProperty('paragraphSourcePosition');

    const next = fixture();
    await next.prepare();
    const replacement = vi.fn();
    next.Pane.prototype._updateReadAloudJumpButton = replacement;
    next.lazy.dispose();
    expect(next.internal._primaryView._updateReadAloudJumpButton).toBe(replacement);
  });

  it('undoes a partial installation when cancelled and leaves unsupported readers alone', async () => {
    const f = fixture();
    const original = f.internal._primaryView._buildReadAloudParagraphIndex;
    f.checkpoint.mockImplementationOnce(() => undefined).mockImplementationOnce(() => Promise.reject(Error('cancelled')));
    await expect(f.prepare()).rejects.toThrow('cancelled');
    expect(f.list[0]).not.toHaveProperty('sourcePosition');
    expect(f.internal._primaryView._buildReadAloudParagraphIndex).toBe(original);
    f.lazy.dispose();
    const unsupported = fixture();
    unsupported.internal._primaryView._updateReadAloudJumpButton = null;
    expect(await unsupported.prepare()).toBe(false);
    expect(unsupported.list[0]).not.toHaveProperty('sourcePosition');
    unsupported.lazy.dispose();
  });
});
