import { pdfLocator } from '../core/document-id/pdf';
import { isInvisibleSegment } from './invisible-text';
import { resolvePdfPosition, type PdfSegment } from './pdf-position';
import type { SharedCapture } from './sdt-anchor';
import type { FilteredList } from './segment-filter';
import { pdfCandidates } from './source-position-index';

/** All objects here belong to the waived reader realm. Keep them only for
 * this synchronous capture or lookup. A source can span several blocks. */
export function pdfSegment(collection: any, mapper: any, segment: any): PdfSegment | null {
  if (!segment?.text || !mapper || !collection) return null;
  const source = collection._sources?.get(segment);
  if (!source?.chain?.text) return null;
  const { chain, rawStart, rawEnd } = source;
  const text: string = segment.text;
  const raw: string = chain.text.slice(rawStart, rawEnd);
  if (raw.replace(/\s+/gu, ' ').trim() !== text) return null;
  const start = rawStart + raw.length - raw.trimStart().length;
  const end = rawStart + raw.trimEnd().length;
  return {
    text,
    source: { chain, start, end },
    before: chain.text.slice(Math.max(0, start - 64), start),
    after: chain.text.slice(end, end + 64),
    get openingPage() {
      return segment.paragraphSourcePosition?.pageIndex;
    },
    pageAt(offset) {
      const position = segment.sourcePosition;
      if (!position?.rects?.length || isInvisibleSegment(segment)) return null;
      if (!position.nextPageRects?.length) return position.pageIndex;
      // The two-page geometry is sorted by page. Map the actual first
      // character of the hit, including when it is on the second page.
      const to = offset + (text.codePointAt(offset)! > 0xffff ? 2 : 1);
      const spans = collection.getWordTextSpans(segment, offset, to);
      const glyph = mapper.textNodeSpansToSourcePosition(spans);
      return glyph?.rects?.length && !glyph.nextPageRects?.length ? glyph.pageIndex : null;
    },
    omitted(from, to) {
      if (!segment.sourcePosition || isInvisibleSegment(segment)) return true;
      const base = segment.openReaderOffset ?? 0;
      const omitted = segment.openReaderFootnotes;
      for (const offsets of [omitted?.markers, omitted?.notes]) {
        for (let j = 0; j < (offsets?.length ?? 0); j++) {
          if (offsets[j] >= base + from && offsets[j] < base + to) return true;
        }
      }
      return false;
    },
  };
}

/** Return a source list index. The existing filter maps it to a published
 * index once. A skipped Segment breaks a quotation, even after compaction. */
export function pdfStartIndex(item: Pick<SharedCapture, 'anchor' | 'locator'>, collection: any, mapper: any, filter?: FilteredList): number | null {
  const locator = pdfLocator(item.locator);
  const list = filter?.original ?? collection?.segments;
  if (!locator || !list) return null;
  const candidates = new Set(pdfCandidates(list, locator.page));
  if (locator.blockStart) {
    // A phone Block can begin on P with the quoted text on a later
    // page of the same paragraph. Extend only through that native chain.
    for (const i of candidates) {
      const next = list[i + 1];
      if (next && next.anchor !== 'paragraphStart'
        && collection._sources.get(list[i])?.chain === collection._sources.get(next)?.chain) candidates.add(i + 1);
    }
  }
  const cached = new Map<number, PdfSegment | null>();
  return resolvePdfPosition(item, candidates, i => {
    if (i >= list.length) return null;
    if (!cached.has(i)) {
      const segment = pdfSegment(collection, mapper, list[i]);
      if (segment && filter && filter.before[i] === filter.before[i + 1]) segment.omitted = () => true;
      cached.set(i, segment);
    }
    return cached.get(i)!;
  });
}
