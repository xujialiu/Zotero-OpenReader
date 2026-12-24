interface TextNode {
  text?: string;
  style?: { bold?: boolean };
  anchor?: { textMap?: string };
  refs?: ArrayLike<unknown>;
  backRefs?: ArrayLike<unknown>;
  target?: unknown;
}
export interface PdfLabelBlock {
  content?: ArrayLike<TextNode>;
}

interface Label {
  text: string;
  left: number;
  bottom: number;
  right: number;
  top: number;
  letter: boolean;
}

// Read native horizontal text runs. Their widths count printed glyphs, while
// the Segment also includes the spaces Zotero inserted between labels.
function labels(block: PdfLabelBlock, bounds: ArrayLike<number>): Label[] | undefined {
  const result: Label[] = [];
  const nodes = block.content;
  if (!nodes) return;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i], text = node.text;
    if (node.refs?.length || node.backRefs?.length || node.target || typeof text !== 'string') return;
    if (!text.trim()) continue;
    const map = node.anchor?.textMap;
    if (!map) return;
    let runs: unknown;
    try { runs = JSON.parse(map); } catch { return; }
    if (!Array.isArray(runs) || result.length + runs.length > 1024) return;
    const glyphs = [...text.matchAll(/\S/gu)];
    let at = 0;
    for (const run of runs) {
      if (!Array.isArray(run) || run.length < 6 || run[0] !== 0 || run[1] !== bounds[0]) return;
      const [, , left, bottom, right, top] = run;
      if (![left, bottom, right, top].every(Number.isFinite) || right <= left || top <= bottom
        || left < bounds[1] - 1 || bottom < bounds[2] - 1 || right > bounds[3] + 1 || top > bounds[4] + 1) return;
      const length = Math.max(1, run.length - 6);
      if (length > 48 || at + length > glyphs.length) return;
      for (const entry of run.slice(6)) {
        if (Array.isArray(entry)) {
          if (entry.length !== 2 || !entry.every(Number.isFinite) || entry[1] < 0) return;
        } else if (!Number.isFinite(entry) || entry < 0) return;
      }
      const last = glyphs[at + length - 1];
      const words = text.slice(glyphs[at].index, last.index + last[0].length);
      if (/[.!?。！？](?:\s|$)/u.test(words)) return;
      result.push({ text: words, left, bottom, right, top,
        letter: node.style?.bold === true && /^[A-Z]$/.test(text) && runs.length === 1 });
      at += length;
    }
    if (at !== glyphs.length) return;
  }
  return result;
}

function beside(letter: Label, label: Label): boolean {
  const height = letter.top - letter.bottom;
  return label.left >= letter.right - 1 && label.left - letter.right <= height * 2
    && Math.abs(label.bottom - letter.bottom) <= height / 2;
}

/** The source key declares the panel letters. Match each to its own native
 * glyph and neighboring heading, then corroborate the plot with repeated
 * short scale/category labels in horizontally separated parts of the chart. */
export function hasPanelLabels(plot: PdfLabelBlock, bounds: ArrayLike<number>, first: string, last: string,
  captions: Array<{ block: PdfLabelBlock; bounds: ArrayLike<number> }>): boolean {
  const rows = labels(plot, bounds);
  if (!rows?.length) return false;
  const letters = rows.filter(r => r.letter);
  const count = last.charCodeAt(0) - first.charCodeAt(0) + 1;
  if (count < 2 || count !== letters.length) return false;
  const alphabet = new Set(letters.map(r => r.text));
  for (let i = 0; i < count; i++) if (!alphabet.has(String.fromCharCode(first.charCodeAt(0) + i))) return false;
  const detached = new Set<Label>();
  for (const caption of captions) {
    const text = labels(caption.block, caption.bounds);
    if (text?.length !== 1 || text[0].letter) return false;
    detached.add(text[0]);
  }
  const width = bounds[3] - bounds[1];
  const all = [...rows.filter(r => !r.letter), ...detached];
  const headings = new Set<Label>();
  for (const letter of letters) {
    const matches = all.filter(row => beside(letter, row));
    if (matches.length !== 1 || headings.has(matches[0])) return false;
    headings.add(matches[0]);
  }
  for (const row of detached) if (!headings.has(row)) return false;

  const extents = new Map<string, { left: number; right: number }>();
  for (const row of all) {
    if (row.right - row.left > width / 3) return false;
    if (headings.has(row)) {
      if (row.text.trim().split(/\s+/u).length > 4) return false;
      continue;
    }
    const extent = extents.get(row.text);
    if (extent) {
      extent.left = Math.min(extent.left, row.left);
      extent.right = Math.max(extent.right, row.left);
    } else extents.set(row.text, { left: row.left, right: row.left });
  }
  let repeated = 0;
  for (const [text, extent] of extents) {
    const across = extent.right - extent.left >= width / 5;
    if (across) repeated++;
    if (/^[\d.,%+\s−–-]+$/u.test(text)) continue;
    const words = text.split(/\s+/u).length;
    if (words > 3 || (!across && words !== 1)) return false;
  }
  if (repeated < 2) return false;
  // Unique category names occur in a vertical list along a common edge.
  // A loose word elsewhere in the plot rectangle has no such owner.
  const data = all.filter(row => !headings.has(row));
  return data.every(row => {
    const extent = extents.get(row.text)!;
    if (extent.right - extent.left >= width / 5) return true;
    const height = row.top - row.bottom;
    return data.some(other => {
      const distance = Math.abs(other.bottom - row.bottom);
      return distance >= height / 2 && distance <= 5 * height
        && Math.min(Math.abs(other.left - row.left), Math.abs(other.right - row.right)) <= height / 2;
    });
  });
}
