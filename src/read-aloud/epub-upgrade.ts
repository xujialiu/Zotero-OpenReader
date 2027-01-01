import { withTimeout } from '../core/timeout';
import type { createEpubDocuments } from './epub-document';
import { createProtoPatches, type AnyFn, type ProtoPatchDeps } from './proto-patches';
import { fromReader } from './segment-startup';
import { ownerOf } from './system-voices';

interface Dependencies extends Required<ProtoPatchDeps> {
  waive<T>(value: T): T;
  clone(value: object, target: object): any;
  refresh: ReturnType<typeof createEpubDocuments>['refresh'];
  attach(reader: any): boolean;
  detach(reader: any): void;
  mark(reader: any, selector: object, text: string): boolean;
  failed(reader: any): void;
  token?(reader: any): number | null;
  markResume?(reader: any, target: object): void;
}

// A reader opened before #694 can have just the pack promise, a materialized
// document, or both plus a paused list. Never publish a new mapper behind
// that list. The old tab stays usable until the replacement is complete.
export function createEpubUpgrade(deps: Dependencies) {
  const patches = createProtoPatches(deps);
  const { waive, exportFunction: expose } = deps;
  const wait = (value: unknown) => fromReader(value, waive, expose);
  const entries = new Map<object, { stop(): void; restorePlay(): boolean }>();
  // The lazy position shutdown pass follows a weak reference to the
  // preparation receiver. Keep it reachable for the lifetime of its list.
  const retained = new WeakMap<object, object>();
  let disposed = false;

  function attach(reader: any) {
    const ir = waive(reader._internalReader);
    if (ir?._type !== 'epub' || !ir._sdtReaderPromise || !ir.getSDTReader || !ir._loadSDT) return;
    const manager = waive(ir._readAloudManager);
    const win = reader._iframeWindow;
    const data = ir._data, id = reader.itemID;
    const proto = ownerOf(ir, '_loadSDT');
    if (!proto || !manager || !win || entries.has(reader)) return;
    let oldPack = ir._sdtReaderPromise;
    const load = ir._loadSDT;
    let done = false;
    let generation = 0;
    let preparing: any;
    let replacement: Promise<any> | undefined;
    let command: { name: string; value: any } | undefined;
    let token: number | null | undefined;
    let release: (() => void) | undefined;
    let playing = false;

    const live = () => !disposed && !done && !deps.isDead(ir) && !deps.isDead(win)
      && !win.closed && waive(reader._internalReader) === ir && reader.itemID === id
      && ir._data === data && ir._readAloudManager === manager && ir._sdtReaderPromise === oldPack;
    function cancel() {
      generation++;
      playing = false;
      command = undefined;
      release?.();
      replacement = undefined;
      release = undefined;
      if (preparing) deps.detach(preparing);
      preparing = undefined;
    }
    const entry = {
      stop() { done = true; cancel(); oldPack = null; },
      restorePlay() { return true; },
    };
    entries.set(reader, entry);

    // Run Zotero's own pack reader and mapper on a detached receiver. The
    // old _loadSDT can still write _sdt after an await (11.0.1:89761–78).
    async function refresh(ticket: number) {
      const pack = await wait(oldPack);
      if (!pack || !live() || ticket !== generation) return null;
      const metadata = await wait(pack.getMetadata());
      if (!live() || ticket !== generation) return null;
      const corrected = await deps.refresh(id, metadata, { isPriority: true });
      if (!corrected || !live() || ticket !== generation) return null;
      const stage = waive(deps.clone({ _type: 'epub' }, ir));
      Object.setPrototypeOf(stage, Object.getPrototypeOf(ir));
      stage._getSDTPack = expose(() => deps.clone(corrected, ir), ir);
      const sdt = await wait(Reflect.apply(load, stage, []));
      delete stage._getSDTPack;
      if (!sdt || sdt !== stage._sdt || !sdt.mapper || !stage._sdtReaderPromise) throw Error('OpenReader: EPUB refresh failed');
      await wait(ir._sdtPromise);
      return stage;
    }
    function checked() {
      if (!replacement) {
        const stopped = new Promise<null>(resolve => { release = () => resolve(null); });
        replacement = withTimeout(Promise.race([refresh(generation), stopped]), 60_000,
          () => Error('OpenReader: EPUB refresh timed out'));
      }
      return replacement;
    }
    function install(stage: any) {
      ir._sdtReaderPromise = stage._sdtReaderPromise;
      ir._sdtPromise = stage._sdtPromise;
      ir._sdt = stage._sdt;
      ir._readAloudSegments = stage._readAloudSegments ?? null;
    }
    function finish() {
      done = true;
      oldPack = null;
      replacement = undefined;
      release = undefined;
    }
    function failure(error: unknown) {
      if (disposed || (!done && !live())) return;
      replacement = undefined;
      deps.error(error);
      deps.failed(reader);
    }

    // An idle first Play also comes through _loadSDT, sometimes twice
    // (language detection and Segmentation). Share the check and the result.
    patches.shadow(proto, '_loadSDT', original => function (this: unknown) {
      if (waive(this) !== ir || !live() || manager.segments) return Reflect.apply(original, this, []);
      const ticket = generation;
      const job = checked().then(async stage => {
        if (disposed || ticket !== generation) return null;
        if (live() && !manager.segments) {
          if (stage) install(stage);
          finish();
        }
        return done ? wait(Reflect.apply(original, ir, [])) : null;
      }).catch(e => {
        if (live() && ticket === generation && replacement) {
          failure(e);
          // Native short-document starts otherwise leave an active manager
          // without a list. Its Play button cannot retry preparation.
          if (manager.active && !manager.segments) ir.toggleReadAloudPopup(false);
        }
        return null;
      });
      return new win.Promise(expose((resolve: AnyFn) => { void job.then(resolve); }, win));
    });

    // Use the existing preparation path, including batching, filters, native
    // CFI lookup and lazy positions. The temporary manager cannot speak.
    async function build(stage: any, tab: any) {
      const m = waive(deps.clone({ _active: true, _paused: true, _lang: manager.lang,
        _segmentGranularity: manager.segmentGranularity }, ir));
      Object.setPrototypeOf(m, Object.getPrototypeOf(manager));
      const ignore = expose(() => undefined, ir);
      m._createController = m._stateChanged = ignore;
      stage._readAloudManager = m;
      stage._primaryView = ir._primaryView;
      stage._captureReadAloudStart = ignore;
      stage._findFirstVisibleSegmentIndex = expose(() => 0, ir);
      stage.toggleReadAloudPopup = expose(() => { m._active = false; }, ir);
      if (!deps.attach(tab)) throw Error('OpenReader: EPUB preparation unavailable');
      await wait(stage._requestReadAloudSegments());
      const list = m.segments;
      if (!list?.length || list !== stage._readAloudSegments?.segments) throw Error('OpenReader: incomplete EPUB list');
      return list;
    }

    async function resume(ticket: number) {
      const old = manager.segments;
      const previous = { _sdtReaderPromise: oldPack, _sdtPromise: ir._sdtPromise, _sdt: ir._sdt,
        _readAloudSegments: ir._readAloudSegments };
      const view = ir._primaryView, language = manager.lang, granularity = manager.segmentGranularity;
      const pending = manager.targetPosition;
      const current = () => live() && generation === ticket && manager.active && manager.paused && manager.segments === old
        && ir._sdt === previous._sdt && ir._readAloudSegments === previous._readAloudSegments
        && ir._primaryView === view && manager.lang === language && manager.segmentGranularity === granularity
        && (token == null || token === deps.token?.(reader));
      const stage = await checked();
      if (!current()) return;
      if (!stage) {
        finish();
        if (command) manager[command.name](command.value);
        else manager.play();
        return;
      }
      const tab = preparing = { _internalReader: stage, _iframeWindow: win };
      const list = await build(stage, tab);
      if (!current()) return;
      const locate = (segment: any) => {
        const selector = segment?.sourcePosition;
        if (!selector || !deps.mark(tab, selector, segment.text)) return null;
        return stage._findReadAloudStartIndex(list, selector);
      };
      const selection = ir._lastView?.getSelectionPosition?.();
      const active = manager.activeSegment ?? old[manager._backwardStopIndex];
      // A Jump may carry an SDT range from the old mapper. Its indices
      // belong to the old document, just like the old controller's index.
      // Native selection starts can leave an older target unconsumed.
      let target = command?.value ?? selection ?? (manager.targetPosition !== pending ? manager.targetPosition : null);
      const continuing = !command && (!target || (target.value && target.value === active?.sourcePosition?.value));
      let start: number | null = null;
      if (command?.name === 'repositionTo') start = locate(old[command.value]);
      else if (continuing) start = locate(active);
      else if (target) {
        if (Array.isArray(target.start)) target = ir._sdt.mapper.sdtToSourcePosition(target);
        if (target) {
          deps.markResume?.(tab, target);
          start = stage._findReadAloudStartIndex(list, target);
        }
      }
      // A new Jump leaves a bounded reading (11.0.1 reader.js:86480–88).
      // Only a resume of that reading needs the old exclusive end.
      const previousEnd = manager._forwardStopIndex;
      const bound = continuing ? previousEnd : null;
      const end = bound == null ? null : bound === old.length ? list.length : locate(old[bound]);
      if (start === null || !Number.isInteger(start) || !list[start]?.sourcePosition
        || (bound != null && (!Number.isInteger(end) || end <= start || end > list.length))) {
        throw Error('OpenReader: cannot locate the previous EPUB passage');
      }
      if (!current()) return;
      // Publish synchronously, still paused. Never let _createController
      // recompute the new start against the old active Segment.
      const back = manager._backwardStopIndex;
      try {
        install(stage);
        manager._activeSegment = list[start];
        manager.setSegments(list, start, end);
        if (manager.segments !== list) throw Error('OpenReader: EPUB list was not accepted');
      } catch (error) {
        install(previous);
        manager._activeSegment = active;
        if (manager.segments !== old) manager.setSegments(old, back, previousEnd);
        throw error;
      }
      stage._readAloudManager = manager;
      // A later Jump into an omitted tail closes the real Player.
      stage.toggleReadAloudPopup = expose((open: boolean) => ir.toggleReadAloudPopup(open), ir);
      retained.set(list, stage);
      finish();
      if (selection) ir._lastView.clearSelection?.();
      manager.consumeTargetPosition();
      if (manager.active && manager.paused && manager.segments === list) manager.play();
    }

    function request(name: string, value: unknown) {
      if (name !== 'play') command = { name, value };
      token = deps.token?.(reader);
      if (playing) return;
      playing = true;
      const ticket = generation;
      void resume(ticket).catch(e => {
        if (generation === ticket) failure(e);
      }).finally(() => {
        if (ticket === generation) cancel();
      });
    }
    function intercept(name: string, original: AnyFn) {
      return function (this: unknown, ...args: any[]) {
        if (waive(this) !== manager || !live() || !manager.active || !manager.paused || !manager.segments) {
          return Reflect.apply(original, this, args);
        }
        request(name, waive(args[0]));
      };
    }
    // Reading start captures manager.play after this step. An earlier
    // version or another extension can already own it on the instance.
    const owner = Object.hasOwn(manager, 'play') ? manager : ownerOf(manager, 'play');
    if (typeof owner?.play === 'function') {
      const original = owner.play;
      const hook = expose(intercept('play', original), owner);
      owner.play = hook;
      entry.restorePlay = () => {
        try {
          if (deps.isDead(owner)) return true;
          if (waive(owner.play) !== waive(hook)) return false;
          owner.play = original;
        } catch (error) { deps.error(error); }
        return true;
      };
    }
    for (const name of ['jumpTo', 'repositionTo']) {
      const proto = ownerOf(manager, name);
      if (proto) patches.shadow(proto, name, original => intercept(name, original));
    }
    for (const name of ['deactivate', 'pause']) {
      const proto = ownerOf(manager, name);
      if (proto) patches.shadow(proto, name, original => function (this: unknown, ...args: any[]) {
        if (waive(this) === manager && !done) cancel();
        return Reflect.apply(original, this, args);
      });
    }
  }

  return {
    attach,
    detach(reader: object) {
      const entry = entries.get(reader);
      if (!entry) return;
      entries.delete(reader);
      entry.stop();
      // Tab close detaches Reading start later in this same turn.
      if (!entry.restorePlay()) void Promise.resolve().then(entry.restorePlay);
    },
    cancelPending() {
      disposed = true;
      for (const entry of entries.values()) entry.stop();
    },
    dispose() {
      if (!disposed) this.cancelPending();
      for (const entry of entries.values()) entry.restorePlay();
      entries.clear();
      patches.restoreAll();
    },
  };
}
