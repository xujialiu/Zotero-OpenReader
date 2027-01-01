/** Keep initial segment requests from consuming a one-shot start twice (#234). */
import { type AnyFn, createProtoPatches, type ProtoPatchDeps } from './proto-patches';
import { ownerOf } from './system-voices';
import type { EpubNoteChoices, NoteChoices } from './epub-footnotes';
import type { FootnoteOmissions } from '../core/text-cleaning';
import { compact, filterSegments, type FilterCounts, type FilteredList } from './segment-filter';
import { finishSteps } from './startup-work';
import { recoverEpubPosition, type EpubResume } from './epub-position-recovery';
import { pdfStartIndex } from './pdf-position-reader';
import type { SharedItem } from './xujialiu-positions-file';
import {
  fromReader, measurements, smallDocument, startPreparation,
  type Preparation, type Prepared, type StartupDeps, type StartupOptions,
} from './segment-startup';

interface NativeReader {
  _type?: string;
  _readAloudManager?: any;
}

interface PdfStart {
  item: SharedItem;
  current(): boolean;
  missed(): void;
  hold(segment: any): void;
  fallback: boolean;
}

export function createSegmentPreparation(deps: ProtoPatchDeps & Partial<StartupDeps> & {
  clone?<T extends object>(value: T, target: object): T;
  pdfChoices?(): NoteChoices;
  failed?(reader: any): void;
  waiveXrays?<T>(value: T): T;
  epubChoices?(): EpubNoteChoices;
  skipEpubTables?(): boolean;
  skipPdfTables?(): boolean;
  skipEpubFigures?(): boolean;
  skipPdfFigures?(): boolean;
  copyOmissions?(value: FootnoteOmissions, readerWindow: object): FootnoteOmissions;
}) {
  const patches = createProtoPatches(deps);
  const states = new WeakMap<object, Preparation>();
  const pending = new Set<Preparation>();
  let cache = new WeakMap<object, Prepared>();
  const waive = <T>(value: T): T => deps.waiveXrays ? deps.waiveXrays(value) : value;
  const filters = new WeakMap<object, FilteredList>();
  const epubTargets = new WeakMap<object, { reader: NativeReader; evidence: EpubResume | string }>();
  const pdfTargets = new WeakMap<object, PdfStart>();
  const collections = new WeakMap<object, any>();
  const cancelled = new WeakSet<object>();
  const counts = new WeakMap<object, FilterCounts>();
  const readers = new WeakMap<object, any>();
  const attached = new WeakMap<object, NativeReader>();
  const byManager = new WeakMap<object, NativeReader>();
  const detached = new WeakSet<object>();
  const expose = (fn: AnyFn, target: object) => deps.exportFunction ? deps.exportFunction(fn, target) : fn;
  const clone = <T extends object>(value: T, target: object) => deps.clone ? waive(deps.clone(value, target)) : value;
  const startup = deps.buildBatchedSegments && deps.lazy && deps.readerPromise ? {
    buildBatchedSegments: deps.buildBatchedSegments, lazy: deps.lazy, readerPromise: deps.readerPromise,
  } : undefined;
  let quiescing = false, disposed = false;
  let retiring: Promise<void> | undefined;

  function options(ir: NativeReader, navigation: boolean): StartupOptions {
    const pdf = navigation && ir._type === 'pdf';
    const epub = navigation && ir._type === 'epub';
    const notes = pdf && deps.pdfChoices?.();
    return {
      pdfTables: pdf && !!deps.skipPdfTables?.(), pdfFigures: pdf && !!deps.skipPdfFigures?.(),
      epubTables: epub && !!deps.skipEpubTables?.(), epubFigures: epub && !!deps.skipEpubFigures?.(),
      epub: epub ? deps.epubChoices?.() : undefined,
      pdfNotes: !!(notes && notes.notes), pdfMarkers: !!(notes && notes.markers),
    };
  }

  // Native start lookup sees the full source list, including a selected note or table.
  // Map that index to the next retained sentence only when publishing the reading list.
  function attachFilteredNavigation(internal: NativeReader): boolean {
    const managerProto = ownerOf(waive(internal._readAloudManager), 'setSegments');
    const readerProto = ownerOf(internal, '_findReadAloudStartIndex');
    if (!managerProto || !readerProto) return false;
    patches.shadow(managerProto, 'setSegments', original => function (this: unknown, list: any, start: number | null, end: number | null) {
      const segments = waive(list);
      if (cancelled.delete(segments)) return;
      const filter = filters.get(segments);
      if (filter && !filter.published) {
        finishSteps(compact(segments, filter));
        const kept = segments.length;
        start = start === null ? null : filter.before[start] ?? start;
        end = end === null ? null : filter.before[end] ?? end;
        if (!kept || (start ?? 0) >= (end ?? kept)) { filter.finish(); return; }
      }
      return Reflect.apply(original, this, [list, start, end]);
    });
    patches.shadow(readerProto, '_findReadAloudStartIndex', original => function (this: unknown, list: any, position: unknown) {
      const segments = waive(list);
      const filter = filters.get(segments);
      const source = filter?.published ? filter.original : list;
      const target = waive(position);
      const epub = epubTargets.get(target as object);
      if (epub && epub.reader === waive(this)) {
        epubTargets.delete(target as object);
        const self = waive(this) as any;
        const evidence = epub.evidence;
        const resume = typeof evidence === 'string' ? null : evidence;
        let index: number | null = null;
        try {
          if (!resume || resume.current()) {
            index = Reflect.apply(original, this, [source, position]);
            if (index === null) index = recoverEpubPosition(self, waive(source), target, evidence);
          }
        } catch (e) { deps.error(e); }
        if (index !== null && Number.isInteger(index) && index >= 0 && index < source.length) {
          const next = filter?.published ? filter.before[index] : index;
          if (next === list.length) { filter?.finish(); return null; }
          return next;
        }
        // The upgrade caller owns the staged manager. A failed active Jump
        // already stays put. A null initial start would silently play zero.
        if (resume) {
          if (!self._readAloudManager.segments) {
            if (!states.get(self)?.checkingPosition) cancelled.add(segments);
            self.toggleReadAloudPopup(false);
          }
          resume.missed();
        }
        return null;
      }
      const pdf = pdfTargets.get(target as object);
      if (pdf) {
        pdfTargets.delete(target as object);
        const self = waive(this) as any;
        const manager = self._readAloudManager;
        const jumping = !!manager.segments;
        const current = pdf.current();
        let match: number | null = null;
        if (current) {
          try {
            const collection = collections.get(segments) ?? self._readAloudSegments;
            match = pdfStartIndex(pdf.item, collection, self._sdt?.mapper, filter);
          } catch (error) { deps.error(error); }
          if (match === null) pdf.missed();
        }
        if (match !== null) {
          const found = waive(source)[match];
          pdf.hold(found);
          if (jumping && manager.activeSegment === found) return null;
          return filter?.published ? filter.before[match] : match;
        }
        if (jumping) {
          if (manager.activeSegment) pdf.hold(manager.activeSegment);
          return null;
        }
        if (current && pdf.fallback) {
          const local = Reflect.apply(original, this, [source, position]);
          if (Number.isInteger(local) && waive(source)[local] && (!filter || filter.before[local + 1] > filter.before[local])) {
            pdf.hold(waive(source)[local]);
            return filter?.published ? filter.before[local] : local;
          }
        }
        // A null native start defaults to sentence zero. Cancel instead.
        // The batched request checks manager.active before publication.
        if (!states.get(self)?.checkingPosition) cancelled.add(segments);
        self.toggleReadAloudPopup(false);
        return null;
      }
      let mapped: number | undefined;
      if (filter?.pdfStarts && position) {
        const target = waive(position) as any;
        const point = Array.isArray(target.start) ? target : (waive(this) as any)._sdt?.mapper?.sourceToSDTPosition?.(target);
        mapped = filter.pdfStarts.get(point?.start?.[0]);
      }
      const index = mapped ?? Reflect.apply(original, this, [source, position]);
      if (!filter?.published || !Number.isInteger(index)) return index;
      const next = filter.before[index];
      if (next === list.length) { filter.finish(); return null; }
      return next;
    });
    const visible = ownerOf(internal, '_findFirstVisibleSegmentIndex');
    if (visible) patches.shadow(visible, '_findFirstVisibleSegmentIndex', original => function (this: unknown, list: any) {
      const filter = filters.get(waive(list));
      let mapped: number | undefined;
      if (filter?.pdfStarts) {
        const self = waive(this) as any;
        const block = self._activePrimaryView?.getVisibleBlockIndex?.(self._sdt.structure);
        mapped = filter.pdfStarts.get(block);
      }
      const index = mapped ?? Reflect.apply(original, this, [filter?.published ? filter.original : list]);
      return filter?.published ? filter.before[index] ?? index : index;
    });
    return true;
  }

  function run(self: NativeReader, receiver: unknown, original: AnyFn, args: unknown[], state: Preparation): unknown {
    // Set before calling native code: a voice update may synchronously reenter.
    state.pending = true;
    state.queued = false;
    state.started++;
    const started = Date.now();
    let result: unknown;
    try {
      result = Reflect.apply(original, receiver, args);
      state.result = result;
    } catch (error) {
      state.pending = false;
      state.queued = false;
      state.result = undefined;
      throw error;
    }
    void fromReader(result, waive, expose).then(() => {
      state.pending = false;
      const queued = state.queued;
      state.queued = false;
      state.result = undefined;
      state.stats.timings.total = Date.now() - started;
      if (quiescing || detached.has(self) || deps.isDead?.(self)) return;
      const manager = waive(self._readAloudManager);
      state.stats.segments = manager?.segments?.length ?? 0;
      // Native code abandons a request when granularity changes during its
      // SDT wait. Closing/reopening can also clear segments just before this
      // continuation. Retry only an actually queued, still-unfulfilled start;
      // never recompute installed segments and consume the target a second time.
      if (queued && manager?.active && !manager.segments && manager.segmentGranularity) {
        state.retried++;
        run(self, receiver, original, args, state);
      }
    }, error => {
      state.pending = false;
      state.queued = false;
      state.result = undefined;
      if (!disposed && !deps.isDead?.(self)) deps.error(error);
    }).catch(deps.error);
    // Return the original reader-realm promise, never a sandbox promise.
    return result;
  }

  function attach(reader: { _internalReader?: NativeReader; _iframeWindow?: object } | null): boolean {
    if (quiescing || !reader) return false;
    try {
      const internal = waive(reader?._internalReader);
      const proto = internal && ownerOf(internal, '_requestReadAloudSegments');
      if (!proto) return false;
      readers.set(internal, reader);
      attached.set(reader, internal);
      const navigation = (internal._type === 'epub' || internal._type === 'pdf') && attachFilteredNavigation(internal);
      const manager = waive(internal._readAloudManager);
      const stop = startup && ownerOf(manager, 'deactivate');
      if (stop) {
        byManager.set(manager, internal);
        patches.shadow(stop, 'deactivate', original => function (this: unknown, ...args: unknown[]) {
          const self = waive(this) as any;
          const ir = byManager.get(self);
          const state = ir && states.get(ir);
          if (state?.cancel) {
            state.cancel();
            // Native deactivate leaves the unconsumed target on the manager.
            // A later, unrelated open must not inherit this cancelled Play.
            self.setTargetPosition?.(null);
          }
          return Reflect.apply(original, this, args);
        });
      }
      // Native requests on short or unsupported documents still enter the
      // synchronous hook. The batched path calls the same filters directly.
      const materializer = ownerOf(internal, '_materializeSourcePositions');
      if (materializer) patches.shadow(materializer, '_materializeSourcePositions', original => function (this: unknown, list: any) {
        const result = Reflect.apply(original, this, [list]);
        const self = waive(this) as any;
        try {
          const collection = self._readAloudSegments;
          const segments = waive(list);
          if (collection?.segments !== segments) return result;
          const win = readers.get(self)?._iframeWindow;
          const applied = finishSteps(filterSegments(collection, self._sdt, self._primaryView?.book, options(self, navigation),
            value => win && deps.copyOmissions ? deps.copyOmissions(value, win) : value,
            () => self.toggleReadAloudPopup(false), deps.error));
          counts.set(self, applied.counts);
          if (applied.filter) filters.set(segments, applied.filter);
        } catch (error) { deps.error(error); }
        return result;
      });
      patches.shadow(proto, '_requestReadAloudSegments', original => function (this: unknown, ...args: unknown[]) {
        const self = waive(this) as any;
        if (quiescing || detached.has(self)) return;
        const manager = waive(self._readAloudManager);
        // Scope the guard to initial preparation. Selection changes and later
        // segment recomputation keep Zotero's native behavior.
        if (!manager?.active || manager.segments) return Reflect.apply(original, this, args);
        let state = states.get(self);
        if (!state) {
          state = { pending: false, queued: false, started: 0, coalesced: 0, retried: 0, cancelled: 0, reused: 0, stats: measurements() };
          states.set(self, state);
        }
        if (state.pending) {
          state.queued = true;
          state.coalesced++;
          return state.result;
        }
        const tab = readers.get(self);
        const ready = startup && tab && typeof self._loadSDT === 'function'
          && typeof self._captureReadAloudStart === 'function' && typeof self._findReadAloudStartIndex === 'function'
          && typeof self._findFirstVisibleSegmentIndex === 'function' && typeof manager.setSegments === 'function'
          && typeof manager.clearSegments === 'function' && stop && (navigation || self._type === 'snapshot');
        // _prepareReadAloud resolves the language before ordinary activation.
        // Leave an unresolved language to the reader's private detector.
        if (ready && manager.lang && manager.segmentGranularity && !smallDocument(self._sdt?.structure?.content)) {
          return startPreparation({
            internal: self, reader: tab, state, original, args, deps: startup!,
            cache, pending, context: { waive, clone, expose },
            live: () => !disposed && !detached.has(self) && !deps.isDead?.(self)
              && !deps.isDead?.(tab._iframeWindow) && waive(tab._internalReader) === self,
            options: () => options(self, navigation),
            apply: prepared => {
              collections.set(prepared.collection.segments, prepared.collection);
              counts.set(self, prepared.counts);
              if (prepared.filter) filters.set(prepared.collection.segments, prepared.filter);
            },
            error: deps.error, failed: deps.failed,
          });
        }
        cache.delete(self);
        state.stats = measurements();
        state.stats.blocks = self._sdt?.structure?.content?.length ?? 0;
        state.stats.fallback = !ready ? 'unsupported-reader' : !manager.lang ? 'unresolved-language'
          : !manager.segmentGranularity ? 'no-granularity' : 'small-document';
        return run(self, this, original, args, state);
      });
      return true;
    } catch (error) { deps.error(error); return false; }
  }

  function markEpub(reader: any, target: object, evidence: EpubResume | string): boolean {
    const ir = attached.get(reader);
    const proto = ir && ownerOf(ir, '_findReadAloudStartIndex');
    const manager = ir && ownerOf(waive(ir._readAloudManager), 'setSegments');
    if (quiescing || ir?._type !== 'epub' || !target || typeof target !== 'object'
      || !patches.has(proto, '_findReadAloudStartIndex') || !patches.has(manager, 'setSegments')) return false;
    epubTargets.set(waive(target), { reader: ir, evidence });
    return true;
  }

  function cancelPending() {
    quiescing = true;
    for (const state of pending) {
      try { state.cancel?.(true); }
      catch (error) { deps.error(error); }
    }
  }

  return {
    attach,
    markEpubTarget(reader: any, target: object, text: string): boolean {
      return !!text && markEpub(reader, target, text);
    },
    markEpubResume(reader: any, target: object, start: EpubResume): boolean {
      return markEpub(reader, target, start);
    },
    markPdfTarget(reader: any, target: object, start: PdfStart): boolean {
      const internal = waive(reader?._internalReader);
      const proto = internal && ownerOf(internal, '_findReadAloudStartIndex');
      if (!proto || !patches.has(proto, '_findReadAloudStartIndex')) return false;
      pdfTargets.set(waive(target), start);
      return true;
    },
    cancelPending,
    detach(reader: { _internalReader?: NativeReader }) {
      // On uninit the reader can already have lost its iframe and manager.
      const ir = attached.get(reader);
      if (!ir) return;
      attached.delete(reader);
      detached.add(ir);
      const state = states.get(ir);
      state?.cancel?.();
      cache.delete(ir);
      readers.delete(ir);
    },
    inspect(reader: { _internalReader?: NativeReader } | null) {
      const internal = waive(reader?._internalReader);
      if (!internal) return null;
      const proto = ownerOf(internal, '_requestReadAloudSegments');
      const state = states.get(internal);
      const applied = counts.get(internal);
      return {
        patched: !!proto && patches.has(proto, '_requestReadAloudSegments'),
        footnotes: applied?.footnotes ?? null,
        epubTables: applied?.epubTables ?? null,
        pdfTables: applied?.pdfTables ?? null,
        figures: applied?.figures ?? null,
        pending: state?.pending ?? false,
        started: state?.started ?? 0,
        coalesced: state?.coalesced ?? 0,
        retried: state?.retried ?? 0,
        cancelled: state?.cancelled ?? 0,
        reused: state?.reused ?? 0,
        cached: cache.has(internal),
        ...(state?.stats ?? measurements()),
      };
    },
    patchCounts: patches.counts,
    dispose(appShutdown = false): void | Promise<void> {
      if (disposed) return retiring;
      cancelPending();
      disposed = true;
      cache = new WeakMap();
      // Keep the closed request gate in place until every retained list
      // has been handed back. Restore synchronously on an empty shutdown.
      try {
        const wait = startup?.lazy.dispose(appShutdown);
        if (wait) retiring = wait.finally(patches.restoreAll);
        return retiring;
      } finally {
        if (!retiring) patches.restoreAll();
      }
    },
  };
}
