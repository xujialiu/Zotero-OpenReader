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

interface Options {
  cacheAudio?: boolean;
  slowClips?: string[];
  replyMs?: number;
  decodeMs?: number;
  gapMs?: number;
  timedOpening?: boolean;
  following?: string[];
  reply?(text: string, attempt: number, clock: VirtualClock): Promise<string | Response>;
  native?: boolean;
}

async function setup({
  cacheAudio = false, slowClips = [], replyMs = 0, decodeMs = 1000, gapMs = 0, timedOpening = false,
  following = ['Middle.', 'Third.', 'Final IL.'], reply, native = false,
}: Options = {}) {
  const clock = new VirtualClock();
  const audio = new FakeAudio(clock);
  const log = new EventLog();
  const posts: [string, number][] = [];
  const fetch: typeof globalThis.fetch = async (_, init) => {
    if (init?.method !== 'POST') throw new Error('Unexpected discovery request');
    const { input } = JSON.parse(String(init.body));
    posts.push([input, clock.now()]);
    if (replyMs && slowClips.includes(input)) await new Promise<void>(resolve => clock.setTimeout(resolve, replyMs));
    const body = reply ? await reply(input, posts.filter(([text]) => text === input).length, clock) : input;
    if (body instanceof Response) return body;
    return new Response(body === 'Final IL.' ? 'corrupt' : body, { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  audio.decode = async data => {
    const name = await (data as Blob).text();
    if (name === 'corrupt') throw new Error('EncodingError');
    if (decodeMs && slowClips.includes(name)) await new Promise<void>(resolve => clock.setTimeout(resolve, decodeMs));
    return { name, duration: 4 };
  };
  const settings = structuredClone(DEFAULTS);
  Object.assign(settings.compatible, { enabled: true, model: 'fixture-tts', voices: 'Eve', baseURL: 'https://fixture.invalid' });
  const getProvider = () => createProvider('compatible', settings, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' });
  const selected = voice(native ? 'premium' : 'compatible::' + (await getProvider().listVoices())[0].id);
  const cache = cacheAudio ? createMemoryCache({ maxBytes: 1024 }) : undefined;
  let rules: Replacement[] = [];
  const preparing = new Map<string, Promise<void>>();
  const replacements = (text: string) => findReplacements(text, rules);
  const remote = createRemoteInterface({
    getProvider, cache: () => cache, cacheVersion: () => 'v1', listCatalog: async () => [],
    replacements: text => preparing.get(text)?.then(() => replacements(text)) ?? replacements(text),
    native: () => native ? {
      async getAudio(segment, speaker) {
        if (segment === 'sample') throw new Error('Unexpected sample');
        posts.push([speaker.id + ':' + segment.text, clock.now()]);
        return { audio: new Blob([segment.text]) };
      },
      async getVoices() {}, async getCreditsRemaining() {}, async resetCredits() {},
    } : null,
    audioIdentity: (provider, id) => audioIdentity(settings, provider, id, fetch),
  });
  const session = new EngineSession<FakeClip>({
    clock, audio, emit: log.emit, prefetch: () => ({ sentences: 10, requests: 3 }),
    fetch: async (seg, v, signal, onRequest, hooks) => {
      const result = await remote.getAudio(seg, v, {
        signal: signal as AbortSignal | undefined, onRequest, ...hooks, withDiscard: true,
      });
      // Supply a shared word boundary after the reversal for the timed control.
      if (seg.text === 'Opening line.') {
        const times = [
          { start: 0, end: 2.5, charStart: 0, charEnd: 7 },
          { start: 2.6, end: 4, charStart: 8, charEnd: 12 },
        ];
        // The Provider reports offsets in the spoken text. The Engine
        // receives the corresponding word ranges in the document.
        const end = (result.speechText ?? seg.text).indexOf(' ');
        hooks?.onTimings([
          { ...times[0], charEnd: end },
          { ...times[1], charStart: end + 1, charEnd: end + 5 },
        ]);
        result.timestamps = times;
      }
      return result as FetchResult;
    },
    pauses: () => ({ sentence: { enabled: true, ms: gapMs }, paragraph: { enabled: false, ms: 0 } }),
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
  const list = segments(opening, ...following);
  session.bind({ segments: list, voice: selected, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(1000);
  return { session, clock, audio, log, posts, edit, preparing };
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
  const { clock, audio, posts, edit } = await setup({ slowClips: delayed ? ['Second.'] : [] });
  await edit({ Opening: 'Introduction', Middle: 'Second' });
  await clock.advance(1000);
  expect(posts.slice(4)).toEqual([['Introduction.', 1120], ['Second.', 1120]]);
  await edit({ Middle: 'Second', IL: 'new' });
  await clock.advance(14000);
  expect(audio.started.map(({ clip }) => clip.name)).toEqual(['Opening.', 'Second.', 'Third.', 'Final new.']);
  expect(posts.slice(6)).toEqual([['Final new.', 4000]]);
});

it.each([false, true])('prepares a corrected next sentence in time while retaining a later correction (timed %s, #421)', async timedOpening => {
  const { clock, audio, posts, edit } = await setup({ following: ['Final IL.', 'Third.'], slowClips: ['Final new.'], timedOpening });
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

it.each([
  { cacheAudio: false, keepMiddle: true, speed: true },
  { cacheAudio: true, keepMiddle: true, speed: true },
  { cacheAudio: false, keepMiddle: false, speed: true },
  { cacheAudio: false, keepMiddle: true, speed: false },
])('revisits the latest speech after three edits (cache $cacheAudio, partial $keepMiddle, speed $speed, #421)', async ({ cacheAudio, keepMiddle, speed }) => {
  const { session, edit, clock, posts, audio, log } = await setup({ cacheAudio });
  const retained: Record<string, string> = keepMiddle ? { Middle: 'Beta' } : {};
  const latest = { ...retained, Opening: 'New' };
  for (const rows of [{ Opening: 'Alpha', Middle: 'Beta' }, retained, latest]) {
    await edit(rows);
    await clock.advance(500);
  }
  if (speed) session.setSpeed(1.1);
  await clock.advance(2000);
  session.skipBack('sentence');
  await clock.advance(650);
  expect(audio.current).toMatchObject({ clip: { name: 'New.' }, at: 5.1, offset: 0 });
  await clock.advance(4000);
  const middle = keepMiddle ? 'Beta.' : 'Middle.';
  expect(audio.started.map(source => source.clip.name)).toEqual([
    'Opening.', ...(speed ? ['Opening.'] : []), middle, 'New.', middle,
  ]);
  expect(log.of('Error')).toEqual([]);
  expect(posts.map(([text]) => text)).toEqual([
    'Opening.', 'Middle.', 'Third.', 'Final IL.', 'Alpha.', 'Beta.', 'New.',
  ]);
});

it.each([false, true])('retries a failed re-edit on Skip back after reversal (partial %s, #421)', async partial => {
  const { session, edit, clock, posts, audio } = await setup({ cacheAudio: true });
  const retained: Record<string, string> = partial ? { Middle: 'Beta' } : {};
  await edit({ Opening: 'Alpha', Middle: 'Beta' });
  await clock.advance(500);
  await edit(retained);
  await clock.advance(500);
  const decode = audio.decode;
  let failed = false;
  audio.decode = async data => {
    if (!failed && await (data as Blob).text() === 'New.') {
      failed = true;
      throw new Error('EncodingError');
    }
    return decode(data);
  };
  await edit({ ...retained, Opening: 'New' });
  await clock.advance(2500);
  expect(failed).toBe(true);
  expect(audio.current?.clip.name).toBe(partial ? 'Beta.' : 'Middle.');
  session.skipBack('sentence');
  await clock.advance(650);
  expect(audio.current).toMatchObject({ clip: { name: 'New.' }, at: 5.1 });
  expect(posts.slice(6)).toEqual([['New.', partial ? 2020 : 2120], ['New.', 5100]]);
});

it.each([
  { cacheAudio: false, wait: 500, replyMs: 0, slowClips: ['Beta.', 'Delta.'] },
  { cacheAudio: false, wait: 500, replyMs: 0, slowClips: ['Beta.'] },
  { cacheAudio: false, wait: 1100, replyMs: 0, slowClips: ['Beta.', 'Delta.'] },
  { cacheAudio: true, wait: 500, replyMs: 0, slowClips: ['Beta.', 'Delta.'] },
  // The replies arrive during or after the 120 ms Handoff timer.
  { cacheAudio: false, wait: 500, replyMs: 550, slowClips: ['Beta.', 'Delta.'] },
  { cacheAudio: false, wait: 500, replyMs: 700, slowClips: ['Beta.', 'Delta.'] },
])('keeps matching decodes (cache $cacheAudio, edit $wait ms, reply $replyMs ms, $slowClips, #421)', async options => {
  const { wait } = options;
  const { edit, clock, posts, audio } = await setup(options);
  await edit({ Opening: 'Alpha' });
  await clock.advance(500);
  const later = { Middle: 'Beta', Third: 'Delta' };
  await edit(later);
  await clock.advance(wait);
  await edit({ ...later, Opening: 'Gamma' });
  await clock.advance(6700);
  expect(audio.started.map(({ clip, at }) => [clip.name, at])).toEqual([['Opening.', 0], ['Beta.', 4], ['Delta.', 8]]);
  expect(posts.slice(4)).toEqual([
    ['Alpha.', 1120], ['Beta.', 1500], ['Delta.', 1500], ['Gamma.', 1500 + wait + 120],
  ]);
});

it.each(['playing', 'paused', 'speed', 'paused speed'])('waits for the re-edited opening on Skip away and back (%s, #421)', async mode => {
  const { session, edit, clock, posts, audio } = await setup({ slowClips: ['Changed.'] });
  await edit({ Opening: 'Introduction', Middle: 'Second' });
  await clock.advance(500);
  await edit({ Middle: 'Second' });
  await clock.advance(500);
  await edit({ Opening: 'Changed', Middle: 'Second' });
  await clock.advance(300);
  if (mode.includes('paused')) session.setPaused(true);
  if (mode.includes('speed')) session.setSpeed(1.1);
  session.skipAhead('sentence');
  await clock.advance(100);
  session.skipBack('sentence');
  await clock.advance(100);
  if (mode.includes('paused')) session.setPaused(false);
  await clock.advance(519);
  expect(audio.current).toBeUndefined();
  await clock.advance(2);
  expect(audio.current).toMatchObject({ clip: { name: 'Changed.' }, at: 3.02, offset: 0 });
  expect(posts.slice(4)).toEqual([['Introduction.', 1120], ['Second.', 1120], ['Changed.', 2020]]);
});

it.each(['ready', 'failed', 'revised', 'stop'])('settles a shared decode after a timed Handoff or Stop (%s, #421)', async mode => {
  const { session, edit, clock, audio, posts } = await setup({ timedOpening: true });
  const decode = audio.decode;
  let attempts = 0;
  audio.decode = async data => {
    const clip = await decode(data);
    if (clip.name === 'Beta.' && ++attempts === 1) {
      await new Promise<void>(resolve => clock.setTimeout(resolve, 2000));
      if (mode === 'failed') throw new Error('EncodingError');
    }
    return clip;
  };
  await edit({ Opening: 'Alpha' });
  await clock.advance(500);
  await edit({ Middle: 'Beta' });
  await clock.advance(500);
  await edit({ Opening: 'Gamma', Middle: 'Beta' });
  await clock.advance(300);
  if (mode === 'stop') session.end();
  if (mode === 'revised') await edit({ Opening: 'Gamma', Middle: 'Latest' });
  await clock.advance(2000);
  expect(posts.filter(([text]) => text === 'Beta.').map(([, at]) => at)).toEqual(mode === 'failed' ? [1500, 3900] : [1500]);
  expect(attempts).toBe(mode === 'failed' ? 2 : 1);
  const next = mode === 'revised' ? 'Latest.' : 'Beta.';
  expect(audio.started.slice(1).map(({ clip, at, offset }) => [clip.name, at, offset])).toEqual(
    mode === 'stop' ? [] : [['Gamma line.', 2.5, 2.6], [next, 3.9, 0]],
  );
});

it.each([false, true])('prepares a changed neighbor when its obsolete decode settles (reject %s, #421)', async reject => {
  const { edit, clock, audio, posts } = await setup({ slowClips: ['Beta.', 'Latest.'] });
  const decode = audio.decode;
  audio.decode = async data => {
    const clip = await decode(data);
    if (reject && clip.name === 'Beta.') throw new Error('EncodingError');
    return clip;
  };
  await edit({ Opening: 'Alpha', Middle: 'Beta', Third: 'Last' });
  await clock.advance(500);
  await edit({ Opening: 'New', Middle: 'Latest', Third: 'Last' });
  await clock.advance(7000);
  expect(audio.started.map(({ clip, at }) => [clip.name, at])).toEqual([['Opening.', 0], ['Latest.', 4], ['Last.', 8]]);
  expect(posts.slice(4).map(([text]) => text)).toEqual(['Alpha.', 'Beta.', 'Last.', 'New.', 'Latest.']);
});

it.each([false, true])('keeps the failed original suppressed after undo and a speed change (paused %s, #421)', async paused => {
  const { session, edit, clock, posts, audio } = await setup();
  await edit({ Opening: 'Introduction', Middle: 'Second' });
  await clock.advance(500);
  await edit({ Middle: 'Second', IL: 'new' });
  await clock.advance(500);
  await edit({ Middle: 'Second' });
  await clock.advance(300);
  if (paused) session.setPaused(true);
  session.setSpeed(1.1);
  if (paused) session.setPaused(false);
  await clock.advance(8500);
  expect(audio.current?.clip.name).toBe('Third.');
  expect(posts.slice(4)).toEqual([['Introduction.', 1120], ['Second.', 1120]]);
  await clock.advance(500);
  expect(session.error).toBe('unknown');
  session.retry();
  await clock.advance(1);
  expect(posts.slice(6).map(([text]) => text)).toEqual(['Final IL.', 'Final IL.']);
});

it.each<{ second: Record<string, string>; last: Record<string, string> }>([
  { second: { Third: 'Delta' }, last: { Middle: 'Beta' } },
  { second: { Middle: 'Beta' }, last: { Opening: 'Alpha', Third: 'Delta' } },
  { second: {}, last: { Opening: 'Alpha', Middle: 'Beta' } },
])('uses the final wording on every visit across $second then $last (#421)', async ({ second, last }) => {
  const { session, clock, audio, posts, edit } = await setup({ slowClips: ['Beta.'] });
  const first = { Opening: 'Alpha', Middle: 'Beta', Third: 'Delta' };
  await edit(first);
  await clock.advance(500);
  await edit(second);
  await clock.advance(500);
  await edit(last);
  await clock.advance(2500);
  const expected = [last.Opening ?? 'Opening', last.Middle ?? 'Middle', last.Third ?? 'Third'].map(text => text + '.');
  expect(audio.current?.clip.name).toBe(expected[1]);
  session.skipBack('sentence');
  await clock.advance(8700);
  expect(audio.started.map(({ clip }) => clip.name)).toEqual(['Opening.', expected[1], ...expected]);
  expect(posts.map(([text]) => text)).toEqual([
    'Opening.', 'Middle.', 'Third.', 'Final IL.', 'Alpha.', 'Beta.', 'Delta.',
  ]);
});

it('reuses a later correction restored across the first sentence boundary (#421)', async () => {
  const { edit, clock, posts, audio } = await setup();
  await edit({ Opening: 'Alpha', Third: 'Delta' });
  await clock.advance(2930);
  await edit({ Middle: 'Beta' });
  await clock.advance(325);
  expect(audio.current?.clip.name).toBe('Beta.');
  await edit({ Middle: 'Beta', Third: 'Delta' });
  await clock.advance(4000);
  expect(audio.current?.clip.name).toBe('Delta.');
  expect(posts.slice(4)).toEqual([['Alpha.', 1120], ['Delta.', 1120], ['Beta.', 3930]]);
});

it('counts both retained decodes against the next Prefetch window after cancellation (#421, #477)', async () => {
  const { session, clock, edit, posts } = await setup({
    following: ['Middle.', 'Third.', 'Fourth.', 'Fifth.'],
    slowClips: ['Beta.', 'Delta.', 'Four.', 'Five.'],
  });
  await edit({ Opening: 'Alpha', Middle: 'Beta', Third: 'Delta', Fourth: 'Four', Fifth: 'Five' });
  await clock.advance(300);
  session.setSpeed(1.1);
  await clock.advance(819);
  expect(posts.slice(8)).toEqual([['Four.', 1300]]);
  await clock.advance(2);
  expect(posts.slice(8)).toEqual([['Four.', 1300], ['Five.', 2120]]);
});

it.each([
  { cacheAudio: false, delay: 'reply', speed: false },
  { cacheAudio: true, delay: 'decode', speed: false },
  { cacheAudio: true, delay: 'reply', speed: true },
  { cacheAudio: false, delay: 'decode', speed: true },
])('replaces the sentence already buffering (slow $delay, cache $cacheAudio, speed $speed, #421)', async ({ cacheAudio, delay, speed }) => {
  const { session, clock, audio, log, edit, posts } = await setup({
    cacheAudio, following: ['Middle.', 'Third.'], gapMs: 200, slowClips: ['Middle.'],
    replyMs: delay === 'reply' ? 6000 : 0, decodeMs: delay === 'decode' ? 6000 : 0,
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(3500);
  expect(session.buffering).toBe(true);
  expect(audio.current).toBeUndefined();
  await edit({ Opening: 'Introduction', Middle: 'Second' });
  await clock.advance(150);
  if (speed) session.setSpeed(1.1);
  await clock.advance(2350);
  expect.soft(audio.current?.clip.name).toBe('Second.');
  await clock.advance(135150);
  expect(session.buffering).toBe(false);
  expect(audio.started.map(({ clip }) => clip.name)).toEqual(['Opening.', 'Second.', 'Third.']);
  expect(log.of('Complete')).toHaveLength(1);
  expect(log.of('Error')).toEqual([]);
  expect(posts.map(([text]) => text)).toEqual(['Opening.', 'Middle.', 'Third.', 'Introduction.', 'Second.']);
});

it.each([
  { cacheAudio: false, latest: 'Opening', slowClips: [] },
  { cacheAudio: true, latest: 'Opening', slowClips: ['Introduction.'] },
  { cacheAudio: false, latest: 'Changed', slowClips: ['Changed.'] },
  { cacheAudio: true, latest: 'Changed', slowClips: [] },
])('resumes $latest after speed canceled the first edit (cache $cacheAudio, #421)', async ({ cacheAudio, latest, slowClips }) => {
  const { session, clock, audio, edit, posts } = await setup({ cacheAudio, slowClips, following: ['Middle.', 'Third.'] });
  await edit({ Opening: 'Introduction' });
  await clock.advance(500);
  session.setSpeed(1.1);
  await clock.advance(500);
  expect(audio.current?.clip.name).toBe('Opening.');
  const undo = latest === 'Opening';
  await edit(undo ? {} : { Opening: latest });
  await clock.advance(350);
  const offset = session.currentPlaybackTime();
  session.setPaused(true);
  await clock.advance(250);
  session.setPaused(false);
  await clock.advance(1250);
  expect(audio.current?.clip.name).toBe(latest + '.');
  expect(audio.current?.offset).toBeCloseTo(undo ? offset : 0);
  expect(audio.started.map(({ clip }) => clip.name)).not.toContain('Introduction.');
  expect(posts.slice(3).map(([text]) => text)).toEqual(undo ? ['Introduction.'] : ['Introduction.', 'Changed.']);
});

it.each([60, 500])('resumes the live clip when speed cancels before an edit has audio (%i ms, #421)', async delay => {
  const { session, clock, audio, edit, posts } = await setup({
    following: ['Middle.'], slowClips: ['Introduction.'], replyMs: 2000, decodeMs: 0,
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(delay);
  session.setSpeed(1.1);
  await clock.advance(500);
  await edit({});
  await clock.advance(350);
  const offset = session.currentPlaybackTime();
  session.setPaused(true);
  await clock.advance(250);
  session.setPaused(false);
  await clock.advance(100);
  expect(audio.current?.clip.name).toBe('Opening.');
  expect(audio.current?.offset).toBeCloseTo(offset);
  expect(posts.filter(([text]) => text === 'Opening.')).toEqual([['Opening.', 0]]);
});

it.each(['Opening', 'Changed'])('rechecks a resume already waiting for an intermediate decode (%s, #421)', async latest => {
  const { session, clock, audio, edit, posts } = await setup({
    following: ['Middle.'], slowClips: ['Introduction.'], decodeMs: 2000,
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(500);
  session.setSpeed(1.1);
  session.setPaused(true);
  await clock.advance(250);
  session.setPaused(false);
  await clock.advance(250);
  expect(session.buffering).toBe(true);
  await edit(latest === 'Opening' ? {} : { Opening: latest });
  await clock.advance(1500);
  expect(audio.started.map(({ clip }) => clip.name)).toEqual(['Opening.', 'Opening.', latest + '.']);
  expect(session.buffering).toBe(false);
  expect(new Set(posts.map(([text]) => text)).size).toBe(posts.length);
});

it('keeps a matching response that lands between speed cancellation and Play (#421)', async () => {
  const { session, clock, audio, posts, edit } = await setup({
    following: ['Middle.'], slowClips: ['Introduction.'], replyMs: 1200, decodeMs: 0,
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(150);
  session.setSpeed(1.1);
  await clock.advance(1050);
  session.setPaused(true);
  await clock.advance(250);
  session.setPaused(false);
  await clock.advance(1);
  expect(posts.slice(2)).toEqual([['Introduction.', 1120]]);
  expect(audio.current?.clip.name).toBe('Introduction.');
});

it('reclaims a pending decode when speed and undo arrive together during buffering (#421)', async () => {
  const { session, clock, audio, posts, edit } = await setup({
    following: ['Middle.'], gapMs: 200, slowClips: ['Middle.'], decodeMs: 6000,
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(3500);
  await edit({ Opening: 'Introduction', Middle: 'Second' });
  await clock.advance(50);
  session.setSpeed(1.1);
  await edit({ Opening: 'Introduction' });
  await clock.advance(1500);
  expect(posts.map(([text]) => text)).toEqual(['Opening.', 'Middle.', 'Introduction.']);
  expect(audio.current).toMatchObject({ clip: { name: 'Middle.' }, at: 6, offset: 0 });
});

it.each([60, 500])('resumes the original after undo even with 32 retained clips (cancel at %i ms, #421)', async delay => {
  const { session, clock, audio, posts, edit } = await setup({
    following: Array.from({ length: 40 }, (_, i) => 'Sentence ' + (i + 1) + '.'),
  });
  await clock.advance(88_000);
  const original = audio.current!.clip;
  expect(original.name).toBe('Sentence 22.');
  await edit({ 'Sentence 22': 'Introduction' });
  await clock.advance(delay);
  session.setSpeed(1.1);
  await clock.advance(500);
  await edit({});
  await clock.advance(350);
  const offset = session.currentPlaybackTime();
  session.setPaused(true);
  await clock.advance(250);
  session.setPaused(false);
  await clock.advance(1);
  expect(posts.filter(([text]) => text === original.name)).toHaveLength(1);
  expect(audio.current?.clip).toBe(original);
  expect(audio.current?.offset).toBeCloseTo(offset);
});

it.each([false, true])('can still hand over at a word after canceling before the first request (paused %s, #421)', async paused => {
  const { session, clock, audio, posts, edit } = await setup({ timedOpening: true, following: ['Middle.'] });
  await edit({ Opening: 'Introduction' });
  await clock.advance(60);
  session.setSpeed(1.1);
  await clock.advance(400);
  if (paused) session.setPaused(true);
  await edit({ Opening: 'Changed' });
  await clock.advance(350);
  if (paused) session.setPaused(false);
  await clock.advance(1000);
  expect(audio.current).toMatchObject({ clip: { name: 'Changed line.' }, offset: 2.6 });
  expect(posts.slice(2)).toEqual([['Changed line.', 1580]]);
});

it('keeps a remapped correction separate from the source still playing after a speed change (#421)', async () => {
  const { session, clock, audio, edit, posts } = await setup({ timedOpening: true, following: ['Middle.'] });
  await edit({ Opening: 'Prelude' });
  await clock.advance(500);
  session.setSpeed(1.1);
  await edit({ 'Opening line': 'Prelude line' });
  expect(audio.current?.clip.name).toBe('Opening line.');
  expect(session.timings).toMatchObject([{ charStart: 0, charEnd: 7 }, { charStart: 8, charEnd: 12 }]);
  session.setPaused(true);
  session.setPaused(false);
  await clock.advance(1);
  expect(audio.current?.clip.name).toBe('Prelude line.');
  expect(session.timings).toMatchObject([{ charStart: 0, charEnd: 12 }, { charStart: 0, charEnd: 12 }]);
  expect(posts.slice(2)).toEqual([['Prelude line.', 1120]]);
});

it.each(['first only', 'failure', 'corrupt', 'cached failure'])('keeps the outstanding fourth sentence through undo and Play (%s, #421)', async outcome => {
  const { session, clock, edit, audio, posts, log } = await setup({
    following: ['Middle.', 'Third.', 'Fourth sentence.'], gapMs: 200, cacheAudio: outcome === 'cached failure',
    reply: async (text, attempt, time) => {
      if (text !== 'Fourth sentence.') return text;
      if (attempt === 1) await new Promise<void>(resolve => time.setTimeout(resolve, 2500));
      if (outcome === 'first only' && attempt === 1) return 'First response';
      if (outcome === 'corrupt') return 'corrupt';
      return new Response(null, { status: 503 });
    },
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(500);
  session.setPaused(true);
  await clock.advance(500);
  await edit({});
  await clock.advance(1000);
  session.setPaused(false);
  await clock.advance(1);
  expect(audio.current).toMatchObject({ clip: { name: 'Opening.' }, offset: 1.5 });
  await clock.advance(16_000);
  const success = outcome === 'first only';
  expect(posts.filter(([text]) => text === 'Fourth sentence.').map(([, ms]) => ms)).toEqual(success ? [0] : [0, 14_100]);
  expect(log.of('Error')).toEqual(success ? [] : ['Fourth sentence.']);
  expect(log.of('Complete')).toHaveLength(success ? 1 : 0);
  if (success) expect(audio.started.at(-1)?.clip.name).toBe('First response');
});

it('maps a late fourth reply to the latest Replacement span (#421)', async () => {
  const { session, clock, edit, posts, audio } = await setup({
    following: ['Middle.', 'Third.', 'Opening line.'], slowClips: ['Opening line.'], replyMs: 2500, decodeMs: 0,
  });
  await edit({ 'Opening.': 'Introduction.' });
  await clock.advance(500);
  session.setPaused(true);
  await clock.advance(500);
  // The same spoken words now represent one Replacement span.
  await edit({ 'Opening line': 'Opening line' });
  await clock.advance(1000);
  session.setPaused(false);
  await clock.advance(10_600);
  expect(audio.current?.clip.name).toBe('Opening line.');
  expect(session.timings).toMatchObject([{ charStart: 0, charEnd: 12 }, { charStart: 0, charEnd: 12 }]);
  expect(posts.filter(([text]) => text === 'Opening line.')).toEqual([['Opening line.', 0]]);
});

it('releases one Prefetch slot per original response after another text Handoff (#421, #477)', async () => {
  const tail = ['Fourth.', 'Fifth.', 'Sixth.', 'Seventh.', 'Eighth.'];
  const { session, clock, edit, posts } = await setup({
    following: ['Middle.', 'Third.', ...tail],
    reply: async (text, attempt, time) => {
      const i = tail.indexOf(text);
      if (i >= 0 && attempt === 1) await new Promise<void>(resolve => time.setTimeout(resolve, 3500 + 200 * i));
      return text;
    },
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(500);
  session.setPaused(true);
  await clock.advance(500);
  await edit({});
  await clock.advance(50);
  await edit({ Opening: 'New' });
  await clock.advance(450);
  session.setSpeed(1.1);
  await clock.advance(500);
  session.setPaused(false);
  await clock.advance(900);
  expect(posts.filter(([text]) => tail.includes(text))).toEqual([
    ['Fourth.', 0], ['Fifth.', 0], ['Sixth.', 0], ['Seventh.', 3500], ['Eighth.', 3700],
  ]);
  expect(session.prefetchReport?.open).toBe(2);
  await clock.advance(5000);
  expect(session.prefetchReport?.open).toBe(0);
});

it.each(['speed', 'takeover'])('keeps submitted Prefetch while three edited sentences are being prepared (%s, #421)', async mode => {
  const { session, clock, edit, audio, posts, log } = await setup({
    following: ['Middle.', 'Third.', 'Fourth sentence.'], slowClips: ['Alpha.', 'Beta.', 'Delta.'], replyMs: 2100, decodeMs: 0,
    reply: async (text, attempt, time) => {
      if (text !== 'Fourth sentence.') return text;
      if (attempt > 1) return new Response(null, { status: 503 });
      await new Promise<void>(resolve => time.setTimeout(resolve, 2500));
      return text;
    },
  });
  await edit({ Opening: 'Alpha', Middle: 'Beta', Third: 'Delta' });
  await clock.advance(1000);
  if (mode === 'speed') session.setSpeed(1.1);
  await clock.advance(16_000);
  expect(posts.filter(([text]) => text === 'Fourth sentence.')).toEqual([['Fourth sentence.', 0]]);
  expect(audio.started.slice(-3).map(({ clip }) => clip.name)).toEqual(['Beta.', 'Delta.', 'Fourth sentence.']);
  expect(log.of('Complete')).toHaveLength(1);
  expect(session.error).toBeNull();
});

it.each(['resume', 'another edit', 'skip', 'stop'])('preserves three submitted Prefetch results through %s (#421)', async action => {
  const tail = ['Fourth.', 'Fifth.', 'Sixth.'];
  const { session, clock, edit, audio, posts, log } = await setup({
    following: ['Middle.', 'Third.', ...tail],
    reply: async (text, attempt, time) => {
      if (!tail.includes(text)) return text;
      await new Promise<void>(resolve => time.setTimeout(resolve, 2500));
      return text + attempt;
    },
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(500);
  session.setPaused(true);
  await clock.advance(500);
  await edit({});
  await clock.advance(50);
  if (action === 'stop') session.end();
  if (action === 'another edit') {
    await edit({ Opening: 'New', Fifth: 'Updated' });
    await clock.advance(200);
    session.setSpeed(1.1);
  }
  if (action === 'skip') session.skipAhead('sentence');
  if (action !== 'stop') expect.soft(session.prefetchReport?.open).toBe(3);
  await clock.advance(1000);
  if (action !== 'stop') session.setPaused(false);
  await clock.advance(26000);
  expect(session.prefetchReport?.open).toBe(0);
  expect(posts.filter(([text]) => tail.includes(text))).toEqual(tail.map(text => [text, 0]));
  if (action === 'stop') expect(audio.started).toHaveLength(1);
  else {
    expect(audio.started.slice(-3).map(({ clip }) => clip.name)).toEqual([
      'Fourth.1', action === 'another edit' ? 'Updated.' : 'Fifth.1', 'Sixth.1',
    ]);
    expect(log.of('Complete')).toHaveLength(1);
  }
});

it.each(['Stop', 'new document', 'new Voice', 'speed'])('checks demand before native Prefetch after %s during a text edit (#421)', async action => {
  const { session, clock, edit, posts } = await setup({ native: true, following: ['Middle.'] });
  await edit({ Opening: 'Intro', Middle: 'Second' });
  await clock.advance(55);
  if (action === 'Stop') session.end();
  if (action === 'new document') {
    session.bind({ voice: voice('premium'), segments: segments('Other.'), backwardStopIndex: 0, forwardStopIndex: null });
  }
  if (action === 'new Voice') {
    session.prepareHandoff({
      target: voice('standard'), notice() {}, commit: () => true,
      report: { pending: null, stage: 'preparing', prepared: [], last: null, wordDecision: null, audioReady: [] },
    });
  }
  if (action === 'speed') session.setSpeed(1.1);
  await clock.advance(500);
  const expected = action === 'speed' ? ['premium:Second.'] : action === 'new Voice' ? ['standard:Intro.', 'standard:Second.'] : [];
  expect(posts.slice(2).map(([name]) => name)).toEqual(expected);
});

it.each(['skip', 'skip and speed', 'slow preparation', 'return', 'stop'])('withdraws unsent text preparation on %s (#421)', async action => {
  const { session, clock, edit, audio, posts, preparing } = await setup({ following: ['Middle.', 'Last.'] });
  preparing.set('Opening.', new Promise(resolve => clock.setTimeout(resolve, action === 'slow preparation' ? 2000 : 400)));
  await edit({ Opening: 'Intro' });
  await clock.advance(160);
  session.skipAhead('paragraph');
  if (action === 'skip and speed' || action === 'slow preparation') session.setSpeed(1.1);
  if (action === 'return') session.skipBack('paragraph');
  if (action === 'stop') session.end();
  await clock.advance(599);
  expect(posts.slice(3)).toEqual([]);
  await clock.advance(100);
  expect(audio.current?.clip.name).toBe(action === 'stop' ? undefined : action === 'return' ? 'Intro.' : 'Last.');
  expect(session.prefetchReport?.open).toBe(0);
  await clock.advance(1500);
  expect(posts.slice(3).map(([text]) => text)).toEqual(action === 'return' ? ['Intro.'] : []);
});

it.each(['text', 'page'])('retires an old %s check while a Skip resolves its page (#421)', async pending => {
  const { session, clock, edit, audio, posts, preparing } = await setup({ following: ['Middle.', 'Last.'] });
  const wait = (ms: number) => new Promise<void>(resolve => clock.setTimeout(resolve, ms));
  if (pending === 'text') preparing.set('Opening.', wait(450));
  session.notePages = {
    omitted: () => false, revision: () => 0,
    prepare(index, foreground) {
      if (foreground && index === 1 && clock.now() < 1800) return wait(1800 - clock.now());
      if (pending === 'page' && index === 0 && !foreground) return wait(500);
    },
  };
  await edit({ Opening: 'Intro' });
  await clock.advance(160);
  session.skipAhead('sentence');
  await clock.advance(1500);
  expect(audio.current?.clip.name).toBe('Middle.');
  expect(posts.slice(3)).toEqual([]);
});

it.each([
  { replyAt: 1800, fail: false },
  { replyAt: 2250, fail: false },
  { replyAt: 2250, fail: true },
  { replyAt: 2700, fail: false },
  { replyAt: 2700, fail: true },
])('restores a fourth sentence across an unsent edit (reply $replyAt ms, failure $fail, #421)', async ({ replyAt, fail }) => {
  const target = 'Fourth sentence.';
  const { session, clock, edit, posts, log, audio } = await setup({
    following: ['Middle.', 'Third.', target],
    reply: async (text, attempt, time) => {
      if (text === target && attempt === 1) {
        await new Promise<void>(resolve => time.setTimeout(resolve, replyAt));
        if (fail) return new Response(null, { status: 503 });
      }
      return text;
    },
  });
  await edit({ Opening: 'Introduction' });
  await clock.advance(500);
  session.setPaused(true);
  await clock.advance(500);
  await edit({});
  await clock.advance(120);
  await edit({ Fourth: 'Last' });
  await clock.advance(200);
  await edit({});
  await clock.advance(680);
  session.setPaused(false);
  await clock.advance(16_000);
  expect(posts.slice(5)).toEqual(fail ? [[target, 13_500]] : []);
  expect(audio.started.at(-1)?.clip.name).toBe(target);
  expect(log.of('Complete')).toHaveLength(1);
});
