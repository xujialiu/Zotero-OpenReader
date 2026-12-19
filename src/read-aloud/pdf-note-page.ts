// Zotero 10.0.9 PDF.js exposes per-glyph PDF-space rectangles in marked text
// content. Keep these coordinates on the plugin side (issue #268, ADR 0028).
export type Rect = ArrayLike<number>;
export interface Glyph { text: string; rect: Rect }
export interface Destination { page: number; x: number; y: number }
interface Link {
  label: string;
  glyphs: Glyph[];
  namedFootnote: boolean;
  target?: Destination;
}
export interface PdfPageEvidence { tagged: Glyph[]; links: Link[] }

export function overlaps(a: Rect, b: Rect): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

function containsCenter(area: Rect, glyph: Rect): boolean {
  const x = (glyph[0] + glyph[2]) / 2, y = (glyph[1] + glyph[3]) / 2;
  return x >= area[0] && x <= area[2] && y >= area[1] && y <= area[3];
}

export function atGlyph(rect: Rect, glyph: Glyph): boolean {
  return containsCenter(rect, glyph.rect) && containsCenter(glyph.rect, rect);
}

export function atDestination(rect: Rect, target: Destination): boolean {
  // A typesetter can put an XYZ anchor just above the first glyph. Stay
  // within half a glyph's height and require horizontal agreement too.
  const margin = (rect[3] - rect[1]) / 2;
  return target.x >= rect[0] - margin && target.x <= rect[2] + margin
    && target.y >= rect[1] && target.y <= rect[3] + margin;
}

function noteIds(root: any): Set<string> {
  const ids = new Set<string>();
  const visit = (node: any, note: boolean) => {
    if (!node) return;
    note ||= node.role === 'Note' || node.role === 'FENote';
    if (note && node.type === 'content' && typeof node.id === 'string') ids.add(node.id);
    for (let i = 0; i < (node.children?.length ?? 0); i++) visit(node.children[i], note);
  };
  visit(root, false);
  return ids;
}

type ReadViewerValue = <T>(value: T) => T;

async function destination(pdf: any, dest: any, waive: ReadViewerValue): Promise<Destination | undefined> {
  const value = typeof dest === 'string' ? waive(await pdf.getDestination(dest)) : dest;
  if (value?.[1]?.name !== 'XYZ' || !Number.isFinite(value[2]) || !Number.isFinite(value[3])) return;
  const page = Number.isInteger(value[0]) ? value[0] : await pdf.getPageIndex(value[0]);
  if (Number.isInteger(page) && page >= 0 && page < pdf.numPages) return { page, x: value[2], y: value[3] };
}

export async function readPdfNotePage(pdf: any, index: number, taggedDocument: Promise<boolean>,
  textOptions: object, waive: ReadViewerValue): Promise<PdfPageEvidence> {
  // Each viewer Promise resolves across the add-on boundary independently.
  // The proxy returned from getPage has prototype methods in its own realm.
  const page = waive(await pdf.getPage(index + 1));
  const [annotations, tree] = await Promise.all([page.getAnnotations(), (await taggedDocument) && page.getStructTree()]);
  const ids = noteIds(waive(tree));
  const internal = Array.from<any>(waive(annotations) ?? []).filter(a => a.subtype === 'Link' && a.dest && a.rect?.length === 4);
  const evidence: PdfPageEvidence = { tagged: [], links: [] };
  if (!internal.length && !ids.size) return evidence;
  const items = waive(await page.getTextContent(textOptions)).items;
  const stack: boolean[] = [];
  const glyphs: Glyph[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type === 'beginMarkedContentProps' || item.type === 'beginMarkedContent') {
      stack.push(!!stack.at(-1) || ids.has(item.id));
    } else if (item.type === 'endMarkedContent') stack.pop();
    else for (let j = 0; j < (item.chars?.length ?? 0); j++) {
      const char = item.chars[j];
      if (typeof char.c !== 'string' || !char.c.trim() || char.rect?.length !== 4) continue;
      const glyph = { text: char.c, rect: Array.from<number>(char.rect) };
      glyphs.push(glyph);
      if (stack.at(-1)) evidence.tagged.push(glyph);
    }
  }
  for (const annotation of internal) {
    const source = glyphs.filter(g => containsCenter(annotation.rect, g.rect));
    // Some annotations extend into the sentence's final punctuation.
    if (source.length > 1 && /^[.,;:]$/.test(source.at(-1)!.text)) source.pop();
    const label = source.map(g => g.text).join('');
    const namedFootnote = typeof annotation.dest === 'string' && /^Hfootnote\.[\w.-]+$/.test(annotation.dest);
    const letter = namedFootnote && /^[a-z]$/i.test(label);
    if (!letter && !/^(?:\[\d{1,6}\]|\(\d{1,6}\)|\d{1,6}|[⁰¹²³⁴⁵⁶⁷⁸⁹]{1,6}|[*†‡§¶]{1,3})$/u.test(label)) continue;
    let target: Destination | undefined;
    try { target = await destination(pdf, annotation.dest, waive); } catch { /* A malformed destination leaves only source evidence. */ }
    evidence.links.push({ label: label.normalize('NFKC'), glyphs: source, namedFootnote, target });
  }
  return evidence;
}
