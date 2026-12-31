import { tokenize } from '../core/align';
import { compareMatches, matchAnchor, type AnchorMatch } from '../core/document-anchor';
import { pdfLocator, PDF_POSITION_FORMAT } from '../core/document-id/pdf';
import { ANCHOR_CONTEXT } from './xujialiu-positions-file';
import type { SharedCapture } from './sdt-anchor';

/** Text and offsets refer to the original normalized Segment, before
 * Replacements, Provider-specific cleaning or speech synthesis. */
export interface PdfSegment {
  text: string;
  before: string;
  after: string;
  /** Trimmed offsets within the native source chain, used only during lookup. */
  source?: { chain: object; start: number; end: number };
  pageAt(offset: number): number | null;
  readonly openingPage?: number;
  omitted?(start: number, end: number): boolean;
}

export function capturePdfPosition(segment: PdfSegment): SharedCapture | null {
  const { text, before, after } = segment;
  const page = segment.pageAt(0);
  if (page === null || !Number.isSafeInteger(page) || page < 0 || !text.trim()) return null;
  return {
    format: PDF_POSITION_FORMAT,
    locator: 'pdf:page:' + page,
    anchor: {
      exact: text.normalize('NFC'),
      prefix: before.slice(-ANCHOR_CONTEXT).replace(/^[\uDC00-\uDFFF]/, '').normalize('NFC'),
      suffix: after.slice(0, ANCHOR_CONTEXT).replace(/[\uD800-\uDBFF]$/, '').normalize('NFC'),
    },
  };
}

/** Each search owns only starts inside one Segment. The tail can reach
 * across sentence and page boundaries but never across a missing Segment.
 * Context helps rank a quotation, and cannot complete one. */
export function resolvePdfPosition(item: Pick<SharedCapture, 'anchor' | 'locator'>, candidates: Iterable<number>,
  read: (index: number) => PdfSegment | null): number | null {
  const locator = pdfLocator(item.locator);
  if (!locator) return null;
  const words = tokenize(item.anchor.exact).length;
  if (!words) return null;
  let best: AnchorMatch | undefined, winner = -1, tied = false;
  for (const index of candidates) {
    const first = read(index);
    if (!first?.text) continue;
    const from = first.before.length;
    let text = first.before + first.text;
    const limit = text.length;
    const spans = [{ at: from, segment: first }];
    // A hit beginning at the last word can still need all remaining
    // words. Keep the full final Segment to check token boundaries.
    let needed = words - 1;
    while (needed >= 0) {
      const last = spans[spans.length - 1].segment;
      if (needed === 0 && !/^\S/u.test(last.after)) break;
      const next = read(index + spans.length);
      if (!next?.text) break;
      // A cut can fall inside the final word (#672). The context excerpts
      // are shorter than a piece, so only the source ranges prove adjacency.
      const touching = last.source && next.source &&
        last.source.chain === next.source.chain && last.source.end === next.source.start;
      if (needed === 0 && !touching) break;
      if (!touching) text += ' ';
      spans.push({ at: text.length, segment: next });
      text += next.text;
      // Only count words that begin in the new piece.
      const lead = touching ? last.text : '';
      for (const token of tokenize(lead + next.text)) {
        if (token.start >= lead.length) needed--;
      }
    }
    const endOfText = text.length;
    text += spans[spans.length - 1].segment.after;
    const match = matchAnchor(item.anchor, text, {
      approximate: false,
      accept(start, end) {
        if (start < from || start >= limit || end > endOfText) return false;
        const page = first.pageAt(start - from);
        if (page !== locator.page && !(locator.blockStart && page !== null && page > locator.page
          && first.openingPage === locator.page)) return false;
        return true;
      },
    });
    if (!match) continue;
    const order = best ? compareMatches(match, best) : -1;
    if (order < 0) {
      best = match;
      // Filtering before ranking would silently award a repeated
      // quotation to the surviving copy when the intended one is skipped.
      winner = index;
      for (const { at, segment } of spans) {
        if (match.end <= at) break;
        if (segment.omitted?.(Math.max(0, match.start - at), Math.min(segment.text.length, match.end - at))) {
          winner = -1;
          break;
        }
      }
      tied = match.ambiguous;
    } else if (order === 0) tied = true;
  }
  return best && !tied && winner >= 0 ? winner : null;
}
