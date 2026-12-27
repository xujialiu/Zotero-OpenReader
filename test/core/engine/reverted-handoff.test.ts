import { expect, it } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import type { FetchResult } from '../../../src/core/engine/types';
import { createMemoryCache } from '../../../src/core/memory-cache';
import { createProvider } from '../../../src/core/providers/factory';
import { findReplacements, type Replacement } from '../../../src/core/replacements';
import { audioIdentity, DEFAULTS } from '../../../src/core/settings';
import { prepareSegmentSpeech } from '../../../src/core/text-cleaning';
import { createRemoteInterface } from '../../../src/read-aloud/remote-interface';
import { createReplacementRefresh } from '../../../src/read-aloud/replacement-refresh';
import { EventLog, FakeAudio, type FakeClip, segments, VirtualClock, voice } from './harness';

async function setup({ cacheAudio = false, slowClip = '', failedNext = false, timedOpening = false } = {}) {
  const clock = new VirtualClock();
  const audio = new FakeAudio(clock);
  const log = new EventLog();
  const posts: [string, number][] = [];
  const fetch: typeof globalThis.fetch = async (_, init) => {
    if (init?.method !== 'POST') throw new Error('Unexpected discovery request');
    const { input } = JSON.parse(String(init.body));
    posts.push([input, clock.now()]);
    return new Response(input === 'Final IL.' ? 'corrupt' : input, { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  audio.decode = async data => {
    const name = await (data as Blob).text();
    if (name === 'corrupt') throw new Error('EncodingError');
    if (name === slowClip) await new Promise<void>(resolve => clock.setTimeout(resolve, 1000));
    return { name, duration: 4 };
  };
  const settings = structuredClone(DEFAULTS);
  Object.assign(settings.compatible, { enabled: true, model: 'fixture-tts', voices: 'Eve', baseURL: 'https://fixture.invalid' });
  const getProvider = () => createProvider('compatible', settings, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' });
  const selected = voice('compatible::' + (await getProvider().listVoices())[0].id);
  const cache = cacheAudio ? createMemoryCache({ maxBytes: 1024 }) : undefined;
  let rules: Replacement[] = [];
  const replacements = (text: string) => findReplacements(text, rules);
  const remote = createRemoteInterface({
    getProvider, replacements, cache: () => cache, cacheVersion: () => 'v1', listCatalog: async () => [],
    audioIdentity: (provider, id) => audioIdentity(settings, provider, id, fetch),
  });
  const session = new EngineSession<FakeClip>({
    clock, audio, emit: log.emit, prefetch: () => ({ sentences: 10, requests: 3 }),
    fetch: async (seg, v, signal, onRequest, hooks) => {
      const result = await remote.getAudio(seg, v, {
        signal: signal as AbortSignal | undefined, onRequest, ...hooks, withDiscard: true,
      });
      // Supply a shared word boundary after the reversal for the timed control.
      if (seg.text === 'Opening line.') result.timestamps = [
        { start: 0, end: 2.5, charStart: 0, charEnd: 7 },
        { start: 2.6, end: 4, charStart: 8, charEnd: 12 },
      ];
      return result as FetchResult;
    },
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  const reader = {};
  const refresh = createReplacementRefresh({
    session: () => session,
    speechText: (_, seg) => prepareSegmentSpeech(seg, replacements(seg.text).spans, {}),
  });
  const edit = (rows: Record<string, string>) => {
    rules = Object.entries(rows).map(([text, readAs]) => ({ text, readAs, matchCase: true, mode: 'exact' }));
    return refresh.refresh(reader);
  };

  const opening = timedOpening ? 'Opening line.' : 'Opening.';
  const list = failedNext ? segments(opening, 'Final IL.', 'Third.') : segments(opening, 'Middle.', 'Third.', 'Final IL.');
  session.bind({ segments: list, voice: selected, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(1000);
  return { session, clock, audio, log, posts, edit };
}

it.each([
  { cacheAudio: false, revertAt: 2000 },
  { cacheAudio: true, revertAt: 2000 },
  { cacheAudio: false, revertAt: 1060 },
])('reuses the playing sentence when correcting a failed Prefetch at $revertAt ms (cache $cacheAudio, #421)', async ({ cacheAudio, revertAt }) => {
  const { clock, audio, log, posts, edit } = await setup({ cacheAudio });
  const opening = audio.current;
  await edit({ Opening: 'Introduction' });
  await clock.advance(revertAt - 1000);
  const beforeEdit: [string, number][] = [['Opening.', 0], ['Middle.', 0], ['Third.', 0], ['Final IL.', 0]];
  // At 1060 ms the Handoff is still coalescing edits.
  if (revertAt === 2000) beforeEdit.push(['Introduction.', 1120]);
  expect(posts).toEqual(beforeEdit);
  expect(audio.current).toBe(opening);

  // Replace the only rule while the original source is still playing.
  await edit({ IL: 'new' });
  await clock.advance(16000 - revertAt);
  expect(audio.started.map(({ clip, at }) => [clip.name, at])).toEqual([
    ['Opening.', 0], ['Middle.', 4], ['Third.', 8], ['Final new.', 12],
  ]);
  expect(log.of('Complete')).toEqual(['null']);
  expect(log.of('Error')).toEqual([]);
  expect(posts.slice(beforeEdit.length)).toEqual([['Final new.', revertAt]]);
});

it.each([false, true])('keeps another correction when reverting the opening and fixing a failed Prefetch (delayed decode %s, #421)', async delayed => {
  const { clock, audio, posts, edit } = await setup({ slowClip: delayed ? 'Second.' : '' });
  await edit({ Opening: 'Introduction', Middle: 'Second' });
  await clock.advance(1000);
  expect(posts.slice(4)).toEqual([['Introduction.', 1120], ['Second.', 1120]]);
  await edit({ Middle: 'Second', IL: 'new' });
  await clock.advance(14000);
  expect(audio.started.map(({ clip }) => clip.name)).toEqual(['Opening.', 'Second.', 'Third.', 'Final new.']);
  expect(posts.slice(6)).toEqual([['Final new.', 4000]]);
});

it.each([false, true])('prepares a corrected next sentence in time while retaining a later correction (timed %s, #421)', async timedOpening => {
  const { clock, audio, posts, edit } = await setup({ failedNext: true, slowClip: 'Final new.', timedOpening });
  const opening = timedOpening ? 'Opening line.' : 'Opening.';
  const introduction = timedOpening ? 'Introduction line.' : 'Introduction.';
  await edit({ Opening: 'Introduction', Third: 'Last' });
  await clock.advance(1000);
  await edit({ IL: 'new', Third: 'Last' });
  await clock.advance(11000);
  expect(audio.started.map(({ clip, at }) => [clip.name, at])).toEqual([
    [opening, 0], ['Final new.', 4], ['Last.', 8],
  ]);
  expect(posts.map(([text]) => text)).toEqual([opening, 'Final IL.', 'Third.', introduction, 'Last.', 'Final new.']);
});

it('resumes the original clip after a paused reversal and keeps it for a Skip back (#421)', async () => {
  const { session, clock, audio, posts, edit } = await setup();
  await edit({ Opening: 'Introduction' });
  await clock.advance(1000);
  session.setPaused(true);
  await edit({ IL: 'new' });
  await clock.advance(500);
  expect(audio.current).toBeUndefined();
  expect(posts).toHaveLength(5);
  session.setPaused(false);
  await clock.advance(1);
  expect(audio.current).toMatchObject({ clip: { name: 'Opening.' }, offset: 2 });
  await clock.advance(2000);
  expect(audio.current?.clip.name).toBe('Middle.');
  session.skipBack('sentence');
  await clock.advance(601);
  expect(audio.current).toMatchObject({ clip: { name: 'Opening.' }, offset: 0 });
  expect(posts.slice(5)).toEqual([['Final new.', 2500]]);
});
