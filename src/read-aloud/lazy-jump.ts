import type { PreparationContext } from './batched-segmentation';
import { positionIndex, type SourcePositionIndex } from './source-position-index';
import { ownerOf } from './system-voices';

type Method = (...args: any[]) => any;
type Shadow = (owner: any, name: string, make: (original: Method) => Method) => void;
type Realm = Pick<PreparationContext, 'clone' | 'waive'>;

// On plugin replacement an open session must work after all exported
// getters disappear. The native PDF builder groups columns by paragraph
// and then merges consecutive hits on the same page (11.0.1 reader.js
// 81426–81505). Cut only where neither operation can span the cut.
export function* handBackPositions(reader: any, segments: any, pdf: boolean) {
  // slice() creates a reader-owned array and preserves Segment identity.
  const entries = pdf ? segments.slice(0, 0) : null;
  let start = 0;
  function* append(end: number) {
    const view = reader._primaryView ?? reader._secondaryView;
    if (!view?._buildReadAloudParagraphIndex) return;
    const visible = view._readAloudParagraphIndex;
    let batch;
    try {
      // This separate slice has no lazy index, so it reaches the native
      // method. Keep the currently navigable page intact between turns.
      view._buildReadAloudParagraphIndex(segments.slice(start, end));
      batch = view._readAloudParagraphIndex;
    } finally {
      view._readAloudParagraphIndex = visible;
    }
    start = end;
    yield;
    for (let i = 0; i < batch.length; i++) {
      entries[entries.length] = batch[i];
      yield;
    }
  }
  // The native page groups retain the order of first encounter within
  // each paragraph. Only its first and last nonempty groups can be joined
  // to another paragraph, even if the text returns to an earlier page.
  const pages = new Set<number>();
  let paragraph = 0, lastPage: number | undefined;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const position = segment.sourcePosition;
    yield;
    void segment.paragraphSourcePosition;
    yield;
    if (!pdf) continue;
    if (segment.anchor === 'paragraphStart') {
      paragraph = i;
      pages.clear();
    }
    const page = position?.rects?.length ? position.pageIndex : undefined;
    if (page === undefined || pages.has(page)) continue;
    if (!pages.size && paragraph - start >= 512 && page !== lastPage) yield* append(paragraph);
    pages.add(page);
    lastPage = page;
  }
  if (lastPage !== undefined) yield* append(segments.length);
  return entries;
}

// The PDF view builds the index synchronously inside setReadAloudState.
// Keep its native column clustering, line merging and hit test. Give the
// builder one page of reader-owned records, pointing each hit back to the
// real first Segment even if that paragraph started on an earlier page.
function buildPage(view: any, build: Method, segments: any, index: SourcePositionIndex,
  page: number, context: Realm) {
  const rows: any[] = context.waive(context.clone([], view));
  let first = -1;
  for (const i of index.page(page)) {
    const position = segments[i].sourcePosition;
    const rects = position?.pageIndex === page ? position.rects
      : position?.pageIndex === page - 1 ? position.nextPageRects : null;
    if (!rects?.length) continue;
    const row: any = context.waive(context.clone({
      anchor: first !== index.starts[i] ? 'paragraphStart' : null,
      sourcePosition: { pageIndex: page },
      start: index.starts[i],
    }, view));
    row.sourcePosition.rects = rects;
    first = row.start;
    rows[rows.length] = row;
  }
  Reflect.apply(build, view, [rows]);
  const entries = view._readAloudParagraphIndex;
  for (let j = 0; j < entries.length; j++) {
    const entry = entries[j];
    entry.segment = segments[entry.segment.start];
  }
}

function pdfHooks(view: any, shadow: Shadow, context: Realm) {
  const builder = '_buildReadAloudParagraphIndex';
  const jump = '_updateReadAloudJumpButton';
  const owner = ownerOf(view, builder) ?? view;
  const hits = ownerOf(view, jump) ?? view;
  if (typeof view[builder] !== 'function' || typeof view[jump] !== 'function') return false;
  const rendered = new WeakMap<object, { index: SourcePositionIndex; page: number }>();
  const build = owner[builder];
  shadow(owner, builder, original => function (this: any, segments: any) {
    const self = context.waive(this);
    rendered.delete(self);
    const indexed = segments && positionIndex(context.waive(segments))?.pdf;
    return Reflect.apply(original, self, [indexed ? null : segments]);
  });
  shadow(hits, jump, original => function (this: any, ...args: any[]) {
    const self = context.waive(this);
    const state = self._readAloudState;
    const page = context.waive(args[0])?.pageIndex;
    const segments = state?.segments;
    const index = segments && positionIndex(segments);
    const previous = rendered.get(self);
    if (index?.pdf && state.popupOpen && Number.isInteger(page)
      && (previous?.index !== index || previous?.page !== page)) {
      buildPage(self, build, segments, index, page, context);
      rendered.set(self, { index, page });
    }
    return Reflect.apply(original, self, args);
  });
  return true;
}

// Base EPUB views use CFI paths. Reading Mode uses the top-level SDT
// reference in the rendered element. Both share ReadAloud's prototype.
// Match the actual displayed block as the reader does on a cache miss.
function domHooks(helper: any, shadow: Shadow, context: Realm) {
  const name = 'getSegmentForBlock';
  if (!helper?._populateBlockSegmentCache) return true;
  if (typeof helper[name] !== 'function' || typeof helper._positionToSelector !== 'function') return false;
  // A mounted block can outlive several lists. Keep old paragraphs alive
  // only while the matching index is still used.
  const caches = new WeakMap<SourcePositionIndex, WeakMap<object, any>>();
  shadow(ownerOf(helper, name) ?? helper, name, original => function (this: any, element: any) {
    const self = context.waive(this);
    const block = context.waive(element);
    const segments = self.state?.segments;
    const index = segments && positionIndex(segments);
    if (!index || !block) return Reflect.apply(original, self, [element]);
    let cache = caches.get(index);
    if (!cache) caches.set(index, cache = new WeakMap());
    if (cache.has(block)) return cache.get(block);
    const view = self._view;
    const cfi = view.getCFI?.(block)?.toString(true);
    const path = cfi && /^epubcfi\(([^,]+)\)$/.exec(cfi)?.[1];
    const ref = block.dataset?.refPath?.split('.')[0];
    const candidates = path ? index.epub(path) : ref ? index.block(Number(ref)) : null;
    if (!candidates) return Reflect.apply(original, self, [element]);
    let match = null;
    for (const i of candidates) {
      const segment = segments[i];
      const selector = self._positionToSelector(segment.sourcePosition ?? segment.position);
      if (!selector) continue;
      let node = view.toDisplayedRange(selector)?.startContainer;
      while (node && node.nodeType !== 1) node = node.parentNode;
      if (!node || view.getReadAloudBlock(node) !== block) continue;
      match = segments[index.starts[i]];
      break;
    }
    cache.set(block, match);
    return match;
  });
  return true;
}

export function hookJump(internal: any, context: Realm, shadow: Shadow, error: (e: unknown) => void) {
  for (const view of [internal._primaryView, internal._secondaryView, internal._primarySDTView, internal._secondarySDTView]) {
    if (!view) continue;
    if (internal._type === 'pdf' && !view._readAloud) {
      if (!pdfHooks(view, shadow, context)) return false;
    }
    if (!domHooks(view._readAloud, shadow, context)) return false;
  }
  // Split panes share the base view prototype. A PDF acquires the DOM
  // helper for the first time when Reading Mode opens (reader.js 89451).
  if (internal._type === 'pdf' && typeof internal._createView === 'function') {
    shadow(internal, '_createView', original => function (this: any, ...args: any[]) {
      const view = Reflect.apply(original, this, args);
      try { domHooks(context.waive(view)?._readAloud, shadow, context); }
      catch (e) { error(e); }
      return view;
    });
  }
  return true;
}
