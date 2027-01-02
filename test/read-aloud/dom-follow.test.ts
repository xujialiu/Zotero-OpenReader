import { describe, expect, it, vi } from 'vitest';
import { createFollowIntents } from '../../src/read-aloud/follow-intent';
import { createDOMFollow } from '../../src/read-aloud/dom-follow';
import type { WordTiming } from '../../src/core/highlight-level';

function fixture(intents = createFollowIntents()) {
  const doc: any = new EventTarget();
  const win: any = new EventTarget();
  Object.assign(win, { document: doc, innerWidth: 800, innerHeight: 1000, scrollX: 0, scrollY: 1000, scrollTo: vi.fn() });
  doc.defaultView = win;
  doc.documentElement = { scrollWidth: 800, scrollHeight: 8000, clientWidth: 800, clientHeight: 1000 };
  doc.scrollingElement = doc.documentElement;
  doc.hidden = false;
  const box = (top: number, bottom: number) => ({ left: 10, top, right: 700, bottom, width: 690, height: bottom - top });
  const ranges = new Map<any, any>();
  const range = (key: string, top: number, bottom: number) => {
    const r: any = { getBoundingClientRect: () => box(top, bottom), getClientRects: () => [box(top, bottom)], cloneRange: () => ({ ...r, collapse: vi.fn() }) };
    ranges.set(key, r); return key;
  };
  const nativeNavigate = vi.fn();
  class View {
    initialized = true; iframeWindow = win; iframeDocument = doc; flowMode = 'scrolled';
    // The view's iframe in the reader document, below a 41 px toolbar
    _iframe = { getBoundingClientRect: () => ({ top: 41, bottom: 1041 }) };
    flow = { _settleAnchorAfterProgrammaticScroll: vi.fn(), invalidate: vi.fn() };
    _readAloud: any;
    toDisplayedRange(key: any) { return ranges.get(key); }
    navigateToSelector = nativeNavigate;
    lockPositionToReadAloud() { this._readAloud.setPositionLocked(true); }
    _onManualNavigation() { this._readAloud.setPositionLocked(false); }
    _handleScroll() { if (!this._readAloud.scrolling) this._onManualNavigation(); }
    navigateToNextPage() { this._onManualNavigation(); }
    destroy() {}
  }
  const view = new View();
  const rendered = vi.fn();
  class Helper {
    state: any = null; positionLocked = true; scrolling = false; _view = view;
    setState(state: any) {
      const previous = this.state;
      this.state = state;
      if (state.active && !previous?.active) this.positionLocked = true;
      if (this.positionLocked && previous?.activeSegment !== state.activeSegment) nativeNavigate('native');
      rendered(state);
      return 'render-result';
    }
    setPositionLocked(value: boolean) { this.positionLocked = value; }
    _resolveSegmentSelector(state: any) { return state.activeSegment?.sourcePosition; }
    _positionToSelector(position: any) { return position; }
  }
  const helper = view._readAloud = new Helper();
  const reader = { _window: {}, _internalReader: { _primaryView: view } };
  let mode: 'outside' | 'sentence' | 'line' = 'outside';
  let line = 50;
  type Covered = { top: number; bottom: number };
  const deps = { intents, enabled: () => true, mode: () => mode, line: () => line, resuming: () => false, error: vi.fn(),
    wordTiming: (): WordTiming => 'real', segmentTiming: (): WordTiming => 'real', wordShown: () => true,
    covered: ((_frame: unknown, _box: Covered): Covered => ({ top: 0, bottom: 0 })) };
  const module = createDOMFollow(deps);
  const push = (key: string, word?: string) => helper.setState({ active: true, popupOpen: true, openReaderRun: 1, activeSegment: { position: key, sourcePosition: key }, activeWordSourcePosition: word });
  return { view, helper, module, reader, range, push, win, nativeNavigate, rendered, deps, mode: (v: typeof mode) => { mode = v; },
    line: (v: number) => { line = v; } };
}

describe('EPUB auto-scroll', () => {
  it('keeps rendering without scrolling in manual mode and follows again when enabled', () => {
    const f = fixture(); f.deps.enabled = () => false;
    f.module.attach(f.reader); f.push(f.range('manual', 1200, 1300));
    expect(f.rendered).toHaveBeenCalled();
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    expect(f.nativeNavigate).not.toHaveBeenCalled();
    f.deps.enabled = () => true; f.module.refresh();
    expect(f.win.scrollTo).toHaveBeenCalled(); f.module.dispose();
  });
  it.each(['scrolled', 'paginated'])('keeps manual navigation through reentry and settings changes in %s', flow => {
    const f = fixture(); f.view.flowMode = flow;
    try {
      f.module.attach(f.reader); f.push(f.range('a', 100, 150)); f.view.navigateToNextPage();
      f.win.scrollTo.mockClear(); f.nativeNavigate.mockClear();
      f.range('a', -50, 0); f.win.dispatchEvent(new Event('scroll'));
      f.push(f.range('b', 100, 150)); f.win.dispatchEvent(new Event('scroll'));
      f.mode('sentence'); f.module.refresh();
      expect(f.module.automatic(f.reader)).toBe(false);
      expect(f.win.scrollTo).not.toHaveBeenCalled(); expect(f.nativeNavigate).not.toHaveBeenCalled();
    } finally { f.module.dispose(); }
  });
  it('keeps manual disengagement through a native playback-toggle lock', () => {
    const f = fixture(); f.module.attach(f.reader); f.push(f.range('a', 700, 750));
    f.view._onManualNavigation();
    f.deps.resuming = () => true;
    f.view.lockPositionToReadAloud(); f.push('a');
    expect(f.module.inspect(f.reader).following).toBe(false);
    f.deps.resuming = () => false;
    f.module.locate(f.reader, true);
    expect(f.module.inspect(f.reader).following).toBe(true);
  });
  it('preserves native rendering and centers complete ranges only when clipped', () => {
    const f = fixture(); f.module.attach(f.reader);
    expect(f.push(f.range('edge', 950, 1000))).toBe('render-result');
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.push(f.range('cut', 950, 1050));
    expect(f.win.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1500 }));
    expect(f.rendered).toHaveBeenCalledTimes(2);
    expect(f.nativeNavigate).not.toHaveBeenCalled();
  });
  it('centers each sentence once, and re-centers on explicit return', () => {
    const f = fixture(); f.mode('sentence'); f.module.attach(f.reader);
    const key = f.range('visible', 700, 750);
    f.push(key); f.push(key);
    expect(f.win.scrollTo).toHaveBeenCalledTimes(1);
    f.view.lockPositionToReadAloud(); f.push(key);
    expect(f.win.scrollTo).toHaveBeenCalledTimes(2);
  });
  it('places each sentence at the reading line and re-places it when the line changes (#155)', () => {
    const f = fixture(); f.mode('sentence'); f.line(10); f.module.attach(f.reader);
    const key = f.range('visible', 700, 750);
    f.push(key);
    // 1700 in the document, less a tenth of the 950 px the sentence leaves free
    expect(f.win.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1605 }));
    f.push(key);
    expect(f.win.scrollTo).toHaveBeenCalledTimes(1);
    f.line(90); f.module.refresh();
    expect(f.win.scrollTo).toHaveBeenCalledTimes(2);
    expect(f.win.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 845 }));
    expect(f.module.inspect(f.reader)).toMatchObject({ mode: 'sentence', line: 90 });
    f.module.dispose();
  });
  it('turns paginated pages without regard to the reading line', () => {
    const f = fixture(); f.view.flowMode = 'paginated'; f.mode('sentence'); f.module.attach(f.reader);
    f.push(f.range('page', 100, 150));
    expect(f.nativeNavigate).toHaveBeenCalledTimes(1);
    f.line(10); f.module.refresh();
    expect(f.nativeNavigate).toHaveBeenCalledTimes(1);
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.module.dispose();
  });
  it('ignores automatic scroll callbacks but keeps manual navigation disengaged across modes and sentences', () => {
    const f = fixture(); f.mode('sentence'); f.module.attach(f.reader);
    f.push(f.range('a', 700, 750)); f.view._handleScroll();
    expect(f.module.inspect(f.reader).following).toBe(true);
    f.view.navigateToNextPage(); f.win.scrollTo.mockClear();
    f.mode('outside'); f.push(f.range('b', 1100, 1200));
    expect(f.module.inspect(f.reader).following).toBe(false);
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.module.locate(f.reader, true);
    expect(f.win.scrollTo).toHaveBeenCalled();
  });
  it('keeps paginated layout and navigates only the head or a real clipped word', () => {
    const f = fixture(); f.view.flowMode = 'paginated'; f.module.attach(f.reader);
    f.push(f.range('span', 0, 1800));
    expect(f.nativeNavigate).toHaveBeenCalledTimes(1);
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.push('span', f.range('word', 1100, 1120));
    expect(f.nativeNavigate).toHaveBeenCalledTimes(2);
  });
  it('uses a collapsed starting selector for paginated navigation, regardless of rectangle order', () => {
    const f = fixture(); f.view.flowMode = 'paginated'; f.module.attach(f.reader);
    (f.helper as any)._collapseToStart = (selector: string) => selector + '-head';
    f.push(f.range('span', 0, 1800));
    expect(f.nativeNavigate).toHaveBeenCalledWith('span-head', expect.objectContaining({ block: 'start' }));
  });
  it('restores helper properties and methods on dispose', () => {
    const f = fixture(); const original = f.helper.setState;
    f.module.attach(f.reader); f.push(f.range('a', 700, 750));
    f.view._onManualNavigation(); f.module.dispose();
    expect(f.helper.setState).toBe(original);
    expect(f.helper.positionLocked).toBe(false);
    expect(Object.getOwnPropertyDescriptor(f.helper, 'positionLocked')?.get).toBeUndefined();
    expect(f.deps.error).not.toHaveBeenCalled();
  });
  it('recognizes exported Follow methods through Xrays and leaves later replacements alone (#669)', () => {
    const f = fixture();
    const reader = Object.assign(f.reader._internalReader, { _pushReadAloudToViews: vi.fn() });
    const push = Object.getOwnPropertyDescriptor(reader, '_pushReadAloudToViews');
    const original = f.helper.setState;
    const exports = new Map<unknown, unknown>();
    const follow = createDOMFollow({
      ...f.deps,
      exportFunction(fn) {
        const wrapped = new Proxy(fn, {});
        exports.set(wrapped, fn);
        return wrapped;
      },
      waiveXrays: value => exports.get(value) ?? value,
    });
    follow.attach(f.reader);
    // Reading a property back through the waived object returns the
    // underlying function, distinct from exportFunction's return value.
    for (const [target, name] of [[f.helper, 'setState'], [reader, '_pushReadAloudToViews'], [f.view, 'destroy']] as const) {
      const hook = Object.getOwnPropertyDescriptor(target, name)!.value;
      expect(exports.has(hook)).toBe(true);
      Object.defineProperty(target, name, { value: exports.get(hook) });
    }
    const replacement = vi.fn();
    f.helper.setPositionLocked = replacement;
    follow.dispose();
    expect(f.helper.setState).toBe(original);
    expect(Object.hasOwn(f.helper, 'setState')).toBe(false);
    expect(Object.hasOwn(f.view, 'destroy')).toBe(false);
    expect(Object.getOwnPropertyDescriptor(reader, '_pushReadAloudToViews')).toEqual(push);
    expect(f.helper.setPositionLocked).toBe(replacement);
    expect(f.deps.error).not.toHaveBeenCalled();
  });
  it('keeps an existing setState override without the legacy Follow hooks (#669)', () => {
    const f = fixture();
    const override = vi.fn(f.helper.setState);
    f.helper.setState = override;
    f.module.attach(f.reader);
    f.push(f.range('visible', 700, 750));
    expect(override).toHaveBeenCalledOnce();
    f.module.dispose();
    expect(f.helper.setState).toBe(override);
    expect(f.deps.error).not.toHaveBeenCalled();
  });
  it('does not turn a visible paginated sentence in outside mode', () => {
    const f = fixture(); f.view.flowMode = 'paginated'; f.module.attach(f.reader);
    f.push(f.range('a', 900, 950));
    expect(f.nativeNavigate).not.toHaveBeenCalled();
  });
  it('measures the corrected sentence as soon as its EPUB section mounts (#537)', () => {
    const f = fixture();
    f.mode('sentence');
    let mounted = false;
    const corrected = f.range('verified', 700, 740);
    f.helper._resolveSegmentSelector = () => mounted ? corrected : 'unmounted';
    f.nativeNavigate.mockImplementation(() => { mounted = true; });
    f.module.attach(f.reader);
    f.push('unmounted');
    expect(f.nativeNavigate).toHaveBeenCalledTimes(1);
    expect(f.win.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1220 }));
    expect(f.module.inspect(f.reader).pending).toBe(false);
    f.module.dispose();
  });
  it('defers hidden playback and recovers only the latest sentence while still following', () => {
    const f = fixture(); f.mode('sentence'); f.module.attach(f.reader);
    f.view.iframeDocument.hidden = true;
    f.push(f.range('old', 100, 120)); f.push(f.range('latest', 700, 750));
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.view.iframeDocument.hidden = false;
    f.module.refresh();
    expect(f.win.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1225 }));
    f.view._onManualNavigation(); f.win.scrollTo.mockClear();
    f.win.dispatchEvent(new Event('focus'));
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    expect(f.module.inspect(f.reader).pending).toBe(false);
  });
  it('applies a setting change while paused without restarting playback or enabling disengaged following', () => {
    const f = fixture(); f.module.attach(f.reader);
    const key = f.range('a', 700, 750); f.push(key);
    f.helper.state.paused = true; f.mode('sentence'); f.module.refresh();
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    expect(f.helper.state.paused).toBe(true);
    f.view._onManualNavigation(); f.win.scrollTo.mockClear();
    f.mode('outside'); f.module.refresh(); f.mode('sentence'); f.module.refresh();
    expect(f.win.scrollTo).not.toHaveBeenCalled();
  });
  it('treats selection-edge dragging as manual navigation but ignores ordinary pointer motion', () => {
    const f = fixture(); f.module.attach(f.reader); f.push(f.range('a', 700, 750));
    const doc = f.view.iframeDocument;
    doc.getSelection = () => ({ isCollapsed: false });
    // The registered handler is tested with a trusted-shaped event through
    // an injected EventTarget; real OS trust remains a live check.
    const handlers: Record<string, (e: any) => void> = {};
    f.module.dispose();
    doc.addEventListener = (type: string, fn: (e: any) => void) => { handlers[type] = fn; };
    const module = createDOMFollow(f.deps); module.attach(f.reader);
    handlers.pointermove({ buttons: 0, clientX: 1, clientY: 1 });
    expect(module.inspect(f.reader).following).toBe(true);
    handlers.pointermove({ buttons: 1, clientX: 1, clientY: 1 });
    expect(module.inspect(f.reader).following).toBe(false);
    module.dispose();
  });
});


// Issue #157: a 20 px word line leaves 980 px free, 294 of it above at 30%
describe('EPUB scroll at every line', () => {
  function lines(flow = 'scrolled') {
    const f = fixture(); f.view.flowMode = flow; f.mode('line'); f.line(30); f.module.attach(f.reader);
    const top = () => f.win.scrollTo.mock.lastCall?.[0]?.top;
    return { ...f, top };
  }
  it('turns a page only for a verified off-page word, leaving a manual pane alone (#537)', () => {
    const f = fixture();
    f.view.flowMode = 'paginated';
    f.mode('line');
    const raw = f.range('wrong', 1400, 1420);
    const verified = f.range('visible', 420, 440);
    const next = f.range('next', 1150, 1170);
    const epubWordPosition = vi.fn().mockReturnValueOnce(verified).mockReturnValueOnce(null).mockReturnValue(next);
    const follow = createDOMFollow({ ...f.deps, epubWordPosition });
    follow.attach(f.reader);
    const sentence = f.range('s', 400, 480);
    f.push(sentence, raw);
    f.push(sentence, raw);
    expect(f.nativeNavigate).not.toHaveBeenCalled();
    f.push(sentence, raw);
    expect(f.nativeNavigate).toHaveBeenCalledWith(next, expect.anything());
    follow.manual(f.reader);
    f.push(sentence, raw);
    expect(f.nativeNavigate).toHaveBeenCalledTimes(1);
    expect(epubWordPosition).toHaveBeenCalledTimes(3);
    follow.dispose();
  });
  it('places the line of each new word and holds still along a line in a scrolled EPUB', () => {
    const f = lines(); const key = f.range('s', 700, 760);
    f.push(key, f.range('w1', 700, 720));
    expect(f.top()).toBe(1406);
    f.push(key, f.range('w2', 702, 720));
    expect(f.win.scrollTo).toHaveBeenCalledTimes(1);
    f.push(key, f.range('w3', 720, 740));
    expect(f.win.scrollTo).toHaveBeenCalledTimes(2);
    expect(f.top()).toBe(1426);
    expect(f.module.inspect(f.reader)).toMatchObject({ mode: 'line', words: 'word', placedLine: [10, 1720, 700, 1740], last: { reason: 'line' } });
    f.module.dispose();
  });
  it.each([0, 20])('keeps the waiting Highlight without scrolling before a word %i px below the last line (#693)', offset => {
    const f = lines();
    try {
      // At 30%, a 20 px line is already placed at y=294. A smooth
      // scroll won't change the offset until after the next frame.
      f.push(f.range('first', 254, 314), f.range('last word', 294, 314));
      f.deps.wordTiming = () => 'none';
      f.deps.segmentTiming = () => 'none';
      f.helper.setState({ ...f.helper.state, activeSegment: null, activeWordSourcePosition: null, openReaderRun: null });
      const next = f.range('second', 294 + offset, 354 + offset);
      const waiting = { ...f.helper.state, openReaderWaiting: true, openReaderWaitingRun: 1,
        activeSegment: { position: next, sourcePosition: next }, highlightGranularity: 'sentence' };
      f.helper.setState(waiting);
      f.helper.setState(waiting);
      expect(f.rendered).toHaveBeenLastCalledWith(waiting);
      expect(f.win.scrollTo).not.toHaveBeenCalled();
      f.deps.segmentTiming = () => 'real';
      f.push(next);
      expect(f.win.scrollTo).not.toHaveBeenCalled();
      f.deps.wordTiming = () => 'real';
      f.push(next, f.range('first word', 294 + offset, 314 + offset));
      if (offset) expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1020, behavior: 'smooth' });
      else expect(f.win.scrollTo).not.toHaveBeenCalled();
      f.push(next, f.range('next line', 314 + offset, 334 + offset));
      expect(f.top()).toBe(1020 + offset);
    } finally { f.module.dispose(); }
  });
  it('does not restart an unfinished scroll when the next sentence continues on the line (#693)', () => {
    const f = lines();
    try {
      f.push(f.range('first', 260, 320), f.range('last word', 300, 320));
      expect(f.top()).toBe(1006);
      const next = f.range('second', 298, 360);
      f.deps.wordTiming = () => 'none';
      f.helper.setState({ active: true, popupOpen: true, openReaderWaiting: true, openReaderWaitingRun: 1,
        activeSegment: { sourcePosition: next }, activeWordSourcePosition: null });
      f.push(next);
      f.deps.wordTiming = () => 'real';
      f.push(next, f.range('taller word', 298, 320));
      expect(f.win.scrollTo).toHaveBeenCalledOnce();
    } finally { f.module.dispose(); }
  });
  it.each(['first Play', 'Skip or Jump', 'Word off', 'wordless', 'explicit return', 'sentence style'])(
    'still locates the waiting sentence on %s (#693)', kind => {
      const f = lines();
      try {
        if (kind !== 'first Play') f.push(f.range('first', 254, 314), f.range('last word', 294, 314));
        if (kind === 'Word off') f.deps.wordShown = () => false;
        if (kind === 'sentence style') f.mode('sentence');
        f.deps.wordTiming = () => 'none';
        f.deps.segmentTiming = () => kind === 'wordless' ? 'stand-in' : 'none';
        const next = f.range('second', 600, 660);
        const waiting = { active: true, popupOpen: true, openReaderWaiting: true,
          openReaderWaitingRun: kind === 'Skip or Jump' ? 2 : 1,
          activeSegment: { position: next, sourcePosition: next }, activeWordSourcePosition: null };
        f.helper.setState(waiting);
        if (kind === 'explicit return') {
          expect(f.win.scrollTo).not.toHaveBeenCalled();
          f.module.locate(f.reader);
        }
        expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1318, behavior: 'smooth' });
      } finally { f.module.dispose(); }
    });
  it('locates a deferred sentence once if Pause or an error stops speech before the first word (#693)', () => {
    const f = lines();
    try {
      f.push(f.range('first', 254, 314), f.range('last word', 294, 314));
      f.deps.wordTiming = () => 'none';
      f.deps.segmentTiming = () => 'none';
      const waiting = { active: true, popupOpen: true, openReaderWaiting: true, openReaderWaitingRun: 1,
        activeSegment: { sourcePosition: f.range('second', 1200, 1260) }, activeWordSourcePosition: null };
      f.helper.setState(waiting);
      expect(f.win.scrollTo).not.toHaveBeenCalled();
      f.helper.setState({ ...waiting, paused: true });
      f.helper.setState({ ...waiting, paused: true });
      expect(f.win.scrollTo.mock.calls).toEqual([[0, 1000], [{ top: 1918, behavior: 'smooth' }]]);
    } finally { f.module.dispose(); }
  });
  it('falls back once when delayed audio arrives without word timings (#693)', () => {
    const f = lines();
    try {
      f.push(f.range('first', 254, 314), f.range('last word', 294, 314));
      f.deps.wordTiming = () => 'none';
      f.deps.segmentTiming = () => 'none';
      const next = f.range('second', 600, 660);
      f.helper.setState({ active: true, popupOpen: true, openReaderWaiting: true, openReaderWaitingRun: 1,
        activeSegment: { position: next, sourcePosition: next }, activeWordSourcePosition: null });
      expect(f.win.scrollTo).not.toHaveBeenCalled();
      f.deps.segmentTiming = () => 'stand-in';
      f.push(next);
      f.deps.wordTiming = () => 'stand-in';
      f.push(next, next);
      expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1318, behavior: 'smooth' });
    } finally { f.module.dispose(); }
  });
  it('waits for the first word of a timed sentence, and places a wordless one as at every sentence', () => {
    const f = lines(); const key = f.range('s', 700, 760);
    f.deps.wordTiming = () => 'none';
    f.push(key);
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.deps.wordTiming = () => 'real';
    f.push(key, f.range('w1', 700, 720));
    expect(f.top()).toBe(1406);
    f.deps.wordTiming = () => 'stand-in'; f.deps.segmentTiming = () => 'stand-in';
    const next = f.range('next', 800, 860);
    f.push(next, next); f.push(next, next);
    expect(f.win.scrollTo).toHaveBeenCalledTimes(2);
    // The whole 60 px sentence: 940 px free, 282 above
    expect(f.top()).toBe(1800 - 282);
    expect(f.module.inspect(f.reader)).toMatchObject({ words: 'sentence' });
    f.module.dispose();
  });
  it('scrolls at every sentence with the Word switch off, and places the line when it comes back on', () => {
    const f = lines(); const key = f.range('s', 700, 760);
    f.deps.wordShown = () => false;
    f.push(key, f.range('w3', 720, 740)); f.push(key, f.range('w4', 740, 760));
    expect(f.win.scrollTo).toHaveBeenCalledTimes(1);
    expect(f.top()).toBe(1700 - 282);
    f.deps.wordShown = () => true; f.module.refresh();
    expect(f.win.scrollTo).toHaveBeenCalledTimes(2);
    expect(f.top()).toBe(1740 - 294);
    f.module.dispose();
  });
  it('places the line again on a return', () => {
    const f = lines(); const key = f.range('s', 700, 760);
    f.push(key, f.range('w1', 700, 720));
    f.view.lockPositionToReadAloud(); f.push(key, 'w1');
    expect(f.win.scrollTo).toHaveBeenCalledTimes(2);
    expect(f.top()).toBe(1406);
    f.module.dispose();
  });
  it('recovers only the clipped automatic pane when a split changes height (#516)', () => {
    const a = fixture(), b = fixture();
    Object.assign(a.reader._internalReader, { _secondaryView: b.view });
    a.mode('line');
    a.module.attach(a.reader);
    for (const f of [a, b]) {
      f.win.scrollY = 810;
      f.win.document.documentElement.clientHeight = 800;
      f.push(f.range('s', 390, 410), f.range('word', 390, 410));
    }
    b.view.navigateToNextPage();
    b.win.scrollTo.mockClear();
    for (const f of [a, b]) {
      f.win.document.documentElement.clientHeight = 700;
      f.win.dispatchEvent(new Event('resize'));
      expect(f.win.scrollTo).not.toHaveBeenCalled();
      f.win.document.documentElement.clientHeight = 300;
      f.win.dispatchEvent(new Event('resize'));
      f.push('s', f.range('next', 390, 410));
      f.win.dispatchEvent(new Event('focus'));
    }
    expect(a.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1060, behavior: 'smooth' });
    expect(b.win.scrollTo).not.toHaveBeenCalled();
    expect(a.deps.intents.mode(a.reader)).toBe('P');
    a.module.dispose();
  });

  it('remeasures a clamped line under a Bottom bar but does not move a paused view (#516)', () => {
    const f = lines();
    f.win.scrollY = 0;
    f.deps.covered = () => ({ top: 0, bottom: 34 });
    f.push(f.range('s', 250, 270), f.range('w1', 250, 270));
    expect(f.win.scrollTo).not.toHaveBeenCalled(); // Clamped to the beginning.
    f.win.document.documentElement.clientHeight = 290;
    f.push('s', f.range('w2', 250, 270));
    expect(f.top()).toBeCloseTo(250 - (290 - 34 - 20) * 0.3);
    f.helper.setState({ ...f.helper.state, paused: true });
    f.win.scrollTo.mockClear();
    f.win.document.documentElement.clientHeight = 160;
    f.win.dispatchEvent(new Event('resize'));
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.module.dispose();
  });

  it('turns a paginated page only when the word leaves it, to the word', () => {
    const f = lines('paginated'); const key = f.range('span', 100, 300);
    f.push(key, f.range('pw1', 100, 120)); f.push(key, f.range('pw2', 280, 300));
    expect(f.nativeNavigate).not.toHaveBeenCalled();
    f.push(key, f.range('pw3', 1100, 1120));
    expect(f.nativeNavigate).toHaveBeenCalledTimes(1);
    expect(f.nativeNavigate).toHaveBeenLastCalledWith('pw3', expect.objectContaining({ block: 'start' }));
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.deps.wordTiming = () => 'stand-in'; f.deps.segmentTiming = () => 'stand-in';
    f.push(f.range('page', 100, 150));
    expect(f.nativeNavigate).toHaveBeenCalledTimes(2);
    expect(f.nativeNavigate).toHaveBeenLastCalledWith('page', expect.anything());
    f.module.dispose();
  });
});


describe('EPUB under a docked bar (#135)', () => {
  it('scrolls a sentence out from under the Top bar and the Bottom bar in a scrolled EPUB', () => {
    const top = fixture(); const covered = vi.fn(() => ({ top: 34, bottom: 0 })); top.deps.covered = covered;
    top.module.attach(top.reader);
    top.push(top.range('high', 10, 40));
    // The window's box in the reader document: the iframe's top, the document's client height
    expect(covered).toHaveBeenCalledWith(top.view._iframe, { top: 41, bottom: 1041 });
    // 966 px left uncovered: its center on the sentence's, 34 px below the window's top
    expect(top.win.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1025 - 483 - 34 }));
    expect(top.module.inspect(top.reader)).toMatchObject({ covered: { top: 34, bottom: 0 } });
    const bottom = fixture(); bottom.deps.covered = () => ({ top: 0, bottom: 34 });
    bottom.module.attach(bottom.reader);
    bottom.push(bottom.range('edge', 950, 1000));
    expect(bottom.win.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1975 - 483 }));
  });
  it('leaves a paginated EPUB alone: a page cannot scroll out from under a bar', () => {
    const f = fixture(); f.view.flowMode = 'paginated'; f.deps.covered = () => ({ top: 34, bottom: 0 });
    f.module.attach(f.reader);
    f.push(f.range('a', 10, 40));
    expect(f.nativeNavigate).not.toHaveBeenCalled();
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    expect(f.module.inspect(f.reader)).toMatchObject({ covered: { top: 0, bottom: 0 } });
  });
  it('keeps manual intent regardless of whether a bar covers the sentence', () => {
    vi.useFakeTimers();
    for (const covered of [{ top: 0, bottom: 0 }, { top: 0, bottom: 34 }]) {
      const f = fixture(); f.deps.covered = () => covered;
      f.module.attach(f.reader); f.push(f.range('a', 100, 150)); f.view.navigateToNextPage();
      f.range('a', 970, 995); f.win.dispatchEvent(new Event('scroll')); vi.runAllTimers();
      expect(f.module.inspect(f.reader).following).toBe(false);
      f.module.dispose();
    }
    vi.runAllTimers(); vi.useRealTimers();
  });
});


describe('persistent manual EPUB follow (#153)', () => {
  it.each(['scrolled', 'paginated'])('keeps manual across sessions and supports one-time return in %s', flow => {
    const f = fixture(); f.view.flowMode = flow; f.module.attach(f.reader);
    f.push(f.range('a', 1200, 1300)); f.module.manual(f.reader);
    f.helper.setState({ ...f.helper.state, paused: true });
    f.win.scrollTo.mockClear(); f.nativeNavigate.mockClear();
    f.helper.setState({ ...f.helper.state, paused: false });
    f.helper.setState({ active: false, popupOpen: false }); f.push(f.range('b', 1400, 1500));
    expect(f.module.automatic(f.reader)).toBe(false);
    expect(f.win.scrollTo).not.toHaveBeenCalled(); expect(f.nativeNavigate).not.toHaveBeenCalled();
    f.module.locate(f.reader);
    expect(f.module.automatic(f.reader)).toBe(false);
    expect(flow === 'scrolled' ? f.win.scrollTo : f.nativeNavigate).toHaveBeenCalled();
    f.helper.setState({ ...f.helper.state, paused: true });
    f.module.locate(f.reader, true);
    expect(f.module.automatic(f.reader)).toBe(true); expect(f.helper.state.paused).toBe(true);
    f.module.dispose();
  });
});


it('keeps the EPUB default snapshot through a change received before playback', () => {
  let initial = false;
  const intents = createFollowIntents(() => initial);
  const first = fixture(intents); first.module.attach(first.reader);
  initial = true;
  const second = fixture(intents); second.module.attach(second.reader);
  try {
    first.push(first.range('first', 2000, 2100)); second.push(second.range('second', 2000, 2100));
    expect(first.module.automatic(first.reader)).toBe(false);
    expect(first.win.scrollTo).not.toHaveBeenCalled();
    expect(second.module.automatic(second.reader)).toBe(true);
    expect(second.win.scrollTo).toHaveBeenCalled();
    first.module.locate(first.reader, true); second.module.manual(second.reader);
    expect(first.module.automatic(first.reader)).toBe(true);
    expect(second.module.automatic(second.reader)).toBe(false);
  } finally { first.module.dispose(); second.module.dispose(); }
});

/**
 * Issue #188: web snapshots and Reading Mode run the same ReadAloud helper as
 * EPUB, with no flowMode. The fixture's helper copies Zotero's lock logic
 * (reader.js 53345-53440 in 11.0): a new session and a Resume with the
 * sentence on screen re-lock, and setPositionLocked acts only on an active
 * state.
 */
function snapshotFixture() {
  const f = fixture();
  (f.view as any).flowMode = undefined;
  (f.view as any).flow = undefined;
  const helper: any = f.helper;
  helper.setState = function (state: any) {
    const previous = this.state;
    this.state = state;
    if (state.active && !previous?.active) this.positionLocked = true;
    if (state.active && previous?.paused && !state.paused) this.positionLocked = true;
    if (this.positionLocked && state.activeSegment && previous?.activeSegment !== state.activeSegment) f.nativeNavigate('native');
    f.rendered(state);
    return 'render-result';
  };
  helper.setPositionLocked = function (locked: boolean) {
    if (this.state?.active) this.positionLocked = locked;
  };
  return f;
}

describe('M on a web snapshot and in Reading Mode (#188)', () => {
  it('attaches to a snapshot view, which has no flowMode, and reports it', () => {
    const f = snapshotFixture();
    expect(f.module.attach(f.reader)).toBe(true);
    expect(f.module.inspect(f.reader)).toMatchObject({ kind: 'snapshot', patched: true });
    f.module.dispose();
  });

  it('keeps M through Go to reading position and offscreen starts', () => {
    const f = snapshotFixture(); f.module.attach(f.reader);
    f.push(f.range('a', 1200, 1300)); f.module.manual(f.reader);
    f.win.scrollTo.mockClear(); f.nativeNavigate.mockClear();

    // Go to reading position: returns once, keeps M
    f.module.locate(f.reader);
    expect(f.win.scrollTo).toHaveBeenCalledTimes(1);
    expect(f.module.automatic(f.reader)).toBe(false);
    f.win.scrollTo.mockClear();
    f.push(f.range('b', 1400, 1500));
    expect(f.win.scrollTo).not.toHaveBeenCalled();

    // Pause, then resume with the sentence still below the view
    f.helper.setState({ ...f.helper.state, paused: true });
    f.helper.setState({ ...f.helper.state, paused: false });
    f.push(f.range('c', 1600, 1700));

    // Stop, then play again
    f.helper.setState({ active: false, popupOpen: true });
    f.push(f.range('d', 1800, 1900));

    // A bare scrollTo(x, y) is the pause stopping a smooth scroll where it is; a placement passes options
    expect(f.win.scrollTo.mock.calls.filter((call: unknown[]) => typeof call[0] === 'object')).toEqual([]);
    expect(f.nativeNavigate).not.toHaveBeenCalled();
    expect(f.module.automatic(f.reader)).toBe(false);
    f.module.dispose();
  });

  it('enters M on a scroll by hand, so the Player shows the page as it is', () => {
    const f = snapshotFixture();
    // The registered handler, with a trusted-shaped event (see the selection test above)
    const handlers: Record<string, (e: any) => void> = {};
    f.view.iframeDocument.addEventListener = (type: string, fn: (e: any) => void) => { handlers[type] = fn; };
    f.module.attach(f.reader);
    f.push(f.range('a', 1200, 1300));
    expect(f.module.automatic(f.reader)).toBe(true);
    handlers.wheel({ deltaX: 0, deltaY: 100, ctrlKey: false, metaKey: false });
    expect(f.module.automatic(f.reader)).toBe(false);
    f.module.dispose();
  });

  it('follows in A with the scroll style, as an EPUB in scrolled layout does', () => {
    const f = snapshotFixture(); f.module.attach(f.reader);
    f.push(f.range('a', 1200, 1300));
    expect(f.win.scrollTo).toHaveBeenCalled();
    expect(f.nativeNavigate).not.toHaveBeenCalled();
    f.module.dispose();
  });

  it('places a sentence through Zotero\'s navigation on a page that scrolls inside an element', () => {
    const f = snapshotFixture();
    Object.assign(f.view.iframeDocument.documentElement, { scrollHeight: 1000, clientHeight: 1000 });
    f.module.attach(f.reader);
    f.push(f.range('a', 1200, 1300));
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    expect(f.nativeNavigate).toHaveBeenCalledWith('a', expect.objectContaining({ block: 'center', skipHistory: true }));
    f.module.dispose();
  });

  it('navigates each highlighted line inside the scrolling element, even after the element moves', () => {
    const f = snapshotFixture();
    Object.assign(f.view.iframeDocument.documentElement, { scrollHeight: 1000 });
    f.mode('line');
    f.module.attach(f.reader);
    // A collapsed range at a soft wrap can resolve to the previous line.
    Object.assign(f.helper, { _collapseToStart: () => 'previous-line-end' });
    const sentence = f.range('sentence', 100, 1250);
    f.push(sentence, f.range('first', 100, 120));
    // Element navigation has scrolled both words on the first line by 80 px.
    f.range('first', 20, 40);
    f.push(sentence, f.range('second', 20, 40));
    f.push(sentence, f.range('later', 1120, 1140));
    expect(f.nativeNavigate.mock.calls.map(call => call[0])).toEqual(['first', 'later']);
    expect(f.nativeNavigate).toHaveBeenLastCalledWith('later', expect.objectContaining({ block: 'center', behavior: 'instant' }));
    expect(f.win.scrollTo).not.toHaveBeenCalled();
  });

  it('follows a Reading Mode view, including one switched on after the attach', () => {
    const base = snapshotFixture();
    const sdt = snapshotFixture();
    const pdf = { _pages: [], _readAloudPositionLocked: true };
    const pushes: string[] = [];
    const push = function () { pushes.push('pushed'); };
    const internal: any = { _primaryView: pdf, _primarySDTView: null, _pushReadAloudToViews: push };
    const reader = { _window: {}, _internalReader: internal };
    expect(base.module.attach(reader)).toBe(false);
    // Reading Mode on: Zotero makes the SDT view, then pushes the state to its views
    internal._primarySDTView = sdt.view;
    internal._pushReadAloudToViews();
    expect(pushes).toEqual(['pushed']);
    expect(base.module.inspect({ _internalReader: { _lastView: sdt.view } })).toMatchObject({ kind: 'reading-mode', patched: true });
    // The PDF view under it is left to the PDF follower
    expect(pdf._readAloudPositionLocked).toBe(true);
    base.module.dispose();
    expect(internal._pushReadAloudToViews).toBe(push);
  });
});

it.each(['scrolled', 'paginated'])('keeps the reference pane still in a split %s EPUB', flow => {
  const a = fixture(), b = fixture();
  a.view.flowMode = b.view.flowMode = flow;
  Object.assign(a.reader._internalReader, { _secondaryView: b.view, _lastView: a.view });
  a.module.attach(a.reader);
  const push = () => { a.push(a.range('a', 1500, 1600)); b.push(b.range('b', 1500, 1600)); };
  const move = (f: typeof a) => flow === 'paginated' ? f.nativeNavigate : f.win.scrollTo;
  try {
    push();
    a.view.navigateToNextPage();
    move(a).mockClear(); move(b).mockClear();
    a.module.locate(a.reader);
    expect(move(a)).not.toHaveBeenCalled();
    expect(move(b)).toHaveBeenCalledOnce();
    b.view.navigateToNextPage();
    move(a).mockClear(); move(b).mockClear();
    a.module.locate(a.reader);
    // The second pane was browsed last, even if Zotero's keyboard focus stayed in the first.
    expect(move(a)).not.toHaveBeenCalled();
    expect(move(b)).toHaveBeenCalledOnce();
  } finally { a.module.dispose(); }
});


it('attaches the new split pane when its document is ready while reading is paused', async () => {
  const a = fixture(), b = fixture();
  let ready!: () => void;
  Object.assign(b.view, { initializedPromise: new Promise<void>(resolve => { ready = resolve; }) });
  const internal = Object.assign(a.reader._internalReader, {
    _secondaryView: null as typeof a.view | null,
    _pushReadAloudToViews() {},
    _createView: () => b.view,
  });
  a.module.attach(a.reader);
  a.push(a.range('a', 100, 200));
  internal._secondaryView = internal._createView();
  ready();
  await Promise.resolve();
  b.view.navigateToNextPage();
  expect(a.deps.intents.mode(a.reader)).toBe('P');
  a.module.dispose();
});

function scrollingArticle(height: number) {
  const f = snapshotFixture();
  const article = {
    scrollLeft: 0, scrollTop: 0, scrollHeight: 4000, scrollWidth: 700, clientWidth: 700, clientHeight: height,
    clientLeft: 0, clientTop: 0, scrollTo: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 715, bottom: height }),
  };
  Object.assign(f.view.iframeDocument.documentElement, { scrollHeight: 1000 });
  f.win.getComputedStyle = () => ({ overflowY: 'auto' });
  const resolve = f.view.toDisplayedRange.bind(f.view);
  f.view.toDisplayedRange = selector => Object.assign(resolve(selector), { startContainer: { parentElement: article } });
  return { ...f, article };
}

it.each(['outside', 'sentence'] as const)('keeps timed words of a tall article sentence visible in %s (#384)', mode => {
  const f = scrollingArticle(500);
  f.mode(mode);
  f.module.attach(f.reader);
  const sentence = f.range('s', 100, 1300);
  f.push(sentence, f.range('first', 100, 120));
  f.article.scrollTo.mockClear();
  f.push(sentence, f.range('last', 1260, 1280));
  expect(f.article.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1020 }));
  f.module.dispose();
});

it('applies the reading line and actual clipping edges of the scrolling element (#384)', () => {
  const f = scrollingArticle(500);
  f.line(30);
  f.mode('outside');
  f.module.attach(f.reader);
  f.push(f.range('clipped', 620, 640));
  expect(f.article.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 476 }));
  f.mode('line');
  f.line(100);
  f.push(f.range('sentence', 1200, 1300), f.range('word', 1260, 1280));
  expect(f.article.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 780, behavior: 'instant' }));
  expect(f.win.scrollTo).not.toHaveBeenCalled();
  f.module.dispose();
});

it('releases only the pane whose internal scrollbar was pressed (#407)', () => {
  const a = scrollingArticle(500), b = scrollingArticle(500);
  Object.assign(a.reader._internalReader, { _secondaryView: b.view });
  const handlers: Record<string, (event: any) => void> = {};
  b.view.iframeDocument.addEventListener = (type: string, listener: (event: any) => void) => { handlers[type] = listener; };
  a.module.attach(a.reader);
  b.push(b.range('text', 20, 50));
  const click = (clientX: number) => handlers.pointerdown({ button: 0, target: b.article, clientX, clientY: 200 });
  click(600);
  expect(a.deps.intents.mode(a.reader)).toBe('A');
  click(706);
  expect(a.deps.intents.mode(a.reader)).toBe('P');
  expect(a.deps.intents.get(a.reader, b.view).automatic).toBe(false);
  a.module.dispose();
});

it('places the whole waiting sentence in line mode before any timed word (#408)', () => {
  const f = fixture();
  try {
    f.mode('line');
    f.module.attach(f.reader);
    f.push(f.range('before', 900, 980));
    f.helper.setState({ ...f.helper.state, paused: true });
    f.win.scrollTo.mockClear();
    const key = f.range('target', 1400, 1500);
    const waiting = { active: true, popupOpen: true, paused: true, openReaderWaiting: true,
      activeSegment: { position: key, sourcePosition: key }, activeWordSourcePosition: null };
    f.helper.setState(waiting);
    f.helper.setState(waiting);
    expect(f.win.scrollTo).toHaveBeenCalledOnce();
    expect(f.module.inspect(f.reader).words).toBe('sentence');
    f.module.manual(f.reader);
    f.win.scrollTo.mockClear();
    f.helper.setState({ ...waiting, activeSegment: { sourcePosition: f.range('manual', 1800, 1900) } });
    expect(f.win.scrollTo).not.toHaveBeenCalled();
  } finally { f.module.dispose(); }
});

it.each(['visible', 'newer', 'manual', 'withdrawn', 'closed'])(
  'finishes only the current paused waiting placement after a hidden EPUB returns — %s (#604)', mode => {
    const f = fixture();
    try {
      f.module.attach(f.reader);
      f.push(f.range('before', 600, 680));
      f.helper.setState({ ...f.helper.state, paused: true });
      f.win.scrollTo.mockClear();
      f.win.document.hidden = true;
      const waiting = { active: true, popupOpen: true, paused: true, openReaderWaiting: true,
        activeSegment: { sourcePosition: f.range('target', 2000, 2100) } };
      f.helper.setState(waiting);
      f.helper.setState(waiting);
      expect(f.module.inspect(f.reader).pending).toBe(true);
      expect(f.win.scrollTo).not.toHaveBeenCalled();
      const next = { sourcePosition: f.range('new', 3000, 3100) };
      if (mode === 'newer') f.helper.setState({ ...waiting, activeSegment: next });
      if (mode === 'withdrawn') f.helper.setState({ ...waiting, activeSegment: next, openReaderWaiting: false });
      if (mode === 'closed') f.helper.setState({ active: false, popupOpen: false });
      if (mode === 'manual') f.view.navigateToNextPage();
      f.win.scrollTo.mockClear();
      f.win.document.hidden = false;
      f.win.document.dispatchEvent(new Event('visibilitychange'));
      f.win.dispatchEvent(new Event('focus'));
      f.win.dispatchEvent(new Event('resize'));
      if (mode === 'visible' || mode === 'newer') {
        expect(f.win.scrollTo).toHaveBeenCalledOnce();
        expect(f.win.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: mode === 'newer' ? 3550 : 2550 }));
        expect(f.helper.state.paused).toBe(true);
      } else expect(f.win.scrollTo).not.toHaveBeenCalled();
      expect(f.module.inspect(f.reader).pending).toBe(false);
    } finally { f.module.dispose(); }
  });

it('attaches Highlight before capturing a new helper and skips later broadcasts (#515)', () => {
  const a = fixture(), b = fixture();
  const internal = Object.assign(a.reader._internalReader, {
    _secondaryView: null as typeof b.view | null, _pushReadAloudToViews() {},
  });
  const attachHighlight = vi.fn(() => {
    if (internal._secondaryView) expect(Object.hasOwn(b.helper, 'setState')).toBe(false);
  });
  const deps = { ...a.deps, attachHighlight };
  const follow = createDOMFollow(deps);
  follow.attach(a.reader);
  attachHighlight.mockClear();
  internal._secondaryView = b.view;
  internal._pushReadAloudToViews();
  internal._pushReadAloudToViews();
  follow.attach(a.reader);
  expect(attachHighlight).toHaveBeenCalledExactlyOnceWith(a.reader);
  expect(a.deps.error).not.toHaveBeenCalled();
  follow.dispose();
});

describe('snapshot article inside a scrolling document (#517)', () => {
  function nested(rootHeight: number, top = 100) {
    const f = scrollingArticle(300);
    const root = f.view.iframeDocument.documentElement;
    Object.assign(root, { clientHeight: 800, scrollHeight: rootHeight });
    f.win.innerHeight = 800;
    f.win.scrollY = 0;
    f.article.scrollHeight = 2300;
    f.article.getBoundingClientRect = () => ({
      left: 0, right: 715, top: top - f.win.scrollY, bottom: top - f.win.scrollY + f.article.clientHeight,
    });
    f.win.scrollTo.mockImplementation((options: { top: number }) => {
      if (typeof options === 'object') f.win.scrollY = options.top;
    });
    const at = (key: string, y: number) => {
      f.range(key, 0, 20);
      f.view.toDisplayedRange(key).getClientRects = () => {
        const line = f.article.getBoundingClientRect().top + y - f.article.scrollTop;
        return [{ top: line, bottom: line + 20, left: 20, right: 100, width: 80, height: 20 }];
      };
      return key;
    };
    f.mode('line');
    f.module.attach(f.reader);
    return { ...f, at };
  }

  it.each([800, 1200])('places the waiting sentence inside the article at root height %i', height => {
    const f = nested(height);
    const key = f.at('sentence', 450);
    f.helper.setState({ active: true, popupOpen: true, openReaderWaiting: true, activeSegment: { sourcePosition: key } });
    expect(f.article.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 310, behavior: 'instant' });
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.module.dispose();
  });

  it('uses the visible article below a docked bar, including a timed line and Return once in M', () => {
    const f = nested(1800, 100);
    f.win.scrollY = 200;
    f.deps.covered = () => ({ top: 34, bottom: 0 });
    f.mode('outside');
    const visible = f.at('visible', 160);
    f.push(visible);
    expect(f.article.scrollTo).not.toHaveBeenCalled();
    const clipped = f.at('clipped', 450);
    f.push(clipped);
    // Article coordinates 134–300 remain visible. A 20 px line centers at 207–227.
    expect(f.article.scrollTo).toHaveBeenCalledWith({ top: 243, behavior: 'instant' });
    f.mode('line');
    f.push(clipped, f.at('word', 500));
    expect(f.article.scrollTo).toHaveBeenLastCalledWith({ top: 293, behavior: 'instant' });
    f.module.manual(f.reader);
    f.article.scrollTo.mockClear();
    f.win.scrollTo.mockClear();
    f.module.locate(f.reader);
    f.push(f.at('another', 780), f.at('later', 780));
    expect(f.article.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 293, behavior: 'instant' });
    expect(f.module.automatic(f.reader)).toBe(false);
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.module.dispose();
  });

  it.each([[100, 200, 10, 300], [600, 0, 2270, 300], [900, 0, 10, 900]])(
    'reveals an article edge when inner scrolling would clamp (top %i, scroll %i, word %i, height %i)', (top, scrollY, y, height) => {
      const f = nested(1800, top);
      f.win.scrollY = scrollY;
      f.article.clientHeight = height;
      f.article.scrollTo.mockImplementation(({ top }) => { f.article.scrollTop = top; });
      f.push(f.at('sentence', y), f.at('word', y));
      const rect = f.view.toDisplayedRange('word').getClientRects()[0];
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.bottom).toBeLessThanOrEqual(800);
      f.module.dispose();
    });

  it.each([1200, -500])('reveals an offscreen article at y %i and measures again before placing its word', top => {
    const initial = top < 0 ? 900 : 0;
    const f = nested(2600, top + initial);
    f.win.scrollY = initial;
    f.deps.covered = () => ({ top: 34, bottom: 34 });
    f.push(f.at('s', 450), f.at('w', 450));
    expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ behavior: 'instant' }));
    const bounds = f.article.getBoundingClientRect();
    expect(bounds.top).toBeGreaterThanOrEqual(34);
    expect(bounds.bottom).toBeLessThanOrEqual(766);
    expect(f.article.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 310, behavior: 'instant' });
    expect(f.win.scrollTo.mock.invocationCallOrder[0]).toBeLessThan(f.article.scrollTo.mock.invocationCallOrder[0]);
    expect(f.deps.error).not.toHaveBeenCalled();
    f.module.dispose();
  });
});

describe('DOM Return once during a configured pause (#526)', () => {
  const idle = { popupOpen: true, active: true, activeSegment: null };
  const sentence = (key: string) => ({ ...idle, activeSegment: { sourcePosition: key } });

  it('returns immediately to the retained sentence in M and leaves the following sentence alone', () => {
    const f = fixture();
    f.module.attach(f.reader);
    f.module.manual(f.reader);
    f.win.scrollTo.mockClear();
    f.helper.setState(sentence(f.range('previous', 1200, 1220)));
    f.module.locate(f.reader);
    expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ behavior: 'smooth', top: 1710 });
    f.win.scrollTo.mockClear();
    f.helper.setState(idle);
    f.helper.setState(idle);
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    const renders = f.rendered.mock.calls.length;
    f.module.locate(f.reader);
    expect.soft(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ behavior: 'smooth', top: 1710 });
    expect(f.helper.state).toBe(idle);
    expect(f.rendered).toHaveBeenCalledTimes(renders);
    f.win.scrollTo.mockClear();
    f.helper.setState({ ...sentence(f.range('next', 2800, 2820)), openReaderWaiting: true });
    f.push('next');
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    expect(f.module.automatic(f.reader)).toBe(false);
    f.module.dispose();
  });

  it('targets only the following pane in P and the last pane used in M', () => {
    const a = fixture(), b = fixture();
    Object.assign(a.reader._internalReader, { _secondaryView: b.view });
    a.module.attach(a.reader);
    for (const f of [a, b]) {
      f.push(f.range('previous', 1200, 1220));
      f.helper.setState(idle);
    }
    b.view.navigateToNextPage();
    a.win.scrollTo.mockClear(); b.win.scrollTo.mockClear();
    a.module.locate(a.reader);
    expect(a.win.scrollTo).toHaveBeenCalledOnce();
    expect(b.win.scrollTo).not.toHaveBeenCalled();
    expect(a.deps.intents.mode(a.reader)).toBe('P');
    a.view.navigateToNextPage();
    b.view.navigateToNextPage();
    a.win.scrollTo.mockClear(); b.win.scrollTo.mockClear();
    a.module.locate(a.reader);
    expect(a.win.scrollTo).not.toHaveBeenCalled();
    expect(b.win.scrollTo).toHaveBeenCalledOnce();
    expect(a.deps.intents.mode(a.reader)).toBe('M');
    a.module.dispose();
  });

  it('never transfers a hidden gap return to a superseding DOM Skip', () => {
    const f = fixture();
    f.module.attach(f.reader);
    f.module.manual(f.reader);
    f.win.scrollTo.mockClear();
    f.push(f.range('old', 1200, 1220));
    f.helper.setState(idle);
    f.win.document.hidden = true;
    f.module.locate(f.reader);
    f.win.document.hidden = false;
    f.helper.setState({ ...sentence(f.range('skip', 2500, 2520)), lastSkipGranularity: 'sentence' });
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.module.dispose();
  });

  it.each(['close', 'withdrawal', 'new list'])('drops the previous target on %s and waits for the new landing', reason => {
    const f = fixture();
    f.module.attach(f.reader);
    f.module.manual(f.reader);
    const segments: unknown[] = [];
    f.helper.setState({ ...sentence(f.range('old', 1200, 1220)), segments, openReaderWaiting: reason === 'withdrawal' });
    if (reason === 'close') f.helper.setState({ active: false, popupOpen: false });
    f.helper.setState({ ...idle, segments: reason === 'new list' ? [] : segments });
    f.win.scrollTo.mockClear();
    f.module.locate(f.reader);
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    f.helper.setState({ ...sentence(f.range('new', 2800, 2820)), openReaderWaiting: true });
    expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 3310, behavior: 'smooth' });
    f.module.dispose();
  });
});

describe('temporary manual follow in DOM views (#664)', () => {
  it.each(['scrolled', 'paginated'])('waits for natural advance past a visible sentence in %s', flow => {
    const f = fixture();
    let time = 0;
    Object.assign(f.deps, { now: () => time });
    f.view.flowMode = flow;
    f.module.attach(f.reader);
    f.push(f.range('a', 10, 40)); f.view.navigateToNextPage();
    f.range('a', -50, -1);
    time += 500;
    f.push(f.range('b', 990, 1030));
    expect(f.module.automatic(f.reader)).toBe(false);
    f.win.scrollTo.mockClear(); f.nativeNavigate.mockClear();
    f.push(f.range('c', 1100, 1130));
    expect(f.module.automatic(f.reader)).toBe(true);
    expect(flow === 'paginated' ? f.nativeNavigate : f.win.scrollTo).toHaveBeenCalledOnce();
  });

  it('keeps a page key held across an advance and never scrolls just on release', () => {
    const f = fixture();
    let time = 0;
    Object.assign(f.deps, { now: () => time });
    const handlers: Record<string, (event: any) => void> = {};
    f.view.iframeDocument.addEventListener = (type: string, listener: (event: any) => void) => { handlers[type] = listener; };
    f.module.attach(f.reader);
    f.push(f.range('a', 10, 30));
    handlers.keydown({ key: 'PageDown', isTrusted: true });
    expect(f.module.automatic(f.reader)).toBe(false);
    time += 500;
    f.push(f.range('b', 80, 100));
    f.win.dispatchEvent(Object.assign(new Event('keyup'), { key: 'PageDown' }));
    expect(f.module.automatic(f.reader)).toBe(false);
    f.push(f.range('c', 150, 170));
    expect(f.module.automatic(f.reader)).toBe(true);
  });

  it('retains temporary M across offscreen resume, Skip and Jump until a visible natural advance', () => {
    const f = fixture();
    let time = 0;
    Object.assign(f.deps, { now: () => time });
    f.module.attach(f.reader);
    const say = (key: string, run: number, paused = false) => f.helper.setState({
      active: true, popupOpen: true, paused, openReaderRun: run,
      activeSegment: { sourcePosition: f.range(key, 1100, 1120) },
    });
    say('a', 1); f.view._onManualNavigation(); time += 500;
    say('a', 1, true); f.module.locate(f.reader); say('a', 1);
    say('skip', 2); say('jump', 3);
    expect(f.module.inspect(f.reader)).toMatchObject({ following: false, temporary: true });
    f.range('jump', 100, 120);
    say('next', 3);
    expect(f.module.automatic(f.reader)).toBe(true);
  });
});

it('uses the displayed line across same-line EPUB sentences and an intervening waiting mark (#664)', () => {
  const f = fixture();
  let time = 0;
  Object.assign(f.deps, { now: () => time });
  f.mode('line'); f.module.attach(f.reader);
  const first = f.range('a', 100, 120), second = f.range('b', 100, 140);
  f.push(first, f.range('one', 100, 120));
  f.view._onManualNavigation(); time += 500;
  f.win.scrollTo.mockClear();
  f.helper.setState({ ...f.helper.state, activeSegment: { sourcePosition: second }, openReaderWaiting: true });
  f.deps.wordTiming = () => 'none';
  f.push(second);
  f.deps.wordTiming = () => 'real';
  f.push(second, f.range('two', 100, 120));
  expect(f.module.automatic(f.reader)).toBe(false);
  expect(f.win.scrollTo).not.toHaveBeenCalled();
  f.push(second, f.range('three', 120, 140));
  expect(f.module.automatic(f.reader)).toBe(true);
  expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 630, behavior: 'smooth' });
});

it('waits for an actual new line when a paginated EPUB continues at the same height on the next page (#664)', () => {
  const f = fixture();
  let time = 0;
  Object.assign(f.deps, { now: () => time });
  f.mode('line'); f.view.flowMode = 'paginated'; f.module.attach(f.reader);
  const a = f.range('a', 80, 100), b = f.range('b', 80, 100);
  f.push(a, f.range('one', 80, 100));
  f.view._onManualNavigation(); time += 500;
  const word = f.range('next page', 80, 100);
  f.view.toDisplayedRange(word).getClientRects = () => [{ left: 810, right: 830, width: 20, top: 80, bottom: 100, height: 20 }];
  f.push(b, word);
  expect(f.module.automatic(f.reader)).toBe(true);
  expect(f.nativeNavigate).toHaveBeenCalledOnce();
});

it('ignores the part of a snapshot clipped inside an article and retries later (#664)', () => {
  const f = scrollingArticle(250);
  let time = 0;
  Object.assign(f.deps, { now: () => time });
  f.module.attach(f.reader);
  f.push(f.range('a', 100, 130)); f.view._onManualNavigation();
  time += 500;
  f.range('a', 260, 280); f.push(f.range('b', 200, 220));
  expect(f.module.automatic(f.reader)).toBe(false);
  f.push(f.range('c', 230, 250));
  expect(f.module.automatic(f.reader)).toBe(true);
});

it('protects the first boundary during asynchronous browsing and disregards its completion (#664)', async () => {
  const f = fixture();
  let time = 0;
  let finish!: () => void;
  const moving = new Promise<void>(resolve => { finish = resolve; });
  f.view.navigateToNextPage = () => moving;
  Object.assign(f.deps, { now: () => time });
  f.module.attach(f.reader);
  f.push(f.range('a', 10, 30));
  expect(f.view.navigateToNextPage()).toBe(moving);
  time += 500;
  f.push(f.range('b', 80, 100));
  expect(f.module.automatic(f.reader)).toBe(false);
  finish(); await moving; f.push('b');
  expect(f.module.automatic(f.reader)).toBe(false);
  f.push(f.range('c', 150, 170));
  expect(f.module.automatic(f.reader)).toBe(true);
});

it.each(['stand-in', 'off'])('falls back to sentence advances when word timing is %s (#664)', kind => {
  const f = fixture();
  let time = 0;
  Object.assign(f.deps, { now: () => time });
  f.mode('line'); f.deps.wordShown = () => kind !== 'off';
  if (kind === 'stand-in') f.deps.wordTiming = () => 'stand-in';
  f.module.attach(f.reader);
  f.push(f.range('a', 10, 30)); f.view._onManualNavigation(); time += 500;
  f.push('a', f.range('word', 10, 30));
  expect(f.module.automatic(f.reader)).toBe(false);
  f.push(f.range('b', 10, 30));
  expect(f.module.automatic(f.reader)).toBe(true);
});

describe('Follow at speech onset (#697)', () => {
  it.each(['scrolled', 'paginated', 'snapshot'])('checks the displayed sentence once at Play and resume in %s', flow => {
    const f = flow === 'snapshot' ? snapshotFixture() : fixture(createFollowIntents(() => false));
    if (flow !== 'snapshot') f.view.flowMode = flow;
    f.module.attach(f.reader);
    f.module.manual(f.reader);
    f.win.scrollTo.mockClear();
    const key = f.range('a', 1100, 1200);
    f.helper.setState({ active: true, popupOpen: true, openReaderWaiting: true, openReaderWaitingRun: 1,
      activeSegment: { sourcePosition: key } });
    expect(f.module.automatic(f.reader)).toBe(false);
    f.range(key, 100, 120);
    f.push(key);
    expect(f.module.inspect(f.reader)).toMatchObject({ following: true, reason: 'start' });
    expect(f.win.scrollTo).not.toHaveBeenCalled();
    expect(f.nativeNavigate).not.toHaveBeenCalled();
    f.module.manual(f.reader);
    f.push(key);
    f.push(f.range('next', 200, 220));
    expect(f.module.automatic(f.reader)).toBe(false);
    f.helper.setState({ ...f.helper.state, paused: true });
    f.push('next');
    expect(f.module.automatic(f.reader)).toBe(true);
    f.module.dispose();
  });

  it('uses the whole sentence to resume line following, then places the spoken line', () => {
    const f = fixture(createFollowIntents(() => false));
    f.mode('line'); f.module.attach(f.reader);
    f.push(f.range('a', 995, 1120), f.range('word', 1100, 1120));
    expect(f.module.automatic(f.reader)).toBe(true);
    expect(f.win.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1610, behavior: 'smooth' });
  });

  it.each(['explicit', 'held', 'settled', 'away', 'hidden'])('respects %s input during loading and never replays a missed start', kind => {
    const f = fixture();
    let time = 0;
    Object.assign(f.deps, { now: () => time });
    f.module.attach(f.reader);
    const key = f.range('a', 300, 340);
    f.helper.setState({ active: true, popupOpen: true, openReaderWaiting: true, openReaderWaitingRun: 1,
      activeSegment: { sourcePosition: key } });
    if (kind === 'explicit') f.module.manual(f.reader);
    else f.view._onManualNavigation();
    if (kind === 'away') f.range(key, -60, -5);
    if (kind === 'hidden') f.view.iframeDocument.hidden = true;
    if (kind !== 'held') time += 500;
    f.push(key);
    expect(f.module.automatic(f.reader)).toBe(kind === 'settled');
    time += 500;
    f.view.iframeDocument.hidden = false;
    f.range(key, 300, 340);
    f.module.refresh(); f.push(key);
    expect(f.module.automatic(f.reader)).toBe(kind === 'settled');
    f.helper.setState({ ...f.helper.state, paused: true });
    f.push(key);
    expect(f.module.automatic(f.reader)).toBe(true);
  });

  it('keeps the reference pane across Stop and checks each manual pane at its own destination', () => {
    const intents = createFollowIntents(() => false);
    const a = fixture(intents), b = fixture();
    Object.assign(a.reader._internalReader, { _secondaryView: b.view });
    a.module.attach(a.reader);
    const say = (run: number) => {
      for (const f of [b, a]) f.helper.setState({ active: true, popupOpen: true, openReaderRun: run,
        activeSegment: { sourcePosition: 'sentence' } });
    };
    a.range('sentence', 900, 930); b.range('sentence', 1300, 1330);
    say(1);
    expect(intents.mode(a.reader)).toBe('P');
    for (const f of [a, b]) f.helper.setState({ active: false, popupOpen: false });
    say(2);
    expect(intents.mode(a.reader)).toBe('P');
    expect(b.win.scrollTo).not.toHaveBeenCalled();
    b.range('sentence', 20, 60);
    say(2);
    expect(intents.mode(a.reader)).toBe('P');
    say(3);
    expect(intents.mode(a.reader)).toBe('A');
  });
});

it('honors an explicit M during the initial Position lookup, then allows a new request (#697)', () => {
  const f = fixture();
  f.module.attach(f.reader);
  f.deps.intents.request(f.reader);
  f.module.manual(f.reader);
  f.push(f.range('a', 100, 130));
  expect(f.module.automatic(f.reader)).toBe(false);
  f.deps.intents.request(f.reader);
  f.helper.setState({ ...f.helper.state, openReaderRun: 2 });
  expect(f.module.automatic(f.reader)).toBe(true);
});

it('excludes just the visible part covered by a floating Player at speech onset (#697)', () => {
  const f = fixture(createFollowIntents(() => false));
  Object.assign(f.deps, { floatingPanel: () => [0, 0, 300, 100] });
  f.module.attach(f.reader);
  const key = f.range('a', -20, 20);
  const fragment = { left: 40, width: 100, height: 40, top: -20, right: 140, bottom: 20 };
  f.view.toDisplayedRange(key).getClientRects = () => [fragment];
  f.push(key);
  expect(f.module.automatic(f.reader)).toBe(false);
  fragment.width = 261; fragment.right = 301;
  f.helper.setState({ ...f.helper.state, openReaderRun: 2 });
  expect(f.module.automatic(f.reader)).toBe(true);
});
