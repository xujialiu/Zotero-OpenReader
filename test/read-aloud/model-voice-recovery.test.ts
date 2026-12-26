import { expect, it, vi } from 'vitest';
import { createProvider } from '../../src/core/providers/factory';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';
import { audioIdentity, DEFAULTS } from '../../src/core/settings';
import { createDocumentVoices } from '../../src/core/document-voices';

it.each(['compatible', 'openrouter'] as const)('reports a missing %s selection even for short sentences and retries it (#471)', async id => {
  let present = true;
  const posted: string[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      posted.push(JSON.parse(String(init.body)).input);
      return new Response('clip', { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    const name = present ? 'old' : 'new';
    return Response.json({ data: id === 'compatible' ? [{ id: name + '-tts' }] : [{ id: 'demo/speech', output_modalities: [
      { type: 'speech', supported_parameters: { voice: { values: [name] }, response_format: { values: ['mp3'] } } },
    ] }] });
  };
  const settings = structuredClone(DEFAULTS);
  Object.assign(settings.compatible, { baseURL: 'https://fixture.invalid', voices: 'eve' });
  settings.openrouter.apiKey = 'fixture';
  const make = () => createProvider(id, settings, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const [row] = await make().listVoices();
  const values = new Map<string, unknown>();
  const docs = createDocumentVoices({ get: k => values.get(k), set: (k, v) => { values.set(k, v); } });
  const saved = docs.choose('user/ABCDEFGH', { id: id + '::' + row.id, lang: row.locale });
  const log = vi.fn(), onSilence = vi.fn();
  const deps = { listCatalog: async () => [], getProvider: make, cacheVersion: () => 'v1', log };
  const plain = createRemoteInterface(deps);
  const keyed = createRemoteInterface({ ...deps, audioIdentity: (p, v) => audioIdentity(settings, p, v, fetch) });
  expect((await keyed.getAudio({ text: 'First sentence.' }, saved.voice)).audio?.size).toBe(4);
  present = false;
  await make().listVoices();
  for (const source of [plain, keyed]) for (const text of ['Hello!', 'A longer sentence.']) {
    expect(await source.getAudio({ text }, saved.voice, { onSilence })).toMatchObject({ audio: null, error: 'unknown' });
    expect(log.mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'unavailable-choice' });
  }
  expect(onSilence).not.toHaveBeenCalled();
  expect(posted).toEqual(['First sentence.']);
  expect(docs.open('user/ABCDEFGH')).toEqual(saved);
  present = true;
  await make().listVoices();
  expect((await keyed.getAudio({ text: 'Hello!' }, saved.voice)).audio?.size).toBe(4);
  expect(posted).toEqual(['First sentence.', 'Hello!']);
});
