import { expect, it, vi } from 'vitest';
import { createFishSpeechProvider } from '../../../../src/core/providers/fishspeech';
import { kokoroAdapter } from '../../../../src/core/providers/local/kokoro';
import { createRemoteInterface } from '../../../../src/read-aloud/remote-interface';

const baseURL = 'https://speech.invalid';

it.each(['local', 'fishspeech'])('reports %s payment refusals at either sentence length without retrying (#562)', async id => {
  for (const body of [null, '{"error":"insufficient_quota"}']) {
    const fetch = vi.fn(async () => new Response(body, { status: 402 }));
    const provider = id === 'local' ? kokoroAdapter.create(baseURL, { fetch }) : createFishSpeechProvider({ baseURL }, { fetch });
    const remote = createRemoteInterface({ getProvider: () => provider, cacheVersion: () => '', listCatalog: async () => [] });
    for (const text of ['Hello!', 'Longer sentence.']) {
      const result = await remote.getAudio({ text }, { id: id + '::sam' });
      expect(result).toMatchObject({ audio: null, error: 'quota-exceeded' });
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    if (id === 'local') await expect(provider.checkWordTimestamps!('sam')).rejects.toMatchObject({ kind: 'quota' });
  }
});
