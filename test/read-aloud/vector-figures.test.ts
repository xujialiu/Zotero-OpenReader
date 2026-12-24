import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pdfFigureBlocks } from '../../src/read-aloud/pdf-figures';

const capture = readFileSync(new URL('../fixtures/figures/vector-sdt.json', import.meta.url), 'utf8');
type Node = { text: string; refs?: number[][]; style?: { bold: boolean }; anchor?: { textMap: string } };
interface Block {
  type: string; flowClass?: string; backRefs?: number[][];
  anchor: { pageRects: number[][] }; content: Node[]; nextPart?: number[];
}
function fixture() {
  const { content, pages } = JSON.parse(capture) as {
    content: Block[]; pages: { viewRect: number[]; extractionDegraded?: boolean }[];
  };
  const [reference, , title, plot, key] = content;
  const ids = () => [...pdfFigureBlocks(content, pages)].map(b => content.indexOf(b)).sort();
  return { content, pages, reference, title, plot, key, ids };
}
type Fixture = ReturnType<typeof fixture>;

describe('vector figures with linked titles and an authored panel key', () => {
  it('omits the three native chart blocks and keeps both neighboring paragraphs and the referring text', () => {
    expect(fixture().ids()).toEqual([2, 3, 4]);
  });

  it('includes a separately anchored panel heading only when it occupies the keyed letter’s baseline', () => {
    const f = fixture(), node = f.plot.content[2];
    const runs = JSON.parse(node.anchor!.textMap);
    const first = runs.shift();
    node.anchor!.textMap = JSON.stringify(runs);
    node.text = node.text.slice('Spring survey '.length);
    const heading: Block = { type: 'caption', flowClass: 'auxiliary', content: [{ text: 'Spring survey', anchor: { textMap: JSON.stringify([first]) } }],
      anchor: { pageRects: [[first[1], ...first.slice(2, 6)]] } };
    f.content.splice(3, 0, heading);
    expect(f.ids()).toEqual([2, 3, 4, 5]);
    heading.anchor.pageRects[0][2] -= 40;
    heading.anchor.pageRects[0][4] -= 40;
    first[3] -= 40; first[5] -= 40;
    heading.content[0].anchor!.textMap = JSON.stringify([first]);
    expect(f.ids()).toEqual([]);
  });

  const negatives: Array<[string, (f: Fixture) => void]> = [
    ['no reference', f => { delete f.title.backRefs; }],
    ['a stale target', f => { f.reference.content[1].refs = [[3]]; }],
    ['a different numbered reference', f => { f.reference.content[1].text = 'Figure 9'; }],
    ['a different panel range', f => { f.key.content[0].text = 'Panels A-F: Key.'; }],
    ['unmarked discussion of the panels', f => { f.key.type = 'paragraph'; delete f.key.flowClass; }],
    ['an ordinary section inside the source run', f => { f.content.splice(4, 0, f.content[5]); }],
    ['a linked note inside the plot', f => { f.plot.content[2].refs = [[6]]; }],
    ['a continuation of prose', f => { f.plot.nextPart = [5]; }],
    ['a missing plot anchor', f => { delete f.plot.content[2].anchor; }],
    ['a partial chart on a degraded page', f => { f.pages[0].extractionDegraded = true; }],
    ['a competing table in the same rectangle', f => { f.content.push({ ...f.plot, type: 'table' }); }],
    ['a nearby footnote inside the chart boundary', f => { f.content.push({ ...f.key, type: 'note' }); }],
    ['a full-page raster-sized block', f => { f.plot.anchor.pageRects = [[0, 0, 0, 612, 792]]; }],
    ['an isolated unrelated word among chart lettering', f => {
      f.plot.content.push({ text: 'However', anchor: { textMap: JSON.stringify([[0, 0, 246, 533, 274, 540, ...Array(7).fill(4)]]) } });
    }],
    ['an unpunctuated narrative line among chart labels', f => {
      const text = 'The treatment helped';
      const widths = Array(text.replace(/\s/g, '').length).fill(3);
      f.plot.content.push({ text, anchor: { textMap: JSON.stringify([[0, 0, 160, 505, 160 + widths.length * 3, 514, ...widths]]) } });
    }],
    ['a prose sentence in chart lettering', f => {
      const r = [0, 0, 135, 505, 194, 514, ...Array('A result was lost.'.replace(/\s/g, '').length).fill(3.7)];
      f.plot.content.push({ text: 'A result was lost.', anchor: { textMap: JSON.stringify([r]) } });
    }],
  ];
  it.each(negatives)('keeps uncertain material with %s', (_name, change) => {
    const f = fixture();
    change(f);
    expect(f.ids()).toEqual([]);
  });
});
