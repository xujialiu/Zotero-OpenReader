/** Keep initial segment requests from consuming a one-shot start twice (#234). */
import { type AnyFn, createProtoPatches, type ProtoPatchDeps } from './proto-patches';
import { pdfTableLabels } from './pdf-table-labels';
import { divideLongSegments } from './long-segments';
import { epubNotePaths, inspectEpubSegments, type NoteChoices, type NotePaths } from './epub-footnotes';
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

/** A source block can contain several sentences. Keep mixed and unmapped sentences intact. */
function wholeSegments(collection: {
  segments: ArrayLike<SpeechSegment>;
  getSegmentTextSpans(segment: SpeechSegment): ArrayLike<Span>;
}, belongs: (span: Span, segment: SpeechSegment) => boolean): Set<SpeechSegment> {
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
  epubChoices?(): NoteChoices;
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
      if (!filter?.published) return Reflect.apply(original, this, [list, position]);
      const index = Reflect.apply(original, this, [filter.original, position]);
      if (!Number.isInteger(index)) return index;
      const next = filter.before[index];
      if (next === list.length) { filter.finish(); return null; }
      return next;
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
          const nativeList = collection?.segments === segments;
          const content = useEpub && nativeList && self._sdt?.structure?.content;
          try {
            if (content && deps.skipEpubTables?.()) {
              omitted = wholeSegments(collection, span => inEpubTable(span, content));
              epubTables.set(self, { skipped: omitted.size });
            } else if (usePdf && nativeList && deps.skipPdfTables?.()) {
              const blocks = self._sdt?.structure?.content;
              const labels = pdfTableLabels(blocks);
              omitted = wholeSegments(collection, ({ block, blockRef }, segment) => {
                if (!block) return false;
                if (!blocks) return block.type === 'table';
                if (blockRef?.length !== 1 || blocks[blockRef[0]] !== block) return false;
                if (block.type === 'table') return true;
                const label = labels.get(block);
                return label === null || (label !== undefined && label === segment.text);
              });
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
              const figureSegments = wholeSegments(collection, span => {
                const ref = span.blockRef;
                return !!span.block && ref?.length === 1 && structure?.content?.[ref[0]] === span.block && blocks.has(span.block);
              });
              omitted ??= new Set();
              for (const segment of figureSegments) omitted.add(segment);
              figures.set(self, { skipped: figureSegments.size, mixed: 0 });
            }
          } catch (error) { deps.error(error); }
          const beforeNotes = omitted?.size ?? 0;
          const choices = content && deps.epubChoices?.();
          if (choices && (choices.markers || choices.notes)) {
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
            for (let i = 0; i < segments.length; i++) before.push(before[i] + (omitted.has(segments[i]) ? 0 : 1));
            filters.set(segments, { original: segments.slice(), before, published: false, finish: () => self.toggleReadAloudPopup(false) });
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
