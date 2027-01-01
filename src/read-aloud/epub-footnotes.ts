import { finishSteps } from './startup-work';
import { createEpubSourcePaths } from './epub-source-paths';
import { rawBoundaries } from './long-segments';
import type { FootnoteOmissions, SpeechSegment } from '../core/text-cleaning';

export interface NoteChoices { markers: boolean; notes: boolean }
export interface EpubNoteChoices extends NoteChoices { citations?: boolean }
export interface NotePaths { markers: Set<string>; notes: Set<string>; citations: Set<string> }

const EPUB_NS = 'http://www.idpf.org/2007/ops';
const noteTypes = new Set(['footnote', 'endnote', 'rearnote', 'note', 'footnotes', 'endnotes', 'rearnotes',
  'doc-footnote', 'doc-endnote', 'doc-endnotes']);
const ignoredLinks = new Set(['glossref', 'backlink', 'doc-glossref', 'doc-backlink']);

// HTMLBook uses identical data-type labels for notes and bibliography entries.
// Require the destination's list to identify itself as a bibliography (#536).
function inReferenceList(target: Element): boolean {
  if (target.getAttribute('data-type') !== 'footnote') return false;
  const list = target.parentElement;
  if (list?.getAttribute('data-type') !== 'footnotes') return false;
  for (let child = list.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    return /^h[1-6]$/i.test((child as Element).localName)
      && /^(?:references|bibliography|works cited|参考文献)$/i.test(child.textContent?.trim() ?? '');
  }
  return false;
}

function isMarkerLabel(label: string): boolean {
  const inner = label.replace(/^[\[(【（]\s*|\s*[\])】）]$/gu, '');
  if (/^\p{Nd}+[a-z]$/iu.test(inner)) return true; // Subnotes such as 1a or 12B.
  // Check the place values of a Roman numeral. Prose such as “mild” uses the same letters.
  if (inner && /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i.test(inner)) return true;
  return /^(?:[\p{N}*†‡§¶※⁎⁕][\p{N}*†‡§¶※⁎⁕,;、，.\s–—-]*|[a-z]|(?:note|fn|注)\s*\p{N}+)$/iu.test(inner);
}

function semantics(el: Element): string[] {
  const type = el.getAttributeNS(EPUB_NS, 'type') ?? el.getAttribute('epub:type') ?? '';
  return (type + ' ' + (el.getAttribute('role') ?? '')).trim().split(/\s+/);
}

interface Section { cfiBase: string; canonical: string; document?: Document }
interface Book {
  spine: { spineItems: ArrayLike<Section>; get(path: string): Section | undefined };
  path: { relative(path: string): string };
}

/** Resolve the file and fragment together. A duplicate ID in another chapter cannot satisfy a broken link. */
function noteTarget(book: Book, section: Section, href: string) {
  // Check the same prefix the URL parser sees, even for a padded scheme or authority.
  href = href.replace(/[\t\n\r]/g, '').replace(/^[\x00-\x20]+/, '');
  if (!href.includes('#') || /^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(href)) return null;
  try {
    const base = new URL(section.canonical, 'https://epub.invalid/');
    const url = new URL(href, base);
    if (url.origin !== base.origin) return null;
    const dest = url.pathname === base.pathname ? section : book.spine.get(book.path.relative(decodeURI(url.pathname)));
    if (!dest?.document) return null;
    const element = dest.document.getElementById(decodeURIComponent(url.hash.slice(1)));
    return element && { element, section: dest };
  } catch { return null; }
}

// Outside a bibliography, HTMLBook note paragraphs link their label back to
// the marker. Resolve the return trip relative to the note's own chapter.
function hasNoteBacklink(book: Book, section: Section, target: Element, marker: Element, label: string): boolean {
  if (target.localName !== 'p' || target.getAttribute('data-type') !== 'footnote') return false;
  const back = target.getElementsByTagName('a')[0];
  return back?.textContent?.trim() === label
    && noteTarget(book, section, back.getAttribute('href') ?? '')?.element === marker;
}

// Publishers also put the destination ID on a backlink or empty anchor at the
// start of a note. Only extend it to a paragraph when no prose precedes it.
function referencedNote(target: Element): Element | null {
  if (/^(?:p|li|aside|div|section)$/i.test(target.localName)) return target;
  const block = target.closest('p,li');
  if (block) {
    const before = target.ownerDocument.createRange();
    before.selectNodeContents(block);
    before.setEndBefore(target);
    if (!before.toString().trim()) return block;
  }
  return target.textContent?.trim() ? target : null;
}

/** Read author-supplied labels from the parsed book, including chapters that are off screen. */
export function epubNotePaths(book: Book | undefined): NotePaths {
  return finishSteps(epubNotePathsSteps(book));
}

export function* epubNotePathsSteps(book: Book | undefined) {
  const paths: NotePaths = { markers: new Set(), notes: new Set(), citations: new Set() };
  if (!book?.spine?.spineItems) return paths;
  const { register, pathOf } = createEpubSourcePaths();
  const noteElements = new Set<Element>();
  const links: Array<{ el: Element; target: Element; explicit: boolean }> = [];

  for (let i = 0; i < book.spine.spineItems.length; i++) {
    yield;
    const section = book.spine.spineItems[i];
    const doc = section.document;
    if (!doc?.documentElement || !section.cfiBase) continue;
    register(doc.documentElement, section.cfiBase);
    const items = doc.querySelectorAll('a[href], [role], [*|type]');
    for (let j = 0; j < items.length; j++) {
      yield;
      const el = items[j];
      const kinds = semantics(el);
      if (kinds.some(kind => noteTypes.has(kind))) noteElements.add(el);
      if (el.localName !== 'a' || kinds.some(kind => ignoredLinks.has(kind))) continue;
      const biblio = kinds.includes('biblioref') || kinds.includes('doc-biblioref');
      const explicit = kinds.includes('noteref') || kinds.includes('doc-noteref');
      const label = (el.textContent ?? '').trim();
      // An ordinary link can have a marker for its label. Leave linked prose audible.
      if (!explicit && !isMarkerLabel(label)) continue;
      const dest = noteTarget(book, section, el.getAttribute('href') ?? '');
      if (!dest) continue;
      const target = dest.element;
      const htmlBook = !explicit && el.getAttribute('data-type') === 'noteref';
      if (biblio || (htmlBook && inReferenceList(target))) {
        if (/^(?:\p{Nd}+|\[\p{Nd}+\])$/u.test(label)) {
          const path = pathOf(el);
          if (path) paths.citations.add(path);
        }
        continue;
      }
      links.push({ el, target, explicit });
      if (explicit) {
        const body = referencedNote(target);
        if (body) noteElements.add(body);
      } else if (htmlBook && hasNoteBacklink(book, dest.section, target, el, label)) {
        noteElements.add(target);
      }
    }
  }
  for (const el of noteElements) {
    yield;
    const path = pathOf(el);
    if (path) paths.notes.add(path);
  }
  for (const { el, target, explicit } of links) {
    yield;
    let ancestor: Element | null = target;
    while (ancestor && !noteElements.has(ancestor)) ancestor = ancestor.parentElement;
    if (!explicit && !ancestor) continue;
    const path = pathOf(el);
    if (path) paths.markers.add(path);
  }
  return paths;
}

interface Block {
  text?: string;
  type?: string;
  content?: ArrayLike<Block>;
  anchor?: { selectorMap?: string };
}
interface Mapping {
  node: Block & { text: string }; block: Block; blockRef: number[];
  start: number; end: number; absStart: number; absEnd: number;
}
interface Chain { text: string; mappings: ArrayLike<Mapping> }
interface Source { chain: Chain; rawStart: number; rawEnd: number }
interface Segment extends SpeechSegment { anchor?: string | null }
interface Collection { segments: Segment[]; _sources?: WeakMap<object, Source> }
interface Span { start: number; end: number; kind: keyof NotePaths }

function pathKind(path: string, paths: NotePaths, retainNotes: boolean): keyof NotePaths | null {
  let marker: keyof NotePaths | null = null;
  for (let key = path; key.includes('/'); key = key.slice(0, key.lastIndexOf('/'))) {
    // A retained note can itself contain a link to another note.
    if (paths.notes.has(key)) return retainNotes ? marker : 'notes';
    if (paths.markers.has(key)) marker = 'markers';
    if (paths.citations.has(key)) {
      if (retainNotes) return 'citations';
      marker = 'citations';
    }
  }
  return marker;
}

function noteAncestor(content: ArrayLike<Block>, ref: ArrayLike<number>): boolean {
  let children: ArrayLike<Block> | undefined = content;
  for (let i = 0; children && i < ref.length; i++) {
    const block: Block | undefined = children[ref[i]];
    if (block?.type === 'note') return true;
    children = block?.content;
  }
  return false;
}

function* chainSpans(chain: Chain, content: ArrayLike<Block>, paths: NotePaths, choices: EpubNoteChoices) {
  const spans: Span[] = [];
  for (let i = 0; i < chain.mappings.length; i++) {
    yield;
    const m = chain.mappings[i];
    if (choices.notes && noteAncestor(content, m.blockRef)) {
      spans.push({ start: m.absStart, end: m.absEnd, kind: 'notes' });
      continue;
    }
    const base = m.block.anchor?.selectorMap;
    if (!base) continue;
    const selectors = m.node.anchor?.selectorMap ?? '';
    // A merged SDT node carries one length and relative CFI per source text node.
    let from = 0;
    for (const line of selectors.split('\n')) {
      yield;
      const space = line.indexOf(' ');
      const length = space < 0 ? m.node.text.length : Number(line.slice(0, space));
      const to = from + length;
      const kind = pathKind(base + line.slice(space + 1), paths, !choices.notes);
      const start = Math.max(from, m.start), end = Math.min(to, m.end);
      if (kind && end > start) {
        spans.push({ start: m.absStart + start - m.start, end: m.absStart + end - m.start, kind });
      }
      from = to;
    }
  }
  return spans;
}

/** Keep the native Segment and its source registration. Omit complete note bodies from navigation. */
export function inspectEpubSegments(collection: Collection, content: ArrayLike<Block>, paths: NotePaths, choices: EpubNoteChoices,
  copy: (value: FootnoteOmissions) => FootnoteOmissions, omitted = new Set<SpeechSegment>()) {
  return finishSteps(inspectEpubSegmentsSteps(collection, content, paths, choices, copy, omitted));
}

export function* inspectEpubSegmentsSteps(collection: Collection, content: ArrayLike<Block>, paths: NotePaths, choices: EpubNoteChoices,
  copy: (value: FootnoteOmissions) => FootnoteOmissions, omitted = new Set<SpeechSegment>()) {
  let marked = 0;
  const chains = new WeakMap<Chain, Span[]>();
  for (let i = 0; i < collection.segments.length; i++) {
    yield;
    const segment = collection.segments[i];
    if (omitted.has(segment)) continue; // The table switch already removed the entire Segment.
    const source = collection._sources?.get(segment);
    if (!source) continue;
    let spans = chains.get(source.chain);
    if (!spans) {
      spans = yield* chainSpans(source.chain, content, paths, choices);
      chains.set(source.chain, spans);
    }
    // Find the first relevant span even if this late sentence shares a very long paragraph.
    let lo = 0, hi = spans.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (spans[mid].end <= source.rawStart) lo = mid + 1;
      else hi = mid;
    }
    if (lo === spans.length || spans[lo].start >= source.rawEnd) continue;
    if (source.chain.text.slice(source.rawStart, source.rawEnd).replace(/\s+/g, ' ').trim() !== segment.text) continue;
    const raw = rawBoundaries(source);
    if (raw.length !== segment.text.length + 1) continue;
    const removed: Required<FootnoteOmissions> = { markers: [], notes: [], citations: [] };
    let entireNote = true;
    for (let at = 0; at < segment.text.length; at++) {
      while (lo < spans.length && spans[lo].end <= raw[at]) lo++;
      const span = spans[lo];
      const kind = span && span.start <= raw[at] ? span.kind : null;
      if (kind && choices[kind]) removed[kind].push(at);
      if (kind !== 'notes' && /\S/.test(segment.text[at])) entireNote = false;
    }
    if (choices.notes && entireNote) omitted.add(segment);
    else if (removed.markers.length || removed.notes.length || removed.citations.length) {
      segment.openReaderFootnotes = copy(removed);
      if (removed.markers.length || removed.citations.length) marked++;
    }
  }
  return { omitted, marked };
}
