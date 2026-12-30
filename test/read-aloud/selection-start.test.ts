import { describe, expect, it, vi } from 'vitest';
import { createSelectionStart } from '../../src/read-aloud/selection-start';

const at = (offset: number) => [108, 7, offset];
const segments = [
  { position: { start: at(2), end: at(133) } },
  { position: { start: at(133), end: at(200) } },
  { position: { start: at(200), end: at(240) } },
];
function setup(nativeIndex: number | null = 0) {
  const native = vi.fn(() => nativeIndex);
  const proto = { _findReadAloudStartIndex: native };
  const mapper = { sourceToSDTPosition: vi.fn(() => ({ start: at(133), end: at(142) })) };
  const ir = Object.assign(Object.create(proto), { _sdt: { mapper } });
  const reader = { _internalReader: ir };
  const error = vi.fn();
  const patch = createSelectionStart({ error });
  patch.attach(reader);
  return { native, proto, mapper, ir, reader, error, patch };
}

describe('selection start at a shared sentence boundary (#105)', () => {
  it.each([134, 142, 210])('starts the selected sentence, including a selection ending at %s', (end) => {
    const { ir, patch, reader, mapper } = setup();
    const p = { start: at(133), end: at(end) };
    expect(ir._findReadAloudStartIndex(segments, p)).toBe(1);
    expect(mapper.sourceToSDTPosition).not.toHaveBeenCalled();
    expect(p.start).toEqual(at(133));
    expect(patch.inspect(reader)).toMatchObject({ patched: true, corrected: 1, last: { native: 0, corrected: 1 } });
  });

  it('uses the real mapper result for a PDF rectangle without moving its coordinates', () => {
    const { ir, mapper } = setup();
    const p = { pageIndex: 12, rects: [[203.6, 249.3, 241.9, 258.4]] };
    expect(ir._findReadAloudStartIndex(segments, p)).toBe(1);
    expect(mapper.sourceToSDTPosition).toHaveBeenCalledWith(p);
    expect(p.rects[0]).toEqual([203.6, 249.3, 241.9, 258.4]);
  });

  it('also maps a DOM selector through the native mapper', () => {
    const { ir, mapper } = setup();
    const p = { type: 'FragmentSelector', value: 'epubcfi(/6/2)' };
    expect(ir._findReadAloudStartIndex(segments, p)).toBe(1);
    expect(mapper.sourceToSDTPosition).toHaveBeenCalledWith(p);
  });

  it.each([2, 100, 132])('keeps native starts away from the shared boundary: %s', (start) => {
    const { ir } = setup();
    expect(ir._findReadAloudStartIndex(segments, { start: at(start), end: at(230) })).toBe(0);
  });

  it('does not skip a sentence when Zotero already chooses the next one', () => {
    const { ir, patch, reader } = setup(1);
    expect(ir._findReadAloudStartIndex(segments, { start: at(133), end: at(142) })).toBe(1);
    expect(patch.inspect(reader)?.corrected).toBe(0);
  });

  it('keeps null, terminal and gap fallbacks', () => {
    const missing = setup(null);
    expect(missing.ir._findReadAloudStartIndex(segments, {})).toBeNull();
    const terminal = setup(2);
    expect(terminal.ir._findReadAloudStartIndex(segments, { start: at(240), end: at(240) })).toBe(2);
    const gap = setup();
    const gapped = [segments[0], { position: { start: at(134), end: at(200) } }];
    expect(gap.ir._findReadAloudStartIndex(gapped, { start: at(133), end: at(134) })).toBe(0);
  });

  it('leaves an unmapped position and malformed references to Zotero', () => {
    const { ir, mapper } = setup();
    mapper.sourceToSDTPosition.mockReturnValue(null as any);
    expect(ir._findReadAloudStartIndex(segments, {})).toBe(0);
    expect(ir._findReadAloudStartIndex(segments, { start: [108, 7, NaN], end: at(142) })).toBe(0);
  });

  it('logs a failed supplemental mapping and preserves the native result', () => {
    const { ir, mapper, error } = setup();
    mapper.sourceToSDTPosition.mockImplementation(() => { throw new Error('mapper'); });
    expect(ir._findReadAloudStartIndex(segments, {})).toBe(0);
    expect(error).toHaveBeenCalledOnce();
  });

  it('does not require reader-array callbacks and restores the patch once', () => {
    const { ir, patch, reader, proto, native } = setup();
    const list = Object.assign([...segments], { find: () => undefined, some: () => false });
    patch.attach(reader);
    expect(ir._findReadAloudStartIndex(list, { start: at(133), end: at(142) })).toBe(1);
    expect(native).toHaveBeenCalledOnce();
    patch.dispose();
    expect(proto._findReadAloudStartIndex).toBe(native);
  });
});

it('resumes at a paused secondary selection once, keeping native pause and primary handling (#342)', () => {
  const selection = { start: at(134), end: at(138) };
  const secondary = { getSelectionPosition: () => selection, clearSelection: vi.fn() };
  const primary = { hasReadAloudTarget: false };
  const ir = {
    _readAloudManager: { active: true, paused: true, segments },
    _activePrimaryView: primary, _activeSecondaryView: secondary, _lastView: secondary as unknown,
    startReadAloudAtPosition: vi.fn(), toggleReadAloudPaused: vi.fn(),
  };
  const patch = createSelectionStart({ error: e => { throw e; } });
  const reader = { _internalReader: ir };
  patch.togglePaused(reader);
  expect(ir.startReadAloudAtPosition).toHaveBeenCalledWith(selection);
  expect(secondary.clearSelection).toHaveBeenCalledOnce();
  expect(ir.toggleReadAloudPaused).not.toHaveBeenCalled();
  ir._readAloudManager.paused = false;
  patch.togglePaused(reader);
  ir._lastView = primary;
  ir._readAloudManager.paused = true;
  patch.togglePaused(reader);
  expect(ir.toggleReadAloudPaused).toHaveBeenCalledTimes(2);
  expect(ir.startReadAloudAtPosition).toHaveBeenCalledOnce();
});

describe('EPUB selection after inline elements (#662)', () => {
  // A view selection and an already stored source Position can have the
  // same spelling. Only the former needs its direct text node translated.
  function epub(value: string, siblings: string, offset: number, points: Record<string, number[]>) {
    const selection = Object.freeze({ type: 'FragmentSelector', conformsTo: 'epub', value });
    const nodes = Array.from(siblings, kind => ({ nodeType: kind === 'e' ? 1 : 3 }));
    const startContainer = Object.assign(nodes.at(-1)!, { parentNode: { childNodes: nodes } });
    const display = vi.fn(() => ({ startContainer, startOffset: offset }));
    class View {
      getSelectionPosition() { return selection; }
      toDisplayedRange = display;
      clearSelection = vi.fn();
    }
    const mapper = {
      sourceToSDTPosition(pos: typeof selection) {
        const ref = points[pos.value];
        return ref ? { start: ref, end: ref } : { start: [0], end: [1] };
      },
    };
    class Reader {
      _type = 'epub';
      _sdt = { mapper };
      _primaryView = new View();
      _activeSecondaryView = new View();
      _lastView = this._primaryView;
      _readAloudManager = { active: true, paused: true, segments };
      getSelectionPosition() { return selection; }
      _captureReadAloudStart() {
        const position = this._lastView.getSelectionPosition();
        this._lastView.clearSelection();
        return position;
      }
      _findReadAloudStartIndex(list: typeof segments, pos: typeof selection | { start: number[] }) {
        const { start } = 'start' in pos ? pos : mapper.sourceToSDTPosition(pos);
        // Native lookup accepts equality at the previous sentence's end.
        return list.findIndex(({ position: { end } }) => {
          const i = end.findIndex((v, j) => v !== start[j]);
          return i < 0 || i >= start.length || end[i] > start[i];
        });
      }
      startReadAloudAtPosition = vi.fn((p: typeof selection) => this._findReadAloudStartIndex(segments, p));
    }
    const ir = new Reader();
    const reader = { _internalReader: ir };
    const patch = createSelectionStart({ error: e => { throw e; }, cloneInto: obj => structuredClone(obj) });
    patch.attach(reader);
    return { ir, reader, patch, selection, display };
  }

  it('starts Bravo when only B is selected in <a></a>Alpha. Bravo.', () => {
    const { ir, patch, reader, selection } = epub('epubcfi(/6/2!/4/2,/1:7,/1:8)', 'et', 7, {
      'epubcfi(/6/2!/4/2/3:7)': [0, 0, 7],
    });
    const list = [
      { position: { start: [0, 0, 0], end: [0, 0, 7] } },
      { position: { start: [0, 0, 7], end: [0, 0, 13] } },
    ];
    const captured = ir._captureReadAloudStart();
    expect(captured).toBe(selection);
    expect(ir._findReadAloudStartIndex(list, captured)).toBe(1);
    expect(patch.inspect(reader)).toMatchObject({ corrected: 1, epubRemapped: 1 });
    expect(ir._findReadAloudStartIndex(list, { ...selection })).toBe(0);
    patch.dispose();
    expect(ir._findReadAloudStartIndex(list, ir._captureReadAloudStart())).toBe(0);
  });

  it('corrects a valid but earlier text node before the shared-boundary check', () => {
    const value = 'epubcfi(/6/22!/4/2/2/2/2/16/2/8,/9:119,/13:90)';
    const { ir } = epub(value, 'etetetetet', 119, {
      [value]: [934, 6, 5],
      'epubcfi(/6/22!/4/2/2/2/2/16/2/8/11:119)': [934, 8, 119],
    });
    const list = [
      { position: { start: [934, 0, 50], end: [934, 8, 18] } },
      { position: { start: [934, 8, 18], end: [934, 8, 119] } },
      { position: { start: [934, 8, 119], end: [934, 12, 90] } },
    ];
    expect(ir._findReadAloudStartIndex(list, ir._captureReadAloudStart())).toBe(2);
    expect(ir._findReadAloudStartIndex(list, { ...ir.getSelectionPosition() })).toBe(0);
  });

  it('keeps the popup target captured before a delayed Voice loads', () => {
    const { ir, display } = epub('epubcfi(/6/2!/4/2,/4/1:2,/5:4)', 'eet', 2, {
      'epubcfi(/6/2!/4/2/4/5:2)': at(150),
    });
    const target = ir.getSelectionPosition();
    display.mockImplementation(() => { throw Error('section unmounted'); });
    expect(ir._findReadAloudStartIndex(segments, target)).toBe(1);
  });

  it('uses the selected pane on a paused Jump', () => {
    const { ir, patch, reader } = epub('epubcfi(/6/2!/4/2,/1:1,/1:6)', 'et', 1, {
      'epubcfi(/6/2!/4/2/3:1)': at(220),
    });
    ir._lastView = ir._activeSecondaryView;
    ir._primaryView.toDisplayedRange = vi.fn(() => { throw Error('wrong pane'); });
    patch.togglePaused(reader);
    expect(ir.startReadAloudAtPosition).toHaveReturnedWith(2);
    expect(ir._activeSecondaryView.clearSelection).toHaveBeenCalledOnce();
  });

  it('rejects the block fallback when the translated text node is missing', () => {
    const value = 'epubcfi(/6/2!/4/2,/1:1,/1:6)';
    const { ir } = epub(value, 'et', 1, { [value]: at(150) });
    expect(ir._findReadAloudStartIndex(segments, ir._captureReadAloudStart())).toBe(1);
  });

  it.each(['t', 'eett'])('keeps the native hit for matching or ambiguous steps (%s)', siblings => {
    const step = siblings === 't' ? 1 : 3;
    const value = `epubcfi(/6/2!/4/2,/${step}:1,/${step}:6)`;
    const { ir, patch, reader } = epub(value, siblings, 1, {
      [value]: at(150), 'epubcfi(/6/2!/4/2/5:1)': at(220),
    });
    expect(ir._findReadAloudStartIndex(segments, ir._captureReadAloudStart())).toBe(1);
    expect(patch.inspect(reader)?.epubRemapped).toBe(0);
  });
});
