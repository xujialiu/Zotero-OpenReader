import { expect, it } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import { createMemoryCache } from '../../../src/core/memory-cache';
import { compatibleVoicePrefix } from '../../../src/core/providers/compatible-voice';
import { createProvider } from '../../../src/core/providers/factory';
import { audioIdentity, DEFAULTS } from '../../../src/core/settings';
import { createRemoteInterface, type PendingAudio } from '../../../src/read-aloud/remote-interface';
import { FakeAudio, type FakeClip, flush, segments, VirtualClock, voice } from './harness';

const address = 'https://fixture.invalid';
const speaker = (name: string) => voice('compatible::' + compatibleVoicePrefix(address) + '@model/demo-tts/' + name);
const eve = speaker('Eve'), rae = speaker('Rae'), old = voice('local::old');
const sentence = 'An identical sentence in two documents.';
const changed = 'The third document says something else.';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

/** The first reader is validating a retained choice. Other readers can use
 * the same choice once an independent catalog refresh has published it. */
function setup(firstReply: 'good' | 'corrupt' | '503', caching = true, secondReply?: Promise<void>) {
  const settings = structuredClone(DEFAULTS);
  Object.assign(settings.compatible, { enabled: true, baseURL: address, model: '', voices: 'Eve,Rae' });
  const pendingAudio: PendingAudio = new Map();
  const cache = createMemoryCache({ maxBytes: 1024 });
  const firstList = gate();
  const posts: string[] = [];
  let lists = 0, model = 'demo-tts';
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (url === address + '/v1/models') {
      const id = model;
      if (++lists === 1) await firstList.wait;
      return Response.json({ data: [{ id }] });
    }
    if (url !== address + '/v1/audio/speech' || init?.method !== 'POST') throw Error('Unexpected request');
    const body = JSON.parse(String(init.body));
    if (body.model !== 'demo-tts') throw Error('Unexpected Model');
    const headers = { 'Content-Type': 'audio/mpeg' };
    if (body.voice === 'Rae') return new Response('original', { headers });
    if (body.voice !== 'Eve') throw Error('Unexpected speaker');
    const index = posts.push(body.input);
    if (index === 2) await secondReply;
    if (index === 1 && firstReply === '503') return new Response(null, { status: 503 });
    const result = index === 1 && firstReply === 'corrupt' ? 'corrupt' : 'clip-' + index;
    return new Response(result, { headers });
  };
  const make = () => createProvider('compatible', settings, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const remote = () => createRemoteInterface({
    getProvider: make, listCatalog: async () => [], cache: () => caching ? cache : undefined, pendingAudio,
    cacheVersion: () => 'v1', audioIdentity: (id, raw) => audioIdentity(settings, id, raw, fetch),
  });
  function reader(initial = eve, texts = [sentence], delaySecond?: Promise<void>) {
    const clock = new VirtualClock(), audio = new FakeAudio(clock), source = remote();
    const list = segments(...texts), adoptions: number[] = [], signals: unknown[] = [];
    audio.decode = async bytes => {
      const name = await (bytes as Blob).text();
      if (name === 'corrupt') throw Error('EncodingError');
      return { name, duration: 4 };
    };
    const session = new EngineSession<FakeClip>({
      clock, audio, emit() {},
      prefetch: () => ({ sentences: 3, requests: 2 }),
      pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
      async fetch(segment, target, signal, onRequest, hooks) {
        if (target.id === old.id) return { audio: new Blob([target.id]) };
        signals.push(signal);
        if (segment === list[1]) await delaySecond;
        const result = await source.getAudio(segment, target, { ...hooks, onRequest, signal: signal as AbortSignal, withDiscard: true });
        return result.audio ? { audio: result.audio, discard: result.discard } : { error: result.error };
      },
      adoptPreparation(signal) {
        adoptions.push(clock.now());
        source.adoptPreparation!(signal as AbortSignal);
      },
    });
    session.bind({ voice: initial, segments: list, backwardStopIndex: 0, forwardStopIndex: null });
    const play = async () => { session.setPaused(false); await clock.advance(1); };
    const switchToEve = () => session.prepareHandoff({
      target: eve, abort: new AbortController(), commit: () => true, notice() {},
      report: { pending: eve.id, stage: 'preparing', last: null, prepared: [], audioReady: [], wordDecision: null },
    });
    return { session, clock, audio, adoptions, signals, play, switchToEve };
  }
  function publish(id = 'demo-tts') {
    model = id;
    return make().listVoices();
  }
  return { reader, posts, firstList, publish, remote };
}

it.each([
  ['corrupt', 'handoff'], ['503', 'handoff'], ['corrupt', 'retry'], ['503', 'retry'],
  ['corrupt', 'changed'], ['corrupt', 'none'], ['503', 'none'], ['good', 'handoff'],
] as const)('revalidates a retained choice after a %s reply and %s (#527)', async (reply, recovery) => {
  const f = setup(reply);
  const a = f.reader(), b = f.reader(), c = f.reader(rae, [recovery === 'changed' ? changed : sentence]);
  try {
    await a.play();
    a.session.setPaused(true);
    await f.publish();
    await b.play();
    expect(b.session.error).toBe(reply === 'good' ? null : 'unknown');
    if (recovery === 'retry') {
      b.session.retry();
      await b.clock.advance(1);
      expect(b.audio.current?.clip.name).toBe('clip-2');
    }
    b.session.end();
    if (recovery === 'handoff' || recovery === 'changed') {
      await c.play();
      const handoff = c.switchToEve();
      await c.clock.advance(500);
      expect(handoff?.ready.has(0)).toBe(true);
    }
    const held = await f.remote().getAudio({ text: sentence }, eve, { held: true });
    const repaired = recovery === 'handoff' || recovery === 'retry';
    const ready = reply === 'good' ? 'clip-1' : repaired ? 'clip-2' : undefined;
    expect(await held.audio?.text()).toBe(ready);
    const before = recovery === 'changed' ? [sentence, changed] : reply !== 'good' && repaired ? [sentence, sentence] : [sentence];
    expect(f.posts).toEqual(before);
    f.firstList.release();
    await a.clock.advance(1);
    if (reply === '503' && !repaired) {
      expect(a.session.error).toBe('unknown');
      expect(f.posts).toEqual(before);
      a.session.retry();
      await a.clock.advance(1);
    } else {
      expect(a.session.error).toBeNull();
      await a.play();
    }
    expect(f.posts).toEqual(ready ? before : [...before, sentence]);
    expect(a.audio.current?.clip.name).toBe(ready ?? 'clip-' + f.posts.length);
  } finally {
    f.firstList.release();
    for (const tab of [a, b, c]) tab.session.end();
  }
});

it.each(['discard', 'forget', 'removed', 'in flight', 'cache off', '503 then discard'])(
  'does not use an unavailable replacement after discovery: %s (#527)', async mode => {
    const delay = gate(), rejected = mode === '503 then discard';
    const f = setup(rejected ? '503' : 'corrupt', mode !== 'cache off', delay.wait);
    const segment = { text: sentence };
    const waiting = f.remote().getAudio(segment, eve);
    try {
      await f.publish();
      const bad = await f.remote().getAudio(segment, eve, { withDiscard: true });
      if (rejected) expect(bad.error).toBe('unknown');
      else bad.discard!();
      const preparation = f.remote().getAudio(segment, eve, { signal: new AbortController().signal, withDiscard: true });
      await flush();
      expect(f.posts).toHaveLength(2);
      if (mode !== 'in flight') {
        delay.release();
        const replacement = await preparation;
        expect(await replacement.audio?.text()).toBe('clip-2');
        if (mode === 'discard' || rejected) replacement.discard!();
        if (mode === 'forget') await f.remote().forget(segment, eve);
        if (mode === 'removed') await f.publish('other-tts');
      }
      f.firstList.release();
      await flush();
      const refused = mode === 'removed' || rejected;
      expect(f.posts).toHaveLength(refused ? 2 : 3);
      delay.release();
      await preparation;
      const result = await waiting;
      if (refused) expect(result.error).toBe('unknown');
      else expect(await result.audio?.text()).toBe('clip-3');
    } finally {
      f.firstList.release();
      delay.release();
    }
  },
);

it.each(['after', 'before', 'changed', 'cancel', 'cached'])(
  'keeps the Handoff submission when discovery finishes around takeover: %s (#527)', async mode => {
    const f = setup('good', mode === 'cached'), second = gate();
    const next = mode === 'changed' ? changed : sentence;
    const r = f.reader(old, [sentence, next], second.wait);
    try {
      await r.play();
      r.switchToEve();
      await r.clock.advance(250);
      expect(r.signals).toHaveLength(2);
      expect(r.signals[0]).toBeTruthy();
      expect(r.signals[1]).toBe(r.signals[0]);
      await f.publish();
      second.release();
      await r.clock.advance(200);
      expect(f.posts).toEqual([next]);
      if (mode === 'before') f.firstList.release();
      if (mode === 'cancel') r.session.setSpeed(1.1);
      await r.clock.advance(4000);
      expect(r.adoptions).toEqual(mode === 'cancel' ? [] : [4000]);
      f.firstList.release();
      await r.clock.advance(1);
      expect(f.posts).toEqual(mode === 'changed' ? [next, sentence] : [next]);
      if (mode !== 'cancel') {
        expect(r.session.store?.cached(1)?.name).toBe('clip-1');
        expect(r.session.store?.cached(0)?.name).toBe(mode === 'changed' ? 'clip-2' : 'clip-1');
      }
    } finally {
      second.release();
      f.firstList.release();
      r.session.end();
    }
  },
);
