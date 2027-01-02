/**
 * Following in Zotero's DOM views with explicit input intent and
 * whole-range geometry (#93): EPUB, and since issue #188 web snapshots and
 * Reading Mode, which run the same ReadAloud helper (reader.js 53345-53440
 * in 11.0) and scroll their own window. Owning the helper's lock keeps M
 * through what re-locks it natively: a new session (53364-53366), Resume
 * with the sentence on screen (53377-53383), and a return whose unlock ran
 * on a forgotten state (`setPositionLocked`, 53430-53433).
 */
import { autoScrollMode, readingLine } from '../core/settings';
import { continuesLine, followTarget, lineInputs, lineViewportChanged, lineWords, sameLine, RETARGET_MS, type Box, type LinePlacement, type LineWords, type SentenceInViewDeps } from './sentence-in-view';
import { createFollowProgress, visibleText, type ResumeReason, type SpokenText } from './follow-progress';
import { createFollowIntents, type FollowIntent } from './follow-intent';

/** Which DOM view a record follows, for the diagnostics. */
type DOMViewKind = 'epub' | 'snapshot' | 'reading-mode';

interface Owned extends LinePlacement {
  kind: DOMViewKind;
  intent: FollowIntent;
  progress: ReturnType<typeof createFollowProgress>;
  reader: any; view: any; helper: any;
  active: boolean; paused: boolean; force: boolean;
  key: string | null; mode: string; line: number; pending: boolean; reason: string;
  last: { at: number; top?: number; left?: number; reason: string } | null;
  words: LineWords | null;
  /** Last word placed in an element scroller; its viewport coordinates move during scrolling. */
  placedWordSelector?: any;
  gapSelector?: any;
  article?: any;
  navigating: number; undo: Array<() => void>;
}

export function createDOMFollow(deps: SentenceInViewDeps & {
  pdfReady?(reader: any): void;
  attachHighlight?(reader: any): void;
  epubWordPosition?(reader: unknown, helper: unknown, state: unknown): unknown;
}) {
  const intents = deps.intents ?? createFollowIntents(undefined, deps.waiveXrays);
  const records = new Map<any, Owned>();
  /** Internal readers whose state push attaches views made after the first attach, with the undo of that shadow. */
  const watched = new Map<any, () => void>();
  const dead = (v: any) => !!deps.isDead?.(v);
  const waive = (v: any): any => deps.waiveXrays ? deps.waiveXrays(v) : v;
  const exported = (fn: (...args: any[]) => any, target: any) => deps.exportFunction ? deps.exportFunction(fn, target) : fn;
  let disposed = false;

  function shadow(r: Pick<Owned, 'undo'>, object: any, name: string, make: (original: any) => (...args: any[]) => any, source = object) {
    if (typeof source[name] !== 'function') return;
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    const wrapper = exported(make(source[name]), object);
    object[name] = wrapper;
    r.undo.push(() => {
      // Gecko can read back a different wrapper for the same exported
      // function. A later replacement still belongs to its installer.
      if (dead(object) || waive(object[name]) !== waive(wrapper)) return;
      if (descriptor) Object.defineProperty(object, name, descriptor);
      else delete object[name];
    });
  }

  // A tab left open by beta2 can still have Follow's instance methods.
  // Its setState captured the previous Highlight, which would remap an
  // already repaired selector (#669). Only bypass the paired shadows in
  // that case. Keep the original descriptors for teardown.
  function helperMethods(helper: any, view: any) {
    const proto = Object.getPrototypeOf(helper);
    if (typeof proto?.setState === 'function' && typeof proto.setPositionLocked === 'function'
      && Object.hasOwn(helper, 'setState') && Object.hasOwn(helper, 'setPositionLocked')
      && Object.hasOwn(view, 'navigate') && Object.hasOwn(view, 'destroy')) return proto;
    return helper;
  }

  function disengage(source: Owned, reason: string) {
    if (source.navigating) return;
    const wasAutomatic = source.intent.automatic;
    if (reason === 'player') intents.set(source.reader, false);
    else {
      intents.browse(source.reader, source.view, source.active && !source.paused);
      source.progress.gesture(reason === 'scrollbar' || reason === 'touch' || reason === 'selection');
    }
    for (const r of records.values()) {
      if (r.reader !== source.reader || dead(r.view) || r.intent !== source.intent) continue;
      if (reason !== 'player' && !wasAutomatic && !r.force && !r.pending) continue;
      r.force = false; r.pending = false; r.reason = reason;
      const win = r.view.iframeWindow;
      win.scrollTo(win.scrollX, win.scrollY);
    }
  }

  function navigateManually(r: Owned, original: any, self: any, args: any[]) {
    if (r.navigating) return Reflect.apply(original, self, args);
    disengage(r, 'navigation');
    return r.progress.navigation(Reflect.apply(original, self, args), r.view);
  }

  function visible(r: Owned) {
    return !r.view._suspended && !r.view.iframeDocument.hidden && r.reader._window?.windowState !== 2;
  }

  function rects(range: any): Box[] {
    const list = range?.getClientRects();
    const boxes: Box[] = [];
    for (let i = 0; list && i < list.length; i++) {
      const b = list[i];
      if (b.width || b.height) boxes.push([b.left, b.top, b.right, b.bottom]);
    }
    return boxes;
  }
  /**
   * What a docked bar covers of the window, `height` px tall (#135). None for
   * a paginated EPUB: a page cannot scroll out from under a bar, and Zotero's
   * page margin (40 px, 20 px below 800 px wide) is what the bar mostly covers.
   */
  function insetOf(r: Owned, height: number, measuringVisibility = false): { top: number; bottom: number } {
    const frame = r.view._iframe;
    const box = deps.covered && (measuringVisibility || r.view.flowMode !== 'paginated') ? frame?.getBoundingClientRect?.() : null;
    if (!box) return { top: 0, bottom: 0 };
    const y = Number(box.top);
    return deps.covered!(frame, { top: y, bottom: y + height });
  }
  const union = (boxes: Box[]): Box => [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])), Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))];

  function navigate(r: Owned, selector: any, placement: 'start' | 'center' | 'word-line' = 'start') {
    // An element scroller needs the word's actual range. At a soft wrap a
    // collapsed caret can land on the preceding line. Place it in one step
    // so a second navigation cannot leave the article mid-animation.
    const wordLine = placement === 'word-line';
    const options = { ifNeeded: false, block: wordLine ? 'center' : placement, behavior: wordLine ? 'instant' : 'smooth', skipHistory: true };
    // A whole range's left/top edge need not be its reading-order start
    // in RTL or vertical pagination. Use Zotero's starting-character probe.
    const target = wordLine ? selector : r.helper._collapseToStart?.(selector) ?? selector;
    r.navigating++;
    try { r.view.navigateToSelector(target, deps.cloneInto ? deps.cloneInto(r.view.iframeDocument.documentElement, options) : options); }
    finally { r.navigating--; }
  }

  function scrollingArticle(range: any, win: any, root: any) {
    const start = range.startContainer ?? range.commonAncestorContainer;
    for (let el = start?.parentElement; el && el !== root; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight || !el.clientHeight) continue;
      const overflow = win.getComputedStyle(el).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return el;
    }
    return null;
  }

  function canResume(r: Owned, text: SpokenText, reason: ResumeReason, nextLine?: SpokenText) {
    const view = r.view, win = view.iframeWindow, doc = view.iframeDocument;
    const selector = r.helper._resolveSegmentSelector(text.state);
    // Only measure mounted text here. Mounting a section would itself move the page.
    const range = selector && view.toDisplayedRange(selector);
    if (!range) return false;
    const width = doc.documentElement.clientWidth || win.innerWidth;
    const height = doc.documentElement.clientHeight || win.innerHeight;
    const pageWidth = view.spreadMode === 1 ? width / 2 : width;
    const page = (box: Box) => view.flowMode === 'paginated' ? Math.floor((box[0] + box[2]) / (2 * pageWidth)) : 0;
    let boxes = rects(range);
    let line: Box | undefined;
    if (nextLine) {
      const wordBox = (word: any) => rects(view.toDisplayedRange(r.helper._positionToSelector(word)))[0];
      // Highlight may have corrected the previous EPUB word after the
      // automatic pane originally received its snapshot (#537).
      line = wordBox(text.state.activeWordSourcePosition ?? text.word);
      const next = wordBox(nextLine.word);
      if (!line || !next) return false;
      const previousPage = page(line);
      if (previousPage === page(next) && sameLine(line, next)) return false;
      boxes = boxes.filter(b => page(b) === previousPage);
    }
    const inset = insetOf(r, height, true);
    const visible: Box = [0, inset.top, width, height - inset.bottom];
    const article = !view.flowMode && scrollingArticle(range, win, doc.scrollingElement ?? doc.documentElement);
    if (article) {
      const bounds = article.getBoundingClientRect();
      const x = bounds.left + (article.clientLeft || 0), y = bounds.top + (article.clientTop || 0);
      visible[0] = Math.max(visible[0], x);
      visible[1] = Math.max(visible[1], y);
      visible[2] = Math.min(visible[2], x + article.clientWidth);
      visible[3] = Math.min(visible[3], y + article.clientHeight);
    }
    return visibleText(boxes, visible, line, reason === 'start' ? deps.floatingPanel?.(view._iframe) : undefined);
  }

  // Reveal an offscreen article, or an edge its own scroll range cannot
  // reach. Otherwise leave the outer page alone and use the visible slice.
  function revealArticle(r: Owned, article: any, y: number, height: number, inset: { top: number; bottom: number }, target: Box) {
    const bottom = height - inset.bottom;
    if (bottom <= inset.top) return false;
    const visibleHeight = Math.min(bottom, y + article.clientHeight) - Math.max(inset.top, y);
    const atStart = target[1] + article.scrollTop;
    const atEnd = target[3] - (article.scrollHeight - article.clientHeight - article.scrollTop);
    if (visibleHeight >= Math.min(target[3] - target[1], bottom - inset.top)
      && atStart >= inset.top && atEnd <= bottom) return false;
    const win = r.view.iframeWindow, doc = r.view.iframeDocument;
    const root = doc.scrollingElement ?? doc.documentElement;
    // Show the entire article if it fits. For a taller article, reveal
    // the slice nearest the target without scrolling past either edge.
    const start = y - inset.top, end = y + article.clientHeight - bottom;
    const center = (target[1] + target[3] - inset.top - bottom) / 2;
    const delta = Math.max(Math.min(start, end), Math.min(center, Math.max(start, end)));
    const top = Math.max(0, Math.min(root.scrollHeight - height, win.scrollY + delta));
    if (top === win.scrollY) return false;
    const options = { top, behavior: 'instant' };
    win.scrollTo(deps.cloneInto ? deps.cloneInto(doc.documentElement, options) : options);
    return true;
  }

  function run(r: Owned, state = waive(r.helper.state)) {
    if (deps.enabled?.() === false && !(r.force && r.reason === 'explicit')) return;
    if (disposed || dead(r.view) || !state?.active || !state.popupOpen || state.annotationPopup || !r.view.initialized) return;
    if (!intents.displayed(r.reader, r.view)) return;
    // A hidden pane still owes the first placement after the helper has
    // accepted the new waiting Segment into its own state (#604).
    const waitingTarget = state.openReaderWaiting && (r.pending || waive(r.helper.state)?.activeSegment !== state.activeSegment);
    if (state.paused && !r.force && !waitingTarget) return;
    if (!r.intent.automatic && !r.force) return;
    if (!r.force && r.progress.deferWaitingScroll(r.reader, state)) { r.pending = true; return; }
    if (!visible(r)) { r.pending = true; return; }
    let selector = r.force && !state.activeSegment && r.gapSelector
      ? r.gapSelector : r.helper._resolveSegmentSelector(state);
    if (!selector) return;
    let range = r.view.toDisplayedRange(selector);
    if (!range) {
      // Navigation mounts an unopened section. Only then can Highlight
      // check the text steps against the chapter's actual children.
      navigate(r, selector);
      if (r.kind === 'epub' && state.activeSegment) selector = r.helper._resolveSegmentSelector(state) ?? selector;
      range = r.view.toDisplayedRange(selector);
    }
    if (!range) { r.pending = true; return; }
    const key = JSON.stringify(selector);
    const mode = autoScrollMode(deps.mode?.());
    const line = readingLine(deps.line?.());
    const entered = r.key !== key;
    // A new reading line re-places the sentence as a new style does; pages have no line (#155)
    const changedMode = r.mode !== mode || (r.view.flowMode !== 'paginated' && r.line !== line);
    const reset = r.pending || changedMode || r.force;
    if (reset) r.last = null;
    const continuing = r.key !== null && continuesLine(r, state.openReaderRun);
    if (changedMode || (entered && !continuing)) { r.regime = null; r.placedLine = null; }
    const win = r.view.iframeWindow;
    const doc = r.view.iframeDocument;
    const root = doc.scrollingElement ?? doc.documentElement;
    const width = doc.documentElement.clientWidth || win.innerWidth;
    const height = doc.documentElement.clientHeight || win.innerHeight;
    const fixedRoot = !r.view.flowMode && root.scrollHeight <= height + 1 && root.scrollWidth <= width + 1;
    const article = !r.view.flowMode ? scrollingArticle(range, win, root) : null;
    let boxes = rects(range);
    if (!boxes.length) { r.pending = true; return; }
    if (r.article !== article) {
      r.article = article;
      r.last = null;
      r.placedLine = null;
    }
    const timing = deps.wordTiming?.(r.reader) ?? 'none';
    let words = mode === 'line'
      ? lineWords({ wordShown: !state.openReaderWaiting && (deps.wordShown?.() ?? true), active: timing,
        segment: deps.segmentTiming?.(r.reader) ?? 'none' })
      : null;
    // Follow runs before drawing. The raw CFI can resolve to a different
    // word several lines away even when the Highlight is correct (#537).
    let word = timing === 'real' ? state.activeWordSourcePosition : null;
    if (word && r.kind === 'epub' && deps.epubWordPosition) {
      word = deps.epubWordPosition(r.reader, r.helper, state);
      // Don't return to the sentence head for a single unverifiable
      // word mid-sentence. Keep the last line until the next real word.
      if (!word && words === 'word' && r.regime === 'line') words = 'coming';
    }
    const wordSelector = word ? r.helper._positionToSelector(word) : null;
    const wordRange = wordSelector && r.view.toDisplayedRange(wordSelector);
    let wordBoxes = rects(wordRange);
    const inset = { ...insetOf(r, height) };
    let bounds = article?.getBoundingClientRect();
    let whole = union(boxes);
    if (article && !fixedRoot && (words !== 'coming' || r.force)) {
      const y = bounds.top + (article.clientTop || 0);
      const focus = words === 'word' || whole[3] - whole[1] > article.clientHeight ? wordBoxes[0] ?? boxes[0] : whole;
      if (revealArticle(r, article, y, height, inset, focus)) {
        // The outer scroll is instant. Re-read window coordinates before
        // deciding where to scroll inside the article (#517).
        bounds = article.getBoundingClientRect();
        boxes = rects(range);
        if (!boxes.length) { r.pending = true; return; }
        whole = union(boxes);
        wordBoxes = rects(wordRange);
      }
    }
    const part = wordBoxes.length ? union(wordBoxes) : null;
    // The line a word starts on: a hyphenated word's first rect (#157)
    const wordLine = wordBoxes[0] ?? null;
    const lines = words ? lineInputs(r, words, wordLine) : null;
    r.words = lines?.words ?? null;
    const fresh = lines ? lines.entered : entered || changedMode;
    const outside = (b: Box) => b[0] < 0 || b[1] < 0 || b[2] > width || b[3] > height;
    if (r.view.flowMode === 'paginated') {
      // A spread-crossing sentence cannot fit on one page. Start at its
      // first rect, then turn only for a real word that leaves the spread.
      const fits = whole[2] - whole[0] <= width && whole[3] - whole[1] <= height;
      // At every line, a highlighted word turns to its own page when it leaves this one (#157)
      const target = lines?.words === 'word' && part ? (r.force || outside(part) ? wordSelector : null) :
        lines?.words === 'coming' ? (r.force ? selector : null) :
        r.force || (fresh && (mode !== 'outside' || !fits || outside(whole))) ? selector :
        !fits ? (part && outside(part) ? wordSelector : null) : outside(whole) ? selector : null;
      if (target) {
        navigate(r, target);
        r.last = { at: Date.now(), reason: 'page' };
      }
    } else if (fixedRoot && !article) {
      // A web page that scrolls inside an element of its own: a window scroll
      // cannot reach it, Zotero's navigation can (issue #188)
      let target = null;
      if (lines?.words === 'word' && wordLine) {
        const previous = !entered && !reset && r.placedWordSelector
          ? rects(r.view.toDisplayedRange(r.placedWordSelector))[0] : null;
        if (!previous || !sameLine(previous, wordLine)) {
          target = wordSelector;
          r.placedWordSelector = wordSelector;
        }
      } else {
        r.placedWordSelector = null;
        if (r.force || (fresh && (mode !== 'outside' || outside(whole)))) target = selector;
      }
      if (target) {
        navigate(r, target, target === wordSelector ? 'word-line' : 'center');
        r.last = { at: deps.now?.() ?? Date.now(), reason: 'element' };
      }
    } else {
      // Element ranges are in window coordinates. Measure clipping and place
      // text in the article's own scroll coordinates, inside its borders.
      const x = bounds ? bounds.left + (article.clientLeft || 0) : 0;
      const y = bounds ? bounds.top + (article.clientTop || 0) : 0;
      const scrollTop = article ? article.scrollTop : win.scrollY;
      const scrollLeft = article ? article.scrollLeft : win.scrollX;
      const dx = scrollLeft - x, dy = scrollTop - y;
      const translate = (b: Box): Box => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
      if (article) {
        inset.top = Math.max(0, inset.top - y);
        inset.bottom = Math.max(0, y + article.clientHeight - height + inset.bottom);
      }
      const clientHeight = article?.clientHeight ?? height;
      const target = followTarget({ head: translate(boxes[0]), whole: translate(whole), part: part && translate(part),
        viewport: { scrollTop, scrollLeft, clientWidth: article?.clientWidth ?? width, clientHeight,
          scrollHeight: (article ?? root).scrollHeight, scrollWidth: (article ?? root).scrollWidth },
        mode, line, entered: fresh, force: r.force, inset,
        ...(lines ? { words: lines.words, wordLine: lines.wordLine && translate(lines.wordLine), placedLine: r.placedLine,
          resized: lines.words === 'word' && lineViewportChanged(r, clientHeight, inset) } : {}) });
      if (target.placedLine) r.placedLine = target.placedLine;
      const now = deps.now?.() ?? Date.now();
      if (target.reason !== 'none' && !(r.last && r.last.top === target.top && r.last.left === target.left && now - r.last.at < RETARGET_MS)) {
        const options: Record<string, unknown> = { behavior: article ? 'instant' : 'smooth' };
        if (target.top !== undefined) options.top = target.top;
        if (target.left !== undefined) options.left = target.left;
        (article ?? win).scrollTo(deps.cloneInto ? deps.cloneInto(doc.documentElement, options) : options);
        // Keep EPUB's user anchor and cached visible sections in sync.
        r.view.flow?._settleAnchorAfterProgrammaticScroll?.();
        r.view.flow?.invalidate?.();
        r.last = { at: now, top: target.top, left: target.left, reason: target.reason };
      }
    }
    r.key = key; r.run = state.openReaderRun; r.mode = mode; r.line = line; r.force = false; r.pending = false;
  }

  const attempt = (r: Owned, state?: any) => { try { run(r, state); } catch (e) { deps.error(e); } };

  function listen(r: Owned, target: any, name: string, fn: (e: any) => void, capture = true) {
    if (!target?.addEventListener) return;
    const listener = exported((event: any) => { try { if (!dead(r.view)) fn(waive(event)); } catch (e) { deps.error(e); } }, target);
    target.addEventListener(name, listener, capture);
    r.undo.push(() => { if (!dead(target)) target.removeEventListener(name, listener, capture); });
  }

  function own(r: Owned, key: 'positionLocked' | 'scrolling', value: boolean) {
    const descriptor = Object.getOwnPropertyDescriptor(r.helper, key);
    if (descriptor?.configurable === false || descriptor?.get || descriptor?.set) throw new Error(`OpenReader: cannot own the DOM view's ${key}`);
    Object.defineProperty(r.helper, key, { configurable: true, enumerable: true,
      get: exported(() => value, r.helper), set: exported(() => {}, r.helper) });
    r.undo.push(() => {
      if (dead(r.helper)) return;
      const restored = key === 'positionLocked' ? r.intent.automatic : false;
      if (descriptor) Object.defineProperty(r.helper, key, { ...descriptor, value: restored });
      else { delete r.helper[key]; r.helper[key] = restored; }
    });
  }

  function release(r: Owned) {
    records.delete(r.view);
    for (const undo of r.undo.reverse()) { try { undo(); } catch (e) { deps.error(e); } }
  }

  /**
   * Reading Mode is switched on after the Player has opened, and its view
   * appears after every attach point: the internal reader's push to its
   * views attaches a view made since, before that view hears the state
   * (`_pushReadAloudToViews`, reader.js 88113 in 11.0). Where Zotero has no
   * such method, the attach points alone remain.
   */
  function watchViews(reader: any): void {
    let internal: any;
    try {
      internal = waive(reader?._internalReader);
    } catch {
      return;
    }
    if (!internal || dead(internal) || watched.has(internal) || typeof internal._pushReadAloudToViews !== 'function') return;
    const hooks = { undo: [] as Array<() => void> };
    shadow(hooks, internal, '_pushReadAloudToViews', original => function(this: any, ...args: any[]) {
      try { if (!disposed) attachViews(reader); } catch (e) { deps.error(e); }
      return Reflect.apply(original, this, args);
    });
    // A paused reader can create a split without another state push. Both PDF
    // and DOM views publish initializedPromise when their input surface exists.
    shadow(hooks, internal, '_createView', original => function(this: any, ...args: any[]) {
      const result = Reflect.apply(original, this, args);
      const view = waive(result);
      try {
        const ready = exported(() => {
          try {
            if (disposed || dead(internal) || dead(view) || !intents.displayed(reader, view)) return;
            if (Array.isArray(view._pages)) deps.pdfReady?.(reader);
            else attachViews(reader);
            // PDF construction can leave the new pane without any spoken
            // position until the next engine update, indefinitely when paused.
            const snapshot = internal._composeReadAloudStateSnapshot?.();
            if (snapshot?.active && snapshot.popupOpen) {
              const result = view.setReadAloudState?.(snapshot);
              result?.catch?.(exported(deps.error, internal));
            }
          } catch (e) { deps.error(e); }
        }, internal);
        view?.initializedPromise?.then(ready, exported(() => {}, internal));
      } catch (e) { deps.error(e); }
      return result;
    });
    watched.set(internal, () => { for (const undo of hooks.undo.reverse()) undo(); });
  }

  function attach(reader: any): boolean {
    if (disposed) return false;
    intents.get(reader);
    watchViews(reader);
    return attachViews(reader);
  }

  function attachViews(reader: any): boolean {
    for (const r of records.values()) if (dead(r.view)) release(r);
    let attached = false;
    let checkedHighlight = false;
    const internal = reader?._internalReader;
    const slots: Array<[any, boolean]> = [
      [internal?._primaryView, false], [internal?._secondaryView, false],
      [internal?._primarySDTView, true], [internal?._secondarySDTView, true],
    ];
    for (const [raw, readingMode] of slots) {
      const view = waive(raw);
      // Every DOM view: EPUB, web snapshot, Reading Mode (issue #188). A PDF view carries no ReadAloud helper.
      if (!view || dead(view) || !view._readAloud || !view.iframeDocument || Array.isArray(view._pages)) continue;
      if (records.has(view)) { attached = true; continue; }
      // Highlight installs per-view pieces and patches the helper prototype.
      // Do this once for the reader before Follow captures any new setState (#515).
      if (!checkedHighlight) {
        checkedHighlight = true;
        try { deps.attachHighlight?.(reader); } catch (e) { deps.error(e); }
      }
      const helper = waive(view._readAloud);
      const methods = helperMethods(helper, view);
      const state = waive(helper.state);
      const kind: DOMViewKind = readingMode ? 'reading-mode' : ['scrolled', 'paginated'].includes(view.flowMode) ? 'epub' : 'snapshot';
      const r: Owned = { kind, reader, view, helper, progress: createFollowProgress(deps), get intent() { return intents.get(reader, view); },
        active: !!state?.active, paused: !!state?.paused, force: false, key: null, mode: autoScrollMode(deps.mode?.()), line: readingLine(deps.line?.()),
        pending: false, reason: 'initial', last: null, navigating: 0, undo: [], regime: null, placedLine: null, words: null };
      try {
        own(r, 'positionLocked', false);
        // Native scroll handlers are already bound. This flag bypasses only
        // their scroll-based unlock; semantic/manual input still disengages.
        own(r, 'scrolling', true);
        shadow(r, helper, 'setPositionLocked', original => function(this: any, locked: boolean) {
          if (locked && deps.resuming?.(r.reader)) return Reflect.apply(original, this, [locked]);
          if (locked && r.intent.automatic) { r.force = true; r.reason = 'explicit'; }
          else if (!locked && !r.navigating) disengage(r, 'navigation');
          return Reflect.apply(original, this, [locked]);
        }, methods);
        shadow(r, helper, 'setState', original => function(this: any, rawState: any) {
          const state = waive(rawState);
          const previous = waive(helper.state);
          // A configured pause clears the active Segment but keeps its mark.
          // A withdrawn waiting mark must never supply a return target (#526).
          if (!state?.active || !state.popupOpen || state.activeSegment || !previous?.active || !previous.popupOpen
            || previous.openReaderWaiting || previous.segments !== state.segments) {
            if (r.gapSelector && r.force) { r.force = false; r.pending = false; }
            r.gapSelector = null;
          } else if (previous.activeSegment) {
            try { r.gapSelector = helper._resolveSegmentSelector(previous); }
            catch (e) { r.gapSelector = null; deps.error(e); }
          }
          intents.session(r.reader, !!state?.active);
          if (state?.active && !r.active) { r.key = null; r.last = null; r.reason = 'session'; }
          if (state?.active && r.active && r.paused && !state.paused) {
            r.force = r.intent.automatic; r.last = null; r.reason = 'resume';
          }
          if (state?.paused && !r.paused) {
            // A pending waiting Highlight still needs placement on Pause or error.
            r.force = false;
            const win = r.view.iframeWindow; win.scrollTo(win.scrollX, win.scrollY);
          }
          r.active = !!state?.active; r.paused = !!state?.paused;
          if (r.paused && !r.force && !state.openReaderWaiting) r.pending = false;
          if (!r.active || !state.popupOpen) { r.force = false; r.pending = false; }
          const resume = intents.displayed(reader, view) && r.progress.observe(reader, r.intent, state,
            view.initialized && visible(r) && !state?.annotationPopup,
            (...args) => canResume(r, ...args),
            kind === 'epub' && deps.epubWordPosition ? () => deps.epubWordPosition!(reader, helper, state) : undefined);
          if (resume) {
            r.reason = resume; r.force = false; r.last = null; r.key = null;
          }
          // Mount/navigate before native spotlight rendering, as Zotero does.
          attempt(r, state);
          return Reflect.apply(original, this, [rawState]);
        }, methods);
        shadow(r, view, 'navigate', original => function(this: any, ...args: any[]) {
          if (!waive(args[1])?.skipHistory) return navigateManually(r, original, this, args);
          return Reflect.apply(original, this, args);
        });
        for (const name of ['navigateBack', 'navigateForward', 'navigateToNextPage', 'navigateToPreviousPage', 'navigateToFirstPage', 'navigateToLastPage', 'findNext', 'findPrevious']) {
          shadow(r, view, name, original => function(this: any, ...args: any[]) {
            return navigateManually(r, original, this, args);
          });
        }
        shadow(r, view, 'destroy', original => function(this: any, ...args: any[]) {
          release(r); return Reflect.apply(original, this, args);
        });
        const win = view.iframeWindow, doc = view.iframeDocument;
        const content = (e: any) => !e.target?.closest?.('input, textarea, select, button, [contenteditable="true"], [role="dialog"], [role="menu"]');
        listen(r, doc, 'wheel', e => { if (e.isTrusted !== false && !e.ctrlKey && !e.metaKey && (e.deltaX || e.deltaY) && content(e)) disengage(r, 'wheel'); });
        listen(r, doc, 'touchmove', e => { if (e.isTrusted !== false && !e.defaultPrevented && e.touches?.length === 1 && content(e)) { disengage(r, 'touch'); } });
        listen(r, doc, 'keydown', e => {
          if (e.isTrusted !== false && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.altKey &&
            ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar'].includes(e.key) && content(e)) {
            disengage(r, 'keyboard');
            r.progress.keyDown(e.key);
          }
        });
        listen(r, win, 'keyup', r.progress.keyUp);
        listen(r, doc, 'focusin', () => intents.used(r.reader, r.view));
        listen(r, doc, 'pointerdown', e => {
          if (e.isTrusted === false || e.button !== 0 || !content(e)) return;
          intents.used(r.reader, r.view);
          const root = doc.documentElement;
          const el = e.target;
          if (el && el !== root && (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)) {
            const box = el.getBoundingClientRect();
            const x = e.clientX - box.left - el.clientLeft;
            const y = e.clientY - box.top - el.clientTop;
            const style = win.getComputedStyle(el);
            const gutter = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
            if ((el.scrollHeight > el.clientHeight && gutter(style.overflowY) && (x < 0 || x >= el.clientWidth))
              || (el.scrollWidth > el.clientWidth && gutter(style.overflowX) && (y < 0 || y >= el.clientHeight))) {
              disengage(r, 'scrollbar');
              return;
            }
          }
          if ((root.scrollHeight > root.clientHeight && e.clientX >= root.clientWidth) ||
            (root.scrollWidth > root.clientWidth && e.clientY >= root.clientHeight)) disengage(r, 'scrollbar');
        });
        listen(r, doc, 'pointermove', e => {
          if (e.isTrusted === false || !e.buttons || !content(e) || doc.getSelection?.()?.isCollapsed !== false) return;
          if (e.clientX < 20 || e.clientY < 20 || e.clientX > win.innerWidth - 20 || e.clientY > win.innerHeight - 20) disengage(r, 'selection');
        });
        for (const type of ['pointerup', 'pointercancel', 'touchend', 'touchcancel', 'blur']) {
          listen(r, win, type, r.progress.release);
        }
        listen(r, win, 'scroll', r.progress.scrolling);
        listen(r, win, 'scrollend', r.progress.settled);
        const restore = () => {
          if (!r.active || !waive(helper.state)?.popupOpen || (r.paused && !r.force && !r.pending)) return;
          if (r.intent.automatic || r.force) { r.pending = true; attempt(r); }
        };
        for (const name of ['resize', 'focus', 'pageshow']) listen(r, win, name, restore);
        listen(r, doc, 'visibilitychange', restore);
        if (reader._window) for (const name of ['sizemodechange', 'focus']) listen(r, reader._window, name, restore);
        records.set(view, r); attached = true;
      } catch (e) { release(r); deps.error(e); }
    }
    return attached;
  }

  return {
    attach,
    refresh() { for (const r of records.values()) if (!dead(r.view)) attempt(r); },
    /** The tab retains its choice independently of the reading session. */
    automatic(reader: any): boolean | null {
      const view = waive(reader?._internalReader?._lastView ?? reader?._internalReader?._primaryView);
      const r = dead(view) ? undefined : records.get(view);
      return r ? r.intent.automatic : null;
    },
    locate(reader: any, automatic = false): void {
      if (automatic) intents.set(reader, true);
      for (const r of records.values()) if (r.reader === reader && !dead(r.view)) {
        if (!intents.locate(reader, r.view)) continue;
        r.reason = 'explicit'; r.force = true; r.last = null; attempt(r);
      }
    },
    manual(reader: any): void {
      for (const r of records.values()) if (r.reader === reader && !dead(r.view)) {
        disengage(r, 'player');
      }
      intents.set(reader, false);
    },
    inspect(reader: any): Record<string, unknown> {
      const view = waive(reader?._internalReader?._lastView ?? reader?._internalReader?._primaryView);
      const r = records.get(view);
      return r ? { kind: r.kind, patched: true, following: r.intent.automatic, temporary: !!r.intent.temporary, paused: r.paused, pending: r.pending, mode: autoScrollMode(deps.mode?.()),
        line: readingLine(deps.line?.()), flow: r.view.flowMode, reason: r.reason, last: r.last, words: r.words, placedLine: r.placedLine,
        covered: insetOf(r, r.view.iframeDocument.documentElement.clientHeight || r.view.iframeWindow.innerHeight) } : { kind: 'dom', patched: false };
    },
    dispose() {
      disposed = true;
      for (const r of [...records.values()]) release(r);
      for (const undo of watched.values()) { try { undo(); } catch (e) { deps.error(e); } }
      watched.clear();
    },
  };
}
