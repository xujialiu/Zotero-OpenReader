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
