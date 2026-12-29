import { expect, it } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { compatibleVoicePrefix } from '../../../src/core/providers/compatible-voice';
import { audioIdentity, DEFAULTS, PREF_PREFIX } from '../../../src/core/settings';
import { createDocumentVoices, parseVoice, readDefaultVoice, writeDefaultVoice } from '../../../src/core/document-voices';
import { applyBackup, createBackup, parseBackup, serializeBackup } from '../../../src/core/settings-backup';
import { mergeSharedSettings } from '../../../src/core/settings-sync';
import { convertCompatibleBackup } from '../../../src/core/compatible-migration';

const baseURL = 'https://fixture.invalid';
const prefix = compatibleVoicePrefix(baseURL);
const literal = '@model/demo-tts/eve';
const signal = new AbortController().signal;

it('keeps every old raw name outside the new escape and pair IDs, including nested names (#468)', async () => {
  const posts: string[][] = [];
  const names = ['eve', literal, '@model//p/demo-tts/eve'];
  for (let n = 1; n <= 5; n++) names.push('@model//v/'.repeat(n) + literal);
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'demo-tts' }] });
    const { model, voice } = JSON.parse(String(init?.body));
    posts.push([model, voice]);
    return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  const make = (model: string, server = baseURL) => createProvider('compatible', { ...DEFAULTS,
    compatible: { ...DEFAULTS.compatible, model, baseURL: server, voices: names.join(',') },
  }, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' });
  const fixed = make('other-tts'), all = make('');
  const raw = await fixed.listVoices(), pairs = await all.listVoices();
  const ids = new Set([...raw, ...pairs].map(row => row.id));
  expect(ids.size).toBe(names.length * 2);
  for (const name of names.slice(1)) {
    const old = prefix + name;
    expect.soft(ids.has(old)).toBe(false);
    for (const provider of [fixed, all]) {
      await expect.soft(provider.synthesize('Read.', { voice: old, signal })).rejects.toThrow();
    }
    await expect.soft(fixed.checkSynthesis!(old, signal)).rejects.toThrow();
  }
  expect(posts).toEqual([]);
  for (const [index, name] of names.entries()) {
    const id = raw[index].id, pair = pairs[index].id;
    await expect(all.synthesize('Read.', { voice: id, signal })).rejects.toThrow();
    await expect(fixed.synthesize('Read.', { voice: pair, signal })).rejects.toThrow();
    await expect(make('other-tts', 'https://other.invalid').synthesize('Read.', { voice: id, signal })).rejects.toThrow();
    await expect(make('', 'https://other.invalid').synthesize('Read.', { voice: pair, signal })).rejects.toThrow();
    await fixed.synthesize('Read.', { voice: id, signal });
    await all.synthesize('Read.', { voice: pair, signal });
    expect(posts.slice(-2)).toEqual([['other-tts', name], ['demo-tts', name]]);
  }
  expect(posts).toHaveLength(names.length * 2);
});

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
  // All three scopes preserve the exact server digest. The type is outside the name.
  expect(ids.every(id => id.startsWith(prefix.slice(0, -1)))).toBe(true);
  expect(raw[1].id.startsWith(prefix)).toBe(false);
  expect(pairs[0].id.startsWith(prefix)).toBe(false);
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

it('preserves literal names from before server scoping even when they spell entire new IDs (#468)', async () => {
  const provider = 'compatible::';
  const get = async (model: string, voices: string[]) => createProvider('compatible', { ...DEFAULTS, compatible: {
    ...DEFAULTS.compatible, model, baseURL, voices: voices.join(','),
  } }, { fetch: async () => Response.json({ data: [{ id: 'demo-tts' }] }), getWebSocket: () => WebSocket, newRequestId: () => '' }).listVoices();
  const [speaker] = await get('other-tts', [literal]);
  const [pair] = await get('', ['eve', literal]);
  for (const raw of [speaker.id, pair.id]) {
    const [listed] = await get('other-tts', [raw]);
    const settings = convertCompatibleBackup({
      'compatible.baseURL': baseURL, 'compatible.model': 'other-tts', 'compatible.voices': raw,
      'readAloud.defaultVoice': JSON.stringify({ id: provider + raw, lang: 'mul' }),
      'readAloud.favoriteVoices': JSON.stringify([provider + raw]),
    }).settings;
    expect(JSON.parse(String(settings['readAloud.defaultVoice'])).id).toBe(provider + listed.id);
    expect(JSON.parse(String(settings['readAloud.favoriteVoices']))).toEqual([provider + listed.id]);
    expect(convertCompatibleBackup(settings).settings).toEqual(settings);
  }
});

it('round trips typed scopes, old ambiguous records and the full raw speaker budget (#468)', async () => {
  const doc = 'user/ABCDEFGH', key = 'documentVoices.' + doc;
  const long = literal.padEnd(2036, 'x');
  const make = (model: string) => createProvider('compatible', { ...DEFAULTS, compatible: {
    ...DEFAULTS.compatible, model, baseURL, voices: ['eve', literal, long, long + 'x'].join(','),
  } }, { fetch: async () => Response.json({ data: [{ id: 'demo-tts' }] }), getWebSocket: () => WebSocket, newRequestId: () => '' });
  const concrete = await make('demo-tts').listVoices(), all = await make('').listVoices();
  expect(concrete).toHaveLength(3);
  expect(all).toHaveLength(3);
  const prefs = () => {
    const values = new Map<string, unknown>([[PREF_PREFIX + 'compatible.baseURL', baseURL]]);
    return { get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v); },
      keys: (p: string) => [...values.keys()].filter(k => k.startsWith(p)) };
  };
  for (const id of [concrete[2].id, all[0].id, all[2].id, prefix + literal, prefix + '@model//v/' + long, prefix + '@model//p/demo-tts/eve']) {
    const choice = { id: 'compatible::' + id, lang: 'mul' }, a = prefs(), b = prefs();
    writeDefaultVoice(a, choice);
    a.set(PREF_PREFIX + 'readAloud.favoriteVoices', JSON.stringify([choice.id]));
    const original = createDocumentVoices(a, () => 123).choose(doc, choice);
    const backup = createBackup(a);
    applyBackup(b, parseBackup(serializeBackup(backup)), 234);
    expect(readDefaultVoice(b)).toEqual(choice);
    expect(createDocumentVoices(b).get(doc)).toEqual({ ...original, ts: 234 });
    expect(b.get(PREF_PREFIX + 'readAloud.favoriteVoices')).toEqual(JSON.stringify([choice.id]));
    const stamps = { 'readAloud.favoriteVoices': 123, 'readAloud.defaultVoice': 123 };
    const sent = mergeSharedSettings({ values: backup.settings, stamps, machine: 'A' }, []);
    const synced = mergeSharedSettings({ values: {}, stamps: {}, machine: 'B' }, sent.items);
    expect(Object.fromEntries(synced.adopt.map(item => [item.key, item.value]))).toMatchObject({
      [key]: JSON.stringify(original), 'readAloud.favoriteVoices': JSON.stringify([choice.id]),
      'readAloud.defaultVoice': JSON.stringify(choice),
    });
  }
});

it('resolves an explicitly tagged pair after its colliding literal disappears, including cold starts (#602)', async () => {
  const posts: unknown[] = [];
  const make = (voices: string, server = baseURL, model = '') => {
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'demo-tts' }] });
      posts.push(JSON.parse(String(init?.body)));
      return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
    };
    const settings = { ...DEFAULTS, compatible: { ...DEFAULTS.compatible, voices, baseURL: server, model } };
    return {
      ...createProvider('compatible', settings, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' }),
      identity: (id: string) => audioIdentity(settings, 'compatible', id, fetch),
    };
  };
  const initial = make('eve,' + literal);
  const [pair] = await initial.listVoices();
  const read = (provider: typeof initial, voice = pair.id) => provider.synthesize('Read.', { voice, signal });
  const after = make('eve'), current = await after.listVoices();
  expect(current).toHaveLength(1);
  expect(current[0].id).toBe(prefix + literal);
  expect(after.identity(pair.id)).toBe(after.identity(current[0].id));
  expect(() => initial.identity(current[0].id)).toThrow();
  await expect(read(initial, current[0].id)).rejects.toMatchObject({ kind: 'unavailable-choice' });
  for (const removed of [make('amy'), make('eve', 'https://other.invalid'), make('eve', baseURL, 'demo-tts')]) {
    await expect(read(removed)).rejects.toMatchObject({ kind: 'unavailable-choice' });
  }
  expect(posts).toEqual([]);
  await read(after);
  await read(make('eve'));
  expect(posts).toEqual(Array(2).fill(expect.objectContaining({ model: 'demo-tts', voice: 'eve' })));
});
