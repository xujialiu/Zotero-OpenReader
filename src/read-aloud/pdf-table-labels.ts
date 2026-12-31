import { finishSteps } from './startup-work';
import { blockText, pageRectsOf, type BlockLike } from './skipped-lines';

interface TextNode {
  text?: string;
  refs?: ArrayLike<unknown>;
  anchor?: { textMap?: string };
}
interface PdfBlock extends BlockLike {
  content?: ArrayLike<TextNode>;
  backRefs?: ArrayLike<unknown>;
  reference?: boolean;
}

// A number followed by title punctuation, or the complete continuation label.
// A sentence such as "Table 2 shows the results" also occurs in caption blocks.
const title = /^(?:Table|Tbl\.?)\s+([A-Z]?\d+(?:[.-]\d+)*[a-z]?)(?:\s*[:.\u2013\u2014]\s+\S|\s*$|\s*\(?continued\)?\.?$)/iu;
const continuation = /\bcontinued\)?\.?$/iu;

const chineseNumber = /^(?:[A-Z]?\d+(?:[.-]\d+)*[a-z]?|[零〇一二三四五六七八九十百千]+)/iu;

function captionLabel(block?: PdfBlock) {
  if (!block || block.previousPart || block.nextPart || block.reference) return;
  if (block.type !== 'caption' && !(block.type === 'paragraph' && block.flowClass === 'auxiliary')) return;
  const text = blockText(block).normalize('NFKC').trim();
  const prefix = /^([续續]表|表)\s*/u.exec(text);
  if (!prefix) {
    const number = block.type === 'caption' && title.exec(text)?.[1];
    if (number) return { number, continued: continuation.test(text), chinese: false };
    return;
  }
  const rest = text.slice(prefix[0].length);
  const number = chineseNumber.exec(rest)?.[0];
  const suffix = rest.slice(number?.length ?? 0).trim();
  const continued = prefix[1] !== '表' ? !suffix : /^(?:\(\s*[续續]表?\s*\)|[续續])$/u.test(suffix);
  if (continued || (number && block.type === 'caption' && (!suffix || /^[:.、—–]\s*\S/u.test(suffix)))) {
    return { number, continued, chinese: true };
  }
}

/** Restrict an immediate SDT neighbor to the same column and within two lines. */
function borders(label: PdfBlock, neighbor: PdfBlock, above: boolean): boolean {
  const a = pageRectsOf(label), b = pageRectsOf(neighbor);
  if (a?.length !== 1 || b?.length !== 1) return false;
  const [page, left, bottom, right, top] = a[0];
  const [otherPage, x0, y0, x1, y1] = b[0];
  const gap = above ? bottom - y1 : y0 - top;
  return page === otherPage && right > left && x1 > x0 && y1 > y0 && top > bottom
    && Math.min(right, x1) > Math.max(left, x0) && gap >= 0 && gap <= 2 * Math.min(12, top - bottom);
}

/** A simple horizontal first line, as encoded by Zotero's PDF text mapper.
 * Each advance after the six run fields represents one non-whitespace glyph.
 * A font change can give the next line its own text node. */
function headingLine(table: PdfBlock): string | undefined {
  const nodes = table.content;
  const node = nodes?.[0];
  if (!nodes || !node?.text || !node.anchor?.textMap) return;
  let first, second;
  let nextNode = false;
  try {
    const runs = JSON.parse(node.anchor.textMap);
    if (!Array.isArray(runs)) return;
    [first, second] = runs;
    if (runs.length === 1) {
      let i = 1;
      while (i < nodes.length && nodes[i].text?.trim() === '') i++;
      const nextMap = nodes[i]?.anchor?.textMap;
      if (!nextMap) return;
      second = JSON.parse(nextMap)?.[0];
      nextNode = true;
    }
  } catch { return; }
  if (!Array.isArray(first) || !Array.isArray(second) || first[0] !== 0 || first[1] !== second[1]
      || !(second[5] <= first[3]) || first.length <= 6) return;
  let remaining = first.length - 6;
  let end = 0;
  while (remaining && end < node.text.length) {
    if (!/\s/u.test(node.text[end++])) remaining--;
  }
  if (remaining) return;
  if (nextNode ? node.text.slice(end).trim() !== '' : !/\s/u.test(node.text[end] ?? '')) return;
  const line = node.text.slice(0, end).trim().replace(/\s+/gu, ' ');
  // At least two heading words. A row of numeric values supplies no labels.
  if (/^\p{L}[\p{L}\p{M}-]*(?: \p{L}[\p{L}\p{M}-]*)+$/u.test(line)) return line;
}

interface NumberedTable { number: string; source: PdfBlock }

// Zotero links English continuations. For an unlinked Chinese continuation,
// require consecutive table fragments on adjacent pages, a numbered caption
// on the earlier table, and an exact repetition of its first line.
function repeatedHeading(blocks: ArrayLike<PdfBlock>, index: number, numbered: Map<PdfBlock, NumberedTable>) {
  const continued = blocks[index - 2], heading = blocks[index - 1], table = blocks[index];
  const label = captionLabel(continued);
  if (!label?.continued || !label.number || !heading
      || !['caption', 'paragraph', 'heading'].includes(String(heading.type))
      || heading.previousPart || heading.nextPart || heading.reference || heading.backRefs?.length
      || !borders(continued, heading, true) || !borders(heading, table, true)) return;
  // The table number can be a separate linked text node. Only an entirely
  // unlinked continuation can rely on the adjacent-page fallback.
  let destination: number | undefined;
  const nodes = continued.content;
  for (let i = 0; nodes && i < nodes.length; i++) {
    const node = nodes[i];
    if (!node) return;
    const refs = node.refs;
    for (let j = 0; refs && j < refs.length; j++) {
      const ref = refs[j];
      if (!Array.isArray(ref) || ref.length !== 1 || !Number.isInteger(ref[0]) || ref[0] < 0) return;
      if (destination !== undefined && destination !== ref[0]) return;
      destination = ref[0];
    }
  }
  let prior: NumberedTable | undefined;
  if (destination !== undefined) {
    const target = blocks[destination];
    if (target?.type === 'caption') prior = numbered.get(target);
  } else if (label.chinese) {
    const previous = blocks[index - 3];
    if (previous?.type !== 'table') return;
    const a = pageRectsOf(previous), b = pageRectsOf(table);
    if (a?.length === 1 && b?.length === 1 && a[0][0] + 1 === b[0][0]) prior = numbered.get(previous);
  }
  if (prior?.number !== label.number) return;
  const line = headingLine(prior.source);
  if (line && blockText(heading).trim().replace(/\s+/gu, ' ') === line) return { continued, heading, prior, line };
}

// In a short unit phrase, the final 计 can also be the end of an ordinary
// word such as 设计. Require a known measure or an explicit unit declaration.
const countedMeasure = /^以\s*(?:(?:毫|微|纳|納)?秒|分[钟鐘]|小[时時]|天|周|週|月|年|次|例|人|元|[百千毫厘]?米|[千毫]?克|ms|s)\s*[计計]$/iu;
const unitDeclaration = /^(?:以\s*[\p{L}%/]{1,24}\s*[为為][单單]位|[单單]位[为為]\s*[\p{L}%/]{1,24})$/u;

function tableNote(block: PdfBlock | undefined, table: PdfBlock, repeated?: string): string | undefined {
  if (!block || !['paragraph', 'caption'].includes(String(block.type)) || block.flowClass !== 'auxiliary'
      || block.previousPart || block.nextPart || block.backRefs?.length || block.reference
      || !borders(block, table, false)) return;
  const note = blockText(block).trim().replace(/\s+/gu, ' ');
  const normalized = note.normalize('NFKC');
  if (/^(?:Table notes?[:.]\s+|表[注註]:\s*)\S/iu.test(normalized)) return note;
  const subject = /^Notes?[:.]\s+(\p{L}[\p{L}\p{M}-]*)\s+(?:is|are|was|were|means?|denotes?)\s/iu.exec(normalized)?.[1];
  const chinese = /^[注註]:\s*(.+?)[。.]?$/u.exec(normalized)?.[1];
  if (!subject && !chinese) return;
  const headings = (repeated ?? headingLine(table))?.split(' ') ?? [];
  for (const field of headings) {
    if (subject?.toLowerCase() === field.toLowerCase()) return note;
    if (chinese?.startsWith(field)) {
      const predicate = chinese.slice(field.length).trim();
      if (countedMeasure.test(predicate) || unitDeclaration.test(predicate)) return note;
    }
  }
}

/** Keys are native source blocks. A note value restricts omission to a
 * Segment containing that whole note, so a partial or joined note stays. */
export function pdfTableLabels(blocks?: ArrayLike<PdfBlock>): Map<BlockLike, string | null> {
  return finishSteps(pdfTableLabelsSteps(blocks)).labels;
}

export function* pdfTableLabelsSteps(blocks?: ArrayLike<PdfBlock>) {
  const labels = new Map<BlockLike, string | null>();
  let hasTable = false;
  if (!blocks) return { labels, hasTable };
  const numbered = new Map<PdfBlock, NumberedTable>();
  for (let i = 0; i < blocks.length; i++) {
    yield;
    const table = blocks[i];
    if (table?.type !== 'table') continue;
    hasTable = true;
    const before = blocks[i - 1], after = blocks[i + 1];
    for (const [neighbor, above] of [[before, true], [after, false]] as const) {
      const label = captionLabel(neighbor);
      if (label && borders(neighbor, table, above)) {
        labels.set(neighbor, null);
        if (label.number) {
          const entry = { number: label.number, source: table };
          numbered.set(neighbor, entry);
          if (above) numbered.set(table, entry);
        }
      }
    }
    const repeated = repeatedHeading(blocks, i, numbered);
    if (repeated) {
      labels.set(repeated.continued, null);
      labels.set(repeated.heading, null);
      numbered.set(repeated.continued, repeated.prior);
      numbered.set(table, repeated.prior);
    }
    const note = tableNote(after, table, repeated?.line);
    if (note) labels.set(after, note);
  }
  return { labels, hasTable };
}
