import { expect, it } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { compatibleVoicePrefix } from '../../../src/core/providers/compatible-voice';
import { DEFAULTS } from '../../../src/core/settings';
import { parseVoice } from '../../../src/core/document-voices';
import { convertCompatibleBackup } from '../../../src/core/compatible-migration';

const baseURL = 'https://fixture.invalid';
const prefix = compatibleVoicePrefix(baseURL);
const literal = '@model/demo-tts/eve';
const signal = new AbortController().signal;

it('keeps literal names, their own reserved prefixes and Model pairs distinct on the wire (#468)', async () => {
  const posts: string[][] = [];
  const names = ['eve', literal, '@model//v/' + literal, '@model//p/demo-tts/eve', '@model/solo'];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'demo-tts' }, { id: 'other-tts' }] });
    const body = JSON.parse(String(init?.body));
    posts.push([body.model, body.voice]);
    return new Response('clip', { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  const make = (model: string, voices = names) => createProvider('compatible', { ...DEFAULTS, compatible: {
    ...DEFAULTS.compatible, baseURL, model, voices: voices.join(',') } }, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' });
  const concrete = make('other-tts'), raw = await concrete.listVoices();
  const all = make(''), pairs = await all.listVoices();
  const ids = [...raw, ...pairs].map(v => v.id);
  expect(new Set(ids).size).toBe(names.length * 3);
  expect(ids).not.toContain(prefix + literal);
  expect(ids.every(id => id.startsWith(prefix))).toBe(true);
  expect(raw[0].id).toBe(prefix + 'eve');
  expect(raw.at(-1)?.id).toBe(prefix + '@model/solo');
  expect(pairs.find(v => v.label === 'other-tts · eve')?.id).toBe(prefix + '@model/other-tts/eve');
  for (const [provider, forbidden] of [[concrete, pairs[0].id], [all, raw[1].id]] as const) {
    for (const voice of [forbidden, prefix + literal]) await expect(provider.synthesize('Speak.', { signal, voice })).rejects.toThrow();
  }
  expect(posts).toEqual([]);
  for (const [index, name] of names.entries()) {
    await concrete.synthesize('Speak.', { signal, voice: raw[index].id });
    await all.synthesize('Speak.', { signal, voice: pairs[index].id });
    expect(posts.slice(-2)).toEqual([['other-tts', name], ['demo-tts', name]]);
  }
  await concrete.checkSynthesis!(raw[1].id, signal);
  expect(posts.at(-1)).toEqual(['other-tts', literal]);
  const older = convertCompatibleBackup({ 'compatible.baseURL': baseURL, 'compatible.model': 'other-tts',
    'readAloud.defaultVoice': JSON.stringify({ id: 'compatible::' + literal, lang: 'mul' }),
    'readAloud.favoriteVoices': JSON.stringify(['compatible::' + literal]) }).settings;
  expect(JSON.parse(String(older['readAloud.defaultVoice'])).id).toBe('compatible::' + raw[1].id);
  expect(JSON.parse(String(older['readAloud.favoriteVoices']))).toEqual(['compatible::' + raw[1].id]);
  expect(convertCompatibleBackup(older).settings).toEqual(older);
  const long = literal.padEnd(2036, 'x');
  const [v] = await make('other-tts', [long]).listVoices();
  expect(parseVoice({ id: 'compatible::' + v.id, lang: 'mul' })).toBeTruthy();
  expect((await make('', ['eve']).listVoices())[0].id).toBe(prefix + literal);
});
