import { describe, expect, it, vi } from 'vitest';
import { EngineSession } from '../../src/core/engine/session';
import { FakeAudio, FakeFetch, VirtualClock, voice } from '../core/engine/harness';
import { divideLongSegments } from '../../src/read-aloud/long-segments';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';
import { createPdfFootnotes } from '../../src/read-aloud/pdf-footnotes';
import { readPdfNotePage } from '../../src/read-aloud/pdf-note-page';
import { prepareSegmentSpeech } from '../../src/core/text-cleaning';
import { findReplacements } from '../../src/core/replacements';

function fixture(options: { tagged?: boolean; broken?: boolean; wrapped?: boolean; ligature?: boolean; twoDigitTargetX?: number; letterMarker?: boolean } = {}) {
  const pagesBehindWrappers = new WeakMap<object, object>();
  const rect = (x: number, y: number) => [x, y, x + 4, y + 8];
  const digit = rect(50, 100), body = rect(10, 20);
  const points = [[rect(10, 100), digit], [body, rect(14, 20)], [rect(10, 200)]];
  const texts = ['44', options.ligature ? '4fi' : '4N', 'A'];
  if (options.letterMarker) {
    texts[0] = 'aSay a word.';
    points[0] = [digit, ...Array.from(texts[0].slice(1), (_, i) => rect(56 + 4 * i, 96))];
  }
  if (options.twoDigitTargetX !== undefined) {
    texts[0] = 'A12';
    texts[1] = '12N';
    points[0] = [rect(10, 100), digit, rect(54, 100)];
    points[1] = [body, rect(16, 20), rect(20, 20)];
  }
  const label = options.twoDigitTargetX !== undefined ? '12' : '4';
  const segments = texts.map((text, index) => ({ text, sourcePosition: { pageIndex: index, rects: points[index] },
    position: { start: [index, 0, 0], end: [index, 0, text.length] } }));
  const collection = { segments, getWordTextSpans: (seg: typeof segments[0], at: number) => [segments.indexOf(seg), at] };
  const mapper = { textNodeSpansToSourcePosition: ([i, at]: number[]) => ({ pageIndex: i, rects: [points[i][options.ligature && i === 1 ? Math.min(at, 1) : at]] }) };
  const load = vi.fn(async (num: number) => {
    const p = num - 1;
    const page = {
      getAnnotations: async () => p === 0 ? [{ subtype: 'Link', dest: 'Hfootnote.1', rect: options.twoDigitTargetX !== undefined ? [50, 100, 58, 108] : digit }] : [],
      getStructTree: async () => p === 1 && options.tagged ? { role: 'Note', children: [{ type: 'content', id: 'note' }] } : null,
      getTextContent: async () => ({ items: [
        { type: 'beginMarkedContentProps', id: 'note' },
        { chars: (options.ligature && p === 1 ? ['4', 'fi'] : Array.from(texts[p])).map((c, i) => ({ c, rect: points[p][i] })) },
        { type: 'endMarkedContent' },
      ] }),
    };
    if (!options.wrapped) return page;
    const wrapper = {};
    pagesBehindWrappers.set(wrapper, page);
    return wrapper;
  });
  const content = texts.map((t, i) => ({ type: 'paragraph', flowClass: i === 1 ? 'auxiliary' : 'body',
    anchor: { pageRects: [[i, 10, 20, 18, 28]] }, content: [{ text: i === 1 ? label : t[0], style: { sup: true } }, { text: t.slice(i === 1 ? label.length : 1) }] }));
  const doc = { numPages: 3, getPage: load, getMetadata: async () => ({ hasStructTree: !!options.tagged }),
    getDestination: async () => options.broken ? null : [1, { name: 'XYZ' }, options.twoDigitTargetX ?? 11, 28, null] };
  const changed = vi.fn();
  const tasks: Array<() => void> = [];
  const create = (markers: boolean, notes: boolean) => createPdfFootnotes({ pdf: doc, collection, mapper, content,
    choices: { markers, notes }, clone: v => v,
    waive: <T>(value: T): T => (pagesBehindWrappers.get(value as object) as T | undefined) ?? value, changed, alive: () => true, schedule: fn => tasks.push(fn), error: e => { throw e; } });
  return { segments, content, create, load, changed, tasks };
}

describe('PDF footnote evidence', () => {
  it.each([[false, false], [true, false], [false, true], [true, true]])('applies markers %s and notes %s independently', async (markers, notes) => {
    const f = fixture({ broken: true, tagged: true });
    const checks = f.create(markers, notes);
    await checks.prepare(0);
    expect(f.segments[0]).toMatchObject(markers ? { openReaderFootnotes: { markers: [1] } } : { text: '44' });
    if (!markers) expect(f.segments[0]).not.toHaveProperty('openReaderFootnotes.markers.0');
    await checks.prepare(1);
    expect(checks.omitted(1)).toBe(notes);
  });

  it('omits both letters of one tagged ligature glyph', async () => {
    const f = fixture({ tagged: true, ligature: true });
    const checks = f.create(false, true);
    await checks.prepare(1);
    expect(checks.omitted(1)).toBe(true);
  });

  it('reads an unconfirmed body until another page supplies a matching footnote destination', async () => {
    const f = fixture();
    const checks = f.create(true, true);
    await checks.prepare(1);
    expect(f.load.mock.calls.map(call => call[0])).toEqual([2]);
    expect(checks.omitted(1)).toBe(false);
    await checks.prepare(0);
    expect(checks.omitted(1)).toBe(true);
    expect(f.changed).toHaveBeenCalled();
  });

  it.each([[10, true], [16, true], [26, false]] as const)('checks the printed label at x=%d', async (x, omitted) => {
    const f = fixture({ twoDigitTargetX: x });
    const checks = f.create(true, true);
    await checks.prepare(0);
    await checks.prepare(1);
    expect(f.segments[0]).toMatchObject({ openReaderFootnotes: { markers: [1, 2] } });
    expect(checks.omitted(1)).toBe(omitted);
  });

  it('keeps untagged small print when the link has no destination', async () => {
    const f = fixture({ broken: true });
    const checks = f.create(true, true);
    await checks.prepare(0);
    await checks.prepare(1);
    expect(checks.omitted(1)).toBe(false);
  });

  it.each([
    { part: 'previous', targetFirst: false, tagged: false, notes: true, omit: false },
    { part: 'previous', targetFirst: true, tagged: false, notes: true, omit: false },
    { part: 'next', targetFirst: true, tagged: false, notes: true, omit: false },
    { part: 'standalone', targetFirst: false, tagged: false, notes: true, omit: true },
    { part: 'previous', targetFirst: true, tagged: true, notes: true, omit: true },
    { part: 'standalone', targetFirst: true, tagged: false, notes: false, omit: false },
  ])('checks a $part part with target first $targetFirst, tagged $tagged, notes $notes (#422)', async test => {
    const f = fixture({ tagged: test.tagged });
    if (test.part !== 'standalone') {
      const from = test.part === 'previous' ? 0 : 1;
      Object.assign(f.content[from], { nextPart: [from + 1] });
      Object.assign(f.content[from + 1], { previousPart: [from] });
    }
    const checks = f.create(true, test.notes);
    for (const index of test.targetFirst ? [1, 0] : [0, 1]) await checks.prepare(index);
    expect(checks.inspect()).toMatchObject({ checked: 2, failed: 0 });
    expect(checks.omitted(1)).toBe(test.omit);
    expect(prepareSegmentSpeech(f.segments[0], [], {}).text).toBe('4');
    expect(prepareSegmentSpeech(f.segments[1], [], {}).text).toBe(test.omit ? '' : '4N');

    const clock = new VirtualClock(), audio = new FakeAudio(clock), provider = new FakeFetch();
    const session = new EngineSession({ clock, audio, fetch: provider.fetch, emit() {},
      pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }) });
    session.notePages = checks;
    session.bind({ voice: voice(), segments: f.segments, backwardStopIndex: 1, forwardStopIndex: null });
    session.setPaused(false);
    await clock.advance(0);
    expect(session.currentSegment).toBe(f.segments[test.omit ? 2 : 1]);
    expect(provider.texts()[0]).toBe(test.omit ? 'A' : '4N');
  });
});

it('checks both pages of a cross-page start and gives a distant Jump priority over scheduled work', async () => {
  const f = fixture({ tagged: true });
  Object.assign(f.segments[0].sourcePosition, { nextPageRects: [[10, 20, 14, 28]] });
  const checks = f.create(true, true);
  await checks.prepare(0);
  expect(f.load.mock.calls.map(call => call[0])).toEqual([1, 2]);
  await checks.prepare(2);
  expect(f.load.mock.calls.map(call => call[0])).toEqual([1, 2, 3]);
  await checks.prepare(0);
  expect(f.load).toHaveBeenCalledTimes(3);
  checks.dispose();
  for (const fn of f.tasks) fn();
  expect(f.load).toHaveBeenCalledTimes(3);
});


it('recovers the viewer page methods when getPage resolves across the reader boundary', async () => {
  const f = fixture({ wrapped: true, tagged: true });
  const checks = f.create(true, true);
  await checks.prepare(1);
  expect(checks.omitted(1)).toBe(true);
  expect(checks.inspect()).toMatchObject({ checked: 1, failed: 0 });
});

it('accepts an isolated letter only under a named PDF footnote link (#376)', async () => {
  const rect = [10, 10, 14, 18];
  const links = async (label: string, dest: string) => {
    const page = {
      getAnnotations: async () => [{ subtype: 'Link', rect, dest }],
      getTextContent: async () => ({ items: [{ chars: [{ c: label, rect }] }] }),
    };
    const pdf = { getPage: async () => page, getDestination: async () => null };
    return (await readPdfNotePage(pdf, 0, Promise.resolve(false), {}, v => v)).links;
  };
  expect(await links('a', 'Hfootnote.missing')).toMatchObject([{ label: 'a', namedFootnote: true }]);
  expect(await links('a', 'section')).toEqual([]);
  expect(await links('See', 'Hfootnote.missing')).toEqual([]);

  const f = fixture({ letterMarker: true, broken: true });
  const checks = f.create(true, false);
  await checks.prepare(0);
  expect(prepareSegmentSpeech(f.segments[0], [], {}).text).toBe('Say a word.');
});

it.each([0, 1])('excludes a tagged note from a spanning Replacement when starting in piece %i (#378, #416)', async start => {
  const original = 'lastword Note body after.';
  const rect = (at: number) => [at, 0, at + 1, 1];
  const segments = ['lastword', 'Note body after.', 'lastword', 'Note body after.'].map((text, index) => ({
    text, openReaderOriginal: original, openReaderOffset: index % 2 ? 9 : 0,
    sourcePosition: { pageIndex: index, rects: [[0, 0, 20, 1]] },
  }));
  const pdf = {
    numPages: 4, getMetadata: async () => ({ hasStructTree: true }),
    getPage: async (number: number) => ({
      getAnnotations: async () => [],
      getStructTree: async () => number === 2 ? { role: 'Note', children: [{ type: 'content', id: 'tag' }] } : null,
      getTextContent: async () => ({ items: [{ type: 'beginMarkedContentProps', id: 'tag' },
        { chars: Array.from('Note body', (c, at) => ({ c, rect: rect(at) })) }] }),
    }),
  };
  const checks = createPdfFootnotes({ pdf, content: [], choices: { markers: false, notes: true },
    collection: { segments, getWordTextSpans: (s, at) => [segments.indexOf(s), at] },
    mapper: { textNodeSpansToSourcePosition: ([pageIndex, at]) => ({ pageIndex, rects: [rect(at)] }) },
    clone: v => v, waive: v => v, changed() {}, alive: () => true, schedule() {}, error: e => { throw e; } });
  const rows = [{ mode: 'regex' as const, matchCase: true, text: 'lastword Note body', readAs: '$&' }];
  const speech = () => segments.map(s => prepareSegmentSpeech(s, findReplacements(original, rows).spans, {}).text);
  await checks.prepare(start);
  expect(checks.inspect().checked).toBe(2);
  expect(checks.prepare(1 - start)).toBeUndefined();
  expect(speech()).toEqual(['lastword', 'after.', 'lastword Note body', ' after.']);
  expect(checks.revision(0)).toBeGreaterThan(0);
  expect(checks.revision(2)).toBe(0);
  expect(checks.omitted(0)).toBe(false);
});

// The native sentence continues onto page 2 exactly at a subdivision boundary.
function dividedSentence(prefix: string) {
  const first = 'alpha '.repeat(40);
  const chain = { text: first + prefix + ' ' + 'beta '.repeat(49) + 'end.' };
  const rect = (at: number) => [at, 0, at + 1, 1];
  const position = (start: number, end: number) => ({
    pageIndex: start < first.length ? 0 : 1,
    rects: start < first.length ? [[start, 0, Math.min(first.length, end), 1]] : [[start - first.length, 0, end - first.length, 1]],
    nextPageRects: start < first.length && end > first.length ? [[0, 0, end - first.length, 1]] : [],
  });
  const segments: Array<{ text: string; granularity: string; anchor: null; sourcePosition: ReturnType<typeof position> }> = [];
  const sources = new WeakMap<object, { chain: typeof chain; rawStart: number; rawEnd: number }>();
  const collection = {
    segments, _sources: sources,
    addSegment(input: typeof chain, rawStart: number, rawEnd: number, granularity: string) {
      const text = input.text.slice(rawStart, rawEnd).trim();
      const segment = { text, granularity, anchor: null, sourcePosition: position(rawStart, rawEnd) };
      segments.push(segment);
      sources.set(segment, { chain: input, rawStart, rawEnd });
      return true;
    },
    getSegmentTextSpans(segment: object) {
      const { rawStart, rawEnd } = sources.get(segment)!;
      return position(rawStart, rawEnd);
    },
    getWordTextSpans(segment: object, at: number) {
      const { rawStart } = sources.get(segment)!;
      return position(rawStart + at, rawStart + at + 1);
    },
  };
  collection.addSegment(chain, 0, chain.text.length, 'sentence');
  divideLongSegments(collection, segments, { textNodeSpansToSourcePosition: spans => spans });
  expect(segments).toHaveLength(3);
  return { collection, rect };
}

it.each([
  ['compatible::alloy', 'plain'], ['compatible::alloy', 'marker'], ['compatible::alloy', 'note'],
  ['premium', 'plain'], ['premium', 'marker'], ['premium', 'note'],
])('submits each piece of a cross-page sentence once with %s and %s evidence (#416)', async (id, kind) => {
  const prefix = kind === 'note' ? 'Note body' : 'claim1';
  const { collection, rect } = dividedSentence(prefix);
  const { segments } = collection;
  const clock = new VirtualClock(), audio = new FakeAudio(clock);
  const pages: number[] = [];
  const pdf = {
    numPages: 3, getMetadata: async () => ({ hasStructTree: kind === 'note' }),
    getDestination: async () => null,
    getPage: async (number: number) => {
      pages.push(number);
      if (number === 2) await new Promise<void>(resolve => clock.setTimeout(resolve, 5));
      return {
        getAnnotations: async () => number === 2 && kind === 'marker'
          ? [{ subtype: 'Link', dest: 'Hfootnote.missing', rect: rect(5) }] : [],
        getStructTree: async () => number === 2 ? { role: 'Note', children: [{ type: 'content', id: 'tag' }] } : null,
        getTextContent: async () => ({ items: [{ type: 'beginMarkedContentProps', id: 'tag' },
          { chars: Array.from(prefix, (c, i) => ({ c, rect: rect(i) })) }] }),
      };
    },
  };
  audio.decode = async data => ({ name: await (data as Blob).text(), duration: 1 });
  const submissions: string[] = [];
  let firstPages: number[] = [];
  async function synthesize(text: string) {
    if (!submissions.length) firstPages = pages.slice();
    submissions.push(text);
    await new Promise<void>(resolve => clock.setTimeout(resolve, 25));
    return { audio: new Blob([text]), noStore: true };
  }
  const remote = createRemoteInterface({
    listCatalog: async () => [], cacheVersion: () => 'v1',
    getProvider: () => ({ id: 'compatible', capabilities: { wordTimestamps: false }, listVoices: async () => [], synthesize }),
    native: () => ({ getAudio: segment => synthesize(segment === 'sample' ? segment : segment.text),
      getCreditsRemaining: vi.fn(), resetCredits: vi.fn(), getVoices: vi.fn() }),
    replacements: text => findReplacements(text, [{ text: 'alpha Note body', readAs: '$&', mode: 'regex', matchCase: true }]),
  });
  const session = new EngineSession({ clock, audio, emit() {},
    fetch: async (segment, v, signal, onRequest, hooks) => {
      const result = await remote.getAudio(segment, v, { signal: signal as AbortSignal, onRequest, ...hooks });
      return result.audio ? { audio: result.audio, speechText: result.speechText } : { error: result.error };
    },
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  session.notePages = createPdfFootnotes({ pdf, collection, content: [], choices: { markers: true, notes: true },
    mapper: { textNodeSpansToSourcePosition: spans => spans }, clone: v => v, waive: v => v,
    alive: () => true, schedule: fn => clock.setTimeout(fn, 0), changed: ids => session.footnotesChanged(ids),
    error: e => { throw e; } });
  session.bind({ voice: voice(id), segments, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(4);
  expect.soft(submissions).toEqual([]);
  await clock.advance(3500);
  const expected = segments.map(s => s.text);
  if (kind === 'marker') expected[1] = expected[1].replace('claim1', 'claim');
  if (kind === 'note') expected[1] = expected[1].slice(prefix.length + 1);
  expect(submissions).toEqual(expected);
  expect(audio.started.map(s => s.clip.name)).toEqual(expected);
  expect(firstPages).toEqual([1, 2]);
  expect(pages).toEqual([1, 2, 3]);
});
