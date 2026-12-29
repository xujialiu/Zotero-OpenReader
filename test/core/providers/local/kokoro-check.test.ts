import { expect, it } from 'vitest';
import { kokoroAdapter } from '../../../../src/core/providers/local/kokoro';
import { collectCatalog } from '../../../../src/read-aloud/catalog';
import { createRemoteInterface } from '../../../../src/read-aloud/remote-interface';
import type { VoiceCatalogSnapshot } from '../../../../src/read-aloud/voice-catalog';
import { testConnection } from '../../../../src/ui/prefs-pane';

const baseURL = 'https://speech.invalid';

it.each([
  { body: { error: 'gateway' }, valid: false },
  { body: { voices: {} }, valid: false },
  { body: { voices: [null, ' ', { name: 'No ID' }] }, valid: false },
  { body: { voices: [] }, valid: true },
])('only relaxes Only favorites on a confirmed empty Kokoro list ($body, #572)', async ({ body, valid }) => {
  const local = kokoroAdapter.create(baseURL, { fetch: async () => Response.json(body) });
  const system = { ...local, id: 'system' as const, listVoices: async () => [{ id: 'Ava', label: 'Ava', locale: 'en-US' }] };
  const getProvider = (id: string) => id === 'local' ? local : system;
  const remote = createRemoteInterface({
    getProvider, cacheVersion: () => '', catalogProviders: () => ['local', 'system'],
    getFavoriteVoices: () => ['local::af_bella'],
    listCatalog: onListed => collectCatalog(['local', 'system'], getProvider, undefined, { onListed }),
  });
  let catalog!: VoiceCatalogSnapshot;
  await remote.discoverVoices(snapshot => { catalog = snapshot; });
  expect(catalog.sources.local).toBe(valid ? 'ready' : 'failed');
  expect(catalog.offered.map(voice => voice.label)).toEqual(valid ? ['Ava'] : []);
  expect((await testConnection(local)).ok).toBe(valid);
});

const word = { word: 'Test', start_time: 0, end_time: 0.4 };
const audio = 'AQI=';
const check = (reply: () => Response) => testConnection(kokoroAdapter.create(baseURL, {
  fetch: async url => String(url).endsWith('/voices') ? Response.json({ voices: ['af_bella'] }) : reply(),
}));

it.each([
  ['interrupted body', () => new Response(new ReadableStream({ start(c) { c.error(new TypeError('lost')); } }))],
  ['unavailable service', () => new Response(null, { status: 503 })],
  ['bad request', () => new Response(null, { status: 400 })],
  ['no content', () => new Response(null, { status: 204 })],
  ['invalid JSON', () => new Response('{', { headers: { 'Content-Type': 'application/json' } })],
  ['sign-in page', () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } })],
  ['missing audio', () => Response.json({ timestamps: [word] })],
  ['empty audio', () => Response.json({ audio: ' ', timestamps: [word] })],
  ['invalid base64', () => Response.json({ audio: 'bad!', timestamps: [word] })],
] as const)('rejects the Kokoro connection check on %s (#577)', async (_, reply) => {
  expect((await check(reply)).ok).toBe(false);
});

it.each([
  [{ ...word, start_time: -0.01 }, true],
  [{ ...word, word: 'Other' }, false],
  [{ ...word, end_time: 0 }, false],
  [{ ...word, start_time: 1 }, false],
] as const)('requires a usable timing for Test with %o (#577)', async (mark, available) => {
  const result = await check(() => Response.json({ audio, timestamps: [mark] }));
  expect(result.ok).toBe(true);
  expect(result.message).toContain(available ? 'Word timestamps available' : 'No word timestamps');
});

it.each([404, 405])('keeps older Kokoro services without the captioned endpoint (%i, #577)', async status => {
  const result = await check(() => new Response(null, { status }));
  expect(result.ok).toBe(true);
  expect(result.message).toContain('No word timestamps');
});
