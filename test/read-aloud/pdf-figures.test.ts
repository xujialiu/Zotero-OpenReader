import { describe, expect, it } from 'vitest';
import { pdfFigureBlocks } from '../../src/read-aloud/pdf-figures';

function besideImage(type: string, text: string) {
  const block = (type: string, text: string, y: number) => ({
    type, flowClass: 'auxiliary', content: [{ text }], anchor: { pageRects: [[0, 50, y, 360, y + 10]] },
  });
  const image = block('image', 'Response', 550);
  const neighbor = block(type, text, 530);
  const omitted = pdfFigureBlocks([image, neighbor], [{ viewRect: [0, 0, 612, 792] }]);
  expect(omitted.has(image)).toBe(true);
  return omitted.has(neighbor);
}

describe.each(['paragraph', 'caption'])('PDF figure numbers in an auxiliary %s (#418)', type => {
  it.each([
    'Figure 2.1 shows the treated group recovered faster.',
    'Fig. 2.1A illustrates the difference.',
    'Figure 2.1.3 depicts the same response.',
    '图2.1显示治疗组恢复得更快。',
    '圖 2．1B 所示的變化仍然持續。',
    'Figure 2 shows a different result.',
    'As Figure 2.1 shows, both groups improved.',
  ])('retains the reference “%s”', text => {
    expect(besideImage(type, text)).toBe(false);
  });

  it.each(['Figure 2.1. Recovery', 'Fig. 2.1A: Recovery', '图 2.1：治疗效果', '圖 2．1B、效果', 'Figure 2. Recovery'])(
    'omits the title “%s”', text => {
      expect(besideImage(type, text)).toBe(true);
    });
});

it('continues to recognize an unnumbered native caption', () => {
  expect(besideImage('caption', 'Treatment response')).toBe(true);
  expect(besideImage('paragraph', 'Treatment response')).toBe(false);
});

describe('table references beside a PDF image (#679)', () => {
  it.each([
    'Tbl. 2 shows why.', 'Tbl 2 shows why.', 'TBL. 2.1 shows why.',
    'Tables 2 and 3 agree.', 'Tbls. 2 and 3 agree.', 'Table (2) shows why.',
    'Table S1 shows why.', 'Table A.2 shows why.', '表２显示两组的差异。', '表 S1 显示两组的差异。',
    'Table 2 shows why.', 'Tab. 2 shows why.',
  ])('retains “%s” without a link', text => {
    expect(besideImage('caption', text)).toBe(false);
  });

  it.each(['Table tennis players', 'Figure 3. Comparison with Tbl. 2'])('still omits the caption “%s”', text => {
    expect(besideImage('caption', text)).toBe(true);
  });
});

describe('a native caption beside a different Figure', () => {
  function omitted(nodes: { text: string; refs?: number[][] }[]) {
    const block = (type: string, y: number) => ({ type, flowClass: 'auxiliary', anchor: { pageRects: [[0, 50, y, 360, y + 10]] } });
    const title = { ...block('caption', 700), content: [{ text: 'Figure 2. Results' }], backRefs: [[2, nodes.findIndex(n => n.refs)]] };
    const image = block('image', 550);
    const passage = { ...block('caption', 530), content: nodes };
    return pdfFigureBlocks([title, image, passage], [{ viewRect: [0, 0, 612, 792] }]).has(passage);
  }

  it.each(['compares the models.', 'reports the results.', 'demonstrates this trend.', 'shows the results.'])(
    'keeps the linked sentence “Figure 2 %s”', tail => {
      expect(omitted([{ text: 'Figure 2', refs: [[0]] }, { text: ' ' + tail }])).toBe(false);
    });

  it('recognizes a link on the number alone', () => {
    expect(omitted([{ text: ' Fig. ' }, { text: '2', refs: [[0]] }, { text: ' compares the models.' }])).toBe(false);
  });

  it('still omits a genuine title with a later reference', () => {
    expect(omitted([{ text: 'Figure 3. Comparison with ' }, { text: 'Figure 2', refs: [[0]] }])).toBe(true);
  });
});
