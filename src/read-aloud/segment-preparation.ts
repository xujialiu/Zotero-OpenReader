/** Keep initial segment requests from consuming a one-shot start twice (#234). */
import { type AnyFn, createProtoPatches, type ProtoPatchDeps } from './proto-patches';
import { pdfTableLabels } from './pdf-table-labels';
import { divideLongSegments } from './long-segments';
import { epubNotePaths, inspectEpubSegments, type EpubNoteChoices, type NotePaths } from './epub-footnotes';
import type { FootnoteOmissions, SpeechSegment } from '../core/text-cleaning';
import { epubFigurePaths, inspectEpubFigures } from './epub-figures';
import { pdfFigureBlocks } from './pdf-figures';
import { ownerOf } from './system-voices';

interface NativeReader {
  _type?: string;
  _readAloudManager?: { active: boolean; segments: unknown; segmentGranularity: unknown };
}

interface Preparation {
  pending: boolean;
  queued: boolean;
  result?: unknown;
  started: number;
  coalesced: number;
  retried: number;
}

interface FilteredList {
  original: SpeechSegment[];
  /** Number of retained segments strictly before each original index, plus the end boundary. */
  before: number[];
  published: boolean;
  pdfStarts?: Map<number, number>;
  finish(): void;
}

interface Block { text?: string; type?: string; content?: ArrayLike<Block> }
interface Span { block?: Block; blockRef?: ArrayLike<number> }

// EPUB text usually belongs to a paragraph inside a cell. Follow the entire
// source path so a stale reference below a table cannot silence other text.
function inEpubTable(span: Span, content: ArrayLike<Block>): boolean {
  const ref = span.blockRef;
  if (!span.block || !ref?.length) return false;
  let block: Block | undefined;
  let inTable = false;
  for (let i = 0; i < ref.length; i++) {
    block = i === 0 ? content[ref[i]] : block?.content?.[ref[i]];
    if (!block) return false;
    if (block.type === 'table') inTable = true;
  }
  return inTable && block === span.block;
}

interface SpanCollection {
  segments: ArrayLike<SpeechSegment>;
  getSegmentTextSpans(segment: SpeechSegment): ArrayLike<Span>;
}

/** A whole table, label or figure can have several Segments. A retained
 * Segment touching the same block rules out direct start lookup there.
 * A string restricts a label to a Segment containing the complete note. */
function pdfOmittedSources(collection: SpanCollection, content: ArrayLike<Block>,
  labelFor: (block: Block) => string | null | undefined) {
  const sources = new Map<SpeechSegment, Set<number>>();
  const mixed = new Set<Block>();
  for (let i = 0; i < collection.segments.length; i++) {
    const segment = collection.segments[i];
    const spans = collection.getSegmentTextSpans(segment);
    let ids: Set<number> | undefined;
    let whole = true;
    for (let j = 0; j < (spans?.length ?? 0); j++) {
      const span = spans[j], ref = span?.blockRef;
      const id = ref?.[0];
      const block = id === undefined ? undefined : content[id];
      // An unresolved path can still name a block used by a retained Segment.
      if (span?.block && span.block !== block) mixed.add(span.block);
      if (id === undefined || !block) { whole = false; continue; }
      const label = labelFor(block);
      if (label === undefined) { whole = false; continue; }
      (ids ??= new Set()).add(id);
      if (ref?.length !== 1 || span.block !== block || (label !== null && label !== segment.text)) whole = false;
    }
    if (!ids) continue;
    if (whole) sources.set(segment, ids);
    else for (const id of ids) mixed.add(content[id]);
  }
  if (mixed.size) for (const ids of sources.values()) {
    for (const id of ids) if (mixed.has(content[id])) ids.delete(id);
  }
  return sources;
}

/** A source block can contain several sentences. Keep mixed and unmapped sentences intact. */
function wholeSegments(collection: SpanCollection, belongs: (span: Span, segment: SpeechSegment) => boolean): Set<SpeechSegment> {
  const omitted = new Set<SpeechSegment>();
  for (let i = 0; i < collection.segments.length; i++) {
    const segment = collection.segments[i];
    const spans = collection.getSegmentTextSpans(segment);
    if (!spans?.length) continue;
    // Reader-realm arrays cannot run a sandbox callback through every().
    let j = 0;
    while (j < spans.length && spans[j] && belongs(spans[j], segment)) j++;
    if (j === spans.length) omitted.add(segment);
  }
  return omitted;
}

export function createSegmentPreparation(deps: ProtoPatchDeps & {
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
  const waive = <T>(value: T): T => deps.waiveXrays ? deps.waiveXrays(value) : value;
  const bookPaths = new WeakMap<object, NotePaths>();
  const filters = new WeakMap<object, FilteredList>();
  const footnotes = new WeakMap<object, { skipped: number; marked: number }>();
  const epubTables = new WeakMap<object, { skipped: number }>();
  const pdfTables = new WeakMap<object, { skipped: number }>();
  const figures = new WeakMap<object, { skipped: number; mixed: number }>();
  let disposed = false;

  // Native start lookup sees the full source list, including a selected note or table.
  // Map that index to the next retained sentence only when publishing the reading list.
  function attachFilteredNavigation(internal: NativeReader): boolean {
    const managerProto = ownerOf(waive(internal._readAloudManager), 'setSegments');
    const readerProto = ownerOf(internal, '_findReadAloudStartIndex');
    if (!managerProto || !readerProto) return false;
    patches.shadow(managerProto, 'setSegments', original => function (this: unknown, list: any, start: number | null, end: number | null) {
      const segments = waive(list);
      const filter = filters.get(segments);
      if (filter && !filter.published) {
        filter.published = true;
        let kept = 0;
        let paragraphStart = false;
        for (let i = 0; i < segments.length; i++) {
          const segment = segments[i];
          if (segment.anchor === 'paragraphStart') paragraphStart = true;
          if (filter.before[i + 1] === kept) continue;
          if (paragraphStart) segment.anchor = 'paragraphStart';
          paragraphStart = false;
          segments[kept++] = segment;
        }
        segments.length = kept;
        start = start === null ? null : filter.before[start] ?? start;
        end = end === null ? null : filter.before[end] ?? end;
        if (!kept || (start ?? 0) >= (end ?? kept)) { filter.finish(); return; }
      }
      return Reflect.apply(original, this, [list, start, end]);
    });
    patches.shadow(readerProto, '_findReadAloudStartIndex', original => function (this: unknown, list: any, position: unknown) {
      const filter = filters.get(waive(list));
      const source = filter?.published ? filter.original : list;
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
    const visible = internal._type === 'pdf' && ownerOf(internal, '_findFirstVisibleSegmentIndex');
    if (visible) patches.shadow(visible, '_findFirstVisibleSegmentIndex', original => function (this: unknown, list: any) {
      const filter = filters.get(waive(list));
      if (filter?.pdfStarts && !filter.published) {
        const self = waive(this) as any;
        const block = self._activePrimaryView?.getVisibleBlockIndex?.(self._sdt.structure);
        const index = filter.pdfStarts.get(block);
        if (index !== undefined) return index;
      }
      return Reflect.apply(original, this, [list]);
    });
    return true;
  }

  function run(self: NativeReader, receiver: unknown, original: AnyFn, args: unknown[], state: Preparation): unknown {
    // Set before calling native code: a voice update may synchronously reenter.
    state.pending = true;
    state.queued = false;
    state.started++;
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
    void Promise.resolve(result).then(() => {
      state.pending = false;
      const queued = state.queued;
      state.queued = false;
      state.result = undefined;
      if (disposed || deps.isDead?.(self)) return;
      const manager = waive(self._readAloudManager);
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
    if (disposed) return false;
    try {
      const internal = waive(reader?._internalReader);
      const proto = internal && ownerOf(internal, '_requestReadAloudSegments');
      if (!proto) return false;
      const useEpub = internal?._type === 'epub' && !!(deps.epubChoices || deps.skipEpubTables || deps.skipEpubFigures) && attachFilteredNavigation(internal);
      const usePdf = internal?._type === 'pdf' && !!(deps.skipPdfTables || deps.skipPdfFigures) && attachFilteredNavigation(internal);
      const materializer = ownerOf(internal, '_materializeSourcePositions');
      if (materializer) patches.shadow(materializer, '_materializeSourcePositions', original => function (this: unknown, list: any) {
        const result = Reflect.apply(original, this, [list]);
        const self = waive(this) as any;
        try {
          const collection = self._readAloudSegments;
          const segments = waive(list);
          footnotes.delete(self);
          epubTables.delete(self);
          pdfTables.delete(self);
          figures.delete(self);
          let omitted: Set<SpeechSegment> | undefined;
          let marked: number | undefined;
          let pdfSources: Map<SpeechSegment, Set<number>> | undefined;
          const nativeList = collection?.segments === segments;
          const content = useEpub && nativeList && self._sdt?.structure?.content;
          try {
            if (content && deps.skipEpubTables?.()) {
              omitted = wholeSegments(collection, span => inEpubTable(span, content));
              epubTables.set(self, { skipped: omitted.size });
            } else if (usePdf && nativeList && deps.skipPdfTables?.()) {
              const blocks = self._sdt?.structure?.content;
              const labels = pdfTableLabels(blocks);
              if (blocks) {
                pdfSources = pdfOmittedSources(collection, blocks, block => block.type === 'table' ? null : labels.get(block));
                omitted = new Set(pdfSources.keys());
              } else {
                omitted = wholeSegments(collection, span => span.block?.type === 'table');
              }
              pdfTables.set(self, { skipped: omitted.size });
            }
          } catch (error) {
            // Keep note handling and long-Segment division if spans are unavailable.
            deps.error(error);
          }
          try {
            if (content && deps.skipEpubFigures?.()) {
              omitted ??= new Set();
              const paths = epubFigurePaths(self._primaryView?.book);
              figures.set(self, inspectEpubFigures(collection, content, paths, omitted, self._sdt.mapper));
            } else if (usePdf && nativeList && deps.skipPdfFigures?.()) {
              const structure = self._sdt?.structure;
              const blocks = pdfFigureBlocks(structure?.content ?? [], structure?.catalog?.pages);
              const sources = blocks.size ? pdfOmittedSources(collection, structure.content,
                block => blocks.has(block) ? null : undefined) : undefined;
              if (sources) {
                omitted ??= new Set();
                pdfSources ??= new Map();
                for (const [segment, ids] of sources) {
                  pdfSources.set(segment, ids);
                  omitted.add(segment);
                }
              }
              figures.set(self, { skipped: sources?.size ?? 0, mixed: 0 });
            }
          } catch (error) { deps.error(error); }
          const beforeNotes = omitted?.size ?? 0;
          const choices = content && deps.epubChoices?.();
          if (choices && (choices.markers || choices.notes || choices.citations)) {
            const book = self._primaryView?.book;
            let paths = book && bookPaths.get(book);
            if (!paths) {
              paths = epubNotePaths(book);
              if (book?.spine?.spineItems?.length) bookPaths.set(book, paths);
            }
            const notes = inspectEpubSegments(collection, content, paths, choices,
              value => reader?._iframeWindow && deps.copyOmissions ? deps.copyOmissions(value, reader._iframeWindow) : value,
              omitted);
            omitted = notes.omitted;
            marked = notes.marked;
          }
          divideLongSegments(collection, segments, self._sdt?.mapper, omitted);
          // A note inside an omitted table is already counted with its table.
          if (marked !== undefined && omitted) footnotes.set(self, { skipped: omitted.size - beforeNotes, marked });
          if (omitted?.size) {
            const before = [0];
            const starts = new Map<number, number>();
            let furthestRetainedBlock = -1;
            for (let i = 0; i < segments.length; i++) {
              before.push(before[i] + (omitted.has(segments[i]) ? 0 : 1));
              if (!pdfSources?.size) continue;
              if (!omitted.has(segments[i])) {
                const end = segments[i].position?.end?.[0];
                if (Number.isInteger(end)) furthestRetainedBlock = Math.max(furthestRetainedBlock, end);
              }
              for (const id of pdfSources.get(segments[i]) ?? []) {
                const first = starts.get(id);
                if (first === undefined) starts.set(id, id <= furthestRetainedBlock ? i : -1);
                else if (before[first] !== before[i]) starts.set(id, -1);
              }
            }
            // Native lookup compares Segment ends. A paragraph continuing on a
            // later page can enclose a skipped table or figure in source order.
            for (const [id, index] of starts) if (index < 0) starts.delete(id);
            filters.set(segments, { original: segments.slice(), before, pdfStarts: starts.size ? starts : undefined,
              published: false, finish: () => self.toggleReadAloudPopup(false) });
          }
        } catch (error) { deps.error(error); }
        return result;
      });
      patches.shadow(proto, '_requestReadAloudSegments', original => function (this: unknown, ...args: unknown[]) {
        const self = waive(this) as NativeReader;
        const manager = waive(self._readAloudManager);
        // Scope the guard to initial preparation. Selection changes and later
        // segment recomputation keep Zotero's native behavior.
        if (disposed || !manager?.active || manager.segments) return Reflect.apply(original, this, args);
        let state = states.get(self);
        if (!state) {
          state = { pending: false, queued: false, started: 0, coalesced: 0, retried: 0 };
          states.set(self, state);
        }
        if (state.pending) {
          state.queued = true;
          state.coalesced++;
          return state.result;
        }
        return run(self, this, original, args, state);
      });
      return true;
    } catch (error) { deps.error(error); return false; }
  }

  return {
    attach,
    inspect(reader: { _internalReader?: NativeReader } | null) {
      const internal = waive(reader?._internalReader);
      if (!internal) return null;
      const proto = ownerOf(internal, '_requestReadAloudSegments');
      const state = states.get(internal);
      return {
        patched: !!proto && patches.has(proto, '_requestReadAloudSegments'),
        footnotes: footnotes.get(internal) ?? null,
        epubTables: epubTables.get(internal) ?? null,
        pdfTables: pdfTables.get(internal) ?? null,
        figures: figures.get(internal) ?? null,
        pending: state?.pending ?? false,
        started: state?.started ?? 0,
        coalesced: state?.coalesced ?? 0,
        retried: state?.retried ?? 0,
      };
    },
    patchCounts: patches.counts,
    dispose() { disposed = true; patches.restoreAll(); },
  };
}
