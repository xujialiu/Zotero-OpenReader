import type { FootnoteOmissions, SpeechSegment } from '../core/text-cleaning';
import type { NoteChoices } from './epub-footnotes';
import { atDestination, atGlyph, overlaps, readPdfNotePage, type Glyph, type PdfPageEvidence, type Rect } from './pdf-note-page';
import { positionIndex } from './source-position-index';

interface Position { pageIndex: number; rects: ArrayLike<Rect>; nextPageRects?: ArrayLike<Rect> }
interface Segment extends SpeechSegment {
  sourcePosition?: Position;
  position?: { start: ArrayLike<number>; end: ArrayLike<number> };
}
interface Options {
  pdf: any;
  collection: { segments: ArrayLike<Segment>; getWordTextSpans(segment: any, from: number, to: number): any };
  mapper: { textNodeSpansToSourcePosition(spans: any): Position | null };
  content: ArrayLike<any>;
  choices: NoteChoices;
  clone<T extends object>(value: T): T;
  waive<T>(value: T): T;
  textOptions?: object;
  changed(indices: Set<number>): void;
  alive(): boolean;
  schedule(action: () => void): void;
  error(e: unknown): void;
}

function pagesOf(segment: Segment): number[] {
  const p = segment.sourcePosition;
  if (!p || !Number.isInteger(p.pageIndex)) return [];
  return p.nextPageRects?.length ? [p.pageIndex, p.pageIndex + 1] : [p.pageIndex];
}

function blockFor(content: ArrayLike<any>, segment: Segment, noteAncestor = false): any {
  const start = segment.position?.start, end = segment.position?.end;
  if (!start || !end || start.length !== end.length || start.length < 3) return null;
  let children = content, block;
  for (let i = 0; i < start.length - 2; i++) {
    if (start[i] !== end[i]) return null;
    block = children?.[start[i]];
    if (noteAncestor && block?.type === 'note') return block;
    children = block?.content;
  }
  return block;
}

/** Retain native indices for Position, Highlight, audio and navigation as evidence arrives. */
export function createPdfFootnotes(options: Options) {
  const { collection, content, mapper, choices, pdf } = options;
  const pages = new Map<number, PdfPageEvidence>();
  const pending = new Map<number, Promise<void>>();
  let segmentsByPage: Map<number, number[]> | undefined;
  const lookup = positionIndex(collection.segments);
  const omit = new Set<number>();
  const revisions = new Map<number, number>();
  const applied = new Map<number, FootnoteOmissions>();
  const incoming = new Map<number, Array<{ page: number; link: PdfPageEvidence['links'][number] }>>();
  let metadata: Promise<boolean> | undefined;
  let cursor = 0, scheduled = false, disposed = false, failed = 0;
  const alive = () => !disposed && options.alive();

  // A Replacement is matched on the original Segment, even when speech
  // starts in a piece before the note. A new offset zero starts a new group,
  // including repeated sentences with identical text.
  interface DividedSegment { pieces: number[]; pages: Set<number> }
  const groups = new Map<number, DividedSegment>();
  function groupOf(i: number): DividedSegment | undefined {
    const list = collection.segments;
    if (list[i].openReaderOffset === undefined) return;
    const known = groups.get(i);
    if (known) return known;
    let start = i;
    while (start > 0 && list[start].openReaderOffset && list[start - 1].openReaderOffset !== undefined) start--;
    const group: DividedSegment = { pieces: [], pages: new Set() };
    for (let j = start; j < list.length && (j === start || list[j].openReaderOffset); j++) {
      group.pieces.push(j);
      groups.set(j, group);
      for (const p of pagesOf(list[j])) group.pages.add(p);
    }
    return group;
  }

  function candidates(page: number): number[] {
    if (lookup?.pdf) return lookup.page(page);
    // A pre-existing native list can be adopted on plugin upgrade.
    if (!segmentsByPage) {
      segmentsByPage = new Map();
      for (let i = 0; i < collection.segments.length; i++) {
        for (const p of pagesOf(collection.segments[i])) {
          let entries = segmentsByPage.get(p);
          if (!entries) segmentsByPage.set(p, entries = []);
          entries.push(i);
        }
      }
    }
    return segmentsByPage.get(page) ?? [];
  }

  function charRect(segment: Segment, at: number, page: number, length = 1): Rect | null {
    const spans = collection.getWordTextSpans(segment, at, at + length);
    const pos = mapper.textNodeSpansToSourcePosition(spans);
    const rects = pos?.pageIndex === page ? pos.rects : undefined;
    return rects?.length === 1 ? rects[0] : null;
  }

  // A named link can end just above an untagged note. Require a single
  // auxiliary paragraph or caption, its own leading raised printed label, and an
  // exact landing there. A page number or a matching footer is insufficient.
  function linkedBlocks(page: number, indices: number[]): Set<any> {
    const blocks = new Set<any>();
    for (const { link } of incoming.get(page) ?? []) {
      if (!link.namedFootnote) continue;
      const candidates = new Set<any>();
      for (const i of indices) {
        const seg = collection.segments[i], block = blockFor(content, seg);
        const start = seg.position?.start;
        if (!block || !['paragraph', 'caption'].includes(block.type) || block.flowClass !== 'auxiliary' || block.previousPart || block.nextPart
          || block.anchor?.pageRects?.length !== 1 || block.anchor.pageRects[0][0] !== page
          || !start || start[start.length - 2] !== 0 || start[start.length - 1] !== 0) continue;
        const label = block.content?.[0];
        if (!label?.style?.sup || label.text?.normalize('NFKC') !== link.label || !seg.text.startsWith(label.text)) continue;
        if (!pagesOf(seg).includes(page)) continue;
        for (let at = 0; at < label.text.length; at++) {
          const rect = charRect(seg, at, page);
          if (rect && atDestination(rect, link.target!)) {
            candidates.add(block);
            break;
          }
        }
      }
      if (candidates.size === 1) blocks.add(candidates.values().next().value);
    }
    return blocks;
  }

  function markersFor(data: PdfPageEvidence): Glyph[] {
    const glyphs: Glyph[] = [];
    for (const link of data.links) {
      const target = link.target;
      if (link.namedFootnote || (target && pages.get(target.page)?.tagged.some(g => atDestination(g.rect, target)))) {
        glyphs.push(...link.glyphs);
      }
    }
    return glyphs;
  }

  const local = new Map<number, Map<number, FootnoteOmissions>>();
  function apply(page: number, changed: Set<number>): void {
    const data = pages.get(page);
    if (!data) return;
    const markers = choices.markers ? markersFor(data) : [];
    const notes = choices.notes ? data.tagged : [];
    if (!choices.notes && !markers.length) return;
    const indices = candidates(page);
    const blocks = choices.notes ? linkedBlocks(page, indices) : new Set();
    const typed = new Set<number>();
    if (choices.notes) for (const index of indices) {
      if (blockFor(content, collection.segments[index], true)?.type === 'note') typed.add(index);
    }
    if (!markers.length && !notes.length && !blocks.size && !typed.size) return;
    const results = new Map<number, FootnoteOmissions>();
    local.set(page, results);
    const affected = new Set<number[]>();
    for (const index of indices) {
      const seg = collection.segments[index];
      const whole = typed.has(index) || blocks.has(blockFor(content, seg));
      if (!whole && !markers.length && !notes.length) continue;
      const pos = seg.sourcePosition;
      if (!pos || !(pos.pageIndex === page || (pos.pageIndex + 1 === page && pos.nextPageRects?.length))) continue;
      const rects = Array.from(pos.pageIndex === page ? pos.rects : pos.nextPageRects ?? []);
      const nearby = (gs: Glyph[]) => gs.filter(g => rects.some(r => overlaps(r, g.rect)));
      const mark = nearby(markers), note = nearby(notes);
      if (!whole && !mark.length && !note.length) continue;
      const offsets: FootnoteOmissions = { markers: [], notes: [] };
      const base = seg.openReaderOffset ?? 0;
      for (let at = 0; at < seg.text.length; at++) {
        const c = seg.text[at];
        if (whole) { offsets.notes.push(base + at); continue; }
        if (/\s/u.test(c)) continue;
        // One printed glyph can cover several UTF-16 offsets, as in an fi ligature.
        // Compare its entire source range before marking any part of it.
        const rectangles = new Map<number, Rect | null>();
        const match = (glyph: Glyph) => {
          if (!seg.text.startsWith(glyph.text, at)) return false;
          const width = glyph.text.length;
          if (!rectangles.has(width)) rectangles.set(width, charRect(seg, at, page, width));
          const rect = rectangles.get(width);
          return !!rect && atGlyph(rect, glyph);
        };
        const noteGlyph = note.find(match);
        const glyph = noteGlyph ?? mark.find(match);
        if (!glyph) continue;
        const output = noteGlyph ? offsets.notes : offsets.markers;
        for (let j = 0; j < glyph.text.length; j++) output.push(base + at + j);
        at += glyph.text.length - 1;
      }
      if (!offsets.markers.length && !offsets.notes.length) continue;
      results.set(index, offsets);
      affected.add(groupOf(index)?.pieces ?? [index]);
    }
    for (const members of affected) {
      const combined: FootnoteOmissions = { markers: [], notes: [] };
      for (const index of members) {
        for (const p of pagesOf(collection.segments[index])) {
          const part = local.get(p)?.get(index);
          if (part) { combined.markers.push(...part.markers); combined.notes.push(...part.notes); }
        }
      }
      const previous = applied.get(members[0]);
      // Evidence only grows. Equal lengths mean all the same source offsets survived.
      if (previous && previous.markers.length === combined.markers.length && previous.notes.length === combined.notes.length) continue;
      applied.set(members[0], combined);
      const gone = new Set(combined.notes);
      const omissions = options.clone(combined);
      for (const index of members) {
        const seg = collection.segments[index];
        seg.openReaderFootnotes = omissions;
        const base = seg.openReaderOffset ?? 0;
        let entirelyNote = gone.size > 0;
        for (let i = 0; entirelyNote && i < seg.text.length; i++) {
          if (/\S/.test(seg.text[i]) && !gone.has(base + i)) entirelyNote = false;
        }
        if (entirelyNote) omit.add(index);
        revisions.set(index, (revisions.get(index) ?? 0) + 1);
        changed.add(index);
      }
    }
  }

  function load(page: number): Promise<void> {
    const running = pending.get(page);
    if (running) return running;
    metadata ??= Promise.resolve(pdf.getMetadata()).then((m: any) => !!options.waive(m)?.hasStructTree);
    const job = readPdfNotePage(pdf, page, metadata, options.textOptions ?? { includeMarkedContent: true }, options.waive).then(data => {
      if (!alive()) return;
      pages.set(page, data);
      const affected = new Set([page]);
      for (const link of data.links) {
        if (!link.target) continue;
        const dest = link.target.page;
        let list = incoming.get(dest);
        if (!list) incoming.set(dest, list = []);
        list.push({ page, link });
        affected.add(dest);
      }
      for (const entry of incoming.get(page) ?? []) affected.add(entry.page);
      const changed = new Set<number>();
      for (const p of affected) apply(p, changed);
      if (changed.size) options.changed(changed);
    }).catch(e => {
      if (alive()) {
        failed++;
        pages.set(page, { tagged: [], links: [] });
        options.error(e);
      }
    }).finally(() => pending.delete(page));
    pending.set(page, job);
    return job;
  }

  function background(): void {
    if (scheduled || pages.size >= pdf.numPages || !alive()) return;
    scheduled = true;
    options.schedule(() => {
      if (!alive()) { scheduled = false; return; }
      for (let i = 0; i < pdf.numPages; i++) {
        const page = cursor;
        cursor = (cursor + 1) % pdf.numPages;
        if (!pages.has(page) && !pending.has(page)) {
          void load(page).then(() => {
            scheduled = false;
            background();
          });
          return;
        }
      }
      scheduled = false;
    });
  }

  return {
    prepare(index: number, foreground = true): Promise<void> | undefined {
      if (!alive() || (!choices.markers && !choices.notes)) return;
      // A local omission revises every piece. Check the original Segment's
      // pages before submitting any piece, including on a Jump into its middle.
      const divided = groupOf(index);
      const relevant = divided ? [...divided.pages] : pagesOf(collection.segments[index]);
      if (foreground && relevant.length) cursor = (relevant[relevant.length - 1] + 1) % pdf.numPages;
      const missing = relevant.filter(p => !pages.has(p) && p >= 0 && p < pdf.numPages);
      if (missing.length) return Promise.all(missing.map(load)).then(() => { background(); });
      background();
    },
    omitted: (index: number) => omit.has(index),
    revision: (index: number) => revisions.get(index) ?? 0,
    inspect: () => ({ checked: pages.size - failed, failed, pending: pending.size, omitted: omit.size, changed: revisions.size }),
    dispose() {
      disposed = true;
      // Only this list carries these properties. A rebind can reuse it.
      for (const index of revisions.keys()) {
        try { delete collection.segments[index].openReaderFootnotes; }
        catch { /* The reader window may already have closed. */ }
      }
    },
  };
}
