import { pdfTableLabelsSteps } from './pdf-table-labels';
import { divideLongSegmentsSteps } from './long-segments';
import { epubNotePathsSteps, inspectEpubSegmentsSteps, type EpubNoteChoices } from './epub-footnotes';
import type { FootnoteOmissions, SpeechSegment } from '../core/text-cleaning';
import { epubFigurePathsSteps, inspectEpubFiguresSteps } from './epub-figures';
import { pdfFigureBlocksSteps } from './pdf-figures';

export interface FilteredList {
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
 * A string restricts a label to a Segment containing the complete note.
 * Read the spans once even with both settings on. A Segment shared by a
 * table and a figure belongs to neither object in full. */
function* pdfOmittedSources(collection: SpanCollection, content: ArrayLike<Block>,
  counts: FilterCounts, tableLabels: { get(block: Block): string | null | undefined } | undefined,
  figures: { has(block: Block): boolean } | undefined, omitted: Set<SpeechSegment>) {
  const sources = new Map<SpeechSegment, Set<number>>();
  const mixed = new Set<Block>();
  for (let i = 0; i < collection.segments.length; i++) {
    yield;
    const segment = collection.segments[i];
    const spans = collection.getSegmentTextSpans(segment);
    let ids: Set<number> | undefined;
    let owner: 'pdfTables' | 'figures' | undefined;
    let whole = true;
    for (let j = 0; j < (spans?.length ?? 0); j++) {
      const span = spans[j], ref = span?.blockRef;
      const id = ref?.[0];
      const block = id === undefined ? undefined : content[id];
      // An unresolved path can still name a block used by a retained Segment.
      if (span?.block && span.block !== block) mixed.add(span.block);
      if (id === undefined || !block) { whole = false; continue; }
      const label = tableLabels && (block.type === 'table' ? null : tableLabels.get(block));
      const kind = label !== undefined ? 'pdfTables' : figures?.has(block) ? 'figures' : undefined;
      if (!kind) { whole = false; continue; }
      if (owner && owner !== kind) whole = false;
      owner = kind;
      (ids ??= new Set()).add(id);
      if (ref?.length !== 1 || span.block !== block || (typeof label === 'string' && label !== segment.text)) whole = false;
    }
    if (!ids || !owner) continue;
    if (whole) {
      sources.set(segment, ids);
      omitted.add(segment);
      counts[owner]!.skipped++;
    } else for (const id of ids) mixed.add(content[id]);
  }
  if (mixed.size) for (const ids of sources.values()) {
    yield;
    for (const id of ids) if (mixed.has(content[id])) ids.delete(id);
  }
  return sources;
}

/** A source block can contain several sentences. Keep mixed and unmapped sentences intact. */
function* wholeSegments(collection: SpanCollection, belongs: (span: Span, segment: SpeechSegment) => boolean) {
  const omitted = new Set<SpeechSegment>();
  for (let i = 0; i < collection.segments.length; i++) {
    yield;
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

export interface Filters {
  epubTables: boolean;
  pdfTables: boolean;
  epubFigures: boolean;
  pdfFigures: boolean;
  epub?: EpubNoteChoices;
}

export interface FilterCounts {
  epubTables?: { skipped: number };
  pdfTables?: { skipped: number };
  figures?: { skipped: number; mixed: number };
  footnotes?: { skipped: number; marked: number };
}

/** Keep the reader's array and source registry intact. The full lookup list
 * must also live in its compartment, since native Jump reads it later. */
export function* compact(segments: any[], filter: FilteredList) {
  let kept = 0, paragraphStart = false;
  for (let i = 0; i < segments.length; i++) {
    yield;
    const segment = segments[i];
    if (segment.anchor === 'paragraphStart') paragraphStart = true;
    if (filter.before[i + 1] === kept) continue;
    if (paragraphStart) segment.anchor = 'paragraphStart';
    paragraphStart = false;
    segments[kept++] = segment;
  }
  segments.length = kept;
  filter.published = true;
}

export function* filterSegments(collection: any, sdt: any, book: any, options: Filters,
  copy: (value: FootnoteOmissions) => FootnoteOmissions, finish: () => void, error: (e: unknown) => void) {
  const counts: FilterCounts = {};
  const segments = collection.segments;
  const content = sdt?.structure?.content;
  let omitted = new Set<SpeechSegment>();
  let pdfSources: Map<SpeechSegment, Set<number>> | undefined;
  if (options.pdfTables || options.pdfFigures) {
    try {
      if (options.pdfTables) counts.pdfTables = { skipped: 0 };
      if (options.pdfFigures) counts.figures = { skipped: 0, mixed: 0 };
      if (content) {
        const tables = options.pdfTables ? yield* pdfTableLabelsSteps(content) : undefined;
        const figures = options.pdfFigures
          ? yield* pdfFigureBlocksSteps(content, sdt.structure.catalog?.pages, tables?.labels) : undefined;
        if (tables?.hasTable || figures?.size) {
          pdfSources = yield* pdfOmittedSources(collection, content, counts, tables?.labels, figures, omitted);
        }
      } else if (options.pdfTables) {
        omitted = yield* wholeSegments(collection, span => span.block?.type === 'table');
        counts.pdfTables = { skipped: omitted.size };
      }
    } catch (e) { error(e); }
  }
  if (options.epubTables && content) {
    try {
      omitted = yield* wholeSegments(collection, span => inEpubTable(span, content));
      counts.epubTables = { skipped: omitted.size };
    } catch (e) { error(e); }
  }
  if (options.epubFigures && content) {
    try {
      const paths = yield* epubFigurePathsSteps(book);
      counts.figures = yield* inspectEpubFiguresSteps(collection, content, paths, omitted, sdt.mapper);
    } catch (e) { error(e); }
  }
  const beforeNotes = omitted.size;
  const choices = options.epub;
  let marked: number | undefined;
  if (content && choices && (choices.markers || choices.notes || choices.citations)) {
    const paths = yield* epubNotePathsSteps(book);
    const notes = yield* inspectEpubSegmentsSteps(collection, content, paths, choices, copy, omitted);
    marked = notes.marked;
  }
  const divided = yield* divideLongSegmentsSteps(collection, segments, sdt?.mapper, omitted);
  if (marked !== undefined) counts.footnotes = { skipped: omitted.size - beforeNotes, marked };
  const changed = !!divided || !!counts.figures?.mixed;
  if (!omitted.size) return { counts, changed };

  const before = [0];
  const original = segments.slice(0, 0);
  const starts = new Map<number, number>();
  let furthestRetainedBlock = -1;
  for (let i = 0; i < segments.length; i++) {
    yield;
    const segment = segments[i];
    original[i] = segment;
    const skip = omitted.has(segment);
    before.push(before[i] + (skip ? 0 : 1));
    if (!pdfSources?.size) continue;
    if (!skip) {
      const end = segment.position?.end?.[0];
      if (Number.isInteger(end)) furthestRetainedBlock = Math.max(furthestRetainedBlock, end);
    }
    for (const id of pdfSources.get(segment) ?? []) {
      const first = starts.get(id);
      if (first === undefined) starts.set(id, id <= furthestRetainedBlock ? i : -1);
      else if (before[first] !== before[i]) starts.set(id, -1);
    }
  }
  // A retained paragraph can cross a skipped table or figure in source order.
  for (const [id, index] of starts) { yield; if (index < 0) starts.delete(id); }
  const filter: FilteredList = { original, before, pdfStarts: starts.size ? starts : undefined, published: false, finish };
  return { filter, counts, changed };
}
