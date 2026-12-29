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
const exact = (text: string, readAs: string): Replacement => ({ mode: 'exact', text, readAs, matchCase: true });

// All three pieces are on page one. Page two identifies the destination
// of a generic link as a Note after the initial Prefetch.
async function reading(id: string, initial: Replacement[] = [], pending = false) {
  const clock = new VirtualClock(), audio = new FakeAudio(clock);
  const original = [opening, middle, last].join(' ');
  const segments = [opening, middle, last].map(text => {
    const offset = original.indexOf(text);
    return { text, openReaderOriginal: original, openReaderOffset: offset,
      sourcePosition: { pageIndex: 0, rects: [[offset, 0, offset + text.length, 2]] } };
  });
  const rect = (at: number) => [at, 0, at + 1, 2];
  const marker = rect(original.indexOf('1'));
  const pdf = {
    numPages: 2, getMetadata: async () => ({ hasStructTree: true }),
    getDestination: async () => [1, { name: 'XYZ' }, 0, 1, null],
    getPage: async (page: number) => {
      if (page === 2) await new Promise<void>(resolve => clock.setTimeout(resolve, 250));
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
    if (pending && text === middle) await new Promise<void>(resolve => clock.setTimeout(resolve, 500));
    return { audio: new Blob([text]), noStore: true };
  };
  const remote = createRemoteInterface({
    listCatalog: async () => [], cacheVersion: () => 'v1', replacements: text => findReplacements(text, rows),
    getProvider: () => ({ id: 'compatible', capabilities: { wordTimestamps: false }, listVoices: async () => [], synthesize }),
    native: () => ({
      getAudio: segment => synthesize(segment === 'sample' ? segment : segment.text),
      getVoices: async () => ({}), getCreditsRemaining: async () => ({}), resetCredits: async () => ({}),
    }),
  });
  audio.decode = async data => ({ name: await (data as Blob).text(), duration: 4 });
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
  const refresh = createReplacementRefresh({
    session: () => session,
    speechText: (_, segment) => {
      const { spans } = findReplacements(segment.openReaderOriginal ?? segment.text, rows);
      return prepareEditedSpeech(snapshotSpeechSegment(segment), spans, {});
    },
  });
  session.bind({ voice: voice(id), segments, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(100);
  expect(calls.map(c => c.text)).toEqual([opening, middle, last]);
  const edit = async (updated: Replacement[]) => {
    rows = updated;
    return refresh.refresh({});
  };
  const finish = async () => {
    await clock.advance(12_000);
    expect(session.notePages?.revision(1)).toBe(1);
    return audio.started.map(source => source.clip.name);
  };
  return { calls, edit, finish };
}

it.each([
  ['premium', false], ['compatible::A', false], ['premium', true], ['compatible::A', true],
] as const)('keeps unchanged %s Prefetch after a nonmatching edit and late PDF evidence (pending %s, #633)', async (id, pending) => {
  const f = await reading(id, [], pending);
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
