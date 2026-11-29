/** Keep initial segment requests from consuming a one-shot start twice (#234). */
import { type AnyFn, createProtoPatches, type ProtoPatchDeps } from './proto-patches';
import { divideLongSegments } from './long-segments';
import { epubNotePaths, inspectEpubSegments, type NoteChoices, type NotePaths } from './epub-footnotes';
import type { FootnoteOmissions, SpeechSegment } from '../core/text-cleaning';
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

export function createSegmentPreparation(deps: ProtoPatchDeps & {
  waiveXrays?<T>(value: T): T;
  epubChoices?(): NoteChoices;
  copyOmissions?(value: FootnoteOmissions, readerWindow: object): FootnoteOmissions;
}) {
  const patches = createProtoPatches(deps);
  const states = new WeakMap<object, Preparation>();
  const waive = <T>(value: T): T => deps.waiveXrays ? deps.waiveXrays(value) : value;
  const bookPaths = new WeakMap<object, NotePaths>();
  const filters = new WeakMap<object, FilteredList>();
  const footnotes = new WeakMap<object, { skipped: number; marked: number }>();
  let disposed = false;

  // Native start lookup sees the full source list, including a note the user selected.
  // Map that index to the next retained sentence only when publishing the reading list.
  function attachNoteNavigation(internal: NativeReader): boolean {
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
      const useNotes = !!deps.epubChoices && internal?._type === 'epub' && attachNoteNavigation(internal);
      const materializer = ownerOf(internal, '_materializeSourcePositions');
      if (materializer) patches.shadow(materializer, '_materializeSourcePositions', original => function (this: unknown, list: any) {
        const result = Reflect.apply(original, this, [list]);
        const self = waive(this) as any;
        try {
          const collection = self._readAloudSegments;
          const segments = waive(list);
          const choices = useNotes && deps.epubChoices?.();
          if (choices && (choices.markers || choices.notes) && collection?.segments === segments && self._sdt?.structure) {
            const book = self._primaryView?.book;
            let paths = book && bookPaths.get(book);
            if (!paths) {
              paths = epubNotePaths(book);
              if (book?.spine?.spineItems?.length) bookPaths.set(book, paths);
            }
            const { omitted, marked } = inspectEpubSegments(collection, self._sdt.structure.content, paths, choices,
              value => reader?._iframeWindow && deps.copyOmissions ? deps.copyOmissions(value, reader._iframeWindow) : value);
            divideLongSegments(collection, segments, self._sdt.mapper, omitted);
            footnotes.set(self, { skipped: omitted.size, marked });
            if (omitted.size) {
              const before = [0];
              for (let i = 0; i < segments.length; i++) before.push(before[i] + (omitted.has(segments[i]) ? 0 : 1));
              filters.set(segments, { original: segments.slice(), before, published: false, finish: () => self.toggleReadAloudPopup(false) });
            }
          } else {
            footnotes.delete(self);
            divideLongSegments(collection, segments, self._sdt?.mapper);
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
