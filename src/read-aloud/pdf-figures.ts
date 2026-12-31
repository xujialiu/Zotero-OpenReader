import { hasPanelLabels, type PdfLabelBlock } from './pdf-panel-labels';
import { finishSteps } from './startup-work';
import { pdfTableLabelsSteps } from './pdf-table-labels';

interface Block extends PdfLabelBlock {
  type?: string;
  flowClass?: string;
  backRefs?: ArrayLike<unknown>;
  anchor?: { pageRects?: ArrayLike<ArrayLike<number>> };
  nextPart?: unknown;
  previousPart?: unknown;
}
interface Page { viewRect?: ArrayLike<number>; extractionDegraded?: boolean }

function rect(block: Block | undefined) {
  const rects = block?.anchor?.pageRects;
  const r = rects?.length === 1 && rects[0];
  if (!r || r.length !== 5 || !Number.isInteger(r[0]) || !(r[3] > r[1] && r[4] > r[2])) return;
  return r;
}

function nearby(a: Block | undefined, b: Block | undefined, gap: number) {
  const x = rect(a), y = rect(b);
  if (!x || !y || x[0] !== y[0]) return false;
  const overlap = Math.min(x[3], y[3]) - Math.max(x[1], y[1]);
  return overlap >= Math.min(x[3] - x[1], y[3] - y[1]) / 3
    && Math.max(x[2] - y[4], y[2] - x[4]) <= gap;
}

function label(block: Block): string {
  let text = '';
  for (let i = 0; i < (block.content?.length ?? 0); i++) text += block.content![i].text ?? '';
  return text.trim();
}

const figureNumber = /^(?:fig(?:ure)?\.?|[图圖])\s*([0-9一二三四五六七八九十]+(?:[.．]\d+)*)[a-z]?/iu;
// A reference such as “Tbl. 2 shows…” can have the caption role even
// when there is no nearby table to establish a PDF table label.
const tableNumber = /^(?:(?:tables?|tbls?|tab)\.?\s*\(?(?:[a-z]\.?)?\d|表\s*(?:[a-z]?\d|[一二三四五六七八九十]))/iu;

/** Only a link on the leading label identifies a referring sentence. A
 * genuine title can itself cite another Figure later in its text. */
function refersToFigure(content: ArrayLike<Block>, block: Block, number: RegExpExecArray): boolean {
  let at = 0;
  const nodes = block.content;
  for (let i = 0; nodes && i < nodes.length && at < number[0].length; i++) {
    const { text = '', refs } = nodes[i];
    at += (at ? text : text.trimStart()).length;
    if (!at) continue;
    for (let j = 0; refs && j < refs.length; j++) {
      const ref = refs[j];
      if (!Array.isArray(ref) || ref.length !== 1 || !Number.isInteger(ref[0])) continue;
      const target = content[ref[0]];
      if (target !== block && target?.type === 'caption' && figureNumber.exec(label(target))?.[1] === number[1]) return true;
    }
  }
  return false;
}

function linkedTitle(content: ArrayLike<Block>, index: number): boolean {
  const title = content[index];
  if (title.type !== 'caption' || title.flowClass !== 'auxiliary' || !title.backRefs?.length) return false;
  const number = /^(?:fig(?:ure)?\.?|[图圖])\s*(\d+)\s*[.:：．、]/iu.exec(label(title))?.[1];
  if (!number || title.nextPart || title.previousPart) return false;
  for (let j = 0; j < (title.content?.length ?? 0); j++) {
    const n = title.content![j];
    if (n.refs?.length || n.target) return false;
  }
  for (let i = 0; i < title.backRefs.length; i++) {
    const source = title.backRefs[i];
    if (!Array.isArray(source) || source.length !== 2) continue;
    const paragraph = content[source[0]];
    if (paragraph?.type !== 'paragraph' || paragraph.flowClass === 'excluded') continue;
    const node = paragraph.content?.[source[1]];
    if (!node || /^(?:fig(?:ure)?\.?|[图圖])\s*(\d+)[a-z]?[.,]?$/iu.exec(node.text?.trim() ?? '')?.[1] !== number) continue;
    for (let j = 0; j < (node.refs?.length ?? 0); j++) {
      const target = node.refs![j];
      if (Array.isArray(target) && target.length === 1 && target[0] === index) return true;
    }
  }
  return false;
}

function independent(block: Block) {
  if (block.nextPart || block.previousPart || block.backRefs?.length) return false;
  for (let i = 0; i < (block.content?.length ?? 0); i++) {
    const n = block.content![i];
    if (n.refs?.length || n.backRefs?.length || n.target) return false;
  }
  return true;
}

interface PanelGroup {
  start: number;
  end: number;
  bounds: number[];
}

function panelGroup(content: ArrayLike<Block>, pages: ArrayLike<Page> | undefined, start: number): PanelGroup | undefined {
  const title = rect(content[start]);
  if (!title || !linkedTitle(content, start)) return;
  const page = pages?.[title[0]], view = page?.viewRect;
  if (!view || page?.extractionDegraded || !(view[2] > view[0] && view[3] > view[1])) return;
  let plot: Block | undefined;
  const captions: Array<{ block: Block; bounds: ArrayLike<number> }> = [];
  for (let end = start + 1; end < content.length; end++) {
    const b = content[end], r = rect(b);
    if (b.flowClass !== 'auxiliary' || !r || r[0] !== title[0]
      || (b.type !== 'caption' && b.type !== 'paragraph') || !independent(b)) return;
    const key = /^(?:panels?\s+|分图\s*|分圖\s*)([A-Z])\s*[-–—]\s*([A-Z])(?=[:：,，.。\s]|$)/iu.exec(label(b));
    if (key) {
      if (!plot || (b.type === 'paragraph' && !/^[:：]/u.test(label(b).slice(key[0].length)))) return;
      const chart = rect(plot)!;
      if (title[2] < chart[4] - 1 || r[4] > chart[2] + 1
        || !nearby(content[start], plot, 24) || !nearby(b, plot, 24)) return;
      if (!hasPanelLabels(plot, chart, key[1].toUpperCase(), key[2].toUpperCase(), captions)) return;
      const bounds = [title[0], Math.min(title[1], chart[1], r[1]), r[2], Math.max(title[3], chart[3], r[3]), title[4]];
      if (bounds[1] < view[0] || bounds[2] < view[1] || bounds[3] > view[2] || bounds[4] > view[3]) return;
      if (bounds[3] - bounds[1] >= 0.8 * (view[2] - view[0]) && bounds[4] - bounds[2] >= 0.8 * (view[3] - view[1])) return;
      return { start, end, bounds };
    }
    if (b.type === 'caption') {
      if (captions.length === 26) return;
      captions.push({ block: b, bounds: r });
    } else {
      if (plot) return;
      plot = b;
    }
  }
}

function* addPanelFigures<T extends Block>(content: ArrayLike<T>, pages: ArrayLike<Page> | undefined, figures: Set<T>) {
  const groups = new Map<number, PanelGroup[]>();
  for (let i = 0; i < content.length; i++) {
    yield;
    if (content[i].type !== 'caption' || !content[i].backRefs?.length) continue;
    const group = panelGroup(content, pages, i);
    if (!group) continue;
    const page = group.bounds[0];
    const list = groups.get(page) ?? [];
    list.push(group);
    groups.set(page, list);
    i = group.end;
  }
  if (!groups.size) return;
  // Reading order can put an overlapping table, note or body paragraph
  // elsewhere in the list. Inspect every native rectangle on candidate pages.
  const ambiguous = new Set<PanelGroup>();
  for (let i = 0; i < content.length; i++) {
    yield;
    const ranges = content[i].anchor?.pageRects;
    for (let j = 0; j < (ranges?.length ?? 0); j++) {
      const r = ranges![j];
      for (const group of groups.get(r[0]) ?? []) {
        yield;
        if (i >= group.start && i <= group.end) continue;
        const box = group.bounds;
        if (r[1] < box[3] && box[1] < r[3] && r[2] < box[4] && box[2] < r[4]) ambiguous.add(group);
      }
    }
  }
  for (const list of groups.values()) for (const group of list) {
    yield;
    if (!ambiguous.has(group)) for (let i = group.start; i <= group.end; i++) figures.add(content[i]);
  }
}

/** Processor 14 clears auxiliary flow on raster text pages. Keep those blocks,
 * degraded pages and page-sized images even if their OCR text has short lines. */
function* imageFigureBlocks<T extends Block>(content: ArrayLike<T>, pages: ArrayLike<Page> | undefined, labels?: { has(block: T): boolean }) {
  const figures = new Set<T>();
  for (let i = 0; i < content.length; i++) {
    yield;
    const b = content[i];
    if (b.type !== 'image' || b.flowClass !== 'auxiliary') continue;
    const r = rect(b);
    const page = r && pages?.[r[0]];
    const view = page && !page.extractionDegraded && page.viewRect;
    if (!r || !view || !(view[2] > view[0] && view[3] > view[1])) continue;
    if (r[3] - r[1] >= 0.8 * (view[2] - view[0]) && r[4] - r[2] >= 0.8 * (view[3] - view[1])) continue;
    figures.add(b);
  }

  if (!figures.size) return figures;
  // A linked continuation can border an image above its repeated heading.
  // It still belongs to the table even when table skipping is off.
  const tableLabels = labels ?? (yield* pdfTableLabelsSteps(content)).labels;
  const captions = new Set<T>();
  for (let i = 0; i < content.length; i++) {
    yield;
    const b = content[i];
    if (b.flowClass !== 'auxiliary' || (b.type !== 'caption' && b.type !== 'paragraph') || tableLabels.has(b)) continue;
    const text = label(b);
    // Parse the number first so a title delimiter cannot match the dot in 2.1.
    const number = figureNumber.exec(text);
    if (number && refersToFigure(content, b, number)) continue;
    const rest = number ? text.slice(number[0].length).trimStart() : '';
    if (b.type === 'paragraph' && !/^[.:：．、]/u.test(rest)) continue;
    if (/^(?:(?:shows?|illustrates?|depicts?)\b|所示|显示|顯示)/iu.test(rest)) continue;
    if (/^(?:as\s+(?:shown\s+in\s+)?fig(?:ure)?\.?\s*\d|(?:如|见|見)[图圖])/iu.test(text)) continue;
    if (!text || tableNumber.test(text.normalize('NFKC')) || /^(?:listing|algorithm)\b/iu.test(text)) continue;
    // A generic caption can sit above or below its picture. Competing
    // adjacent objects give no unique owner.
    const owners = [content[i - 1], content[i + 1]].filter(other =>
      (other?.type === 'table' || other?.type === 'image') && nearby(b, other, 24));
    if (owners.length === 1 && figures.has(owners[0])) captions.add(b);
  }
  for (const caption of captions) { yield; figures.add(caption); }
  for (let i = 1; i < content.length; i++) {
    yield;
    const b = content[i], previous = content[i - 1], next = content[i + 1];
    if (b.type !== 'paragraph' || b.flowClass !== 'auxiliary' || b.backRefs?.length || tableLabels.has(b) || !figures.has(previous)
      || (previous.type !== 'image' && !captions.has(previous)) || !nearby(previous, b, 14)) continue;
    if (rect(b)![4] > rect(previous)![2] + 1) continue;
    if (next && ['image', 'table', 'caption'].includes(next.type ?? '') && nearby(b, next, 14)) continue;
    if (/^(?:notes?|legend|panel\s+[a-z]|图注|圖註|图例|圖例|注|註)\s*[:：]/iu.test(label(b))) figures.add(b);
  }
  return figures;
}

export function pdfFigureBlocks<T extends Block>(content: ArrayLike<T>, pages: ArrayLike<Page> | undefined): Set<T> {
  return finishSteps(pdfFigureBlocksSteps(content, pages));
}

export function* pdfFigureBlocksSteps<T extends Block>(content: ArrayLike<T>, pages: ArrayLike<Page> | undefined,
  labels?: { has(block: T): boolean }) {
  const figures = yield* imageFigureBlocks(content, pages, labels);
  yield* addPanelFigures(content, pages, figures);
  return figures;
}
