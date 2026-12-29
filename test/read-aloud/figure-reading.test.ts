import { describe, expect, it } from 'vitest';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { prepareSegmentSpeech, snapshotSpeechSegment } from '../../src/core/text-cleaning';
import { findReplacements, mapTimestampsToDocument, type Replacement } from '../../src/core/replacements';
import { EngineSession } from '../../src/core/engine/session';
import { RemainingTime } from '../../src/core/engine/remaining-time';
import { skipAheadTarget, skipBackTarget } from '../../src/core/engine/skip';
import { gapBefore } from '../../src/core/engine/gap';
import { FakeAudio, FakeFetch, VirtualClock, voice } from '../core/engine/harness';

type Point = { start: number[]; end: number[] };
interface Segment {
  text: string; position: Point; granularity: string; anchor: string | null;
  sourcePosition?: Point; paragraphSourcePosition?: Point;
}

// Simple chapters of alternating block images and paragraphs, in native source order.
function chapters(...bodies: string[]) {
  const spineItems = bodies.map((body, i) => ({
    cfiBase: '/6/' + (2 * (i + 1)),
    document: new DOMParser().parseFromString('<html><head/><body>' + body + '</body></html>', 'application/xhtml+xml'),
  }));
  const blocks = spineItems.flatMap(({ cfiBase, document }) =>
    Array.from(document.getElementsByTagName('body')[0].childNodes)
      .filter((child): child is Element => child.nodeType === 1)
      .map((child, i) => ({
        text: child.getAttribute('alt') ?? child.textContent ?? '',
        path: cfiBase + '!/4/' + (2 * (i + 1)), type: child.localName === 'img' ? 'image' : 'paragraph',
      })));
  return { spineItems, blocks };
}

function prepare(input: 'pdf' | 'epub' | ReturnType<typeof chapters> | { before: string; after: string }, enabled = true, badRange = false, crossPage = false) {
  const format = typeof input === 'string' ? input : 'epub';
  const book = typeof input === 'object' && 'blocks' in input ? input : null;
  const { before, after } = typeof input === 'object' && 'before' in input ? input : { before: 'Before ', after: ' after.' };
  const epub = format === 'epub';
  const labels = book?.blocks.map(b => b.text) ?? (epub ? ['As Figure 2A shows.', 'Photo.', before + 'Panel X' + after, 'Final prose.', 'Last photo.']
    : ['As Figure 2A shows.', 'AB Time', '图 2. 治疗效果', '注：误差线表示标准误', 'Final prose.', 'Last photo.']);
  const markup = '<html><head/><body><p>As Figure 2A shows.</p><img alt="Photo."/>' +
    '<p>' + before + '<span role="figure"><svg><text>Panel X</text></svg></span>' + after + '</p>' +
    '<p>Final prose.</p><img alt="Last photo."/></body></html>';
  const document = new DOMParser().parseFromString(markup, 'application/xhtml+xml');
  const types = epub ? ['paragraph', 'image', 'paragraph', 'paragraph', 'image']
    : ['paragraph', 'image', 'caption', 'paragraph', 'paragraph', 'image'];
  const ys = [740, 510, 491, 471, 400, 250];
  const content = labels.map((text, i) => ({
    type: book?.blocks[i].type ?? types[i], flowClass: 'auxiliary',
    anchor: { selectorMap: book?.blocks[i].path ?? '/6/2!/4/' + (2 * (i + 1)), pageRects: [[0, 50, ys[i], 300, ys[i] + 10]] },
    content: [{ text, anchor: { selectorMap: !book && epub && i === 2 ? before.length + ' /1\n7 /2/2/2/1\n' + after.length + ' /3' : '/1' } }],
  }));
  function chain(i: number) {
    const b = content[i], node = b.content[0], end = node.text.length;
    return { text: node.text, mappings: [{ block: b, node, blockRef: [i], start: 0, end, absStart: 0, absEnd: end }] };
  }
  type Chain = ReturnType<typeof chain>;
  const list: Segment[] = [];
  const sources = new WeakMap<Segment, { chain: Chain; rawStart: number; rawEnd: number }>();
  const collection = {
    segments: list, _sources: sources,
    addSegment(c: Chain, rawStart: number, rawEnd: number, granularity: string) {
      const i = c.mappings[0].blockRef[0];
      const position = { start: [i, rawStart], end: [i, rawEnd] };
      const segment: Segment = { text: c.text.slice(rawStart, rawEnd).trim().replace(/\s+/g, ' '), position, granularity, anchor: null };
      if (!segment.text) return false;
      sources.set(segment, { chain: c, rawStart, rawEnd });
      list.push(segment);
      return true;
    },
    getSegmentTextSpans(s: Segment) {
      return [{ ...sources.get(s)!.chain.mappings[0], position: s.position }];
    },
  };
  labels.forEach((s, i) => { collection.addSegment(chain(i), 0, s.length, 'sentence'); list[i].anchor = 'paragraphStart'; });
  const original = list.slice();
  if (crossPage) original[0].position.end = [4, 0];
  class Manager {
    segments: Segment[] | null = null;
    active = true;
    segmentGranularity = "sentence";
    start: number | null = null;
    end: number | null = null;
    setSegments(items: Segment[], start: number | null, end: number | null) { Object.assign(this, { segments: items, start, end }); }
  }
  class Reader {
    _type = format;
    _readAloudManager = new Manager();
    _primaryView = { book: { spine: { spineItems: book?.spineItems ?? [{ cfiBase: '/6/2', document }] } } };
    _sdt = { structure: { content, catalog: { pages: [{ viewRect: [0, 0, 612, 792] }] } }, mapper: {
      textNodeSpansToSourcePosition: (spans: Array<{ position: Point }>) => spans[0].position,
      sourceToSDTPosition: (pos: Point) => badRange ? { start: [99], end: [99] } : pos,
    } };
    _readAloudSegments = collection;
    _activePrimaryView = { getVisibleBlockIndex: () => 2 };
    _findFirstVisibleSegmentIndex(items: Segment[]) { return items.findIndex(s => s.position.end[0] >= 2); }
    _requestReadAloudSegments() {}
    _materializeSourcePositions(items: Segment[]) { items.forEach(s => { s.sourcePosition = s.position; }); }
    _findReadAloudStartIndex(items: Segment[], position: Point) {
      const [block, offset] = position.start;
      const i = items.findIndex(s => s.position.end[0] > block || (s.position.end[0] === block && s.position.end[1] >= offset));
      return i < 0 ? items.length - 1 : i;
    }
    toggleReadAloudPopup(open: boolean) { this._readAloudManager.active = open; }
  }
  const ir = new Reader(), reader = { _internalReader: ir };
  const patch = createSegmentPreparation({ error(e) { throw e; }, skipPdfFigures: () => enabled, skipEpubFigures: () => enabled });
  patch.attach(reader);
  ir._materializeSourcePositions(list);
  const manager = ir._readAloudManager;
  const locate = (block: number, offset = 1) => ir._findReadAloudStartIndex(list, { start: [block, offset], end: [block, offset] });
  function publish(block: number, endBlock?: number) { manager.setSegments(list, locate(block), endBlock === undefined ? null : locate(endBlock)); }
  return { list, manager, original, locate, publish, visible: () => ir._findFirstVisibleSegmentIndex(list), inspect: () => patch.inspect(reader) };
}

describe('figure boundaries at the reader and Engine entry points', () => {
  function speech(s: Segment, rows: Replacement[] = [], stripBrackets = true) {
    const input = snapshotSpeechSegment(s);
    const { spans } = findReplacements(input.openReaderOriginal ?? input.text, rows);
    return prepareSegmentSpeech(input, spans, { stripBrackets });
  }

  it('keeps original Replacement anchors and excludes matches crossing the omitted Figure', () => {
    const f = prepare('epub');
    f.publish(0);
    const rules: Replacement[] = [{ text: '^after|Before$', readAs: 'incorrect', mode: 'regex', matchCase: true }];
    expect(f.list.slice(1, 3).map(s => speech(s, rules).text)).toEqual(['Before', 'after.']);
    rules[0] = { ...rules[0], text: 'Before Panel X after', readAs: '$&' };
    expect(f.list.slice(1, 3).map(s => speech(s, rules).text)).toEqual(['Before', 'after.']);
  });

  it.each([1, 95])('pairs brackets and maps local speech across a Figure with %i trailing words', count => {
    const f = prepare({ before: '[Before  ', after: '\n  ' + 'after '.repeat(count) + 'end].' });
    f.publish(0);
    const prose = f.list.slice(1, -1);
    if (count > 1) expect(prose.length).toBeGreaterThan(3);
    expect(prose.map(s => speech(s, [], false).text).join(' ')).toBe('[Before ' + 'after '.repeat(count) + 'end].');
    const rules: Replacement[] = [
      { text: '^after', readAs: 'wrong', mode: 'regex', matchCase: true },
      { text: 'end', readAs: 'finish', mode: 'exact', matchCase: true },
    ];
    const prepared = prose.map(s => speech(s, rules));
    expect(prepared.map(p => p.text).join(' ')).toBe('Before ' + 'after '.repeat(count) + 'finish.');
    const last = prepared.at(-1)!;
    const at = last.text.indexOf('finish');
    const stamp = { start: 0, end: 1, charStart: at, charEnd: at + 6 };
    const [mapped] = mapTimestampsToDocument([stamp], last.pieces);
    expect(prose.at(-1)!.text.slice(mapped.charStart, mapped.charEnd)).toBe('end');
    expect(prose.at(-1)!.sourcePosition).toEqual(prose.at(-1)!.position);
  });

  it('starts after a standalone image beside an XHTML comment (#438)', () => {
    const book = chapters('<p>Before.</p><!-- cover --><img alt="Photograph."/><p>After.</p>');
    const f = prepare(book);
    f.publish(1);
    expect(f.list.map(s => s.text)).toEqual(['Before.', 'After.']);
    expect(f.list[f.manager.start!]).toBe(f.original[2]);
    expect(f.list[f.locate(1)]).toBe(f.original[2]);
    const off = prepare(book, false);
    off.publish(1);
    expect(off.list[off.manager.start!].text).toBe('Photograph.');
  });

  it('starts and jumps past each chapter’s own legend when the IDs repeat (#436)', () => {
    const chapter = (n: number) => '<img alt="Chart." aria-describedby="legend"/>' +
      '<p id="legend">Legend ' + n + '.</p><p>Prose ' + n + '.</p>';
    const f = prepare(chapters(chapter(1), chapter(2)));
    f.publish(0);
    expect(f.list[f.manager.start!]).toBe(f.original[2]);
    expect(f.list[f.locate(4)]).toBe(f.original[5]);
    expect(f.list.map(s => s.text)).toEqual(['Prose 1.', 'Prose 2.']);
  });

  it.each(['pdf', 'epub'] as const)('maps a bounded %s start, a Jump and an omitted tail', format => {
    const f = prepare(format), after = format === 'pdf' ? 'Final prose.' : 'Before';
    f.publish(1);
    expect(f.list[f.manager.start!].text).toBe(after);
    expect(f.list[f.locate(1)].text).toBe(after);
    expect(f.locate(f.original.length - 1)).toBeNull();
    expect(f.manager.active).toBe(false);
    const empty = prepare(format);
    empty.publish(1, format === 'pdf' ? 4 : 2);
    expect(empty.manager.segments).toBeNull();
    expect(empty.manager.active).toBe(false);
    const off = prepare(format, false);
    off.publish(1);
    expect(off.list).toEqual(off.original);
    expect(off.manager.start).toBe(1);
  });

  it('starts and jumps past a PDF figure inside the interval of earlier continuing prose', () => {
    const f = prepare('pdf', true, false, true);
    // The end of this retained sentence is on the next page. Zotero compares
    // only its end to the target and consequently returns it for a chart label.
    expect(f.visible()).toBe(2);
    f.publish(2);
    expect(f.list[f.manager.start!].text).toBe('Final prose.');
    expect(f.list[f.locate(3)].text).toBe('Final prose.');
    expect(f.list[f.locate(0)]).toBe(f.original[0]);
    expect(f.list[f.locate(4, 0)]).toBe(f.original[0]);
  });

  it('keeps both native positions around an exact omission, with a continuous time estimate', () => {
    const f = prepare('epub');
    f.publish(0);
    expect(f.list.map(s => s.text)).toEqual(['As Figure 2A shows.', 'Before', 'after.', 'Final prose.']);
    expect(f.list[f.locate(2, 10)]).toBe(f.list[2]);
    const pauses = { sentence: { enabled: true, ms: 1000 }, paragraph: { enabled: true, ms: 2000 } };
    expect(skipAheadTarget(f.list, 1, 'sentence')).toBe(3);
    expect(skipBackTarget(f.list, 3, 'sentence')).toBe(1);
    expect(skipBackTarget(f.list, 2, 'sentence')).toBe(1);
    expect(gapBefore(f.list[2], 1, pauses)).toBe(0);
    const time = new RemainingTime(f.list);
    f.list.forEach((s, i) => { expect(s.sourcePosition).toEqual(s.position); time.record(i, 1); });
    expect(time.seconds(0, 4, 1, pauses)).toBe(8);
    expect(f.inspect()?.figures).toEqual({ skipped: 2, mixed: 1 });
  });

  it('retains the whole mixed sentence if its mapper cannot reproduce the source boundaries', () => {
    const f = prepare('epub', true, true);
    f.publish(0);
    expect(f.list).toContain(f.original[2]);
    expect(f.inspect()?.figures).toEqual({ skipped: 2, mixed: 0 });
  });

  it.each(['pdf', 'epub'] as const)('requests only retained %s text during Prefetch and Handoff', async format => {
    const f = prepare(format);
    f.publish(0);
    const clock = new VirtualClock(), provider = new FakeFetch(), audio = new FakeAudio(clock);
    const session = new EngineSession({ clock, audio, fetch: provider.fetch, emit() {},
      pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }) });
    const segments = f.manager.segments!;
    const first = voice('fixture::first'), next = voice('fixture::next');
    session.bind({ voice: first, segments, backwardStopIndex: 0, forwardStopIndex: null });
    session.setPaused(false);
    await clock.advance(100);
    session.prepareHandoff({ target: next, notice() {},
      report: { pending: next.id, stage: 'preparing', prepared: [], last: null, wordDecision: null, audioReady: [] },
      commit() {
        session.bind({ voice: next, segments, backwardStopIndex: session.position, forwardStopIndex: null });
        session.setPaused(false);
      },
    });
    await clock.advance(10_000);
    const kept = format === 'pdf' ? ['As Figure 2A shows.', 'Final prose.']
      : ['As Figure 2A shows.', 'Before', 'after.', 'Final prose.'];
    expect(new Set(provider.texts())).toEqual(new Set(kept));
    expect(provider.of(next.id)).toContain('Final prose.');
  });
});
