import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { describe, expect, it } from 'vitest';
import { epubNotePaths, inspectEpubSegments, type NotePaths } from '../../src/read-aloud/epub-footnotes';
import { prepareSegmentSpeech, snapshotSpeechSegment } from '../../src/core/text-cleaning';

const base = '/6/2!/4/2';
const paths: NotePaths = { notes: new Set(['/6/4!/4/4']), markers: new Set([base + '/2']) };
function sample(label = '1') {
  const content = [
    { type: 'paragraph', anchor: { selectorMap: base }, content: [
      { text: 'Keep 1   then ', anchor: { selectorMap: '/1' } },
      { text: label, anchor: { selectorMap: '/2/1' }, refs: [[1]] },
      { text: ' here.', anchor: { selectorMap: '/3' } },
    ] },
    { type: 'note', content: [{ type: 'paragraph', content: [{ text: 'First note.' }] }] },
    { type: 'paragraph', anchor: { selectorMap: '/6/4!/4/4' }, content: [{ text: 'ARIA endnote.' }] },
    { type: 'paragraph', content: [{ text: 'Math x² and [1].' }] },
  ];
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


it('uses original coordinates for an omitted selection, jumps and an all-note document', () => {
  const f = sample();
  class Manager {
    active = true;
    segmentGranularity = 'sentence';
    segments: any[] | null = null;
    start: number | null = null;
    setSegments(list: any[], start: number | null) { this.segments = list; this.start = start; }
  }
  class Reader {
    _type = 'epub';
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
  const patch = createSegmentPreparation({ epubChoices: () => ({ markers: false, notes: true }), error: e => { throw e; } });
  patch.attach({ _internalReader: reader });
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
