import { expect, it, vi } from 'vitest';
import { createMemoryCache } from '../../src/core/memory-cache';
import { createCloudflareProvider } from '../../src/core/providers/cloudflare';
import { createCompatibleProvider } from '../../src/core/providers/compatible';
import { createFishProvider } from '../../src/core/providers/fish';
import { createFishSpeechProvider } from '../../src/core/providers/fishspeech';
import { kokoroAdapter } from '../../src/core/providers/local/kokoro';
import { createMiMoProvider } from '../../src/core/providers/mimo';
import { createSpeechifyProvider } from '../../src/core/providers/speechify';
import { DEFAULTS } from '../../src/core/settings';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';

const baseURL = 'https://speech.invalid', apiKey = 'test';

function providers(fetch: typeof globalThis.fetch) {
  const deps = { fetch, wait: async () => {} };
  return {
    compatible: createCompatibleProvider({ baseURL, apiKey, model: 'demo', voices: 'eve' }, deps),
    mimo: createMiMoProvider({ ...DEFAULTS.mimo, apiKey }, deps),
    fish: createFishProvider({ ...DEFAULTS.fish, apiKey }, deps),
    fishspeech: createFishSpeechProvider({ baseURL }, deps),
    local: kokoroAdapter.create(baseURL, deps),
    speechify: createSpeechifyProvider({ apiKey }, deps),
    cloudflare: createCloudflareProvider({ apiToken: 'test', accountId: 'account' }, deps),
  };
}

it.each([
  ['compatible', 'eve'], ['mimo', 'Mia'], ['fish', 'mul/default'], ['fishspeech', 'sam'],
  ['local', 'af_bella'], ['speechify', 'en-US/sam'], ['cloudflare', '@cf/deepgram/aura-1/arcas'],
] as const)('surfaces %s gateway failures instead of skipping short speech (#591)', async (id, speaker) => {
  let status = 503, body = '';
  const provider = providers(async () => new Response(body, { status }))[id];
  const remote = createRemoteInterface({ getProvider: () => provider, cacheVersion: () => '', listCatalog: async () => [] });
  const onSilence = vi.fn();
  const read = (text: string) => remote.getAudio({ text }, { id: id + '::' + speaker }, { onSilence });
  for (status of [503, 504, 408, 502, 400]) {
    for (const text of ['Hello!', 'Longer sentence.']) {
      expect(await read(text)).toMatchObject({ audio: null, error: expect.any(String) });
    }
  }
  expect(onSilence).not.toHaveBeenCalled();
  body = 'input too short';
  expect((await read('Hi')).audio?.type).toBe('audio/wav');
  expect(onSilence).toHaveBeenCalledOnce();
  expect((await read('Longer sentence.')).audio).toBeNull();
});

it('can retry the same Compatible sentence after a login page and still handles Chatterbox (#591)', async () => {
  const fetch = vi.fn(async () => new Response(new Blob(['spoken'])))
    .mockResolvedValueOnce(new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }))
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  const provider = providers(fetch).compatible;
  const cache = createMemoryCache({ maxBytes: 8192 });
  const remote = createRemoteInterface({ getProvider: () => provider, cacheVersion: () => '', cache: () => cache, listCatalog: async () => [] });
  const read = (text: string) => remote.getAudio({ text }, { id: 'compatible::eve' });
  expect((await read('Hello!')).audio).toBeNull();
  expect((await read('1.')).audio?.type).toBe('audio/wav');
  expect(await (await read('Hello!')).audio?.text()).toBe('spoken');
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('does not confuse a reported Compatible outage with an unexplained Chatterbox 500 (#591)', async () => {
  const provider = providers(async () => Response.json({ error: { message: 'Upstream unavailable' } }, { status: 500 })).compatible;
  const remote = createRemoteInterface({ getProvider: () => provider, cacheVersion: () => '', listCatalog: async () => [] });
  expect((await remote.getAudio({ text: 'Hello!' }, { id: 'compatible::eve' })).audio).toBeNull();
});

it.each([
  ['plain text', () => new Response('Upstream unavailable', { status: 500 })],
  ['HTML', () => new Response('<html>Gateway error</html>', { status: 500, headers: { 'Content-Type': 'text/html' } })],
  ['detail', () => Response.json({ detail: 'Upstream unavailable' }, { status: 500 })],
  ['another error format', () => Response.json({ failure: 'Service offline' }, { status: 500 })],
  ['interrupted download', () => new Response(new ReadableStream({ start(c) { c.error(new TypeError('lost')); } }), { status: 500 })],
] as const)('reports a Compatible 500 with %s and can retry the same sentence (#640)', async (format, refusal) => {
  let offline = true;
  const provider = providers(async () => offline ? refusal() : new Response(new Blob(['spoken']))).compatible;
  const cache = createMemoryCache({ maxBytes: 8192 });
  const remote = createRemoteInterface({ getProvider: () => provider, cacheVersion: () => '', cache: () => cache, listCatalog: async () => [] });
  const onSilence = vi.fn();
  const read = (text: string) => remote.getAudio({ text }, { id: 'compatible::eve' }, { onSilence });
  for (const text of ['Hello!', 'Longer sentence.']) {
    expect(await read(text)).toMatchObject({ audio: null, error: format === 'interrupted download' ? 'network' : 'unknown' });
  }
  expect(onSilence).not.toHaveBeenCalled();
  offline = false;
  expect(await (await read('Hello!')).audio?.text()).toBe('spoken');
});

it.each([
  () => new Response(null, { status: 500 }),
  () => new Response('Input too short', { status: 500 }),
  () => Response.json({ detail: 'Input is too short.' }, { status: 500 }),
  () => Response.json({ detail: 'IndexError: Expected reduction dim 1 to have non-zero size' }, { status: 500 }),
  () => Response.json({ error: { message: 'Failure in alignment_stream_analyzer.py' } }, { status: 500 }),
])('keeps the Compatible tiny-input pause for a bare or recognized 500 (%#, #640)', async refusal => {
  const provider = providers(async () => refusal()).compatible;
  const remote = createRemoteInterface({ getProvider: () => provider, cacheVersion: () => '', listCatalog: async () => [] });
  const read = (text: string) => remote.getAudio({ text }, { id: 'compatible::eve' });
  expect((await read('1.')).audio?.type).toBe('audio/wav');
  expect((await read('Longer sentence.')).audio).toBeNull();
});
