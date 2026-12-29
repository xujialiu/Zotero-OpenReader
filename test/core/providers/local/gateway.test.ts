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

it.each([404, 503, 200])('withdraws Kokoro fallback after the last consumer leaves (HTTP %i, #568)', async status => {
  for (const mode of ['Stop', 'abort', 'shared']) {
    let wanted = true;
    const controller = new AbortController();
    const fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith('captioned_speech')) {
        if (mode === 'abort') controller.abort();
        else wanted = false;
        return Response.json({}, { status });
      }
      return new Response('speech');
    });
    const provider = kokoroAdapter.create(baseURL, { fetch });
    const speech = provider.synthesize('Hello!', {
      voice: 'sam', signal: controller.signal, shouldSubmit: () => wanted || mode === 'shared',
    });
    if (mode === 'shared') {
      expect(await (await speech).audio.text()).toBe('speech');
      expect(fetch).toHaveBeenCalledTimes(2);
    } else {
      await expect(speech).rejects.toMatchObject({ kind: 'network' });
      expect(fetch).toHaveBeenCalledOnce();
    }
  }
});
