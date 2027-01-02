import { describe, expect, it, vi } from 'vitest';
import {
  boxOfRects,
  createSentenceInView,
  extentOf,
  followMargin,
  followTarget,
  isFollowCall,
  pageBoxInContainer,
  type Box,
  type FollowInput,
  type SentenceInViewDeps,
  type Viewport,
} from '../../src/read-aloud/sentence-in-view';

/**
 * The two sentences measured live on 2026-09-10 (issue #83), in container
 * coordinates at page-width zoom on a 994 px viewport. A: sentence 82 of
 * the IOVS paper crosses a page — two lines at the foot of the right
 * column, five more at the head of the next page's left column. B:
 * sentence 101 crosses a column on one page — its box spans the page.
 */
const A_HEAD: Box = [609, 2859, 1056, 2894];
const A_TAIL: Box = [128, 3645, 575, 3738];
const A_WHOLE: Box = [128, 2859, 1056, 3738];
const B_BOX: Box = [498, 3645, 1055, 4384];

const VIEWPORT: Viewport = { scrollTop: 0, scrollLeft: 0, clientWidth: 1184, clientHeight: 994, scrollWidth: 1184, scrollHeight: 14926 };
const FOLLOW_OPTIONS = { ifNeeded: true, visibilityMargin: -248.5, block: 'center', inline: 'nearest', behavior: 'smooth' };

const at = (scrollTop: number, more: Partial<Viewport> = {}): Viewport => ({ ...VIEWPORT, scrollTop, ...more });
const decide = (input: Omit<FollowInput, 'margin'> & { margin?: number }) => followTarget({ margin: 24, ...input });

describe('isFollowCall', () => {
  it("recognizes the follow's options and nothing else", () => {
    expect(isFollowCall(FOLLOW_OPTIONS)).toBe(true);
    // The selection's navigate (reader.js:76721)
    expect(isFollowCall({ block: 'nearest' })).toBe(false);
    // ifNeeded without the follow's negative margin
    expect(isFollowCall({ ifNeeded: true, inline: 'nearest', visibilityMargin: 0 })).toBe(false);
    expect(isFollowCall({ ifNeeded: true, inline: 'nearest' })).toBe(false);
    expect(isFollowCall({ ifNeeded: true, visibilityMargin: -10 })).toBe(false);
    expect(isFollowCall({})).toBe(false);
    expect(isFollowCall(null)).toBe(false);
    expect(isFollowCall(undefined)).toBe(false);
  });
});

describe('followMargin', () => {
  it('is a fortieth of the viewport, between 8 and 24 px', () => {
    expect(followMargin(994)).toBe(24);
    expect(followMargin(700)).toBe(18);
    expect(followMargin(500)).toBe(13);
    expect(followMargin(200)).toBe(8);
    expect(followMargin(0)).toBe(8);
    expect(followMargin(NaN)).toBe(8);
  });
});

describe('boxOfRects and pageBoxInContainer', () => {
  it('takes the bounding box of the rects', () => {
    expect(boxOfRects([[100, 700, 300, 712]])).toEqual([100, 700, 300, 712]);
    expect(
      boxOfRects([
        [100, 700, 300, 712],
        [80, 680, 200, 692],
      ]),
    ).toEqual([80, 680, 300, 712]);
    expect(boxOfRects([])).toBeNull();
    expect(boxOfRects([[1, 2, 3]])).toBeNull();
  });

  // Zotero's getPositionBoundingViewRect (reader.js:77036): the PDF box's
  // corners through the page viewport, then the page div's client rect
  // and the container's scroll offsets
  it("maps a page's rects the way Zotero's getPositionBoundingViewRect does", () => {
    const page = {
      viewport: { convertToViewportPoint: (x: number, y: number): [number, number] => [x * 2, (800 - y) * 2] },
      div: { getBoundingClientRect: () => ({ x: 10, y: -3026 }) },
    };
    expect(pageBoxInContainer([[100, 700, 300, 712]], page, { scrollLeft: 0, scrollTop: 6024 })).toEqual([210, 3174, 610, 3198]);
    expect(pageBoxInContainer([], page, { scrollLeft: 0, scrollTop: 6024 })).toBeNull();
  });
});

describe('extentOf', () => {
  // The identity page: rects are already container coordinates
  const page = { viewport: { convertToViewportPoint: (x: number, y: number): [number, number] => [x, y] }, div: { getBoundingClientRect: () => ({ x: 0, y: 0 }) } };
  const pages = (i: number) => (i === 1 || i === 2 ? page : null);
  const scroll = { scrollLeft: 0, scrollTop: 0 };

  it('measures the head on its page and the whole across the next page', () => {
    expect(extentOf({ pageIndex: 1, rects: [A_HEAD] }, pages, scroll)).toEqual({ head: A_HEAD, whole: A_HEAD });
    expect(extentOf({ pageIndex: 1, rects: [A_HEAD], nextPageRects: [A_TAIL] }, pages, scroll)).toEqual({ head: A_HEAD, whole: A_WHOLE });
  });

  it('keeps the head alone when the next page is not there, and answers null for what it cannot measure', () => {
    expect(extentOf({ pageIndex: 2, rects: [A_HEAD], nextPageRects: [A_TAIL] }, pages, scroll)).toEqual({ head: A_HEAD, whole: A_HEAD });
    expect(extentOf({ pageIndex: 5, rects: [A_HEAD] }, pages, scroll)).toBeNull();
    expect(extentOf({ pageIndex: 1, rects: [] }, pages, scroll)).toBeNull();
    expect(extentOf({ pageIndex: 1 }, pages, scroll)).toBeNull();
    expect(extentOf({ pageIndex: 1, rects: [A_HEAD], rotation: 90 }, pages, scroll)).toBeNull();
    expect(extentOf(null, pages, scroll)).toBeNull();
  });
});

describe('followTarget', () => {
  it('centers a page-crossing sentence whose tail is below the bottom edge (case A)', () => {
    const target = decide({ head: A_HEAD, whole: A_WHOLE, part: null, viewport: at(2357) });
    expect(target.reason).toBe('cut');
    expect(target.fits).toBe(true);
    expect(target.top).toBeCloseTo(2801.5);
    expect(target.left).toBeUndefined();
  });

  it('centers a column-crossing sentence whose tail is above the top edge (case B)', () => {
    const target = decide({ head: B_BOX, whole: B_BOX, part: null, viewport: at(3808) });
    expect(target.reason).toBe('cut');
    expect(target.top).toBeCloseTo(3517.5);
  });

  it('leaves a sentence that is wholly on screen alone', () => {
    const box: Box = [100, 3000, 1000, 3035];
    const target = decide({ head: box, whole: box, part: null, viewport: at(2600) });
    // A visible sentence is handled without the native early-scroll trigger
    expect(target).toEqual({ reason: 'none', fits: true, handled: true });
  });

  it("leaves both fully visible edge sentences in place", () => {
    const low: Box = [100, 3400, 1000, 3435];
    const lowTarget = decide({ head: low, whole: low, part: null, viewport: at(2600) });
    expect(lowTarget.reason).toBe('none');
    expect(lowTarget.top).toBeUndefined();
    const high: Box = [100, 2620, 1000, 2655];
    const highTarget = decide({ head: high, whole: high, part: null, viewport: at(2600) });
    expect(highTarget.reason).toBe('none');
    expect(highTarget.top).toBeUndefined();
  });

  describe('a sentence taller than the viewport', () => {
    const head: Box = [100, 3000, 1000, 3015];
    const whole: Box = [100, 3000, 1000, 4287];

    it('follows the word being read, only when it leaves the viewport', () => {
      const inView = decide({ head, whole, part: [100, 3000, 160, 3015], viewport: at(2900) });
      // Ours even so: Zotero's rule would center the head again on every push
      expect(inView).toEqual({ reason: 'none', fits: false, handled: true });
      const below = decide({ head, whole, part: [100, 3900, 160, 3915], viewport: at(2900) });
      expect(below.reason).toBe('part');
      expect(below.top).toBeCloseTo(3410.5);
      const above = decide({ head, whole, part: [100, 3000, 160, 3015], viewport: at(3400) });
      expect(above.reason).toBe('part');
      expect(above.top).toBeCloseTo(2510.5);
    });

    it('brings the head to the top edge when there is no word to follow, and then holds still', () => {
      const first = decide({ head, whole, part: null, viewport: at(2000), entered: true });
      expect(first.reason).toBe('cut');
      expect(first.top).toBe(2976);
      // Already there: the head sits at the margin, and Zotero's top-quarter
      // trigger must not pull it back and forth on every push
      expect(decide({ head, whole, part: null, viewport: at(2976) })).toEqual({ reason: 'none', fits: false, handled: true });
    });
  });

  it('clamps the target to the document', () => {
    const last: Box = [100, 14800, 1000, 14835];
    expect(decide({ head: last, whole: last, part: null, viewport: at(13000) }).top).toBe(13932);
    const first: Box = [100, 10, 1000, 45];
    expect(decide({ head: first, whole: first, part: null, viewport: at(600) }).top).toBe(0);
  });

  it("keeps Zotero's horizontal rule on the part it brings in", () => {
    const wide = { clientWidth: 1184, scrollWidth: 2400 };
    const right: Box = [1300, 3400, 1700, 3435];
    expect(decide({ head: right, whole: right, part: null, viewport: at(2600, wide) }).left).toBe(526);
    const left: Box = [100, 3400, 400, 3435];
    expect(decide({ head: left, whole: left, part: null, viewport: at(2600, { ...wide, scrollLeft: 600 }) }).left).toBe(90);
    // Wider than the viewport and already overlapping it: no horizontal move
    const wider: Box = [0, 3400, 2000, 3435];
    expect(decide({ head: wider, whole: wider, part: null, viewport: at(2600, { ...wide, scrollLeft: 600 }) }).left).toBeUndefined();
    // Horizontally in view: no left at all
    const centered: Box = [300, 3400, 900, 3435];
    expect(decide({ head: centered, whole: centered, part: null, viewport: at(2600, wide) }).left).toBeUndefined();
  });

  it('uses actual viewport edges even when placement has a margin', () => {
    // Placement margins never count visible text as clipped.
    const box: Box = [100, 3000, 1000, 3574];
    expect(followTarget({ head: box, whole: box, part: null, viewport: at(2600) }).reason).toBe('none');
    expect(followTarget({ head: box, whole: box, part: null, viewport: at(2600), margin: 8 }).reason).toBe('none');
  });

  describe('under a docked bar (#135)', () => {
    const TOP = { top: 34, bottom: 0 };
    const BOTTOM = { top: 0, bottom: 34 };

    it('takes a sentence under the Top bar as cut, and centers it in the uncovered part', () => {
      const box: Box = [100, 2610, 1000, 2645];
      expect(decide({ head: box, whole: box, part: null, viewport: at(2600) }).reason).toBe('none');
      const target = decide({ head: box, whole: box, part: null, viewport: at(2600), inset: TOP });
      expect(target.reason).toBe('cut');
      // The center of the 960 px left uncovered, 34 px below the viewport's top
      expect(target.top).toBeCloseTo(2627.5 - 480 - 34);
    });

    it('takes a sentence over the Bottom bar as cut', () => {
      const box: Box = [100, 3565, 1000, 3590];
      expect(decide({ head: box, whole: box, part: null, viewport: at(2600) }).reason).toBe('none');
      const target = decide({ head: box, whole: box, part: null, viewport: at(2600), inset: BOTTOM });
      expect(target.reason).toBe('cut');
      expect(target.top).toBeCloseTo(3577.5 - 480);
    });

    it('centers an entered sentence in the uncovered part', () => {
      const box: Box = [100, 3400, 1000, 3435];
      expect(decide({ head: box, whole: box, part: null, viewport: at(2600), mode: 'sentence', entered: true, inset: TOP }).top)
        .toBeCloseTo(3417.5 - 480 - 34);
    });

    it('measures fit, the word and the head against the uncovered part', () => {
      const tall: Box = [100, 3000, 1000, 3970];
      expect(decide({ head: tall, whole: tall, part: null, viewport: at(2600) }).fits).toBe(true);
      expect(decide({ head: tall, whole: tall, part: null, viewport: at(2600), inset: TOP }).fits).toBe(false);
      const head: Box = [100, 3000, 1000, 3015];
      const whole: Box = [100, 3000, 1000, 4287];
      expect(decide({ head, whole, part: null, viewport: at(2000), entered: true, inset: TOP }).top).toBe(3000 - 24 - 34);
      const part: Box = [100, 3965, 160, 3980];
      expect(decide({ head, whole, part, viewport: at(3000) }).reason).toBe('none');
      const word = decide({ head, whole, part, viewport: at(3000), inset: BOTTOM });
      expect(word.reason).toBe('part');
      expect(word.top).toBeCloseTo(3972.5 - 480);
    });

    it('still clamps to the real scroll range', () => {
      const first: Box = [100, 10, 1000, 45];
      expect(decide({ head: first, whole: first, part: null, viewport: at(600), inset: TOP }).top).toBe(0);
      const last: Box = [100, 14800, 1000, 14835];
      expect(decide({ head: last, whole: last, part: null, viewport: at(13000), inset: BOTTOM }).top).toBe(13932);
    });

    it('ignores a strip that would leave nothing uncovered', () => {
      const box: Box = [100, 3000, 1000, 3035];
      expect(decide({ head: box, whole: box, part: null, viewport: at(2600), inset: { top: 994, bottom: 994 } }).reason).toBe('none');
    });
  });
});

/**
 * A reader tab as the module sees it: the internal reader's primary view is
 * a PDFView whose prototype owns navigateToPosition; its pdf.js pages map
 * rects to container coordinates by identity, so the fixtures above are
 * both PDF rects and container boxes.
 */
function fakeReader(options: { scrollTop?: number; state?: unknown } = {}) {
  const listeners = new Map<string, (e: any) => void>();
  const container = {
    addEventListener: (name: string, fn: (e: any) => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
    emit: (name: string, e: any = {}) => listeners.get(name)?.({ isTrusted: true, target: container, ...e }),
    contains: (target: any) => target === container,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1184, bottom: 994 }),
    scrollTop: options.scrollTop ?? 2357,
    scrollLeft: 0,
    clientWidth: 1184,
    clientHeight: 994,
    scrollWidth: 1184,
    scrollHeight: 14926,
    scrollTo: vi.fn(),
  };
  const page = {
    viewport: { convertToViewportPoint: (x: number, y: number): [number, number] => [x, y] },
    div: { getBoundingClientRect: () => ({ x: -container.scrollLeft, y: -container.scrollTop }) },
  };
  const original = vi.fn();
  class PDFView {
    _pages: unknown[] = [];
    _readAloudState: unknown = options.state ?? null;
    _readAloudPositionLocked = false;
    // The view's iframe in the reader document, below a 41 px toolbar
    _iframe = { getBoundingClientRect: () => ({ top: 41, bottom: 1035 }) };
    _iframeWindow = Object.assign(new EventTarget(), {
      innerHeight: 994,
      document: { getElementById: (id: string) => (id === 'viewerContainer' ? container : null) },
      PDFViewerApplication: { pdfViewer: { _pages: [page, page, page] } },
    });
    setReadAloudState(state: unknown) { this._readAloudState = state; }
    lockPositionToReadAloud() { this._readAloudPositionLocked = true; }
    navigateToPosition(position: unknown, opts?: unknown): unknown {
      return original.call(this, position, opts);
    }
  }
  const view = new PDFView();
  const reader = { _internalReader: { _primaryView: view } };
  return { reader, view, container, original, proto: PDFView.prototype as any };
}

function push(view: any, position: unknown): void {
  view.setReadAloudState(Object.assign(view._readAloudState ?? {}, {
    active: true, popupOpen: true, paused: false, activeSegment: { sourcePosition: position },
  }));
}

function makeDeps(over: Partial<SentenceInViewDeps> = {}) {
  return {
    mode: () => 'outside' as const,
    error: vi.fn(),
    debug: vi.fn(),
    cloneInto: vi.fn((_container: unknown, value: unknown) => ({ cloned: value })),
    now: () => 1000,
    ...over,
  } satisfies SentenceInViewDeps;
}

const A_POSITION = { pageIndex: 1, rects: [A_HEAD], nextPageRects: [A_TAIL] };

describe('createSentenceInView', () => {
  it('keeps manual intent across page-spanning sentence fragments', () => {
    vi.useFakeTimers();
    const module = createSentenceInView(makeDeps());
    const { reader, view, container } = fakeReader({ scrollTop: 1000 });
    module.attach(reader);
    const position = { pageIndex: 0, rects: [[10, 900, 500, 950]], nextPageRects: [[10, 1980, 500, 2010]] };
    push(view, position); container.emit('wheel', { deltaY: 1 });
    container.emit('scroll'); vi.runAllTimers();
    expect(module.inspect(reader)).toMatchObject({ following: false });
    container.emit('wheel', { deltaY: -30 }); container.scrollTop = 980;
    container.emit('scroll');
    // The viewport now lies in whitespace between the two real fragments.
    expect(module.inspect(reader).following).toBe(false);
    module.dispose(); vi.runAllTimers(); vi.useRealTimers();
  });
  it('does not need next-page geometry to stop following on manual input', () => {
    vi.useFakeTimers(); const module = createSentenceInView(makeDeps());
    const { reader, view, container } = fakeReader({ scrollTop: 1000 }); module.attach(reader);
    push(view, { pageIndex: 2, rects: [[10, 900, 500, 950]], nextPageRects: [[10, 1980, 500, 2010]] });
    container.emit('wheel', { deltaY: 1 }); container.emit('scroll'); vi.runAllTimers();
    expect(module.inspect(reader)).toMatchObject({ following: false });
    module.dispose(); vi.runAllTimers(); vi.useRealTimers();
  });
  it('centers one time per sentence, applies mode changes and forces explicit returns', () => {
    let mode: 'outside' | 'sentence' = 'sentence';
    const deps = makeDeps({ mode: () => mode });
    const module = createSentenceInView(deps);
    const { reader, view, container } = fakeReader({ scrollTop: 2600 });
    module.attach(reader);
    const position = { pageIndex: 1, rects: [[100, 3400, 1000, 3435]] };
    push(view, position);
    expect(container.scrollTo).toHaveBeenCalledWith({ cloned: { top: 2920.5, behavior: 'smooth' } });
    push(view, { ...position });
    expect(container.scrollTo).toHaveBeenCalledTimes(1);
    view.lockPositionToReadAloud();
    push(view, position);
    expect(container.scrollTo).toHaveBeenCalledTimes(2);
    mode = 'outside'; module.refresh();
    expect(container.scrollTo).toHaveBeenCalledTimes(2);
    mode = 'sentence'; module.refresh();
    expect(container.scrollTo).toHaveBeenCalledTimes(3);
    module.dispose();
  });
  it('places each sentence at the reading line, re-places it when the line changes and reports the line (#155)', () => {
    let line = 10;
    const module = createSentenceInView(makeDeps({ mode: () => 'sentence', line: () => line }));
    const { reader, view, container } = fakeReader({ scrollTop: 2600 });
    module.attach(reader);
    const position = { pageIndex: 1, rects: [[100, 3400, 1000, 3435]] };
    push(view, position);
    // 3400 less a tenth of the 959 px the 35 px sentence leaves free
    expect(container.scrollTo).toHaveBeenLastCalledWith({ cloned: { top: 3400 - 95.9, behavior: 'smooth' } });
    push(view, { ...position });
    expect(container.scrollTo).toHaveBeenCalledTimes(1);
    line = 90; module.refresh();
    expect(container.scrollTo).toHaveBeenCalledTimes(2);
    expect(container.scrollTo).toHaveBeenLastCalledWith({ cloned: { top: 3400 - 863.1, behavior: 'smooth' } });
    expect(module.inspect(reader)).toMatchObject({ mode: 'sentence', line: 90 });
    module.dispose();
  });
  // Issue #157: three lines of one sentence, the words the voice reads on them
  describe('scroll at every line', () => {
    const sentence = { pageIndex: 1, rects: [[100, 3000, 1000, 3015], [100, 3020, 1000, 3035], [100, 3040, 600, 3055]] };
    const w = (x: number, top: number) => ({ pageIndex: 1, rects: [[x, top, x + 60, top + 15]] });
    // A 15 px line leaves 979 px free: 293.7 of it above, at 30%
    const LINE1 = 3000 - 293.7;
    const LINE2 = 3020 - 293.7;
    function lines(over: Partial<SentenceInViewDeps> = {}) {
      const t = { timing: 'real' as 'real' | 'stand-in' | 'none', segment: 'real' as 'real' | 'stand-in' | 'none', shown: true };
      const state: any = { activeSegment: { sourcePosition: sentence }, activeWordSourcePosition: null };
      const module = createSentenceInView(makeDeps({ mode: () => 'line', line: () => 30, wordTiming: () => t.timing,
        segmentTiming: () => t.segment, wordShown: () => t.shown, ...over }));
      const f = fakeReader({ scrollTop: 2600, state });
      module.attach(f.reader);
      const top = () => f.container.scrollTo.mock.lastCall?.[0]?.cloned?.top;
      return { ...f, t, state, module, top };
    }

    it('places the line of each new word and holds still along a line', () => {
      const f = lines();
      f.state.activeWordSourcePosition = w(100, 3000); push(f.view, sentence);
      expect(f.top()).toBeCloseTo(LINE1);
      f.state.activeWordSourcePosition = w(170, 3000); push(f.view, sentence);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(1);
      f.state.activeWordSourcePosition = w(100, 3020); push(f.view, sentence);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(2);
      expect(f.top()).toBeCloseTo(LINE2);
      expect((f.module.inspect(f.reader) as any).last).toMatchObject({ reason: 'line', words: 'word', placedLine: [100, 3020, 160, 3035] });
      f.module.dispose();
    });
    it('holds a PDF line through a prefetched waiting sentence and moves once on the next line (#693)', () => {
      const f = lines();
      try {
        f.container.scrollTop = LINE1;
        const spoken = { active: true, popupOpen: true, openReaderRun: 1 };
        f.view.setReadAloudState({ ...spoken, activeSegment: { sourcePosition: w(100, 3000) },
          activeWordSourcePosition: w(100, 3000) });
        const next = { ...spoken, activeSegment: { sourcePosition: sentence } };
        f.t.timing = 'none';
        f.view.setReadAloudState({ ...next, openReaderRun: null, openReaderWaiting: true, openReaderWaitingRun: 1 });
        f.view.setReadAloudState(next);
        f.t.timing = 'real';
        // A slightly raised word on the same line is still the same placement.
        f.view.setReadAloudState({ ...next, activeWordSourcePosition: w(170, 2998) });
        expect(f.container.scrollTo).not.toHaveBeenCalled();
        f.view.setReadAloudState({ ...next, activeWordSourcePosition: w(100, 3020) });
        expect(f.container.scrollTo).toHaveBeenCalledOnce();
        expect(f.top()).toBeCloseTo(LINE2);
      } finally { f.module.dispose(); }
    });
    it('finishes a deferred PDF placement if speech stops while the sentence is loading (#693)', () => {
      const f = lines();
      try {
        f.container.scrollTop = LINE1;
        const active = { active: true, popupOpen: true };
        f.view.setReadAloudState({ ...active, openReaderRun: 1, activeSegment: { sourcePosition: sentence },
          activeWordSourcePosition: w(100, 3000) });
        f.t.timing = f.t.segment = 'none';
        const waiting = { ...active, openReaderWaiting: true, openReaderWaitingRun: 1,
          activeSegment: { sourcePosition: w(100, 4200) } };
        f.view.setReadAloudState(waiting);
        expect(f.container.scrollTo).not.toHaveBeenCalled();
        f.view.setReadAloudState({ ...waiting, paused: true });
        f.view.setReadAloudState({ ...waiting, paused: true });
        expect(f.top()).toBeCloseTo(3906.3);
        expect(f.container.scrollTo).toHaveBeenCalledTimes(2); // Stop smooth scrolling, then locate once.
      } finally { f.module.dispose(); }
    });
    it('recovers a clipped line after a PDF pane shrinks without chasing same-line words (#516)', () => {
      const f = lines({ line: () => 50 });
      const win = f.view._iframeWindow;
      const frames: FrameRequestCallback[] = [];
      Object.assign(win, { requestAnimationFrame: (cb: FrameRequestCallback) => frames.push(cb) });
      const resize = (height: number) => {
        f.container.clientHeight = win.innerHeight = height;
        win.dispatchEvent(new Event('resize'));
        frames.shift()!(0);
      };
      f.container.clientHeight = 800;
      f.container.scrollTop = 810;
      const pos = { pageIndex: 1, rects: [[100, 1200, 500, 1220]] };
      const word = (x: number) => {
        f.state.activeWordSourcePosition = { pageIndex: 1, rects: [[x, 1200, x + 60, 1220]] };
        push(f.view, pos);
      };
      word(100);
      resize(700); // Still visible, even though no longer centered.
      expect(f.container.scrollTo).not.toHaveBeenCalled();
      resize(300);
      expect(f.top()).toBe(1060);
      word(170); // The smooth scroll has not landed yet.
      resize(300);
      expect(f.container.scrollTo).toHaveBeenCalledOnce();
      f.module.locate(f.reader);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(2);
      f.module.dispose();
    });

    it('detects a changed docked bar even at the same PDF pane height (#516)', () => {
      let top = 0;
      const f = lines({ line: () => 0, covered: () => ({ top, bottom: 0 }) });
      f.container.scrollTop = 3000;
      f.state.activeWordSourcePosition = w(100, 3000);
      push(f.view, sentence);
      expect(f.container.scrollTo).not.toHaveBeenCalled();
      top = 34;
      f.module.refresh();
      expect(f.top()).toBe(2966);
      f.module.dispose();
    });

    it('takes the line a hyphenated word starts on', () => {
      const f = lines();
      f.state.activeWordSourcePosition = { pageIndex: 1, rects: [[940, 3000, 1000, 3015], [100, 3020, 130, 3035]] };
      push(f.view, sentence);
      expect(f.top()).toBeCloseTo(LINE1);
      f.state.activeWordSourcePosition = w(140, 3020); push(f.view, sentence);
      expect(f.top()).toBeCloseTo(LINE2);
      f.module.dispose();
    });
    it('waits for the first word of a timed sentence, and places a wordless one as at every sentence', () => {
      const f = lines();
      f.t.timing = 'none'; push(f.view, sentence);
      expect(f.container.scrollTo).not.toHaveBeenCalled();
      expect((f.module.inspect(f.reader) as any).last).toMatchObject({ reason: 'none', words: 'coming' });
      f.t.timing = 'real'; f.state.activeWordSourcePosition = w(100, 3000); push(f.view, sentence);
      expect(f.top()).toBeCloseTo(LINE1);
      // The next sentence, from a voice without word timing: two lines, 35 px, placed whole
      const next = { pageIndex: 1, rects: [[100, 3100, 1000, 3115], [100, 3120, 500, 3135]] };
      f.t.timing = 'stand-in'; f.t.segment = 'stand-in'; f.state.activeWordSourcePosition = next;
      f.state.activeSegment = { sourcePosition: next }; push(f.view, next);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(2);
      expect(f.top()).toBeCloseTo(3100 - 287.7);
      push(f.view, next);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(2);
      expect((f.module.inspect(f.reader) as any).last).toMatchObject({ words: 'sentence' });
      f.module.dispose();
    });
    it('scrolls at every sentence with the Word switch off, and places the line at once when it comes back on', () => {
      const f = lines();
      f.t.shown = false; f.state.activeWordSourcePosition = w(100, 3020); push(f.view, sentence);
      // The whole 55 px sentence: 939 px free, 281.7 above
      expect(f.top()).toBeCloseTo(3000 - 281.7);
      f.state.activeWordSourcePosition = w(100, 3040); push(f.view, sentence);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(1);
      f.t.shown = true; f.module.refresh();
      expect(f.container.scrollTo).toHaveBeenCalledTimes(2);
      expect(f.top()).toBeCloseTo(3040 - 293.7);
      f.module.dispose();
    });
    it('places the same line again on a return, and the first line before a word', () => {
      const f = lines();
      f.state.activeWordSourcePosition = w(100, 3000); push(f.view, sentence);
      f.view.lockPositionToReadAloud(); push(f.view, sentence);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(2);
      expect(f.top()).toBeCloseTo(LINE1);
      f.t.timing = 'none'; f.state.activeWordSourcePosition = null;
      f.container.scrollTop = 1000;
      f.view.lockPositionToReadAloud(); push(f.view, sentence);
      expect(f.container.scrollTo).toHaveBeenCalledTimes(3);
      expect(f.top()).toBeCloseTo(LINE1);
      expect((f.module.inspect(f.reader) as any).last).toMatchObject({ reason: 'return', words: 'coming' });
      f.module.dispose();
    });
  });

  it("shadows the PDF view's navigateToPosition once per prototype, and only on a PDF view", () => {
    const deps = makeDeps();
    const module = createSentenceInView(deps);
    const { reader, view, proto } = fakeReader();
    const before = proto.navigateToPosition;
    expect(module.attach(reader)).toBe(true);
    expect(proto.navigateToPosition).not.toBe(before);
    expect(module.attach(reader)).toBe(true);
    expect(module.patchCounts()).toEqual({ total: 3, live: 3 });
    expect(deps.debug).toHaveBeenCalledWith(expect.stringContaining('attached'));
    // A DOM view carries no pages
    expect(module.attach({ _internalReader: { _primaryView: { _readAloud: {} } } })).toBe(false);
    expect(module.attach({ _internalReader: null })).toBe(false);
    expect(module.attach(null)).toBe(false);
    void view;
  });

  it("scrolls the container itself on the follow's call when the sentence is cut, and never calls Zotero's method", () => {
    const deps = makeDeps();
    const module = createSentenceInView(deps);
    const { reader, view, container, original } = fakeReader({ scrollTop: 2357 });
    module.attach(reader);
    push(view, A_POSITION);
    expect(original).not.toHaveBeenCalled();
    expect(deps.cloneInto).toHaveBeenCalledWith(container, { top: 2801.5, behavior: 'smooth' });
    expect(container.scrollTo).toHaveBeenCalledTimes(1);
    expect(container.scrollTo).toHaveBeenCalledWith({ cloned: { top: 2801.5, behavior: 'smooth' } });
    expect(deps.debug).toHaveBeenCalledWith(expect.stringMatching(/^sentence in view: cut on page 2: scrollTop 2357 -> 2802/));
    const seen = module.inspect(reader) as any;
    expect(seen.kind).toBe('pdf');
    expect(seen.patched).toBe(true);
    expect(seen.last).toMatchObject({ reason: 'cut', from: 2357, top: 2801.5, fits: true });
  });

  it("handles a wholly visible sentence without native navigation", () => {
    const deps = makeDeps();
    const module = createSentenceInView(deps);
    const { reader, view, container, original } = fakeReader({ scrollTop: 2700 });
    module.attach(reader);
    const position = { pageIndex: 1, rects: [[100, 3000, 1000, 3035]] };
    push(view, position);
    expect(original).not.toHaveBeenCalled();
    expect(container.scrollTo).not.toHaveBeenCalled();
    expect((module.inspect(reader) as any).last).toMatchObject({ reason: 'none', fits: true });
  });

  it('passes every other navigate through untouched', () => {
    const deps = makeDeps();
    const module = createSentenceInView(deps);
    const { reader, view, container, original } = fakeReader();
    module.attach(reader);
    const options = { block: 'nearest' };
    view.navigateToPosition(A_POSITION, options);
    view.navigateToPosition(A_POSITION);
    expect(original).toHaveBeenCalledTimes(2);
    expect(original.mock.calls[0]).toEqual([A_POSITION, options]);
    expect(original.mock.calls[1]).toEqual([A_POSITION, undefined]);
    expect(container.scrollTo).not.toHaveBeenCalled();
    expect(deps.cloneInto).not.toHaveBeenCalled();
  });

  it("falls back to Zotero's method when its own measuring throws, and logs the throw", () => {
    const deps = makeDeps();
    const module = createSentenceInView(deps);
    const { reader, view, container, original } = fakeReader();
    module.attach(reader);
    (view as any)._iframeWindow.document.getElementById = () => {
      throw new Error('dead document');
    };
    push(view, A_POSITION);
    expect(original).toHaveBeenCalledTimes(1);
    expect(container.scrollTo).not.toHaveBeenCalled();
    expect(deps.error).toHaveBeenCalledTimes(1);
  });

  it('does not re-issue the same target on the pushes that follow inside a second and a half', () => {
    let now = 1000;
    const deps = makeDeps({ now: () => now });
    const module = createSentenceInView(deps);
    const { reader, view, container } = fakeReader({ scrollTop: 2357 });
    module.attach(reader);
    push(view, A_POSITION);
    // Mid-animation: the container has moved a little, the target is the same
    container.scrollTop = 2500;
    now = 1300;
    push(view, A_POSITION);
    expect(container.scrollTo).toHaveBeenCalledTimes(1);
    expect(deps.debug).toHaveBeenCalledTimes(2); // attached + one scroll
    // Long after: a lost scroll is issued again
    now = 3000;
    push(view, A_POSITION);
    expect(container.scrollTo).toHaveBeenCalledTimes(2);
  });

  describe('a sentence taller than the viewport', () => {
    const giant = { pageIndex: 1, rects: [[100, 3000, 1000, 3015]], nextPageRects: [[100, 3800, 1000, 4287]] };

    it('follows a real word when it leaves the viewport, and holds still while it is in view', () => {
      const state = { activeSegment: { sourcePosition: giant }, activeWordSourcePosition: { pageIndex: 1, rects: [[100, 3000, 160, 3015]] } };
      const deps = makeDeps({ wordTiming: () => 'real' });
      const module = createSentenceInView(deps);
      const { reader, view, container, original } = fakeReader({ scrollTop: 2900, state });
      module.attach(reader);
      push(view, giant);
      expect(container.scrollTo).toHaveBeenCalledWith({ cloned: { top: 2976, behavior: 'smooth' } });
      container.scrollTo.mockClear();
      push(view, giant);
      expect(container.scrollTo).not.toHaveBeenCalled();
      // Not Zotero's either: its rule would center the head again on every push
      expect(original).not.toHaveBeenCalled();
      state.activeWordSourcePosition = { pageIndex: 2, rects: [[100, 3900, 160, 3915]] };
      push(view, giant);
      expect(container.scrollTo).toHaveBeenCalledWith({ cloned: { top: 3410.5, behavior: 'smooth' } });
      expect((module.inspect(reader) as any).last).toMatchObject({ reason: 'part', fits: false });
    });

    it('takes the whole-sentence stand-in of a wordless voice for no word', () => {
      const state = { activeSegment: { sourcePosition: giant }, activeWordSourcePosition: { pageIndex: 1, rects: [[100, 3000, 1000, 3015]] } };
      const deps = makeDeps({ wordTiming: () => 'stand-in' });
      const module = createSentenceInView(deps);
      const { reader, view, container } = fakeReader({ scrollTop: 2000, state });
      module.attach(reader);
      push(view, giant);
      expect(container.scrollTo).toHaveBeenCalledWith({ cloned: { top: 2976, behavior: 'smooth' } });
      expect((module.inspect(reader) as any).part).toBeNull();
    });
  });

  it('scrolls a sentence out from under a docked bar (#135)', () => {
    const covered = vi.fn(() => ({ top: 34, bottom: 0 }));
    const deps = makeDeps({ covered });
    const module = createSentenceInView(deps);
    const { reader, view, container } = fakeReader({ scrollTop: 2600 });
    module.attach(reader);
    push(view, { pageIndex: 1, rects: [[100, 2610, 1000, 2645]] });
    // The container's box in the reader document: the iframe's top plus the container's own
    expect(covered).toHaveBeenCalledWith(view._iframe, { top: 41, bottom: 1035 });
    expect(container.scrollTo).toHaveBeenCalledWith({ cloned: { top: 2627.5 - 480 - 34, behavior: 'smooth' } });
    expect(module.inspect(reader)).toMatchObject({ covered: { top: 34, bottom: 0 }, sentence: { cut: true } });
  });

  it('keeps manual intent regardless of docked-bar coverage (#153)', () => {
    vi.useFakeTimers();
    for (const covered of [{ top: 0, bottom: 0 }, { top: 34, bottom: 0 }]) {
      const module = createSentenceInView(makeDeps({ covered: () => covered }));
      const { reader, view, container } = fakeReader({ scrollTop: 1000 });
      module.attach(reader);
      push(view, { pageIndex: 0, rects: [[10, 1000, 500, 1030]] });
      container.emit('wheel', { deltaY: 1 }); container.emit('scroll'); vi.runAllTimers();
      expect(module.inspect(reader).following).toBe(false);
      module.dispose();
    }
    vi.runAllTimers(); vi.useRealTimers();
  });

  it('reports what it sees, and puts the prototype back on dispose', () => {
    const deps = makeDeps();
    const module = createSentenceInView(deps);
    const state = { activeSegment: { sourcePosition: A_POSITION }, activeWordSourcePosition: null };
    const { reader, proto, original } = fakeReader({ scrollTop: 2357, state });
    expect((module.inspect(reader) as any).patched).toBe(false);
    (reader._internalReader._primaryView as any)._zoteroTTSSentenceInView = { at: 1, issued: true };
    module.attach(reader);
    const seen = module.inspect(reader) as any;
    expect(seen).toMatchObject({
      kind: 'pdf',
      patched: true,
      viewport: { scrollTop: 2357, clientHeight: 994 },
      sentence: { head: A_HEAD, whole: A_WHOLE, fits: true, cut: true },
      part: null,
      last: null,
    });
    expect(module.inspect({ _internalReader: { _primaryView: { _readAloud: {} } } })).toMatchObject({ kind: 'dom', patched: false });
    expect(module.inspect(null)).toMatchObject({ kind: 'none' });
    module.dispose();
    expect(module.patchCounts()).toEqual({ total: 0, live: 0 });
    const { view: fresh } = fakeReader();
    void fresh;
    expect(typeof proto.navigateToPosition).toBe('function');
    proto.navigateToPosition.call({}, 'p', 'o');
    expect(original).toHaveBeenCalledWith('p', 'o');
  });
});

describe('PDF sentences wider than the pane (#518)', () => {
  const wide = { pageIndex: 0, rects: [[50, 1200, 1100, 1220]] };
  const word = (x: number) => ({ pageIndex: 0, rects: [[x, 1200, x + 30, 1220]] });

  it.each(['sentence', 'outside', 'line'] as const)('moves only enough to reveal a timed word in %s mode', mode => {
    const module = createSentenceInView(makeDeps({ mode: () => mode, line: () => 50, wordTiming: () => 'real' }));
    const { container, view, reader } = fakeReader({ scrollTop: 810 });
    Object.assign(container, { scrollLeft: 50, clientHeight: 800, clientWidth: 400, scrollWidth: 1200 });
    module.attach(reader);
    const read = (x: number) => view.setReadAloudState({ active: true, popupOpen: true, activeSegment: { sourcePosition: wide },
      activeWordSourcePosition: word(x) });
    read(50);
    read(420);
    expect(container.scrollTo).not.toHaveBeenCalled();
    read(990);
    read(990); // Repeated push while scrolling.
    expect(container.scrollTo).toHaveBeenCalledExactlyOnceWith({ cloned: { left: 620, behavior: 'smooth' } });
    container.scrollLeft = 620;
    container.scrollTo.mockClear();
    read(990);
    expect(container.scrollTo).not.toHaveBeenCalled();
    read(610);
    expect(container.scrollTo).toHaveBeenCalledExactlyOnceWith({ cloned: { left: 610, behavior: 'smooth' } });
    container.emit('wheel', { deltaX: -30 });
    container.scrollTo.mockClear();
    container.scrollLeft = 50;
    read(990);
    expect(container.scrollTo).not.toHaveBeenCalled();
    module.locate(reader);
    expect(container.scrollTo).toHaveBeenCalledExactlyOnceWith({ cloned: { left: 620, behavior: 'smooth' } });
    expect(module.automatic(reader)).toBe(false);
    read(700);
    expect(container.scrollTo).toHaveBeenCalledOnce();
    module.dispose();
  });

  it('leaves a manual PDF pane fixed while its neighbor follows horizontally', () => {
    const a = fakeReader({ scrollTop: 810 }), b = fakeReader({ scrollTop: 810 });
    Object.assign(a.reader._internalReader, { _secondaryView: b.view });
    for (const pane of [a, b]) Object.assign(pane.container, { scrollLeft: 50, clientWidth: 400, scrollWidth: 1200 });
    const module = createSentenceInView(makeDeps({ wordTiming: () => 'real' }));
    module.attach(a.reader);
    const read = (x: number) => {
      for (const pane of [a, b]) pane.view.setReadAloudState({ active: true, popupOpen: true,
        activeSegment: { sourcePosition: wide }, activeWordSourcePosition: word(x) });
    };
    read(50);
    b.container.emit('wheel', { deltaX: 30 });
    b.container.scrollTo.mockClear();
    read(990);
    expect(a.container.scrollTo).toHaveBeenCalledExactlyOnceWith({ cloned: { left: 620, behavior: 'smooth' } });
    expect(b.container.scrollTo).not.toHaveBeenCalled();
    module.dispose();
  });

  it('keeps a visible timed word still and preserves sentence placement for a stand-in or a fitting sentence', () => {
    let timing: 'real' | 'stand-in' = 'real';
    let now = 0;
    const module = createSentenceInView(makeDeps({ mode: () => 'outside', wordTiming: () => timing, now: () => now }));
    const { container, view, reader } = fakeReader({ scrollTop: 810 });
    Object.assign(container, { clientHeight: 800, clientWidth: 400, scrollWidth: 1200 });
    module.attach(reader);
    const read = (position: typeof wide) => view.setReadAloudState({ active: true, popupOpen: true,
      activeSegment: { sourcePosition: position }, activeWordSourcePosition: timing === 'real' ? word(100) : position });
    read(wide);
    expect.soft(container.scrollTo).not.toHaveBeenCalled();
    container.scrollTo.mockClear();
    timing = 'stand-in';
    now += 2000;
    read(wide);
    expect(container.scrollTo).toHaveBeenCalledExactlyOnceWith({ cloned: { left: 50, behavior: 'smooth' } });
    timing = 'real';
    container.scrollTo.mockClear();
    read({ pageIndex: 0, rects: [[100, 1200, 450, 1220]] });
    expect(container.scrollTo).toHaveBeenCalledExactlyOnceWith({ cloned: { left: 60, behavior: 'smooth' } });
    module.dispose();
  });
});

describe('temporary manual follow in a PDF (#664)', () => {
  const sentence = (top: number) => ({ pageIndex: 0, rects: [[10, top, 500, top + 20]] });
  function setup(over: Partial<SentenceInViewDeps> = {}) {
    let time = 0;
    const f = fakeReader({ scrollTop: 1000 });
    const deps = makeDeps({ now: () => time, ...over });
    const module = createSentenceInView(deps);
    module.attach(f.reader);
    const say = (position: unknown, extra = {}) => f.view.setReadAloudState({
      active: true, popupOpen: true, paused: false, openReaderRun: 1,
      activeSegment: { sourcePosition: position }, ...extra,
    });
    const browse = () => { f.container.emit('wheel', { deltaY: 20 }); f.container.scrollTo.mockClear(); };
    return { ...f, module, say, browse, settle: () => { time += 500; }, following: () => module.automatic(f.reader) };
  }

  it('resumes a PDF at the same sentence with a visible continuation and honors the reading line (#697)', () => {
    const f = setup({ mode: () => 'sentence' });
    const position = { ...sentence(450), nextPageRects: [[10, 1993, 110, 2005]] };
    f.say(position); f.module.manual(f.reader);
    f.say(position, { paused: true });
    f.container.scrollTo.mockClear();
    f.say(position, { openReaderWaiting: true, openReaderRun: null, openReaderWaitingRun: 1 });
    expect(f.following()).toBe(false);
    f.say(position);
    expect(f.following()).toBe(true);
    expect(f.container.scrollTo).toHaveBeenCalledOnce();
  });

  it('requires actual uncovered text at a PDF Skip, even if the destination spans the viewport (#697)', () => {
    const f = setup({ covered: () => ({ top: 34, bottom: 0 }) });
    f.say(sentence(1100)); f.module.manual(f.reader);
    f.say({ pageIndex: 0, rects: [[10, 1010, 500, 1020], [10, 2200, 500, 2220]] }, { openReaderRun: 2 });
    expect(f.following()).toBe(false);
    f.say(sentence(1200), { openReaderRun: 2 });
    expect(f.following()).toBe(false);
    f.say(sentence(1200), { openReaderRun: 3 });
    expect(f.following()).toBe(true);
  });

  it('uses the preceding sentence at speech start, across a gap and a waiting Highlight', () => {
    const f = setup();
    f.say(sentence(990)); f.browse();
    expect(f.module.inspect(f.reader)).toMatchObject({ following: false, temporary: true });
    f.settle();
    f.say(null, { activeSegment: null });
    f.say(sentence(2800), { openReaderWaiting: true });
    expect(f.following()).toBe(false);
    f.say(sentence(2800));
    expect(f.following()).toBe(true);
    expect(f.container.scrollTo).toHaveBeenCalledExactlyOnceWith({ cloned: { top: 2313, behavior: 'smooth' } });
  });

  it('requires visible text, retries on later speech and respects outside placement', () => {
    const f = setup({ covered: () => ({ top: 34, bottom: 0 }) });
    f.say({ ...sentence(1010), nextPageRects: [[10, 2100, 30, 2120]] });
    f.browse(); f.settle();
    f.say(sentence(1200));
    expect(f.following()).toBe(false);
    f.say(sentence(1300));
    expect(f.following()).toBe(true);
    expect(f.container.scrollTo).not.toHaveBeenCalled();
  });

  it('accepts a visible continuation when the first page is outside', () => {
    const f = setup();
    f.say({ ...sentence(450), nextPageRects: [[10, 1993, 110, 2005]] });
    f.browse(); f.settle(); f.say(sentence(2040));
    expect(f.following()).toBe(true);
  });

  it('skips an advance during a gesture and does not catch up on release or refresh', () => {
    const f = setup();
    f.say(sentence(1100)); f.browse(); f.settle();
    f.container.emit('pointerdown', { button: 0, clientX: 1185, clientY: 1 });
    f.settle(); f.say(sentence(1200));
    f.view._iframeWindow.dispatchEvent(new Event('pointerup'));
    f.settle(); f.module.refresh(); f.say(sentence(1200));
    expect(f.following()).toBe(false);
    f.say(sentence(1300));
    expect(f.following()).toBe(true);
  });

  it('measures only the preceding spoken line and holds M across a same-line sentence change', () => {
    const f = setup({ mode: () => 'line', wordTiming: () => 'real', segmentTiming: () => 'real' });
    const a = { pageIndex: 0, rects: [[10, 900, 700, 920], [10, 1100, 700, 1120]] };
    f.say(a, { activeWordSourcePosition: sentence(900) });
    f.browse(); f.settle();
    f.say(a, { activeWordSourcePosition: sentence(1100) });
    expect(f.following()).toBe(false);
    const b = { pageIndex: 0, rects: [[710, 1100, 810, 1120], [10, 1250, 710, 1270]] };
    f.say(b, { activeWordSourcePosition: null });
    f.say(b, { activeWordSourcePosition: sentence(1100) });
    expect(f.following()).toBe(false);
    f.say(b, { activeWordSourcePosition: sentence(1250) });
    expect(f.following()).toBe(true);
    expect(f.container.scrollTo).toHaveBeenCalledTimes(1);
  });

  it.each(['paused', 'stopped', 'explicit', 'split'])('retains persistent M after %s', reason => {
    const f = setup();
    f.say(sentence(1100), { paused: reason === 'paused' });
    if (reason === 'explicit') f.module.manual(f.reader);
    f.browse(); f.settle();
    if (reason === 'stopped') f.say(null, { active: false, popupOpen: false });
    if (reason === 'split') {
      const internal: any = f.reader._internalReader;
      internal._secondaryView = {};
      f.say(sentence(1150));
      internal._secondaryView = null;
    }
    f.say(sentence(2200)); f.browse(); f.settle(); f.say(sentence(1300));
    expect(f.module.inspect(f.reader)).toMatchObject({ following: false, temporary: false });
  });
});

it('places a newly following split PDF pane even when smooth scroll stalls on re-split (#697)', () => {
  const a = fakeReader({ scrollTop: 1737.5 }), b = fakeReader({ scrollTop: 4384 });
  const internal = Object.assign(a.reader._internalReader, { _secondaryView: b.view });
  const module = createSentenceInView(makeDeps({ mode: () => 'sentence', covered: () => ({ top: 34, bottom: 0 }) }));
  for (const { container } of [a, b]) {
    container.clientHeight = 422;
    container.clientWidth = 500;
    container.scrollTo.mockImplementation(options => {
      if (options.cloned?.behavior === 'instant') container.scrollTop = options.cloned.top;
    });
  }
  module.attach(a.reader);
  module.manual(a.reader);
  const say = (top: number, paused = false) => {
    const state = { active: true, popupOpen: true, paused, openReaderRun: paused ? null : 1,
      activeSegment: { sourcePosition: { pageIndex: 0, rects: [[74, top, 364, top + 32]] } } };
    for (const view of [internal._primaryView, internal._secondaryView]) view.setReadAloudState(state);
  };
  try {
    say(1879.5, true);
    for (const f of [a, b]) f.container.scrollTo.mockClear();
    say(1879.5);
    say(1879.5);
    expect(a.container.scrollTop).toBe(1667.5);
    expect(a.container.scrollTo).toHaveBeenCalledOnce();
    expect(b.container.scrollTo).not.toHaveBeenCalled();
    say(1930);
    expect(a.container.scrollTo).toHaveBeenLastCalledWith({ cloned: { top: 1718, behavior: 'smooth' } });
    expect(b.container.scrollTop).toBe(4384);
  } finally { module.dispose(); }
});
