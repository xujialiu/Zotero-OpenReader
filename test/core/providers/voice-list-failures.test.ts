import { expect, it, vi } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { createSpeechifyProvider } from '../../../src/core/providers/speechify';
import type { ProviderId, TTSProvider } from '../../../src/core/providers/types';
import { DEFAULTS } from '../../../src/core/settings';
import { collectCatalog } from '../../../src/read-aloud/catalog';
import { createRemoteInterface } from '../../../src/read-aloud/remote-interface';
import type { VoiceCatalogSnapshot } from '../../../src/read-aloud/voice-catalog';

const settings = structuredClone(DEFAULTS);
settings.azure.apiKey = settings.speechify.apiKey = settings.cloudflare.apiToken = 'fixture';
settings.cloudflare.accountId = 'fixture';

// A confirmed empty list permits the fallback to System. A failed listing
// leaves the favorite unresolved until the next successful discovery (#676).
function fixture(id: ProviderId, speaker: string) {
  const favorite = id + '::' + speaker;
  let body: unknown;
  const provider = createProvider(id, settings, {
    fetch: async () => Response.json(body), newRequestId: () => '', getWebSocket: () => WebSocket,
  });
  const system: TTSProvider = {
    id: 'system', capabilities: { wordTimestamps: false },
    listVoices: async () => [{ id: 'sam', label: 'Sam', locale: 'en-US' }],
    synthesize: vi.fn(),
  };
  const ids = [id, 'system'] as const;
  const getProvider = (source: ProviderId) => source === id ? provider : system;
  const remote = createRemoteInterface({
    getProvider, cacheVersion: () => '', catalogProviders: () => ids,
    getFavoriteVoices: () => [favorite],
    listCatalog: onListed => collectCatalog(ids, getProvider, undefined, { onListed }),
  });
  async function discover(reply: unknown) {
    body = reply;
    let snapshot!: VoiceCatalogSnapshot;
    await remote.discoverVoices(result => { snapshot = result; });
    return {
      state: snapshot.sources[id], offered: snapshot.offered.map(v => v.id),
      unresolved: snapshot.unresolvedFavorites, published: snapshot.published.map(v => v.id),
    };
  }
  return { discover, favorite };
}

const azure = { ShortName: 'en-US-AvaNeural', Locale: 'en-US' };
const speechify = { id: 'ava', locale: 'en-US' };
const melo = { name: '@cf/myshell-ai/melotts' };

for (const [id, speaker, failed, row, list] of [
  ['azure', azure.ShortName, [{}], azure, (voices: unknown[]) => voices],
  ['speechify', 'en-US/ava', { voices: [], has_more: true }, speechify, (voices: unknown[]) => ({ voices })],
  ['fishspeech', 'ava', { success: false, reference_ids: [] }, 'ava', (reference_ids: unknown[]) => ({ success: true, reference_ids })],
  ['cloudflare', melo.name + '/en', { success: false, result: [] }, melo, (result: unknown[]) => ({ success: true, result })],
  ['local', 'af_bella', { voices: [{}] }, 'af_bella', (voices: unknown[]) => ({ voices })],
] as const) {
  it(id + ' keeps Only favorites on after a failed listing and recovers on refresh', async () => {
    const { discover, favorite } = fixture(id, speaker);
    const initial = await discover(list([row]));
    expect(initial).toMatchObject({ state: 'ready', offered: [favorite] });
    expect(await discover(failed)).toEqual({ state: 'failed', offered: [], unresolved: [id], published: ['system::sam'] });
    expect(await discover(list([null, {}, row]))).toEqual(initial);
    expect(await discover(list([]))).toMatchObject({ state: 'ready', offered: ['system::sam'] });
  });
}

it.each([
  ['azure', [{ ShortName: ' ', Locale: 'en-US' }]],
  ['azure', [{ ShortName: 'unknown' }]],
  ['speechify', { voices: [{ id: ' ' }] }],
  ['speechify', { voices: [speechify], has_more: true, next_cursor: null }],
  ['fishspeech', { reference_ids: [' '] }],
  ['fishspeech', { success: false, reference_ids: ['ava'] }],
  ['cloudflare', { result: [{ name: ' ' }] }],
  ['cloudflare', { success: false, result: [melo] }],
] as const)('%s does not publish an unusable or incomplete listing (%#)', async (id, reply) => {
  expect(await fixture(id, 'saved').discover(reply)).toMatchObject({ state: 'failed', offered: [], published: ['system::sam'] });
});

it('accepts a Cloudflare list containing only an unsupported Model', async () => {
  const { discover } = fixture('cloudflare', melo.name + '/en');
  expect(await discover({ result: [{ name: '@cf/new/model' }] })).toMatchObject({ state: 'ready', offered: ['system::sam'] });
});

it.each(['cycle', 'unfinished', 'complete'])('checks the end of a Speechify listing (%s)', async mode => {
  let calls = 0;
  const provider = createSpeechifyProvider(settings.speechify, { fetch: async () => {
    const page = ++calls;
    return Response.json({
      voices: [{ id: 'voice' + page }], has_more: mode !== 'complete' || page < 25,
      next_cursor: String(mode === 'cycle' ? page % 2 : page),
    });
  } });
  if (mode === 'complete') expect(await provider.listVoices()).toHaveLength(25);
  else await expect(provider.listVoices()).rejects.toThrow(/Speechify/);
  expect(calls).toBe(mode === 'cycle' ? 3 : 25);
});
