import { describe, it, expect } from 'vitest';
import { pdfFigureBlocks } from '../../src/read-aloud/pdf-figures';
import { epubFigurePaths, figureTextRanges } from '../../src/read-aloud/epub-figures';

function block(type: string, text: string, y: number, height = 10, page = 0) {
  return { type, flowClass: 'auxiliary', content: [{ text }], anchor: { pageRects: [[page, 50, y, 300, y + height]] } };
}

describe('PDF figure membership', () => {
  it.each([
    ['Figure 2. Response.', 'Note: Bars indicate standard error.', 'As Figure 2A shows, recovery was faster.'],
    ['图 2. 治疗效果', '注：误差线表示标准误', '如图 2A 所示，治疗组恢复得更快。'],
  ])('keeps prose surrounding %s', (caption, note, reference) => {
    const content = [block('paragraph', reference, 720), block('image', 'AB Time', 490, 145),
      block('caption', caption, 461), block('paragraph', note, 444), block('paragraph', reference, 428),
      block('table', 'Counts', 300), block('caption', 'Table 2. Values.', 282),
      block('image', 'Photo', 150, 80), block('paragraph', 'A wider interpretation.', 136)];
    expect([...pdfFigureBlocks(content, [{ viewRect: [0, 0, 612, 792] }])].map(b => content.indexOf(b as typeof content[0])).sort())
      .toEqual([1, 2, 3, 7]);
  });

  it('keeps a page-sized image, unknown page geometry, and ambiguous notes between a figure and table', () => {
    const scan = block('image', 'Readable page text.', 0, 790);
    scan.anchor.pageRects[0][3] = 610;
    const photo = block('image', 'A', 400, 90);
    const content = [scan, block('image', 'Unknown', 400, 50, 1), photo,
      block('paragraph', 'Note: Intervals.', 385), block('table', 'Counts', 350, 30)];
    expect([...pdfFigureBlocks(content, [{ viewRect: [0, 0, 612, 792] }])]).toEqual([photo]);
  });
});

describe('EPUB figure ownership in source XHTML', () => {
  const doc = new DOMParser().parseFromString('<html><head/><body><p>See Figure 2.</p>' +
    '<figure><img alt="chart"/><figcaption>Caption</figcaption><p>Panel A</p></figure>' +
    '<p>Press <img alt="Play"/> to begin.</p><img alt="Photo"/>' +
    '<figure><table><tr><td><img alt="Cell"/></td></tr></table><figcaption>Cities</figcaption></figure>' +
    '<figure><pre>print(42)</pre><figcaption>Listing</figcaption></figure>' +
    '<svg><title>Diagram</title><text>AB</text></svg>' +
    '<div role="figure"><img aria-describedby="dedicated shared"/><p>Note.</p></div>' +
    '<p id="dedicated">Legend</p><p id="shared">Explanation</p><p aria-describedby="shared">Body</p>' +
    '</body></html>', 'application/xhtml+xml');
  const book = { spine: { spineItems: [{ document: doc, cfiBase: '/6/2[id]' }] } };
  const base = '/6/2!/4/';
  it('keeps inline meaning, shared prose, and table and code figures', () => {
    const paths = epubFigurePaths(book);
    const result = (suffix: string) => figureTextRanges(paths, base + suffix, '', 'Text');
    for (const owned of ['4/2', '4/4', '4/6', '8', '14','16/2','16/4','18']) {
      expect(result(owned), owned).toEqual([[0, 4]]);
    }
    for (const kept of ['2', '6/2','10/2/2/2/2','10/4','12/4','20','22']) expect(result(kept), kept).toEqual([]);
  });
  it('requires exact relative selector lengths for mixed text', () => {
    const paths = new Set([base + '2/2']);
    expect(figureTextRanges(paths, base + '2', '5 /1\n3 /2/1\n5 /3', 'Keep ABC end.')).toEqual([[5, 8]]);
    expect(figureTextRanges(paths, base + '2', '5 /1\n4 /2/1\n5 /3', 'Keep ABC end.')).toEqual([]);
  });
});

describe('EPUB figure descriptions with repeated IDs across chapters (#436)', () => {
  const legend = '<img aria-describedby="legend"/><p id="legend"><span id="detail">Key</span></p>';
  const first = '/6/2!/4/4', second = '/6/4!/4/4';
  function chapter(cfiBase: string, canonical: string, extra = '') {
    const document = new DOMParser().parseFromString(
      '<html><head/><body>' + legend + extra + '</body></html>', 'application/xhtml+xml',
    );
    return { document, cfiBase, canonical };
  }
  function paths(extra: string) {
    const spineItems = [chapter('/6/2', '/text/one.xhtml', extra), chapter('/6/4', '/text/two.xhtml')];
    return epubFigurePaths({ spine: { spineItems } });
  }

  it('skips both local legends until a passage in the same chapter refers to one', () => {
    expect(paths('')).toEqual(new Set(['/6/2!/4/2', first, '/6/4!/4/2', second]));
    for (const extra of ['<p aria-labelledby="legend">Body</p>', '<a href="#%6cegend">Details</a>']) {
      expect(paths(extra)).not.toContain(first);
      expect(paths(extra)).toContain(second);
    }
  });

  it.each(['two.xhtml#%6cegend', '../text/two.xhtml#detail'])('keeps only the legend reached by %s', href => {
    const result = paths('<a href="' + href + '">See explanation</a>');
    expect(result).toContain(first);
    expect(result).not.toContain(second);
  });

  it('keeps potentially shared text for unresolved paths and incomplete chapters', () => {
    const missing = paths('<a href="unknown.xhtml#detail">Explanation</a>');
    expect(missing).not.toContain(first);
    expect(missing).not.toContain(second);
    const duplicate = [chapter('/6/2', '/one.xhtml', '<a href="one.xhtml#legend">Key</a>'), chapter('/6/4', '/one.xhtml')];
    expect(epubFigurePaths({ spine: { spineItems: duplicate } })).toEqual(new Set(['/6/2!/4/2', '/6/4!/4/2']));
    const spineItems = [chapter('/6/2', '/one.xhtml'), { cfiBase: '/6/4' }];
    expect(epubFigurePaths({ spine: { spineItems } })).toEqual(new Set(['/6/2!/4/2']));
  });
});

it('recognizes explicitly labeled auxiliary figure titles and keeps a sentence starting with a reference', () => {
  for (const [title, mention] of [['图 2. 尺度', '图 2A 所示的变化一直持续。'],
    ['Figure 2: Recovery', 'Figure 2 shows the recovery.']]) {
    const content = [block('image', 'Scale', 400, 90), block('paragraph', title, 380),
      block('paragraph', '注：误差线表示标准误', 365), block('paragraph', mention, 350)];
    expect([...pdfFigureBlocks(content, [{ viewRect: [0, 0, 612, 792] }])]).toEqual(content.slice(0, 3));
    content[1].content[0].text = mention;
    expect([...pdfFigureBlocks(content, [{ viewRect: [0, 0, 612, 792] }])]).toEqual(content.slice(0, 1));
  }
});

it('recognizes a standalone photo between paragraphs in a div and preserves words in an anonymous inline run', () => {
  const doc = new DOMParser().parseFromString('<html><body><div><p>Before</p><a><img longdesc="#legend"/></a><p>After</p></div>' +
    'Press <img alt="Play"/> to begin.<p id="legend">Key to the photograph.</p></body></html>', 'application/xhtml+xml');
  const paths = epubFigurePaths({ spine: { spineItems: [{ document: doc, cfiBase: '/6/2' }] } });
  expect(paths).toContain('/6/2!/2/2/4/2');
  expect(paths).toContain('/6/2!/2/6');
  expect(paths).not.toContain('/6/2!/2/4');
});

it.each([
  ['<!-- cover --><img alt="Photo."/>', '/4'],
  ['<img alt="Photo."/><!-- credits -->', '/4'],
  ['<!-- cover --><a href="large.jpg"><img alt="Photo."/><!-- title --></a>', '/4/2'],
  ['Press <!-- icon --><img alt="Play"/>', null],
  ['<img alt="Play"/><!-- icon --> to begin.', null],
  ['Press <img alt="Play"/> to begin.', null],
])('ignores comments while checking for adjacent EPUB text in %s (#438)', (run, suffix) => {
  const doc = new DOMParser().parseFromString(
    '<html><head/><body><p>Before.</p>' + run + '<p>After.</p></body></html>', 'application/xhtml+xml',
  );
  const paths = epubFigurePaths({ spine: { spineItems: [{ document: doc, cfiBase: '/6/2' }] } });
  expect([...paths]).toEqual(suffix ? ['/6/2!/4' + suffix] : []);
});

it('preserves shared descriptions reached through an encoded fragment and an unrelated note reference', () => {
  const doc = new DOMParser().parseFromString('<html><body><img aria-describedby="detail"/>' +
    '<p id="detail">Ordinary prose.</p><p><a href="#%64etail">See details</a></p></body></html>', 'application/xhtml+xml');
  expect(epubFigurePaths({ spine: { spineItems: [{ document: doc, cfiBase: '/6/2' }] } })).not.toContain('/6/2!/2/4');
  const content = [block('image', 'A', 400, 90), { ...block('paragraph', 'Note: Also linked from the text.', 380), backRefs: [[0, 1]] }];
  expect([...pdfFigureBlocks(content, [{ viewRect: [0, 0, 612, 792] }])]).toEqual([content[0]]);
});

it.each([
  ['<p aria-describedby="shared">Main text.</p>', true],
  ['<p><a href="chapter.xhtml#%73hared">Main text.</a></p>', true],
  ['<p><a href="missing.xhtml#shared">Main text.</a></p>', true],
  ['<p aria-describedby="other">Main text.</p>', false],
] as const)('checks ancestors of a Figure description for references from %s', (extra, shared) => {
  const document = new DOMParser().parseFromString('<html><head/><body><img aria-describedby="detail"/>' +
    '<p id="shared"><span id="detail">Shared explanation.</span></p>' + extra + '</body></html>', 'application/xhtml+xml');
  const paths = epubFigurePaths({ spine: { spineItems: [{ document, cfiBase: '/6/2', canonical: '/chapter.xhtml' }] } });
  expect(paths).toContain('/6/2!/4/2');
  expect(figureTextRanges(paths, '/6/2!/4/4', '/2/1', 'Shared explanation.')).toEqual(shared ? [] : [[0, 19]]);
});

it('preserves a description with a second public target inside it', () => {
  const doc = new DOMParser().parseFromString('<html><body><img aria-describedby="desc"/>' +
    '<aside id="desc"><p id="sentence">Also read this.</p></aside>' +
    '<p><a href="#sentence">Read the explanation.</a></p></body></html>', 'application/xhtml+xml');
  expect(epubFigurePaths({ spine: { spineItems: [{ document: doc, cfiBase: '/6/2' }] } })).not.toContain('/6/2!/2/4');
});

it.each([false, true])('keeps text shared through aria-details with querySelectorAll=%s (#437)', query => {
  const doc = new DOMParser().parseFromString(
    '<html><head/><body><img aria-describedby="shared group legend" aria-details="more"/>' +
    '<p id="shared">The trees survived.</p><aside id="group"><p id="detail">Additional details.</p></aside>' +
    '<p id="legend">Legend.</p><p id="more">More text.</p>' +
    '<p aria-details="shared detail unrelated">The next winter was colder.</p><p id="unrelated">Other text.</p>' +
    '</body></html>', 'application/xhtml+xml',
  );
  if (query) {
    // Exercise the browser candidate selector as well as the XML traversal fallback.
    Object.defineProperty(doc, 'querySelectorAll', { value: (selector: string) =>
      Array.from(doc.getElementsByTagName('*')).filter(el => el.localName === 'img'
        || (selector.includes('[aria-details]') && el.hasAttribute('aria-details'))) });
  }
  const paths = epubFigurePaths({ spine: { spineItems: [{ document: doc, cfiBase: '/6/2' }] } });
  expect(paths).toEqual(new Set(['/6/2!/4/2', '/6/2!/4/8']));
});
