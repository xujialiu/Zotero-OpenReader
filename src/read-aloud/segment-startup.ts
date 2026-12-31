import type { buildBatchedSegments, PreparationContext } from './batched-segmentation';
import type { AnyFn } from './proto-patches';
import { cancelled, runSteps, workBudget } from './startup-work';
import { compact, filterSegments, type FilterCounts, type FilteredList, type Filters } from './segment-filter';

export interface StartupDeps {
  buildBatchedSegments: typeof buildBatchedSegments;
  lazy: {
    prepare(input: { internal: any; sdt: any; collection: any; context: PreparationContext; error(e: unknown): void }): Promise<boolean>;
    index(list: any[], context: PreparationContext): Promise<void>;
    dispose(appShutdown?: boolean): void | Promise<void>;
  };
  readerPromise(reader: any, executor: AnyFn): unknown;
}

export function measurements() {
  return {
    path: 'native', fallback: null as string | null, positions: 'native',
    blocks: 0, segments: 0, batches: 0, yields: 0, longestBatchMs: 0,
    timings: { load: 0, segmentation: 0, positions: 0, filters: 0, index: 0, publish: 0, total: 0 },
  };
}

export interface StartupOptions extends Filters {
  pdfNotes: boolean;
  pdfMarkers: boolean;
}

export interface Prepared {
  key: unknown[];
  collection: any;
  positions: string;
  counts: FilterCounts;
  filter?: FilteredList;
}

export interface Preparation {
  pending: boolean;
  queued: boolean;
  result?: unknown;
  started: number;
  coalesced: number;
  retried: number;
  cancelled: number;
  reused: number;
  checkingPosition?: boolean;
  stats: ReturnType<typeof measurements>;
  cancel?(closeWaitingPlayer?: boolean): void;
}

// Document analysis is cached by identity until reload (11.0.1 reader.js
// 89747–89778, 91254–91260). Neither a Position nor a Voice ID belongs in
// this key. The current manager chooses them again for every new reading.
function sourceKey(ir: any, sdt: any, options: StartupOptions) {
  const { structure, mapper } = sdt;
  const view = ir._primaryView;
  const book = view?.book;
  const manager = ir._readAloudManager;
  return [
    ir._type, ir._data, view, sdt, mapper, structure, structure.content, structure.content.length,
    structure.catalog?.pages, ir._sdtDocumentSession, book, book?.spine?.spineItems, book?.spine?.spineItems?.length,
    ir._type === 'pdf' && view?._iframeWindow?.PDFViewerApplication?.pdfDocument,
    manager.lang, manager.segmentGranularity, options.pdfTables, options.pdfFigures,
    options.epubTables, options.epubFigures, options.epub?.notes, options.epub?.markers,
    options.epub?.citations, options.pdfNotes, options.pdfMarkers,
  ];
}

function sameKey(a: unknown[], b: unknown[]) {
  return a.every((value, i) => value === b[i]);
}

/** Preserve the native path for short documents. A few long or nested
 * blocks can still contain a whole book. Bound the size check itself. */
export function smallDocument(content: any): boolean {
  if (!content || content.length >= 128) return false;
  let nodes = 0, chars = 0;
  function small(items: any): boolean {
    for (let i = 0; i < items.length; i++) {
      if (++nodes > 256) return false;
      const item = items[i];
      if (typeof item?.text === 'string') {
        chars += item.text.length;
        if (chars > 32_000) return false;
      } else if (item?.content && !small(item.content)) return false;
    }
    return true;
  }
  return small(content);
}

/** The native fallback would map the entire book in one turn. Keep the
 * same paragraph boundaries on readers without the lazy position hooks. */
function* eagerPositions(collection: any, mapper: any) {
  const list = collection.segments;
  let paragraph;
  for (let i = 0; i < list.length; i++) {
    yield;
    const segment = list[i];
    segment.sourcePosition = mapper.textNodeSpansToSourcePosition(collection.getSegmentTextSpans(segment));
    if (!i || segment.anchor === 'paragraphStart') {
      paragraph = mapper.textNodeSpansToSourcePosition(collection.getParagraphTextSpans(segment));
    }
    segment.paragraphSourcePosition = paragraph;
  }
}

function* clearPdfEvidence(list: any[]) {
  for (let i = 0; i < list.length; i++) {
    yield;
    if (list[i].openReaderFootnotes) delete list[i].openReaderFootnotes;
  }
}

interface Request {
  internal: any;
  reader: any;
  state: Preparation;
  original: AnyFn;
  args: unknown[];
  deps: StartupDeps;
  context: Omit<PreparationContext, 'alive' | 'checkpoint'>;
  cache: WeakMap<object, Prepared>;
  pending: Set<Preparation>;
  live(): boolean;
  options(): StartupOptions;
  apply(prepared: Prepared): void;
  failed?(reader: any): void;
  error(e: unknown): void;
}

/** Resolve a reader Promise through exported continuations. In particular,
 * the reader cannot call the sandbox resolver supplied by await itself. */
export function fromReader(value: any, waive: PreparationContext['waive'], expose: PreparationContext['expose']) {
  const promise = waive(value);
  if (!promise?.then) return Promise.resolve(promise);
  return new Promise<any>((resolve, reject) => {
    Reflect.apply(promise.then, promise, [
      expose((result: unknown) => resolve(waive(result)), promise),
      expose((reason: unknown) => reject(reason), promise),
    ]);
  });
}

/** Keep all work private through the final index refresh. There is no
 * await between consuming the one-shot start and installing the list. */
async function prepare(request: Request, stats: Preparation['stats']) {
  const { internal, state, deps, cache, context: realm } = request;
  const { waive, expose } = realm;
  const manager = internal._readAloudManager;
  const granularity = manager.segmentGranularity, lang = manager.lang;
  const voice = manager.selectedVoiceID, selected = manager._voice?.id, data = internal._data;
  const started = Date.now();
  const current = () => request.live() && internal._data === data && manager === internal._readAloudManager
    && manager.active && !manager.segments && granularity === manager.segmentGranularity
    && lang === manager.lang && voice === manager.selectedVoiceID && selected === manager._voice?.id;
  const sdt = await fromReader(internal._loadSDT(), waive, expose);
  stats.timings.load = Date.now() - started;
  if (!current() || (sdt && internal._sdt !== sdt)) throw cancelled;
  if (!sdt) { stats.fallback = 'no-document'; return; }

  function native(reason: string) {
    stats.path = 'native';
    stats.fallback = reason;
    cache.delete(internal);
    return fromReader(Reflect.apply(request.original, internal, request.args), waive, expose);
  }
  const content = sdt.structure?.content;
  if (!content?.length || !sdt.mapper) return native('unsupported-document');
  stats.blocks = content.length;
  if (smallDocument(content)) return native('small-document');
  const options = request.options();
  const key = sourceKey(internal, sdt, options);
  // The inner loops ask often. Read preferences only when returning from
  // another event-loop turn or crossing a stage boundary.
  const alive = () => current() && internal._sdt === sdt && sdt.structure?.content === content;
  const compatible = () => alive() && sameKey(key, sourceKey(internal, sdt, request.options()));
  const check = () => { if (!compatible()) throw cancelled; };
  const budget = workBudget(compatible, stats);
  const context: PreparationContext = { ...realm, alive, checkpoint: budget.checkpoint };
  let prepared = cache.get(internal);
  if (prepared && sameKey(prepared.key, key) && prepared.collection === internal._readAloudSegments) {
    stats.path = 'cache';
    state.reused++;
    stats.positions = prepared.positions;
    if (options.pdfMarkers || options.pdfNotes) {
      await runSteps(clearPdfEvidence(prepared.collection.segments), context);
      check();
    }
  } else {
    cache.delete(internal);
    stats.path = 'batched';
    let at = Date.now();
    const collection = waive(await deps.buildBatchedSegments({ internal, sdt, granularity, lang, original: request.original, context }));
    stats.timings.segmentation = Date.now() - at;
    check();
    if (!collection) return native('segmentation-unsupported');
    const list = collection.segments;
    if (!list.length) {
      stats.fallback = 'empty-list';
      internal._readAloudSegments = collection;
      manager.clearSegments();
      return;
    }
    at = Date.now();
    const lazy = await deps.lazy.prepare({
      internal, sdt, collection, context,
      // A null mapping is valid. A thrown mapping error while choosing the
      // first Highlight must abort this start, including on a cache hit.
      error(e) {
        if (state.checkingPosition) throw e;
        request.error(e);
      },
    });
    check();
    stats.positions = lazy ? 'lazy' : 'eager';
    if (!lazy) {
      stats.fallback = 'lazy-positions-unsupported';
      await runSteps(eagerPositions(collection, sdt.mapper), context);
      check();
    }
    stats.timings.positions = Date.now() - at;
    at = Date.now();
    const { counts, filter, changed } = await runSteps(filterSegments(collection, sdt, internal._primaryView?.book, options,
      value => context.clone(value, internal), () => internal.toggleReadAloudPopup(false), e => { throw e; }), context);
    check();
    if (filter) {
      await runSteps(compact(list, filter), context);
      check();
    }
    stats.timings.filters = Date.now() - at;
    at = Date.now();
    if (lazy && filter) {
      await deps.lazy.index(filter.original, context);
      check();
    }
    if (lazy && (changed || filter)) {
      await deps.lazy.index(list, context);
      check();
    }
    stats.timings.index = Date.now() - at;
    prepared = { key, collection, counts, filter, positions: stats.positions };
  }

  const at = Date.now();
  const { collection, filter } = prepared;
  const list = collection.segments;
  check();
  stats.segments = list.length;
  request.apply(prepared);
  let start;
  state.checkingPosition = true;
  try {
    const position = internal._captureReadAloudStart();
    start = position ? internal._findReadAloudStartIndex(list, position) : internal._findFirstVisibleSegmentIndex(list);
    // A Jump into an omitted tail closes the Player in the lookup hook.
    if (!current()) throw cancelled;
    if (!list.length || (start ?? 0) >= list.length) { filter?.finish(); return; }
    // The Engine, Highlight and Follow will next read this same position.
    const first = list[start ?? 0];
    void first.sourcePosition;
    void first.paragraphSourcePosition;
  } finally { state.checkingPosition = false; }
  check();
  internal._readAloudSegments = collection;
  cache.set(internal, prepared);
  manager.setSegments(list, start, null);
  stats.timings.publish = Date.now() - at;
  budget.finish();
}

/** Establish the shared promise before even calling _loadSDT. An early
 * Voice refresh can synchronously request the same reading again (#234). */
export function startPreparation(input: Request): unknown {
  const { state, deps, reader, internal, context } = input;
  let resolve!: () => void;
  const executor = (done: () => void) => { resolve = done; };
  const result = deps.readerPromise(reader, context.expose(executor, reader._iframeWindow ?? internal));
  input.pending.add(state);
  state.result = result;
  state.pending = true;
  let stopped = false;
  const cancel = (closeWaitingPlayer = false) => {
    stopped = true;
    state.cancelled++;
    clear();
    if (closeWaitingPlayer) closeWaiting(false);
  };
  function clear() {
    input.pending.delete(state);
    state.cancel = undefined;
    state.pending = false;
    state.queued = false;
    state.result = undefined;
    // On tab close the reader's resolve function can itself be dead (#116).
    try { resolve(); } catch (error) { if (input.live()) input.error(error); }
  }
  state.cancel = cancel;
  const live = () => !stopped && input.live();
  const manager = internal._readAloudManager;

  // An active manager without a list only toggles pause on Play. Close the
  // failed attempt so a fresh Play can select a Voice and Position again.
  function closeWaiting(notify: boolean) {
    if (!input.live() || manager !== internal._readAloudManager || !manager.active || manager.segments) return;
    input.cache.delete(internal);
    state.cancel = undefined;
    try {
      manager.setTargetPosition?.(null);
      internal.toggleReadAloudPopup?.(false);
    } catch (error) { input.error(error); }
    if (manager.active) manager.deactivate();
    if (notify) input.failed?.(reader);
  }

  async function run() {
    do {
      state.queued = false;
      state.started++;
      const stats = state.stats = measurements();
      const started = Date.now();
      const source = internal._sdt;
      let stale = false;
      try {
        await prepare({ ...input, live }, stats);
      } catch (e) {
        if (!live()) {
          if (!stopped) state.cancelled++;
          return;
        }
        if (e !== cancelled) {
          stats.fallback = 'preparation-failed';
          input.error(e);
          closeWaiting(true);
          return;
        }
        state.cancelled++;
        stale = true;
      } finally { stats.timings.total = Date.now() - started; }
      if (!live() || internal._readAloudManager !== manager || !manager.active || manager.segments) return;
      if (stale && (!state.queued || !manager.segmentGranularity || !manager.lang || (source && source !== internal._sdt))) {
        closeWaiting(true);
        return;
      }
      if (stats.fallback === 'no-document' || stats.fallback === 'empty-list') {
        closeWaiting(true);
        return;
      }
      if (!state.queued) return;
      state.retried++;
    } while (true);
  }
  void run().catch(input.error).finally(() => {
    if (stopped) return;
    clear();
  });
  return result;
}
