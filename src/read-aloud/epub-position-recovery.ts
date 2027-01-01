import { createEpubSourcePaths } from './epub-source-paths';
import { compareRefs } from './selection-start';
import { blockAtRef, type SDTPosition } from './sdt-anchor';
import { positionIndex } from './source-position-index';

export interface EpubResume {
  current(): boolean;
  /** The same document's companion at the native row's timestamp, if still present. */
  paired(): { locator: string; anchor: { exact: string } } | null;
  missed(): void;
}

type Segment = { position: SDTPosition; sourcePosition?: unknown };
type Section = { cfiBase: string; document?: Document };
const normalize = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

// The worker used to read a whole dl as one paragraph. Its whitespace
// endpoints disappeared when the terms and descriptions became separate
// blocks (#694). Look only in the original spine document at this exact path.
function descriptionList(sections: ArrayLike<Section>, path: string): Element | null {
  const spine = path.slice(0, path.indexOf('!'));
  let found: Element | null = null;
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (section.cfiBase?.replace(/\[[^\]]*\]/g, '') !== spine) continue;
    const doc = section.document;
    if (!doc?.documentElement || found) return null;
    const { register, pathOf } = createEpubSourcePaths();
    register(doc.documentElement, section.cfiBase);
    const lists = doc.getElementsByTagName('dl');
    for (let j = 0; j < lists.length; j++) {
      if (pathOf(lists[j]) === path) {
        if (found) return null;
        found = lists[j];
      }
    }
  }
  return found;
}

// Accept complete term/description pairs only. A later sentence in a list
// can start at its own dt, so the first child of the dl is not a fallback.
function termsInRange(list: Element, first: number, after: number): string[] | null {
  // Element steps are even. Consecutive dt/dd pairs start at 2, 6, ...
  // and the whitespace after each pair is at 5, 9, ...
  if (first % 4 !== 2 || after % 4 !== 1 || after <= first) return null;
  const terms: string[] = [];
  let step = 0;
  let hasEnd = false;
  for (let node = list.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3) {
      if (node.textContent?.trim()) return null;
      if (step + 1 === after && node.textContent) hasEnd = true;
      continue;
    }
    if (node.nodeType !== 1) continue;
    step += 2;
    if (step >= after) break;
    if (step < first) continue;
    const element = node as Element;
    if (step % 4 === 2) {
      const term = normalize(element.textContent ?? '');
      if (element.localName !== 'dt' || !term) return null;
      terms.push(term);
    } else if (element.localName !== 'dd' || !element.getElementsByTagName('p').length) return null;
  }
  return hasEnd && terms.length ? terms : null;
}

/** Resolve a missed, explicitly marked Position against the unfiltered list.
 * A staged upgrade supplies the old Segment's own text. A local resume needs
 * both the saved locator and the complete quotation from the same capture. */
export function recoverEpubPosition(
  ir: any, segments: ArrayLike<Segment>, target: any, evidence: EpubResume | string,
): number | null {
  if (target?.type !== 'FragmentSelector' || target.refinedBy || typeof target.value !== 'string') return null;
  const range = /^epubcfi\((\/\d+\/\d+!(?:\/\d+)+),\/(?:1|(\d+)\/1):0,\/(\d+):1\)$/.exec(target.value);
  if (!range) return null;
  const [, path, start, end] = range;
  let text: string;
  if (typeof evidence === 'string') text = evidence;
  else {
    const item = evidence.paired();
    if (item?.locator !== `epubcfi(${path})`) return null;
    text = item.anchor.exact;
  }
  const sections = ir._primaryView?.book?.spine?.spineItems;
  if (!text || !sections) return null;
  const list = descriptionList(sections, path);
  const first = start ? Number(start) : 2;
  if (!list || (!start && list.firstChild?.nodeType !== 3)) return null;
  const terms = termsInRange(list, first, Number(end));
  if (!terms || normalize(text) !== terms.join(' ')) return null;

  // Do not infer a sentence index from a block number. Batching, long
  // Segments and omissions can all change the index eventually published.
  const expected = path + '/' + first;
  const candidates = positionIndex(segments)?.epub(path);
  let match: number | null = null;
  for (let n = 0; n < (candidates ?? segments).length; n++) {
    const i = candidates ? candidates[n] : n;
    const segment = segments[i];
    const ref = segment?.position?.start;
    if (!ref || ref.length < 3 || ref[ref.length - 1] !== 0 || ref[ref.length - 2] !== 0) continue;
    const block = blockAtRef(ir._sdt.structure, ref.slice(0, -2));
    if (block?.path !== expected) continue;
    if (match !== null || normalize(block.text) !== terms[0] || !segment.sourcePosition) return null;
    const mapped = ir._sdt.mapper.sourceToSDTPosition(segment.sourcePosition);
    if (compareRefs(mapped?.start, ref) !== 0 || compareRefs(mapped?.end, segment.position.end) !== 0) return null;
    match = i;
  }
  return match;
}
