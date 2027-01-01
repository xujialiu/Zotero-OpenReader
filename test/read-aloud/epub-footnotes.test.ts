import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { describe, expect, it, vi } from 'vitest';
import { epubNotePaths, inspectEpubSegments, type NotePaths } from '../../src/read-aloud/epub-footnotes';
import { prepareSegmentSpeech, snapshotSpeechSegment } from '../../src/core/text-cleaning';
import { mapTimestampsToDocument } from '../../src/core/replacements';

const base = '/6/2!/4/2';
const paths: NotePaths = { notes: new Set(['/6/4!/4/4']), markers: new Set([base + '/2']), citations: new Set() };
function sample(label = '1', targetText = 'ARIA endnote.') {
  const content = [
    { type: 'paragraph', anchor: { selectorMap: base }, content: [
      { text: 'Keep 1   then ', anchor: { selectorMap: '/1' } },
      { text: label, anchor: { selectorMap: '/2/1' }, refs: [[1]] },
      { text: ' here.', anchor: { selectorMap: '/3' } },
    ] },
    { type: 'note', content: [{ type: 'paragraph', content: [{ text: 'First note.' }] }] },
    { type: 'paragraph', anchor: { selectorMap: '/6/4!/4/4' }, content: [{ text: targetText }] },
    { type: 'paragraph', content: [{ text: 'Math x² and [1].' }] },
  ];
  return mappedSample(content);
}

function mappedSample<T extends { type: string; content: unknown[] }>(content: T[]) {
  const sources = new WeakMap<object, any>();
  const segments = content.map((top, index) => {
    const nested = top.type === 'note';
    const block: any = nested ? top.content[0] : top;
    const blockRef = nested ? [index, 0] : [index];
    let text = '';
    const mappings = block.content.map((node: any) => {
      const absStart = text.length;
      text += node.text;
      return { node, block, blockRef, start: 0, end: node.text.length, absStart, absEnd: text.length };
    });
    const segment = { text: text.trim().replace(/\s+/g, ' '), position: { start: [...blockRef, 0, 0] } };
    sources.set(segment, { rawStart: 0, rawEnd: text.length, chain: { text, mappings } });
    return segment;
  });
  return { content, collection: { _sources: sources, segments }, segments };
}

function chapter(body: string, canonical = '/ch1.xhtml', cfiBase = '/6/2') {
  const document = new DOMParser().parseFromString(
    '<html><head/><body>' + body + '</body></html>', 'application/xhtml+xml',
  );
  // xmldom has no querySelectorAll. The source walk filters these elements by tag and role.
  Object.defineProperty(document, 'querySelectorAll', { value: () => document.getElementsByTagName('*') });
  return { document, canonical, cfiBase };
}

describe('EPUB footnotes (#267)', () => {
  it.each(['doc-endnote', 'native'])('checks a Footnote marker inside a retained %s note', kind => {
    const role = kind === 'native' ? '' : ' role="doc-endnote"';
    const section = chapter('<p' + role + '>Keep 1 then <a role="doc-noteref" href="#n">2</a> here.</p>' +
      '<p id="n" role="doc-footnote">First note.</p>');
    const paths = epubNotePaths({ spine: { spineItems: [section], get: () => undefined }, path: { relative: p => p } });
    for (const notes of [false, true]) for (const markers of [false, true]) for (const citations of [false, true]) {
      const f = sample('2');
      if (kind === 'native') f.content[0].type = 'note';
      const { omitted } = inspectEpubSegments(f.collection, f.content, paths, { notes, markers, citations }, x => x);
      expect(omitted.has(f.segments[0])).toBe(notes);
      if (notes) continue;
      const input = snapshotSpeechSegment(f.segments[0]);
      const speech = prepareSegmentSpeech(input, [], {});
      expect(speech.text).toBe(markers ? 'Keep 1 then here.' : 'Keep 1 then 2 here.');
      if (!markers) continue;
      const stamp = { start: 0, end: 1, charStart: 12, charEnd: 16 };
      expect(mapTimestampsToDocument([stamp], speech.pieces)[0]).toMatchObject({ charStart: 14, charEnd: 18 });
      expect(prepareSegmentSpeech(input, [{ from: 12, to: 13, text: 'note two', row: 0 }], {}).text)
        .toBe('Keep 1 then note two here.');
    }
  });

  it('keeps an explicit numeric backlink in a retained note', () => {
    const section = chapter('<p role="doc-footnote">Keep 1 then <a role="doc-backlink" href="#n">2</a> here.</p>' +
      '<p id="n" role="doc-footnote">First note.</p>');
    const paths = epubNotePaths({ spine: { spineItems: [section], get: () => undefined }, path: { relative: p => p } });
    const f = sample('2');
    inspectEpubSegments(f.collection, f.content, paths, { notes: false, markers: true }, x => x);
    expect(prepareSegmentSpeech(snapshotSpeechSegment(f.segments[0]), [], {}).text).toBe('Keep 1 then 2 here.');
  });

  it.each([
    ['mild', false], ['civil', false], ['vivid', false], ['iv', true], ['XLIX', true],
    ['mmmdccclxxxviii', true], ['a', true], ['12B', true], ['[ix]', true], ['', false],
  ] as const)('preserves prose and recognizes Roman numeral labels in ordinary links: %s (#434)', (label, marker) => {
    const section = chapter('<p>Keep 1 then <a href="#n">' + label + '</a> here.</p>' +
      '<aside id="n" role="doc-footnote"><p>First note.</p></aside>');
    const paths = epubNotePaths({ spine: { spineItems: [section], get: () => undefined }, path: { relative: p => p } });
    if (!label) {
      expect(paths.markers.size).toBe(0);
      return;
    }
    for (const markers of [false, true]) for (const notes of [false, true]) {
      const { collection, content, segments } = sample(label);
      const { omitted } = inspectEpubSegments(collection, content, paths, { markers, notes }, value => value);
      const input = snapshotSpeechSegment(segments[0]);
      const speech = prepareSegmentSpeech(input, [], { stripBrackets: false });
      expect(speech.text).toBe(markers && marker ? 'Keep 1 then here.' : 'Keep 1 then ' + label + ' here.');
      expect(speech.pieces.at(-1)?.docTo).toBe(input.text.length);
      expect(omitted.has(segments[1])).toBe(notes);
    }
  });

  it('honors explicit references and requires a note destination for an ordinary numeral (#434)', () => {
    const section = chapter('<p><a role="doc-noteref" href="#n">mild</a><a href="#p">iv</a></p>' +
      '<p id="n">First note.</p><p id="p">Main text.</p>');
    const paths = epubNotePaths({ spine: { spineItems: [section], get: () => undefined }, path: { relative: p => p } });
    expect([...paths.markers]).toEqual([base + '/2']);
  });

  it('recognizes a letter-suffixed number only when its link points to a note (#282)', () => {
    const doc = new DOMParser().parseFromString(
      '<body><p><a href="#n">1a</a><a href="#n">read more</a><a href="#p">1a</a></p>' +
      '<p id="n" role="doc-footnote">Detail.</p><p id="p">Main text.</p></body>',
      'application/xhtml+xml',
    );
    // xmldom provides XML nodes and ID lookup. Supply the browser traversal
    // used by epubNotePaths for this element-only tree.
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      Object.defineProperties(el, {
        firstElementChild: { value: el.firstChild },
        nextElementSibling: { value: el.nextSibling },
      });
    }
    const targets = [...Array.from(doc.getElementsByTagName('a')), doc.getElementById('n')!];
    Object.defineProperty(doc, 'querySelectorAll', { value: () => targets });
    const section = { document: doc, canonical: '/chapter.xhtml', cfiBase: '/6/2' };
    const paths = epubNotePaths({
      spine: { spineItems: [section], get: () => undefined }, path: { relative: path => path },
    });
    expect([...paths.notes]).toEqual(['/6/2!/4']);
    expect([...paths.markers]).toEqual(['/6/2!/2/2']);
  });

  it.each([[false, false], [true, false], [false, true], [true, true]])('recognizes marker %s and note text %s independently', (markers, notes) => {
    const f = sample();
    const { omitted } = inspectEpubSegments(f.collection, f.content, paths, { markers, notes }, value => value);
    expect([...omitted]).toEqual(notes ? f.segments.slice(1, 3) : []);
    const input = snapshotSpeechSegment(f.segments[0]);
    const spoken = prepareSegmentSpeech(input, [], { stripBrackets: false });
    expect(spoken.text).toBe(markers ? 'Keep 1 then here.' : 'Keep 1 then 1 here.');
    expect(prepareSegmentSpeech(snapshotSpeechSegment(f.segments[3]), [], { stripBrackets: false }).text).toBe('Math x² and [1].');
    if (markers) {
      expect(prepareSegmentSpeech(input, [{ from: 12, to: 13, text: 'translator note', row: 0 }], {}).text)
        .toBe('Keep 1 then translator note here.');
      expect(spoken.pieces.at(-1)?.docTo).toBe(input.text.length);
    }
  });
});


function navigation(f: ReturnType<typeof mappedSample>, book?: Parameters<typeof epubNotePaths>[0],
  choices = { markers: !!book, notes: true, citations: false }) {
  class Manager {
    active = true;
    segmentGranularity = 'sentence';
    segments: any[] | null = null;
    start: number | null = null;
    setSegments(list: any[], start: number | null) { this.segments = list; this.start = start; }
  }
  class Reader {
    _type = 'epub';
    _primaryView = { book };
    _sdt = { structure: { content: f.content } };
    _readAloudManager = new Manager();
    _readAloudSegments = f.collection;
    _materializeSourcePositions(_list: any[]) {}
    _findReadAloudStartIndex(list: any[], target: number) {
      const index = list.findIndex(s => s.position.start[0] >= target);
      return index === -1 ? list.length - 1 : index;
    }
    _requestReadAloudSegments() {}
    toggleReadAloudPopup(open: boolean) { this._readAloudManager.active = open; }
  }
  const reader = new Reader();
  const patch = createSegmentPreparation({ epubChoices: () => choices, error: e => { throw e; } });
  patch.attach({ _internalReader: reader });
  return { reader, patch };
}

describe('HTMLBook footnotes with return links (#692)', () => {
  const marker = '<sup><a data-type="noteref" id="r" href="ch1.xhtml#n">5</a></sup>';
  const note = '<p data-type="footnote" id="n"><sup><a href="ch1.xhtml#r">5</a></sup> Detail.</p>';
  function book(entry = note, link = marker) {
    const section = chapter('<p>Keep 5:' + link + '</p><div data-type="footnotes">' + entry + '</div>');
    return { spine: { spineItems: [section], get: () => undefined }, path: { relative: (p: string) => p } };
  }

  it.each([false, true])('keeps the two footnote choices independent with citations=%s', citations => {
    for (const markers of [true, false]) for (const notes of [false, true]) {
      // The worker keeps the superscript in a separate node without native refs.
      const f = mappedSample([
        { type: 'paragraph', anchor: { selectorMap: base }, content: [
          { text: 'Keep 5:', anchor: { selectorMap: '/1' } },
          { text: '5', anchor: { selectorMap: '/2/2/1' } },
        ] },
        { type: 'paragraph', anchor: { selectorMap: '/6/2!/4/4/2' }, content: [
          { text: '5', anchor: { selectorMap: '/2/2/1' } },
          { text: ' Detail.', anchor: { selectorMap: '/3' } },
        ] },
      ]);
      const { reader, patch } = navigation(f, book(), { markers, notes, citations });
      reader._materializeSourcePositions(f.segments);
      reader._readAloudManager.setSegments(f.segments, 0);
      const list = reader._readAloudManager.segments!;
      const input = snapshotSpeechSegment(list[0]);
      expect(input.text).toBe('Keep 5:5');
      expect(prepareSegmentSpeech(input, [], {}).text).toBe(markers ? 'Keep 5:' : 'Keep 5:5');
      expect(prepareSegmentSpeech(input, [{ from: 7, to: 8, text: 'note five', row: 0 }], {}).text)
        .toBe('Keep 5:note five');
      expect(list.slice(1).map(s => prepareSegmentSpeech(snapshotSpeechSegment(s), [], {}).text))
        .toEqual(notes ? [] : ['5 Detail.']);
      patch.dispose();
    }
  });

  it('keeps a reciprocal bibliography link under the citation switch', () => {
    const paths = epubNotePaths(book('<h5>References</h5>' + note));
    expect([...paths.citations]).toEqual([base + '/2/2']);
    expect(paths.notes.size + paths.markers.size).toBe(0);
  });

  it.each(['ch1.xhtml#r', '#r'])('resolves the return link %s from the note chapter', href => {
    const main = chapter('<p>' + marker.replace('ch1.xhtml', 'notes.xhtml') + '</p>');
    const other = chapter(note.replace('ch1.xhtml#r', href) + '<p id="r">Other text.</p>', '/notes.xhtml', '/6/4');
    const spineItems = [main, other];
    const paths = epubNotePaths({
      spine: { spineItems, get: path => spineItems.find(item => item.canonical === path) },
      path: { relative: p => p },
    });
    expect([...paths.markers]).toEqual(href === '#r' ? [] : [base + '/2/2']);
    expect([...paths.notes]).toEqual(href === '#r' ? [] : ['/6/4!/4/2']);
  });

  it.each([
    [note.replace('ch1.xhtml#r', '#missing'), marker],
    [note.replace('ch1.xhtml#r', 'https://example.org/ch1.xhtml#r'), marker],
    [note.replace('>5<', '>6<'), marker],
    [note.replace('data-type="footnote"', ''), marker],
    [note, marker.replace('data-type="noteref"', '')],
    [note, marker.replace('ch1.xhtml#n', '#missing')],
  ])('requires a matching pair of local links (%#)', (entry, link) => {
    const paths = epubNotePaths(book(entry, link));
    expect(paths.notes.size + paths.markers.size + paths.citations.size).toBe(0);
  });
});

describe('Skip EPUB citation markers (#536)', () => {
  const references = '<div data-type="footnotes">\n<h5>References</h5>' +
    '<p data-type="footnote" id="ref">[<a href="#back">24</a>] Source.</p></div>';
  const link = '<a data-type="noteref" id="back" href="ch1.xhtml#ref">24</a>';
  const book = (body: string) => ({
    spine: { spineItems: [chapter(body)], get: () => undefined }, path: { relative: (p: string) => p },
  });

  it.each([false, true])('keeps the bibliography and ordinary number with citation skipping %s', citations => {
    const f = sample('24', '[24] Source.');
    f.content[2].anchor = { selectorMap: '/6/2!/4/4/4' };
    const b = book('<p>Keep 1 then ' + link + ' here.</p>' + references);
    const { reader, patch } = navigation(f, b, { citations, markers: !citations, notes: !citations });
    reader._materializeSourcePositions(f.segments);
    reader._readAloudManager.setSegments(f.segments, 0);
    const list = reader._readAloudManager.segments!;
    expect(list.map(s => s.text)).toContain('[24] Source.');
    expect(prepareSegmentSpeech(snapshotSpeechSegment(list[0]), [], {}).text)
      .toBe(citations ? 'Keep 1 then here.' : 'Keep 1 then 24 here.');
    patch.dispose();
  });

  it('distinguishes a reference list from actual notes, broken links, chapter numbers and linked prose', () => {
    const b = book('<p>' + link + '<a data-type="noteref" href="#fn">1</a>' +
      '<a href="#ref">24</a><a data-type="noteref" href="#ref">paper</a>' +
      '<a role="doc-biblioref" href="#missing">5</a><a role="doc-biblioref" href="https://example.org/#ref">6</a>' +
      '<a href="#ch">7</a><a role="doc-biblioref" href="#ref">8</a>' +
      '<a role="doc-noteref" href="#real">9</a></p>' +
      '<div data-type="footnotes"><h5>Footnotes</h5><p data-type="footnote" id="fn">Detail.</p></div>' +
      references + '<p id="ch">Chapter</p><p id="real" role="doc-footnote">A note.</p>');
    const paths = epubNotePaths(b);
    expect([...paths.citations]).toEqual([base + '/2', base + '/16']);
    expect([...paths.markers]).toEqual([base + '/18']);
    expect([...paths.notes]).toEqual(['/6/2!/4/10']);
  });

  // The document worker can merge inline links and prose into one text node.
  function grouped(middle: string, end: string, second = true, before = 'Keep 24 [') {
    const text = before + '24' + middle + '27' + end;
    const b = book('<p>' + before + link + middle + '<a href="#other"' +
      (second ? ' data-type="noteref"' : '') + '>27</a>' + end + '</p>' +
      references.replace('</div>', '<p data-type="footnote" id="other">[27] Other.</p></div>'));
    const node = { text, anchor: { selectorMap: [
      before.length + ' /1', '2 /2/1', middle.length + ' /3', '2 /4/1', end.length + ' /5',
    ].join('\n') } };
    const segment = { text };
    const block = { anchor: { selectorMap: base } };
    const mappings = [{ node, block, blockRef: [0], start: 0, end: text.length, absStart: 0, absEnd: text.length }];
    const _sources = new WeakMap([[segment, { chain: { text, mappings }, rawStart: 0, rawEnd: text.length }]]);
    inspectEpubSegments({ segments: [segment], _sources }, [block], epubNotePaths(b),
      { markers: true, notes: true, citations: true }, x => structuredClone(x));
    return snapshotSpeechSegment(segment);
  }

  it.each([false, true])('keeps the comma between authors and the second name’s offsets with stripBrackets=%s (#647)', stripBrackets => {
    const segment = grouped(', Jones', ') reported this.', true, 'Two groups (Smith');
    const speech = prepareSegmentSpeech(segment, [], { stripBrackets });
    expect(speech.text).toBe('Two groups (Smith, Jones) reported this.');
    expect(mapTimestampsToDocument([{ start: 1, end: 2, charStart: 19, charEnd: 24 }], speech.pieces))
      .toEqual([{ start: 1, end: 2, charStart: 21, charEnd: 26 }]);
    const spans = [{ from: 26, to: 28, text: ' [source]', row: 0 }];
    expect(prepareSegmentSpeech(segment, spans, { stripBrackets }).text).toBe('Two groups (Smith, Jones [source]) reported this.');
  });

  it.each([
    ['(Smith', '; Jones', ')', '(Smith; Jones)'],
    ['例（甲', '，乙', '）。', '例（甲，乙）。'],
    ['【甲', '、乙', '】', '【甲、乙】'],
    ['[Smith', ', Jones', ']', '[Smith, Jones]'],
    ['(Smith', ', ', 'Jones)', '(Smith, Jones)'],
    ['(Smith', ', ', ', Jones)', '(Smith, Jones)'],
    ['(Smith', ', ', ')', '(Smith)'],
    ['(', ', ', ', Jones)', '(Jones)'],
  ])('distinguishes author punctuation from a numeric list in %s24%s27%s', (before, middle, end, expected) => {
    expect(prepareSegmentSpeech(grouped(middle, end, true, before), [], { stripBrackets: false }).text).toBe(expected);
  });

  it.each([true, false])('removes only linked numbers with bracket removal %s and keeps word offsets', stripBrackets => {
    const segment = grouped(', ', '] here [24].');
    const speech = prepareSegmentSpeech(segment, [], { stripBrackets });
    expect(speech.text).toBe(stripBrackets ? 'Keep 24 here 24.' : 'Keep 24 here [24].');
    const at = segment.text.indexOf('here');
    expect(mapTimestampsToDocument([{ start: 1, end: 2, charStart: 8, charEnd: 12 }], speech.pieces))
      .toEqual([{ start: 1, end: 2, charStart: at, charEnd: at + 4 }]);
  });

  it('keeps punctuation, a surviving number and an explicit Replacement', () => {
    const segment = grouped(', ', '].');
    expect(prepareSegmentSpeech(segment, [], {}).text).toBe('Keep 24.');
    expect(prepareSegmentSpeech(grouped(', ', '].', false), [], { stripBrackets: false }).text).toBe('Keep 24 [27].');
    const readAs = [{ from: 9, to: 11, text: 'source', row: 0 }];
    expect(prepareSegmentSpeech(segment, readAs, {}).text).toBe('Keep 24 source.');
  });

  it('cleans up adjacent confirmed numbers even when the opening bracket is missing', () => {
    expect(prepareSegmentSpeech(grouped(', ', '].', true, 'Keep 24 '), [], {}).text).toBe('Keep 24.');
    expect(prepareSegmentSpeech(grouped(', ', '.', true, 'Keep 24 '), [], {}).text).toBe('Keep 24.');
  });

  it.each([true, false])('skips citations inside a note while respecting skip note text %s', notes => {
    const f = sample('24');
    f.content[0].type = 'note';
    const paths = epubNotePaths(book('<p role="doc-footnote">Keep 1 then ' + link + ' here.</p>' + references));
    const { omitted } = inspectEpubSegments(f.collection, f.content, paths, { notes, citations: true, markers: false }, x => x);
    expect(omitted.has(f.segments[0])).toBe(notes);
    if (!notes) expect(prepareSegmentSpeech(snapshotSpeechSegment(f.segments[0]), [], {}).text).toBe('Keep 1 then here.');
  });
});

it.each([
  ' https://example.org/ch1.xhtml#n', ' //example.org/ch1.xhtml#n', 'https://example.org/ch1.xhtml#n',
  ' https://example.org/ch2.xhtml#n', ' https://epub.invalid/ch1.xhtml#n', '\\\\example.org/ch1.xhtml#n',
])('keeps the local paragraph and start for external note reference %s (#435)', href => {
  const section = chapter('<p>Keep 1 then <a role="doc-noteref" href="' + href + '">1</a> here.</p>' +
    '<aside role="doc-footnote">First note.</aside><p id="n">Ordinary paragraph.</p><p>Math x² and [1].</p>');
  const f = sample('1', 'Ordinary paragraph.');
  f.content[2].anchor = { selectorMap: '/6/2!/4/6' };
  const get = vi.fn(() => undefined);
  const { reader, patch } = navigation(f, { spine: { spineItems: [section], get }, path: { relative: p => p } });
  const list = f.collection.segments;
  const manager = reader._readAloudManager;
  reader._materializeSourcePositions(list);
  manager.setSegments(list, reader._findReadAloudStartIndex(list, 2));
  expect(list[manager.start!].text).toBe('Ordinary paragraph.');
  expect(list[reader._findReadAloudStartIndex(list, 2)].text).toBe('Ordinary paragraph.');
  expect(prepareSegmentSpeech(snapshotSpeechSegment(list[0]), [], {}).text).toBe('Keep 1 then 1 here.');
  expect(get).not.toHaveBeenCalled();
  patch.dispose();
});

it('resolves padded local and encoded chapter references by file and fragment only (#435)', () => {
  const first = chapter('<p><a href=" #n ">1</a><a href=" https://example.org/ch1.xhtml#n">2</a>' +
    '<a href=" ch2.xhtml#%6E ">3</a><a href="ch2.xhtml#%66">4</a><a href=" //example.org/ch2.xhtml#f">5</a></p>' +
    '<p id="n" role="doc-footnote">Local note.</p>');
  const second = chapter('<p id="n">Ordinary paragraph.</p><p id="f" role="doc-footnote">Other note.</p>', '/ch2.xhtml', '/6/4');
  const paths = epubNotePaths({
    spine: { spineItems: [first, second], get: path => path === '/ch2.xhtml' ? second : undefined },
    path: { relative: p => p },
  });
  expect([...paths.markers]).toEqual([base + '/2', base + '/8']);
});

it('uses original coordinates for an omitted selection, jumps and an all-note document', () => {
  const f = sample();
  const { reader, patch } = navigation(f);
  const list = f.collection.segments;
  // The typed note is between two paragraphs here; the final paragraph becomes a trailing note.
  f.content[3].type = 'note';
  reader._materializeSourcePositions(list);
  const manager = reader._readAloudManager;
  manager.setSegments(list, reader._findReadAloudStartIndex(list, 1));
  expect(manager.segments?.map(s => s.position.start[0])).toEqual([0, 2]);
  expect(manager.start).toBe(1);
  expect(reader._findReadAloudStartIndex(list, 3)).toBeNull();
  expect(manager.active).toBe(false);
  const empty = sample();
  for (const block of empty.content) block.type = 'note';
  reader._sdt.structure.content = empty.content;
  reader._readAloudSegments = empty.collection;
  manager.active = true;
  reader._materializeSourcePositions(empty.segments);
  manager.setSegments(empty.segments, 0);
  expect(empty.segments).toHaveLength(0);
  expect(manager.active).toBe(false);
  patch.dispose();
});

it('keeps the ordinary paragraph after a note following a mixed-case stylesheet link (#375)', () => {
  const doc = new DOMParser().parseFromString(
    '<html><head/><body><link rel="StyleSheet" href="base.css"/><p role="doc-footnote">Note.</p><p>Prose.</p></body></html>',
    'application/xhtml+xml',
  );
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    Object.defineProperties(el, { firstElementChild: { value: el.firstChild }, nextElementSibling: { value: el.nextSibling } });
  }
  Object.defineProperty(doc, 'querySelectorAll', { value: () => [doc.getElementsByTagName('p')[0]] });
  const section = { document: doc, canonical: '/chapter.xhtml', cfiBase: '/6/2' };
  const paths = epubNotePaths({ spine: { spineItems: [section], get: () => undefined }, path: { relative: p => p } });
  // Zotero's worker removes the stylesheet before numbering the paragraphs.
  expect([...paths.notes]).toEqual(['/6/2!/4/2']);
});
