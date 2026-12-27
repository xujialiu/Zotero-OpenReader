import { expect, it } from 'vitest';
import { migrateCompatible } from '../../src/core/compatible-migration';
import { createDocumentVoices, readDefaultVoice } from '../../src/core/document-voices';
import { compatibleVoicePrefix } from '../../src/core/providers/compatible-voice';
import { createProvider } from '../../src/core/providers/factory';
import { COMPATIBLE_MIGRATION, loadSettings, PREF_PREFIX as P, type PrefsBackend } from '../../src/core/settings';
import { parseFavoriteVoices } from '../../src/read-aloud/favorites';

const original = 'https://original.invalid', other = 'https://replacement.invalid';
const prefix = compatibleVoicePrefix(original);
const literal = '@model/demo-tts/eve';
const same = prefix.slice(0, -1) + '!' + literal;
const foreign = compatibleVoicePrefix(other).slice(0, -1) + '~' + literal;
const globalKey = P + 'readAloud.defaultVoice', favorites = P + 'readAloud.favoriteVoices';
const memory = P + 'readAloud.memory', doc = P + 'documentVoices.user/READER01';
const voice = (name: string) => ({ id: 'compatible::' + name, lang: 'mul' });
const record = (name: string) => JSON.stringify({ voice: voice(name), manual: true, ts: 12 });

function fixture(choices: Record<string, string>) {
  const values = new Map<string, unknown>(Object.entries({
    [P + 'compatible.enabled']: true, [P + 'compatible.baseURL']: original,
    [P + 'compatible.model']: 'other-tts', [P + 'compatible.voices']: [same, foreign, literal, 'eve'].join(','),
    ...choices,
  }));
  const prefs: PrefsBackend = {
    get: k => values.get(k), has: k => values.has(k), set: (k, v) => { values.set(k, v); },
    keys: p => [...values.keys()].filter(k => k.startsWith(p)),
  };
  function interrupt(key: string, after = false) {
    expect(() => migrateCompatible({ ...prefs, set(k, v) {
      if (k !== key || after) prefs.set(k, v);
      if (k === key) throw Error('interrupted');
    } })).toThrow('interrupted');
    expect(loadSettings(prefs).compatible.enabled).toBe(false);
  }
  return { prefs, values, interrupt };
}

// Reopen the document against the actual Compatible catalog and record speech only.
async function requests(prefs: PrefsBackend, useOtherServer = false) {
  const settings = loadSettings(prefs);
  if (useOtherServer) Object.assign(settings.compatible, { baseURL: other, model: '', voices: 'eve,' + literal });
  const address = settings.compatible.baseURL;
  const posts: string[][] = [];
  const provider = createProvider('compatible', settings, {
    fetch: async (url, init) => {
      if (url === address + '/v1/models') return Response.json({ data: [{ id: 'demo-tts' }] });
      expect(url).toBe(address + '/v1/audio/speech');
      const { model, voice } = JSON.parse(String(init?.body));
      posts.push([model, voice]);
      return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
    },
    getWebSocket: () => WebSocket, newRequestId: () => '',
  });
  const saved = createDocumentVoices(prefs).open('user/READER01')!.voice;
  const rows = await provider.listVoices();
  const collision = useOtherServer ? foreign : compatibleVoicePrefix(address).slice(0, -1) + '!' + literal;
  expect(rows.some(r => r.id === collision)).toBe(true);
  const row = rows.find(r => voice(r.id).id === saved.id);
  if (row) await provider.synthesize('Target.', { voice: row.id, signal: new AbortController().signal });
  return posts;
}

for (const key of [globalKey, doc]) {
  it.each([false, true])('retains the literal speaker in ' + key + ' after interruption=%s (#468)', async interrupted => {
    for (const name of [same, foreign]) {
      const { prefs, interrupt } = fixture({ [key]: key === doc ? record(name) : JSON.stringify(voice(name)) });
      if (interrupted) interrupt(key);
      migrateCompatible(prefs);
      expect.soft(await requests(prefs, true)).toEqual([]);
      expect.soft(await requests(prefs)).toEqual([['other-tts', name]]);
    }
  });
}

it.each([same, 'eve'])('retains the original server for %s when the address changes before a retry (#468)', async name => {
  const { prefs, interrupt } = fixture({ [globalKey]: JSON.stringify(voice(literal)), [doc]: record(name) });
  interrupt(doc);
  prefs.set(P + 'compatible.baseURL', other);
  migrateCompatible(prefs);
  expect(loadSettings(prefs).compatible.baseURL).toBe(other);
  expect.soft(await requests(prefs)).toEqual([]);
  prefs.set(P + 'compatible.baseURL', original);
  expect(await requests(prefs)).toEqual([['other-tts', name]]);
});

it('distinguishes identical IDs on opposite sides of a partial write across two retries (#468)', async () => {
  const second = P + 'documentVoices.user/READER02';
  const { prefs, values, interrupt } = fixture({
    [globalKey]: JSON.stringify(voice(literal)), [memory]: JSON.stringify({ voice: voice(foreign), speed: 1.5 }),
    [favorites]: JSON.stringify([voice(literal).id, voice(same).id, voice(foreign).id, 'azure::a']),
    [doc]: record(literal), [second]: record(same),
  });
  interrupt(favorites);
  expect(readDefaultVoice(prefs)).toEqual(voice(same));
  interrupt(doc, true);
  expect(prefs.get(doc)).toBe(prefs.get(second));
  expect(String(prefs.get(COMPATIBLE_MIGRATION))).not.toMatch(/READER|@model|https:/);
  migrateCompatible(prefs);
  expect(readDefaultVoice(prefs)).toEqual(voice(same));
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([
    voice(same).id, voice(prefix + same).id, voice(prefix + foreign).id, 'azure::a',
  ]);
  expect(JSON.parse(String(prefs.get(memory)))).toEqual({ voice: voice(prefix + foreign), speed: 1.5 });
  expect(prefs.get(doc)).toBe(record(same));
  expect(prefs.get(second)).toBe(record(prefix + same));
  expect(await requests(prefs)).toEqual([['other-tts', literal]]);
  const completed = [...values];
  expect(migrateCompatible(prefs)).toBeNull();
  expect([...values]).toEqual(completed);
});

const old = { official: false, conflict: false, stamp: 1 };
it('keeps a full-length converted speaker that could never have fit as a raw ID (#468)', () => {
  const name = literal.padEnd(2036, 'x');
  const tagged = prefix.slice(0, -1) + '!' + name;
  const { prefs } = fixture({ [COMPATIBLE_MIGRATION]: JSON.stringify(old),
    [globalKey]: JSON.stringify(voice('eve')), [doc]: record(tagged) });
  migrateCompatible(prefs);
  expect(createDocumentVoices(prefs).open('user/READER01')).toEqual({ voice: voice(tagged), manual: true, ts: 12 });
});

it('does not apply a previous conversion to a different value at the same key (#468)', async () => {
  const { prefs, interrupt } = fixture({ [globalKey]: JSON.stringify(voice(literal)), [doc]: record('eve') });
  interrupt(doc);
  prefs.set(globalKey, JSON.stringify(voice(foreign)));
  migrateCompatible(prefs);
  expect(readDefaultVoice(prefs)!.id).toContain('@unavailable:');
  expect(await requests(prefs)).toEqual([['other-tts', 'eve']]);
});

it('requires a new pick for unproven tags in an older checkpoint, including after another interruption (#468)', async () => {
  const { prefs, interrupt } = fixture({
    [COMPATIBLE_MIGRATION]: JSON.stringify(old), [globalKey]: JSON.stringify(voice(same)),
    [favorites]: JSON.stringify([voice(same).id, voice(foreign).id, voice(prefix + 'eve').id]),
    [memory]: JSON.stringify({ voice: voice('eve') }), [doc]: record(foreign),
  });
  interrupt(memory);
  migrateCompatible(prefs);
  expect.soft(await requests(prefs, true)).toEqual([]);
  expect.soft(await requests(prefs)).toEqual([]);
  const saved = createDocumentVoices(prefs).get('user/READER01')!;
  expect(saved).toMatchObject({ manual: true, ts: 12 });
  expect(saved.voice.id).toContain('@unavailable:');
  expect(readDefaultVoice(prefs)!.id).toContain('@unavailable:');
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([readDefaultVoice(prefs)!.id, saved.voice.id, voice(prefix + 'eve').id]);
});

it.each(['done', JSON.stringify({ ...old, cleanup: true })])('leaves completed choices intact with marker %s (#468)', async marker => {
  const { prefs } = fixture({ [COMPATIBLE_MIGRATION]: marker, [globalKey]: JSON.stringify(voice(same)),
    [doc]: record(foreign), [favorites]: JSON.stringify([voice(same).id, voice(foreign).id]) });
  migrateCompatible(prefs);
  expect(readDefaultVoice(prefs)).toEqual(voice(same));
  expect(prefs.get(doc)).toBe(record(foreign));
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([voice(same).id, voice(foreign).id]);
  expect(await requests(prefs, true)).toEqual([['demo-tts', 'eve']]);
});
