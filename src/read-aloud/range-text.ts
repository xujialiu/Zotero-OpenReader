/**
 * Whether a DOM Range shows a Segment's text, where the page and the Segment
 * spell the same sentence differently (issue #209). Zotero's document worker
 * builds a paragraph's text from the source file: a newline for every
 * `<br>`, and an inline image's `aria-label` or prose `alt` for every `<img>`
 * (Zotero 10.0.6 `resource/document-worker/worker.js` `walkInline`,
 * 165304-165329). The range Zotero hands over for a sentence holds the text
 * nodes only, so `range.toString()` has neither.
 *
 * A `<br>` is put back as the newline it was. An image's text cannot be read
 * back from the page: the EPUB view relabels every image not inside a link
 * "Zoom In" (`resource/reader/reader.js:55590-55601`), replacing a source
 * `aria-label`. So an image is a gap that the Segment may fill with
 * anything, and the text either side of it must still be the Segment's,
 * which keeps a range on the wrong node (#4) refused.
 *
 * When native Segmentation skipped a linked reference, compare again
 * without the reference. The surrounding words must still agree (#327).
 */

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const MAX_GROUP_LINKS = 16;
const MAX_MARKER_WRAPPERS = 8;
const inlineWrappers = new Set(['span', 'em', 'strong', 'i', 'b', 'small', 'sup', 'sub']);

/** Where an inline image sits in a range. */
export const IMAGE: unique symbol = Symbol('image');

export type RangePart = string | typeof IMAGE;

// Zotero elides linked bracket groups and superscript references from a
// Segment but its CFI still covers the link (reader.js 71483–71509).
function linkedMarker(node: any, mode: 'wrapped' | 'native' | 'all'): boolean {
  const href = node.getAttribute?.('href')?.trim();
  if (!href || !/#\S+$/u.test(href) || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) return false;
  const label = String(node.textContent ?? '').trim();
  if (!label || label.length > 40) return false;
  const bracketed = /^\[.+\]$|^\(.+\)$/u.test(label);
  if (mode !== 'wrapped' && !bracketed && !node.closest?.('sup') && !node.querySelector?.('sup')) {
    // A reference role alone does not make native Segmentation omit a baseline label (#494).
    if (mode === 'native') return false;
    const roles = [node.getAttribute('epub:type'), node.getAttribute('role')].join(' ').split(/\s+/);
    if (!roles.includes('noteref') && !roles.includes('doc-noteref')) return false;
  }
  const inner = bracketed ? label.slice(1, -1) : label;
  // Roman letters alone also match ordinary words such as "mild".
  return /^(?:[\p{N}*†‡§¶][\p{N}*†‡§¶,;.\s–—-]*[a-z]?|[a-z])$/iu.test(inner)
    || (!!inner && /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i.test(inner));
}

// Only pass through formatting around one link. Sibling text, breaks and
// images must stay in the comparison, even when textContent is empty.
function groupMarker(node: any): boolean {
  for (let depth = 0; depth <= MAX_MARKER_WRAPPERS; depth++) {
    const name = node.localName?.toLowerCase();
    if (name === 'a') return linkedMarker(node, 'wrapped');
    if (!inlineWrappers.has(name) || node.childNodes?.length !== 1) return false;
    node = node.childNodes[0];
  }
  return false;
}

// A single pair can enclose several links (#493). Commit the omission only
// after seeing the closing character inside the range. The intervening
// siblings must alternate between compact links and marker separators.
function groupEnd(range: any, nodes: ArrayLike<any>, first: number, open: string): number {
  const close = open === '[' ? ']' : ')';
  for (let i = first; i + 1 < nodes.length && i < first + 2 * MAX_GROUP_LINKS; i += 2) {
    const link = nodes[i];
    const after = nodes[i + 1];
    if (!groupMarker(link)
      || after.nodeType !== TEXT_NODE || !range.intersectsNode(after)
      || (after === range.endContainer && !range.endOffset)) break;
    const data = after.data;
    if (data.startsWith(close)) return i + 1;
    if (after === range.endContainer || data.length > 40 || !/^\s*[,;、，–—-]\s*$/u.test(data)) break;
  }
  return -1;
}

/**
 * What the range covers, in document order: each text node's covered slice,
 * `'\n'` for a `<br>`, `IMAGE` for an `<img>`. Null when the range cannot be
 * walked; the caller then has `toString()` alone. A dead node throws, as a
 * read of it does anywhere; the caller reports it.
 */
export function rangeParts(range: any, omitLinkedMarkers: boolean | 'native' = false): RangePart[] | null {
  const root = range?.commonAncestorContainer;
  if (!root || typeof range.intersectsNode !== 'function') return null;
  const start = range.startContainer;
  const end = range.endContainer;
  const parts: RangePart[] = [];
  let closingNode: unknown;
  const visit = (node: any): void => {
    const type = node?.nodeType;
    if (type === TEXT_NODE) {
      if (node !== start && node !== end && !range.intersectsNode(node)) return;
      const data = String(node.data ?? '');
      const from = node === start ? range.startOffset : node === closingNode ? 1 : 0;
      parts.push(data.slice(from, node === end ? range.endOffset : data.length));
      return;
    }
    if (type !== ELEMENT_NODE || !range.intersectsNode(node)) return;
    const name = String(node.localName ?? '').toLowerCase();
    if (omitLinkedMarkers && name === 'a' && linkedMarker(node, omitLinkedMarkers === 'native' ? 'native' : 'all')
      && !node.contains?.(start) && !node.contains?.(end)) return;
    if (name === 'br') {
      parts.push('\n');
      return;
    }
    if (name === 'img') {
      parts.push(IMAGE);
      return;
    }
    // Index loops: a reader-realm list never runs a sandbox callback (MEMORY/zotero.md)
    const children = node.childNodes;
    for (let i = 0; i < (children?.length ?? 0); i++) {
      const child = children[i];
      const before = parts.length;
      visit(child);
      if (!omitLinkedMarkers || child.nodeType !== TEXT_NODE || parts.length === before) continue;
      const text = parts[before];
      if (typeof text !== 'string') continue;
      const open = text.at(-1);
      if (open !== '[' && open !== '(') continue;
      const last = groupEnd(range, children, i + 1, open);
      if (last < 0) continue;
      parts[before] = text.slice(0, -1);
      closingNode = children[last];
      i = last - 1;
    }
  };
  visit(root);
  return parts;
}

/**
 * Whether `expected` (already normalized) is the range's text with anything,
 * or nothing, where each image sits: the text between the images appears in
 * it in order, the first piece at its start and the last at its end. Each
 * piece goes through `normalize`, which trims, so the white space beside an
 * image falls into its gap. A range with no text of its own outside the gaps
 * matches nothing.
 */
export function rangeSpells(parts: readonly RangePart[], expected: string, normalize: (text: string) => string): boolean {
  const pieces: string[] = [''];
  for (const part of parts) {
    if (part === IMAGE) pieces.push('');
    else pieces[pieces.length - 1] += part;
  }
  const texts = pieces.map(normalize);
  if (texts.length === 1) return texts[0] === expected;
  if (!texts.some((text) => text)) return false;
  const first = texts[0];
  const last = texts[texts.length - 1];
  const end = expected.length - last.length;
  if (!expected.startsWith(first) || !expected.endsWith(last) || end < first.length) return false;
  // Leftmost occurrence of each middle piece: with only gaps between them,
  // a later occurrence can never fit where the leftmost does not
  let at = first.length;
  for (let i = 1; i < texts.length - 1; i++) {
    const found = expected.indexOf(texts[i], at);
    if (found < 0 || found + texts[i].length > end) return false;
    at = found + texts[i].length;
  }
  return true;
}
