import { expect, it } from 'vitest';
import { parseVoice } from '../../../src/core/document-voices';
import { createProvider } from '../../../src/core/providers/factory';
import { ALL_MODELS } from '../../../src/core/providers/model-list';
import { audioIdentity, DEFAULTS } from '../../../src/core/settings';

const model = 'mimo-v2.5-tts';
const literal = '@model/mimo-v2.5-tts/Mia';
const signal = new AbortController().signal;

function fixture(voices: string[]) {
  const posts: string[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ data: [{ id: model }, { id: 'mimo-v3-tts' }] });
    posts.push(JSON.parse(String(init.body)).audio.voice);
    return Response.json({ choices: [{ message: { audio: { data: 'YQ==' } } }] });
  };
  const make = (model: string) => {
    const settings = { ...DEFAULTS, mimo: { ...DEFAULTS.mimo, model, apiKey: 'fixture', voices: voices.join(',') } };
    const provider = createProvider('mimo', settings, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
    return {
      list: () => provider.listVoices(),
      read: (voice: string) => provider.synthesize('Read.', { voice, signal }),
      identity: (voice: string) => audioIdentity(settings, 'mimo', voice, fetch),
      probe: (voice: string) => provider.checkSynthesis!(voice, signal),
    };
  };
  return { posts, make };
}

it('keeps MiMo literal speakers separate from Model pairs in both directions (#587)', async () => {
  const names = ['Mia', literal, '@model/mimo-v2.5-tts/' + literal, '@model/solo'];
  const { make, posts } = fixture(names);
  const fixed = make(model), raw = await fixed.list();
  const identities = raw.map(v => fixed.identity(v.id));
  const all = make(ALL_MODELS), pairs = await all.list();
  const ids = [...raw, ...pairs].map(v => v.id);
  expect(new Set(ids).size).toBe(names.length * 3);
  expect(ids).not.toContain(literal);
  expect(raw[0].id).toBe('Mia');
  expect(raw[3].id).toBe('@model/solo');
  expect(pairs[names.length].id).toBe('@model/mimo-v3-tts/Mia');
  for (const id of [literal, raw[1].id]) await expect(all.read(id)).rejects.toMatchObject({ kind: 'unavailable-choice' });
  for (const id of [literal, pairs[0].id]) {
    await expect(fixed.read(id)).rejects.toMatchObject({ kind: 'unavailable-choice' });
    await expect(fixed.probe(id)).rejects.toMatchObject({ kind: 'unavailable-choice' });
  }
  expect(posts).toEqual([]);
  for (const [index, name] of names.entries()) {
    expect(all.identity(pairs[index].id)).toBe(identities[index]);
    await fixed.read(raw[index].id);
    await all.read(pairs[index].id);
    expect(posts.slice(-2)).toEqual([name, name]);
  }
  await fixed.probe(raw[1].id);
  expect(posts.at(-1)).toBe(literal);
});

it('retains the original MiMo speaker budget and reopens a reserved name without a warm catalog (#587)', async () => {
  const long = literal.padEnd(2048 - 'mimo::'.length, 'x');
  const { make, posts } = fixture([long, long + 'x']);
  const raw = await make(model).list();
  expect(raw).toHaveLength(1);
  const pairs = await make(ALL_MODELS).list();
  expect(pairs).toHaveLength(2);
  for (const row of [...raw, ...pairs]) expect(parseVoice({ id: 'mimo::' + row.id, lang: 'mul' })).toBeTruthy();
  await make(model).read(raw[0].id);
  await make(ALL_MODELS).read(pairs[0].id);
  expect(posts).toEqual([long, long]);
});
