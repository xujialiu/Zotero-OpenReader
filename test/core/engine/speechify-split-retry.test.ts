import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import { createMemoryCache } from '../../../src/core/memory-cache';
import { createProvider } from '../../../src/core/providers/factory';
import { findReplacements } from '../../../src/core/replacements';
import { DEFAULTS } from '../../../src/core/settings';
import { createRemoteInterface, type RemoteInterfaceDeps } from '../../../src/read-aloud/remote-interface';
import { initVoiceBrowserRows, VOICE_BROWSER_IDS } from '../../../src/ui/voice-browser-rows';
import { FakeAudio, VirtualClock, flush, segments, voice, type FakeClip } from './harness';

const text = 'IL '.repeat(125) + 'Today.';
const selected = voice('speechify::en-US/sam');

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

function transport(replies: (number | Promise<number>)[]) {
  const settings = { ...DEFAULTS, speechify: { enabled: true, apiKey: 'fixture' } };
  const posts: number[] = [];
  const fetch: typeof globalThis.fetch = async (_, init) => {
    const input = JSON.parse(String(init?.body)).input;
    posts.push(input.length);
    const status = await replies.shift() ?? 200;
    if (status !== 200) return new Response(null, { status, headers: { 'Retry-After': '1' } });
    return Response.json({ audio_format: 'pcm', audio_data: input === 'Today.' ? 'AwQ=' : 'AQI=' });
  };
  const getProvider = () => createProvider('speechify', settings, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' });
  return { posts, getProvider };
}

async function start(...replies: (number | Promise<number>)[]) {
  const clock = new VirtualClock(), audio = new FakeAudio(clock);
  const { posts, getProvider } = transport(replies);
  const cache = createMemoryCache({ maxBytes: 1024 });
  const put = vi.spyOn(cache, 'put');
  const shared: RemoteInterfaceDeps = {
    getProvider,
    replacements: input => findReplacements(input, [{ text: 'IL', readAs: 'interleukin six', mode: 'exact', matchCase: true }]),
    listCatalog: async () => [], cacheVersion: () => '', cache: () => cache, pendingAudio: new Map(),
  };
  const remote = createRemoteInterface(shared);
  audio.decode = async () => ({ name: 'speech', duration: 4 });
  const session = new EngineSession<FakeClip>({
    clock, audio, emit() {},
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    fetch: async (segment, v, _, onRequest, hooks) => {
      const answer = await remote.getAudio(segment, v, { onRequest, ...hooks });
      return answer.audio ? { audio: answer.audio } : { error: answer.error };
    },
  });
  session.bind({ segments: segments(text), voice: selected, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(250);
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await clock.advance(1);
  };
  const read = (shouldSubmit?: () => boolean) => createRemoteInterface(shared).getAudio({ text }, selected, { shouldSubmit });
  return { session, audio, posts, put, read, advance, pending: shared.pendingAudio! };
}

it('drops a refused first piece after Stop (#509)', async () => {
  const f = await start(429);
  f.session.end();
  await f.advance(1100);
  expect(f.posts).toEqual([2000]);
  expect(f.put).not.toHaveBeenCalled();
});

it.each([429, 503])('drops a refused second Speechify piece after Stop on HTTP %i (#509)', async status => {
  const f = await start(200, status);
  expect(f.posts).toEqual([2000, 6]);
  f.session.end();
  await f.advance(1100);
  expect(f.posts).toEqual([2000, 6]);
  expect(f.put).not.toHaveBeenCalled();
  expect(f.pending.size).toBe(0);
});

it('rechecks all consumers before each later retry, including after a different refusal (#509)', async () => {
  const f = await start(200, 429, 503);
  let wanted = true;
  const other = f.read(() => wanted);
  f.session.end();
  await f.advance(1000);
  expect(f.posts).toEqual([2000, 6, 6]);
  wanted = false;
  await f.advance(500);
  expect(f.posts).toEqual([2000, 6, 6]);
  expect(await other).toMatchObject({ audio: null, error: 'network' });
  expect(f.put).not.toHaveBeenCalled();
});

it.each(['continue', 'share', 'reselect'])('retries only the refused piece with demand from %s (#509)', async action => {
  const f = await start(200, 429);
  if (action === 'reselect') f.session.end();
  const other = action === 'continue' ? null : f.read();
  if (action === 'share') f.session.end();
  await f.advance(999);
  expect(f.posts).toEqual([2000, 6]);
  await f.advance(1);
  if (action === 'continue') expect(f.audio.current?.clip.name).toBe('speech');
  const cached = await f.read();
  if (other) expect((await other).audio).toBe(cached.audio);
  expect([...new Uint8Array(await cached.audio!.arrayBuffer()).slice(44)]).toEqual([1, 2, 3, 4]);
  expect(f.posts).toEqual([2000, 6, 6]);
  expect(f.put).toHaveBeenCalledOnce();
  f.session.end();
});

it.each([
  { pending: 'first piece', earlier: [] },
  { pending: 'second piece', earlier: [200] },
  { pending: 'submitted retry', earlier: [200, 429] },
])('finishes and reuses a successful split after Stop during the $pending (#509)', async ({ earlier }) => {
  let release!: (status: number) => void;
  const delayed = new Promise<number>(resolve => { release = resolve; });
  const f = await start(...earlier, delayed);
  const retry = earlier.includes(429);
  if (retry) await f.advance(1000);
  expect(f.posts).toHaveLength(earlier.length + 1);
  f.session.end();
  release(200);
  await f.advance(1);
  expect(f.put).toHaveBeenCalledOnce();
  expect((await f.read()).audio?.size).toBe(48);
  expect(f.posts).toEqual(retry ? [2000, 6, 6] : [2000, 6]);
});

it.each([[429, 4], [503, 2], [402, 1]])('bounds HTTP %i attempts on a later piece (#509)', async (status, attempts) => {
  const f = await start(200, ...Array(6).fill(status));
  await f.advance(5000);
  expect(f.posts).toEqual([2000, ...Array(attempts).fill(6)]);
  expect(f.session.error).toBe(status === 503 ? 'unknown' : 'quota-exceeded');
  expect(f.put).not.toHaveBeenCalled();
  f.session.end();
});

class Control {
  children: Control[] = [];
  click?: () => void;
  addEventListener(event: string, fn: () => void) { if (event === 'click') this.click = fn; }
  setAttribute() {}
  appendChild(child: Control) { this.children.push(child); }
  replaceChildren(...children: Control[]) { this.children = children; }
}

it.each(['cancel', 'unload', 'reselect'])('checks preview demand after a split refusal and %s (#509)', async action => {
  const { posts, getProvider } = transport([200, 429]);
  const column = new Control(), play = vi.fn(async () => {});
  const rows = initVoiceBrowserRows({
    getElementById: id => id === VOICE_BROWSER_IDS.voices ? column : null,
    createElementNS: () => new Control(),
  }, {
    prefs: { get: () => undefined, set() {} },
    listCatalog: async () => [{ provider: 'speechify', voices: [{ id: 'en-US/sam', label: 'Sam', locale: 'en-US' }] }],
    // Real samples are short. Extend this one to exercise the same click guard on a later piece.
    synthesizeSample: async (_, voice, sample, shouldSubmit) => (await getProvider().synthesize(
      'word '.repeat(400) + sample, { voice, signal: new AbortController().signal, shouldSubmit },
    )).audio,
    player: { play, setRate() {}, stop() {} },
  });
  await rows.load();
  const click = column.children[0].children[0].click!;
  click();
  await flush();
  expect(posts).toHaveLength(2);
  const first = [...posts];
  if (action === 'unload') rows.dispose();
  else click();
  if (action === 'reselect') click();
  await vi.advanceTimersByTimeAsync(1100);
  await flush();
  expect(posts).toEqual(action === 'reselect' ? [...first, first[1]] : first);
  expect(play).toHaveBeenCalledTimes(action === 'reselect' ? 1 : 0);
  if (action !== 'unload') rows.dispose();
});
