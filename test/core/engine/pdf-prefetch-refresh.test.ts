import { expect, it } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import type { FetchResult } from '../../../src/core/engine/types';
import { findReplacements, type Replacement } from '../../../src/core/replacements';
import { snapshotSpeechSegment } from '../../../src/core/text-cleaning';
import { createPdfFootnotes } from '../../../src/read-aloud/pdf-footnotes';
import { createRemoteInterface } from '../../../src/read-aloud/remote-interface';
import { createReplacementRefresh, prepareEditedSpeech } from '../../../src/read-aloud/replacement-refresh';
import { FakeAudio, VirtualClock, voice } from './harness';

const opening = 'alpha '.repeat(40).trim();
const middle = 'beta '.repeat(48).trim();
const last = 'claim 1 done.';
const following = 'Next.';
const exact = (text: string, readAs: string): Replacement => ({ mode: 'exact', text, readAs, matchCase: true });
const unrelated: Replacement = { text: 'unrelated', readAs: 'absent', matchCase: true, mode: 'regex' };

// All three pieces are on page one. Page two identifies the destination
// of a generic link as a Note after the initial Prefetch.
async function reading(id: string, initial: Replacement[] = [], { pending, failure, waitAt, preceding = 0 }: {
  pending?: string;
  failure?: 'network' | 'decode';
  waitAt?: string;
  preceding?: number;
} = {}) {
  const clock = new VirtualClock(), audio = new FakeAudio(clock);
  const original = [opening, middle, last].join(' ');
  const segments = [opening, middle, last].map(text => {
    const offset = original.indexOf(text);
    return { text, openReaderOriginal: original, openReaderOffset: offset,
      sourcePosition: { pageIndex: 0, rects: [[offset, 0, offset + text.length, 2]] } };
  });
  const outside = (text: string) => ({ text, openReaderOriginal: text, openReaderOffset: 0,
    sourcePosition: { pageIndex: 0, rects: [[0, 5, 10, 7]] } });
  if (waitAt === following) segments.push(outside(following));
  segments.unshift(...Array.from({ length: preceding }, (_, i) => outside(`Earlier ${i}.`)));
  const start = preceding * 4000;
  const rect = (at: number) => [at, 0, at + 1, 2];
  const marker = rect(original.indexOf('1'));
  const pdf = {
    numPages: 2, getMetadata: async () => ({ hasStructTree: true }),
    getDestination: async () => [1, { name: 'XYZ' }, 0, 1, null],
    getPage: async (page: number) => {
      if (page === 2) await new Promise<void>(resolve => clock.setTimeout(resolve, start + 250));
      return {
        getAnnotations: async () => page === 1 ? [{ subtype: 'Link', rect: marker, dest: 'ref' }] : [],
        getStructTree: async () => page === 2 ? { role: 'Note', children: [{ type: 'content', id: 'n' }] } : null,
        getTextContent: async () => ({ items: page === 1 ? [{ chars: [{ c: '1', rect: marker }] }] : [
          { type: 'beginMarkedContentProps', id: 'n' }, { chars: [{ c: '1', rect: rect(0) }] }, { type: 'endMarkedContent' },
        ] }),
      };
    },
  };
  let rows = initial;
  const calls: { text: string; at: number }[] = [];
  const synthesize = async (text: string) => {
    calls.push({ text, at: clock.now() });
    if (text === pending) await new Promise<void>(resolve => clock.setTimeout(resolve, 500));
    if (failure === 'network' && text === last) throw new Error('offline');
    const timestamps = id === 'premium' && text === last ? [
      { start: 0, end: 1, charStart: 0, charEnd: 5 },
      { start: 1, end: 2, charStart: 6, charEnd: 7 },
      { start: 2, end: 4, charStart: 8, charEnd: 12 },
    ] : undefined;
    return { audio: new Blob([text]), noStore: true, timestamps };
  };
  const remote = createRemoteInterface({
    listCatalog: async () => [], cacheVersion: () => 'v1', replacements: text => findReplacements(text, rows),
    getProvider: () => ({ id: 'compatible', capabilities: { wordTimestamps: false }, listVoices: async () => [], synthesize }),
    native: () => ({
      getAudio: segment => synthesize(segment === 'sample' ? segment : segment.text),
      getVoices: async () => ({}), getCreditsRemaining: async () => ({}), resetCredits: async () => ({}),
    }),
  });
  audio.decode = async data => {
    const name = await (data as Blob).text();
    if (failure === 'decode' && name === last) throw new Error('EncodingError');
    return { name, duration: 4 };
  };
  const session = new EngineSession({
    clock, audio, emit() {}, prefetch: () => ({ sentences: 3, requests: 3 }),
    fetch: (segment, v, signal, onRequest, hooks) => remote.getAudio(segment, v, {
      ...hooks, signal: signal as AbortSignal, onRequest, withDiscard: true,
    }) as Promise<FetchResult>,
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  session.notePages = createPdfFootnotes({
    pdf, choices: { markers: true, notes: false }, content: [],
    collection: { segments, getWordTextSpans: (segment, at) => ({ pageIndex: 0, rects: [rect(segment.openReaderOffset + at)] }) },
    mapper: { textNodeSpansToSourcePosition: spans => spans }, clone: v => v, waive: v => v, alive: () => true,
    schedule: fn => clock.setTimeout(fn, 0), changed: indices => session.footnotesChanged(indices), error: e => { throw e; },
  });
  const checks: string[] = [];
  const refresh = createReplacementRefresh({
    session: () => session,
    speechText: async (_, segment) => {
      const input = snapshotSpeechSegment(segment);
      checks.push(input.text);
      const { spans } = findReplacements(input.openReaderOriginal ?? input.text, rows);
      // The worker has its input but has yet to return the matches.
      if (input.text === waitAt) await new Promise<void>(resolve => clock.setTimeout(resolve, 10));
      return prepareEditedSpeech(input, spans, {});
    },
  });
  session.bind({ voice: voice(id), segments, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(start + 100);
  expect(calls.map(c => c.text)).toEqual(segments.map(s => s.text));
  const edit = async (updated: Replacement[]) => {
    rows = updated;
    return refresh.refresh({});
  };
  const finish = async () => {
    await clock.advance(12_000);
    expect(session.notePages?.revision(preceding + 1)).toBe(1);
    return audio.started.map(source => source.clip.name);
  };
  return { calls, checks, edit, finish, session, audio, clock, recover: () => { failure = undefined; } };
}

it.each([
  ['premium', false], ['compatible::A', false], ['premium', true], ['compatible::A', true],
] as const)('keeps unchanged %s Prefetch after a nonmatching edit and late PDF evidence (pending %s, #633)', async (id, pending) => {
  const f = await reading(id, [], { pending: pending ? middle : undefined });
  expect(await f.edit([exact('unrelated', 'absent')])).toBe('none');
  expect(await f.finish()).toEqual([opening, middle, 'claim done.']);
  expect(f.calls.map(c => c.text)).toEqual([opening, middle, last, 'claim done.']);
});

it.each([true, false])('uses the latest rule when the initial speech is identical (protect marker %s, #633)', async protect => {
  const rule = exact('1', '1');
  const f = await reading('compatible::A', protect ? [] : [rule]);
  expect(await f.edit(protect ? [rule] : [])).toBe('none');
  expect(await f.finish()).toEqual([opening, middle, protect ? last : 'claim done.']);
  expect(f.calls.map(c => c.text)).toEqual([opening, middle, last, ...(protect ? [] : ['claim done.'])]);
});

it('rechecks audio restored by undo before the PDF link arrives (#633)', async () => {
  const f = await reading('premium');
  await f.edit([exact('beta', 'other')]);
  await f.edit([]);
  expect(await f.finish()).toEqual([opening, middle, 'claim done.']);
  expect(f.calls.filter(c => c.text === middle)).toHaveLength(1);
});

it.each([
  ['premium', 'network'], ['compatible::A', 'network'], ['premium', 'decode'], ['compatible::A', 'decode'],
] as const)('waits for playback to retry the same failed %s Prefetch after PDF evidence (%s, #644)', async (id, failure) => {
  const f = await reading(id, [exact('1', '1')], { failure });
  const attempts = () => f.calls.filter(c => c.text === last).map(c => c.at);
  expect(await f.finish()).toEqual([opening, middle]);
  expect(attempts()).toEqual([0, 8000]);
  expect(f.session.error).toBeTruthy();
  f.recover();
  f.session.retry();
  await f.clock.advance(50);
  expect(attempts()).toEqual([0, 8000, 12_100]);
  expect(f.audio.current?.clip.name).toBe(last);
  expect(f.session.error).toBeNull();
});

it.each([true, false])('compares failed Prefetch with the current marker protection (protect %s, #644)', async protect => {
  const rule = exact('1', '1');
  const f = await reading('premium', protect ? [] : [rule], { failure: 'network' });
  expect(await f.edit(protect ? [rule] : [])).toBe('none');
  f.recover();
  const expected = protect ? last : 'claim done.';
  expect(await f.finish()).toEqual([opening, middle, expected]);
  expect(f.calls.slice(3)).toEqual([{ text: expected, at: protect ? 8000 : 4000 }]);
});

it('carries failed Prefetch through a text Handoff before a PDF link arrives (#644)', async () => {
  const rule = exact('1', '1');
  const f = await reading('compatible::A', [rule], { failure: 'decode' });
  expect(await f.edit([rule, exact('alpha', 'first')])).toBe('handoff');
  f.recover();
  expect(await f.finish()).toEqual([opening, middle, last]);
  expect(f.calls.filter(c => c.text === last).map(c => c.at)).toEqual([0, 8000]);
});

it.each(['premium', 'compatible::A'])('uses the latest PDF evidence when removing marker protection on %s (#658)', async id => {
  for (const timing of ['before', 'during', 'later', 'after']) {
    const waitAt = timing === 'during' ? last : timing === 'later' ? following : undefined;
    const f = await reading(id, [exact('1', '1')], { waitAt });
    // At 250 ms the link confirms the marker. The edit starts at 245 or 255 ms.
    await f.clock.advance(timing === 'before' ? 155 : 145);
    const edited = f.edit([unrelated]);
    await f.clock.advance(10);
    await edited;
    expect.soft((await f.finish())[2], timing).toBe('claim done.');
    expect.soft(f.calls.filter(c => c.text.startsWith('claim')), timing).toEqual([
      { text: last, at: 0 }, { text: 'claim done.', at: timing === 'after' ? 4000 : 255 },
    ]);
    expect(f.checks.filter(text => text === last)).toHaveLength(1);
  }
});

it.each([
  ['premium', false], ['compatible::A', false], ['premium', true], ['compatible::A', true],
] as const)('reuses identical %s speech when an edit protects a newly confirmed marker (pending %s, #660)', async (id, pending) => {
  for (const timing of ['before', 'earlier', 'during', 'later', 'after']) {
    const waitAt = { earlier: opening, during: last, later: following }[timing];
    const f = await reading(id, [], { waitAt, pending: pending ? last : undefined });
    await f.clock.advance(timing === 'before' ? 155 : 145);
    const edited = f.edit([exact('1', '1'), unrelated]);
    await f.clock.advance(10);
    await edited;
    expect.soft((await f.finish())[2], timing).toBe(last);
    expect.soft(f.calls.filter(c => c.text.startsWith('claim')), timing).toEqual([{ text: last, at: 0 }]);
  }
});

it.each([true, false])('keeps obsolete PDF speech out of playback when the worker changes it (replace %s, #660)', async replace => {
  const f = await reading('premium', [], { waitAt: last });
  await f.clock.advance(145);
  const edited = f.edit(replace ? [exact('1', 'one'), unrelated] : [unrelated]);
  await f.clock.advance(10);
  await edited;
  const expected = replace ? 'claim one done.' : 'claim done.';
  expect(await f.finish()).toEqual([opening, middle, expected]);
  expect(f.calls.map(c => c.text)).toEqual([opening, middle, last, expected]);
});

it('reuses and remaps a displaced PDF clip at the 32-clip limit (#660)', async () => {
  const f = await reading('premium', [], { preceding: 29, waitAt: last });
  expect(f.session.store?.clips.size).toBe(32);
  await f.clock.advance(145);
  const edited = f.edit([exact('claim 1', 'claim 1'), unrelated]);
  await f.clock.advance(10);
  await edited;
  await f.clock.advance(8000);
  expect(f.audio.current?.clip.name).toBe(last);
  expect(f.session.timings).toMatchObject([
    { charStart: 0, charEnd: 7 }, { charStart: 0, charEnd: 7 }, { charStart: 8, charEnd: 12 },
  ]);
  expect(f.calls.filter(c => c.text === last)).toHaveLength(1);
  expect(f.session.store?.clips.size).toBe(32);
});

it('waits for playback after a recovered pending request fails to decode (#660, #644)', async () => {
  const f = await reading('compatible::A', [], { waitAt: last, pending: last, failure: 'decode' });
  await f.clock.advance(145);
  const edited = f.edit([exact('1', '1'), unrelated]);
  await f.clock.advance(500);
  await edited;
  f.recover();
  expect(await f.finish()).toEqual([opening, middle, last]);
  expect(f.calls.filter(c => c.text === last).map(c => c.at)).toEqual([0, 8000]);
});
