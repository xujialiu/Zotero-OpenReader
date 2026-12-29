/**
 * Where Read Aloud stopped, per attachment, kept by the plugin.
 *
 * Zotero tracks this itself — `_state.readAloudState.savedPosition` (reader
 * bundle ~83604) persisted as the per-attachment synced setting
 * `lastReadAloudPosition` — but erases it as soon as the user scrolls away:
 * ~84365 writes null whenever `isPositionNearView` is false (±5 pages on
 * PDF, roughly −3/+4 viewport heights on EPUB and snapshot). Pausing,
 * scrolling somewhere else and closing the document therefore loses the
 * position. This store keeps its own copy, which nothing erases.
 *
 * The position is separate from annotations. `pos` is
 * opaque JSON — Zotero's `sourcePosition`, whose shape differs per view
 * type (PDF `{pageIndex, rects}`, EPUB `{value: <cfi>}`, snapshot
 * `{value: <selector>}`) and which is only ever handed straight back to
 * Zotero — except that a PDF position is stored in the normal form of
 * `normalizePosition` (the resume point, not the rect list; #14).
 *
 * The store lives in the plugin's own database, one row per attachment
 * (position-store.ts, #16) — every document the user has listened to keeps
 * its bookmark, no count cap and no byte cap. Settings backups exclude
 * reading positions. The positions export and WebDAV sync carry them.
 */

export interface PositionEntry {
  /** The attachment's libraryID. */
  lib: number;
  /** The attachment's item key — stable across machines, unlike itemID. */
  key: string;
  /** Zotero's sourcePosition, stored opaquely. */
  pos: unknown;
  /** When it was last updated, ms since the epoch. */
  ts: number;
}

/** Date's range of 100 million days keeps epoch milliseconds safely inside
 * the integer precision limit. Check successors too, including at the edge. */
export const validPositionTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;

export function nextPositionTime(now: number, previous = -Infinity): number | null {
  const next = Math.max(now, previous + 1);
  return validPositionTime(next) ? next : null;
}

/** A stored entry's shape — shared with the sync file's validation (position-file.ts). */
export function isPositionEntry(value: unknown): value is PositionEntry {
  const e = value as PositionEntry | null;
  return (
    !!e &&
    typeof e === 'object' &&
    typeof e.lib === 'number' &&
    typeof e.key === 'string' &&
    !!e.key &&
    validPositionTime(e.ts) &&
    typeof e.pos === 'object' &&
    e.pos !== null &&
    !Array.isArray(e.pos)
  );
}

interface PdfPoint {
  pageIndex: number;
  rects: number[][];
}

/** Synchronous access to the active Segment. No reader object enters the store. */
export interface PdfCapture {
  text: string;
  matches(point: PdfPoint): boolean;
  glyph(from: number, to: number): unknown;
}

/** Round before checking the point. Rounding can land exactly on a glyph edge. */
export function pdfCenter(pos: unknown): PdfPoint | null {
  const p = pos as { pageIndex?: unknown; rects?: unknown } | null;
  if (!p || typeof p.pageIndex !== 'number' || !Array.isArray(p.rects)) return null;
  const first = p.rects[0];
  if (!Array.isArray(first) || first.length !== 4) return null;
  // Glyph rectangles and the original list at resume can be reader arrays.
  for (let i = 0; i < 4; i++) if (!Number.isFinite(first[i])) return null;
  const cx = Math.round(((first[0] + first[2]) / 2) * 10) / 10;
  const cy = Math.round(((first[1] + first[3]) / 2) * 10) / 10;
  return { pageIndex: p.pageIndex, rects: [[cx, cy, cx, cy]] };
}

/**
 * The stored normal form of a PDF Position is a zero-area point rect.
 *
 * Why a point at all: a whole-sentence rect position lands one segment
 * early — Zotero's rect→segment mapping resolves the leading boundary into
 * the *previous* segment (verified deterministically 2026-08-27,
 * notes/NOTES.md). The context menu's "Read Aloud from Here" passes
 * `{pageIndex, rects: [[x, y, x, y]]}` (reader bundle ~79159) and lands
 * exactly when it intersects a glyph. The center of the first line can
 * fall in whitespace or on a glyph edge (#431).
 *
 * Why the *store* keeps the point (#14): of the merged-line rect list only
 * `rects[0]` is read by anything, and the list is unbounded when Zotero's
 * per-character rects never merge — one stored position carried 4,912
 * rects, 106,938 chars, 95% of a pref Gecko warns about at 4 KiB.
 *
 * Coordinates are rounded to one decimal: an unrounded center comes out as
 * `204.20000000000005` — measured live 2026-08-30, it made a 58-char
 * position *grow* to 77 — and 0.05 PDF units cannot leave the character's
 * line rect (6–12 units tall), let alone the sentence. The function is
 * idempotent, a stored point being its own normal form, so normalizing
 * again at resume changes nothing.
 *
 * EPUB and snapshot selectors are strings to Zotero and to us — they pass
 * through unchanged, as does any shape not recognized as a PDF position.
 */
export function normalizePosition(pos: unknown, capture?: PdfCapture | null): unknown {
  const center = pdfCenter(pos);
  if (!center) return pos;
  if (!capture || capture.matches(center)) return center;
  // A probe maps a whole page. Limit work even for very long Segments.
  for (let i = 0; i < capture.text.length && i < 8;) {
    const from = i;
    i += capture.text.codePointAt(i)! > 0xffff ? 2 : 1;
    if (/\s/u.test(capture.text[from])) continue;
    const point = pdfCenter(capture.glyph(from, i));
    if (point && point.pageIndex === center.pageIndex && capture.matches(point)) return point;
  }
  return center;
}

/** What resume hands to Zotero — the store's normal form, unchanged. */
export const resumeTarget = normalizePosition;

/** Whether two positions are the same — the test Zotero itself makes (xpcom/reader.js:1040). */
export function samePosition(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
}

/** A position's shape and size, for diagnostics — never its content. */
export interface PositionDescription {
  kind: string;
  /** Serialized length; -1 when the object cannot be serialized. */
  chars: number;
  rects?: number;
  nextPageRects?: number;
}

/**
 * What diagnostics report instead of a position. Dumping was the old
 * behavior, and with one pathological entry the diagnostic itself was
 * 100 KB (#14, item 4). Total: a cross-compartment object mid-teardown
 * throws on any touch, and that must describe, not break, the report.
 */
export function describePosition(pos: unknown): PositionDescription {
  try {
    const chars = JSON.stringify(pos ?? null).length;
    if (pos === null || pos === undefined) return { kind: 'null', chars };
    if (typeof pos !== 'object') return { kind: typeof pos, chars };
    const p = pos as { pageIndex?: unknown; rects?: unknown; nextPageRects?: unknown; type?: unknown };
    if (typeof p.pageIndex === 'number') {
      const d: PositionDescription = { kind: 'pdf', chars };
      if (Array.isArray(p.rects)) d.rects = p.rects.length;
      if (Array.isArray(p.nextPageRects)) d.nextPageRects = p.nextPageRects.length;
      return d;
    }
    return { kind: typeof p.type === 'string' && p.type ? p.type : 'object', chars };
  } catch {
    return { kind: 'unserializable', chars: -1 };
  }
}
