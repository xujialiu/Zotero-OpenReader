import { expect, it, vi } from 'vitest';
import { createMemoryCache } from '../../src/core/memory-cache';
import { createOpenRouterProvider } from '../../src/core/providers/openrouter';
import { createRemoteInterface, WHOLE_SEGMENT_END_SECONDS } from '../../src/read-aloud/remote-interface';
import { encodeVoiceId } from '../../src/read-aloud/voice-catalog';

it('maps cached OpenRouter timings to each document and keeps untimed Models separate (#667)', async () => {
  const timed = 'fish-audio/s3-pro:free';
  const plain = 'fish-audio/untimed';
  const models = [timed, plain].map(id => ({ id, output_modalities: [{ type: 'speech', supported_parameters: {
    response_format: { values: ['mp3'] },
    ...(id === timed && { timestamp_granularities: { values: ['word'] } }),
  } }] }));
  const speech = vi.fn((body: { timestamp_granularities?: string[] }) =>
    body.timestamp_granularities?.includes('word')
      ? Response.json({ audio: btoa('audio'), media_type: 'audio/mpeg', words: [
        { text: 'Doctor', start: 0, end: 0.4 },
        { text: 'Smith', start: 0.4, end: 0.8 },
      ] })
      : new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } }));
  const fetch: typeof globalThis.fetch = async (_url, init) => init?.method === 'POST'
    ? speech(JSON.parse(String(init.body))) : Response.json({ data: models });
  const cache = createMemoryCache({ maxBytes: 1024 });
  const remote = createRemoteInterface({
    listCatalog: async () => [],
    getProvider: () => createOpenRouterProvider({ apiKey: 'fixture' }, { fetch }),
    cache: () => cache,
    cacheVersion: () => 'v1',
    replacements: text => ({ spans: text.startsWith('Dr.') ? [{ from: 0, to: 3, text: 'Doctor', row: 0 }] : [] }),
  });
  const read = (model: string, text: string) =>
    remote.getAudio({ text }, { id: encodeVoiceId('openrouter', model + '#') });

  const first = await read(timed, 'Dr. Smith');
  expect(first.timestamps).toEqual([
    { start: 0, end: 0.4, charStart: 0, charEnd: 3 },
    { start: 0.4, end: 0.8, charStart: 4, charEnd: 9 },
  ]);
  const replay = await read(timed, 'Doctor Smith');
  expect(replay.audio).toBe(first.audio);
  expect(replay.timestamps).toEqual([
    { start: 0, end: 0.4, charStart: 0, charEnd: 6 },
    { start: 0.4, end: 0.8, charStart: 7, charEnd: 12 },
  ]);
  expect(speech).toHaveBeenCalledOnce();
  expect((await read(plain, 'Dr. Smith')).timestamps).toEqual([
    { start: 0, end: WHOLE_SEGMENT_END_SECONDS, charStart: 0, charEnd: 9 },
  ]);
  expect(speech).toHaveBeenCalledTimes(2);
});
