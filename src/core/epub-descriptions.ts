import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { unzipSync, zipSync } from 'fflate';

const XHTML = 'http://www.w3.org/1999/xhtml';
const MAX_CHAPTER = 4 * 1024 * 1024;
const MAX_TEXT = 32 * 1024 * 1024;

// Keep the element tree, including empty inline anchors. Zotero's element
// steps count siblings, so unwrapping a description would move its CFIs.
function normalizeChapter(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!source.includes('<dd') || !source.includes('<p') || !source.includes('<dl')) return null;
  const doc = new DOMParser({ onError() { throw new Error('Invalid XHTML'); } })
    .parseFromString(source, 'application/xhtml+xml');
  let changed = false;
  for (const dd of Array.from(doc.getElementsByTagName('dd'))) {
    if (dd.namespaceURI && dd.namespaceURI !== XHTML) continue;
    const parent = dd.parentNode;
    if (!parent || (parent.nodeName !== 'dl' && !(parent.nodeName === 'div' && parent.parentNode?.nodeName === 'dl'))) continue;
    if (!dd.getElementsByTagNameNS(dd.namespaceURI, 'p').length) continue;
    const div = doc.createElementNS(dd.namespaceURI, 'div');
    for (const attr of Array.from(dd.attributes)) div.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    while (dd.firstChild) div.appendChild(dd.firstChild);
    parent.replaceChild(div, dd);
    changed = true;
  }
  return changed ? new TextEncoder().encode(new XMLSerializer().serializeToString(doc)) : null;
}

/** A detached input for Zotero's document worker only. */
export function prepareEpubDescriptions(bytes: Uint8Array): Uint8Array | null {
  // Match the text entries that Zotero itself opens (11.0.1 worker.js
  // 158929–158956). Do not inflate fonts, illustrations or audio.
  let total = 0;
  const names = new Set<string>();
  const entries = unzipSync(bytes, { filter({ name, originalSize, size }) {
    if (name.endsWith('/') || (name.includes('.') && !/\.(?:xhtml|html?|xml|opf|ncx)$/i.test(name))) return false;
    const length = Math.max(size, originalSize);
    total += length;
    if (length > MAX_CHAPTER || names.has(name)) total = Infinity;
    names.add(name);
    return total <= MAX_TEXT;
  } });
  if (total > MAX_TEXT) return null;
  let changed = false;
  for (const name of Object.keys(entries)) {
    if (name.includes('.') && !/\.(?:xhtml|html?|xml)$/i.test(name)) continue;
    const chapter = normalizeChapter(entries[name]);
    if (!chapter) continue;
    total += chapter.length - entries[name].length;
    if (total > MAX_TEXT) return null;
    entries[name] = chapter;
    changed = true;
  }
  return changed ? zipSync(entries, { level: 0 }) : null;
}
