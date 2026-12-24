interface Block {
  type?: string;
  flowClass?: string;
  backRefs?: ArrayLike<unknown>;
  anchor?: { pageRects?: ArrayLike<ArrayLike<number>> };
  content?: ArrayLike<{ text?: string }>;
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

/** Processor 14 clears auxiliary flow on raster text pages. Keep those blocks,
 * degraded pages and page-sized images even if their OCR text has short lines. */
export function pdfFigureBlocks<T extends Block>(content: ArrayLike<T>, pages: ArrayLike<Page> | undefined): Set<T> {
  const figures = new Set<T>();
  for (let i = 0; i < content.length; i++) {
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
  const captions = new Set<T>();
  for (let i = 0; i < content.length; i++) {
    const b = content[i];
    if (b.flowClass !== 'auxiliary' || (b.type !== 'caption' && b.type !== 'paragraph')) continue;
    const text = label(b);
    if (b.type === 'paragraph' && !/^(?:fig(?:ure)?\.?|图|圖)\s*[0-9一二三四五六七八九十]+[a-z]?\s*[.:：．、]/iu.test(text)) continue;
    if (/^(?:as\s+(?:shown\s+in\s+)?fig(?:ure)?\.?\s*\d|fig(?:ure)?\.?\s*\d+[a-z]?\s+(?:shows?|illustrates?|depicts?)\b|(?:如|见|見)[图圖]|[图圖]\s*\d+[a-z]?\s*(?:所示|显示|顯示))/iu.test(text)) continue;
    if (!text || /^(?:tab(?:le)?\.?\s*\d|表\s*[\d一二三四五六七八九十]|listing\b|algorithm\b)/iu.test(text)) continue;
    // A generic caption can sit above or below its picture. Competing
    // adjacent objects give no unique owner.
    const owners = [content[i - 1], content[i + 1]].filter(other =>
      (other?.type === 'table' || other?.type === 'image') && nearby(b, other, 24));
    if (owners.length === 1 && figures.has(owners[0])) captions.add(b);
  }
  for (const caption of captions) figures.add(caption);
  for (let i = 1; i < content.length; i++) {
    const b = content[i], previous = content[i - 1], next = content[i + 1];
    if (b.type !== 'paragraph' || b.flowClass !== 'auxiliary' || b.backRefs?.length || !figures.has(previous)
      || (previous.type !== 'image' && !captions.has(previous)) || !nearby(previous, b, 14)) continue;
    if (rect(b)![4] > rect(previous)![2] + 1) continue;
    if (next && ['image', 'table', 'caption'].includes(next.type ?? '') && nearby(b, next, 14)) continue;
    if (/^(?:notes?|legend|panel\s+[a-z]|图注|圖註|图例|圖例|注|註)\s*[:：]/iu.test(label(b))) figures.add(b);
  }
  return figures;
}
