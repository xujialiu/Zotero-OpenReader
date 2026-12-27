import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { convertCompatibleBackup, migrateCompatible } from '../../src/core/compatible-migration';
import { createDocumentVoices, documentVoiceSettings, readDefaultVoice, writeDefaultVoice } from '../../src/core/document-voices';
import { compatibleVoicePrefix, OFFICIAL_ADDRESS } from '../../src/core/providers/compatible-voice';
import { createProvider } from '../../src/core/providers/factory';
import { COMPATIBLE_MIGRATION, loadSettings, PREF_PREFIX as P, type PrefsBackend } from '../../src/core/settings';
import { applyBackup, BACKUP_FORMAT, createBackup, parseBackup, serializeBackup } from '../../src/core/settings-backup';
import { mergeSharedSettings } from '../../src/core/settings-sync';
import { parseFavoriteVoices, serializeFavoriteVoices, toggleFavoriteVoice } from '../../src/read-aloud/favorites';
import { readGlobalSpeed, readMemory, writeMemory } from '../../src/read-aloud/read-aloud-memory';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';

const original = 'https://original.invalid', other = 'https://replacement.invalid';
const prefix = compatibleVoicePrefix(original);
const literal = '@model/demo-tts/eve';
const same = prefix.slice(0, -1) + '!' + literal;
const foreign = compatibleVoicePrefix(other).slice(0, -1) + '~' + literal;
const localName = prefix + 'eve', foreignName = compatibleVoicePrefix(other) + 'eve';
const unavailable = '@unavailable:eve';
const old = { official: false, conflict: false, stamp: 1 };
const globalKey = P + 'readAloud.defaultVoice', favorites = P + 'readAloud.favoriteVoices';
const memory = P + 'readAloud.memory', doc = P + 'documentVoices.user/READER01';
const voice = (name: string) => ({ id: 'compatible::' + name, lang: 'mul' });
const record = (name: string) => JSON.stringify({ voice: voice(name), manual: true, ts: 12 });

function fixture(choices: Record<string, unknown>) {
  const values = new Map<string, unknown>(Object.entries({
    [P + 'compatible.enabled']: true, [P + 'compatible.baseURL']: original,
    [P + 'compatible.model']: 'other-tts',
    [P + 'compatible.voices']: [same, foreign, literal, localName, foreignName, unavailable, 'eve'].join(','),
    ...choices,
  }));
  const prefs: PrefsBackend = {
    get: k => values.get(k), has: k => values.has(k), set: (k, v) => { values.set(k, v); },
    clear: k => { values.delete(k); },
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

it.each(['before', 'after', 'document'])('retains each Favorites edit across two retries, cut=%s (#468)', cut => {
  const reader = 'system::Reader', otherSystem = 'system::Other';
  const raw = [voice('eve').id, reader, voice(localName).id, voice(literal).id, voice(same).id, 'openai-official::eve'];
  const converted = [voice(localName).id, reader, voice(prefix + localName).id, voice(same).id,
    voice(prefix + same).id, voice(unavailable).id];
  const { prefs, interrupt } = fixture({ [favorites]: JSON.stringify(raw), [doc]: record('eve'),
    [globalKey]: JSON.stringify(voice('amy')), [memory]: JSON.stringify({ voice: voice('eve') }) });
  interrupt(cut === 'document' ? doc : favorites, cut === 'after');
  const toggle = (id: string) => {
    const current = parseFavoriteVoices(prefs.get(favorites));
    prefs.set(favorites, serializeFavoriteVoices(toggleFavoriteVoice(current, id)));
  };
  const before = cut === 'before' ? raw : converted;
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual(before);
  toggle(reader);
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual(before.filter(id => id !== reader));
  toggle(otherSystem);
  interrupt(doc);
  const retained = converted.filter(id => id !== reader);
  expect.soft(parseFavoriteVoices(prefs.get(favorites))).toEqual([...retained, otherSystem]);
  toggle(reader);
  expect.soft(parseFavoriteVoices(prefs.get(favorites))).toEqual([...retained, otherSystem, reader]);
  toggle(otherSystem);
  expect.soft(parseFavoriteVoices(prefs.get(favorites))).toEqual([...retained, reader]);
  toggle(otherSystem);
  const expected = [...retained, reader, otherSystem];
  const system = cut === 'after' ? null : { id: otherSystem, lang: 'en' };
  writeDefaultVoice(prefs, system);
  prefs.set(memory, JSON.stringify({ voice: system }));
  prefs.set(P + 'readAloud.speedPercent', 125);
  for (let boot = 0; boot < 2; boot++) {
    migrateCompatible(prefs);
    const restored = fixture({}).prefs;
    migrateCompatible(restored);
    applyBackup(restored, parseBackup(serializeBackup(createBackup(prefs))), 100);
    for (const store of [prefs, restored]) {
      expect.soft(parseFavoriteVoices(store.get(favorites))).toEqual(expected);
      expect(readDefaultVoice(store)).toEqual(system);
      expect(readGlobalSpeed(store)).toBe(1.25);
      expect(createDocumentVoices(store).get('user/READER01')).toMatchObject({ voice: voice(localName), manual: true });
    }
    expect(readMemory(prefs).voice).toEqual(system);
    expect(prefs.get(doc)).toBe(record(localName));
  }
});

it('does not authorize a different server when a Compatible favorite changes during recovery (#468)', () => {
  const { prefs, interrupt } = fixture({
    [favorites]: JSON.stringify([voice(localName).id, 'system::Reader']), [doc]: record('eve'),
  });
  interrupt(favorites, true);
  prefs.set(favorites, JSON.stringify([voice(foreignName).id, 'system::Other']));
  migrateCompatible(prefs);
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([voice('@unavailable:' + foreignName).id, 'system::Other']);
  expect(prefs.get(doc)).toBe(record(localName));
});

it('recognizes an older checkpoint for the full Favorites list before another edit (#468)', () => {
  const ids = [voice(localName).id, 'system::Reader', voice(same).id];
  const raw = JSON.stringify(ids);
  const hash = createHash('sha256').update(JSON.stringify(['readAloud.favoriteVoices', raw])).digest('hex');
  const { prefs, interrupt } = fixture({ [favorites]: raw, [doc]: record('eve'),
    [COMPATIBLE_MIGRATION]: JSON.stringify({ ...old, prefix, prepared: true, globals: { ['v2:' + hash]: 'scoped' } }) });
  interrupt(doc);
  prefs.set(favorites, serializeFavoriteVoices(toggleFavoriteVoice(ids, 'system::Reader')));
  migrateCompatible(prefs);
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([voice(localName).id, voice(same).id]);
});

it('keeps a bounded checkpoint when a large Favorites list changes during recovery (#468)', () => {
  const sizes: number[] = [];
  for (const count of [200, 18000]) {
    const names = Array.from({ length: count }, (_, i) => 'speaker-' + i);
    const { prefs, interrupt } = fixture({ [favorites]: JSON.stringify(names.map(n => voice(n).id)), [doc]: record('eve') });
    let peak = 0;
    const write = prefs.set;
    prefs.set = (key, value) => {
      const size = typeof value === 'string' ? Buffer.byteLength(value) : 0;
      if (size > 1024 * 1024) throw Error('Preference limit (#14)');
      if (key.startsWith(COMPATIBLE_MIGRATION)) peak = Math.max(peak, size);
      write(key, value);
    };
    interrupt(doc);
    const current = parseFavoriteVoices(prefs.get(favorites));
    prefs.set(favorites, serializeFavoriteVoices(toggleFavoriteVoice(current, 'system::Reader')));
    migrateCompatible(prefs);
    const marks = parseFavoriteVoices(prefs.get(favorites));
    expect(marks).toHaveLength(count + 1);
    expect(marks.at(-1)).toBe('system::Reader');
    expect(names.every((n, i) => marks[i] === voice(prefix + n).id)).toBe(true);
    const backup = parseBackup(serializeBackup(createBackup(prefs)));
    expect(backup.settings['readAloud.favoriteVoices']).toBe(prefs.get(favorites));
    sizes.push(peak);
  }
  expect(sizes[1]).toBeLessThanOrEqual(sizes[0] * 2);
});

it.each([
  { edit: 'replace completed', count: 150, stop: 96, pick: 1 },
  { edit: 'replace completed at the last batch', count: 65, stop: 65, pick: 1 },
  { edit: 'speed adds memory', count: 150, stop: 96, pick: 0 },
  { edit: 'speed clears memory', count: 150, stop: 96, pick: 0 },
  { edit: 'replace in the active batch', count: 150, stop: 96, pick: 75 },
  { edit: 'replace in the waiting batch', count: 150, stop: 96, pick: 140 },
  { edit: 'replace during the first batch', count: 150, stop: 32, pick: 1 },
  { edit: 'replace an untouched row at the first boundary', count: 150, stop: 64, pick: 65 },
])('keeps independent choices across two restarts after $edit (#468)', ({ edit, count, stop, pick }) => {
  const { prefs, interrupt } = fixture({});
  const document = (n: number) => 'user/' + String(n).padStart(8, '0');
  const choices = createDocumentVoices(prefs, () => 12);
  const raw = voice('Eve'), scoped = voice(prefix + 'Eve');
  const local = { id: 'system::Reader', lang: 'en' };
  for (let n = 1; n <= count; n++) choices.choose(document(n), raw);
  const hasDefault = edit === 'speed adds memory';
  if (hasDefault) writeDefaultVoice(prefs, raw);
  writeMemory(prefs, { voice: edit === 'speed clears memory' ? raw : null, speed: 1 });
  interrupt(P + 'documentVoices.' + document(stop));
  if (pick) choices.choose(document(pick), local);
  else {
    // Reproduce both memory writes made by the earlier speed control,
    // independently of the current control's protection during a transfer.
    prefs.set(P + 'readAloud.speedPercent', 125);
    prefs.set(memory, JSON.stringify({ voice: readDefaultVoice(prefs) }));
  }

  const keys = prefs.keys!;
  for (const reverse of [true, false]) {
    const restart = { ...prefs, keys: (branch: string) => reverse ? keys(branch).reverse() : keys(branch) };
    migrateCompatible(restart);
    const reopened = createDocumentVoices(restart);
    expect.soft(readDefaultVoice(restart)).toEqual(hasDefault ? scoped : null);
    expect.soft(readGlobalSpeed(restart)).toBe(pick ? 1 : 1.25);
    if (pick) expect(reopened.open(document(pick))).toEqual({ voice: local, manual: true, ts: 13 });
    const lost = [];
    for (let n = 1; n <= count; n++) {
      if (n === pick) continue;
      const saved = reopened.open(document(n));
      if (!saved?.manual || saved.ts !== 12 || saved.voice.id !== scoped.id || saved.voice.lang !== scoped.lang) lost.push(n);
    }
    expect.soft(lost).toEqual([]);
  }
});

it.each([false, true])('keeps the pending default and legacy choice separate during a speed edit, default=%s (#468)', hasDefault => {
  const { prefs, interrupt } = fixture({ [doc]: record('eve'), [memory]: JSON.stringify({ voice: voice('amy'), speed: 1 }) });
  if (hasDefault) writeDefaultVoice(prefs, voice('eve'));
  interrupt(doc);
  const deps = {
    prefs, documentKey: () => 'user/READER01', readers: () => [], sameVoice: () => false, globalSpeed: () => true,
    registerObserver: () => null, unregisterObserver() {}, error(error: unknown) { throw error; },
  };
  const sync = createReadAloudMemorySync(deps);
  const before = prefs.get(memory);
  sync.learnSpeed(1.25);
  expect(prefs.get(memory)).toBe(before);
  sync.dispose();
  migrateCompatible(prefs);
  createReadAloudMemorySync(deps).dispose();
  expect(readGlobalSpeed(prefs)).toBe(1.25);
  expect(readDefaultVoice(prefs)).toEqual(voice(prefix + (hasDefault ? 'eve' : 'amy')));
  expect(readMemory(prefs).voice).toEqual(voice(prefix + 'amy'));
});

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
    for (const name of [same, foreign, localName, foreignName, unavailable]) {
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

it.each([[literal, same], ['eve', localName]])('distinguishes identical IDs for %s across two retries (#468)', async (raw, scoped) => {
  const second = P + 'documentVoices.user/READER02';
  const { prefs, values, interrupt } = fixture({
    [globalKey]: JSON.stringify(voice(literal)), [memory]: JSON.stringify({ voice: voice(foreign), speed: 1.5 }),
    [favorites]: JSON.stringify([voice(literal).id, voice(same).id, voice(foreign).id, 'azure::a']),
    [doc]: record(raw), [second]: record(scoped),
  });
  interrupt(favorites);
  expect(readDefaultVoice(prefs)).toEqual(voice(same));
  interrupt(doc, true);
  const firstRecord = createDocumentVoices(prefs).get('user/READER01');
  expect(firstRecord).toEqual({ voice: voice(scoped), manual: true, ts: 12 });
  expect(createDocumentVoices(prefs).get('user/READER02')).toEqual(firstRecord);
  expect(JSON.parse(String(prefs.get(doc))).compatibleTransfer.status).toBe('scoped');
  expect(JSON.parse(String(prefs.get(second))).compatibleTransfer.status).toBe('raw');
  expect(serializeBackup(createBackup(prefs))).not.toContain('compatibleTransfer');
  expect(String(prefs.get(COMPATIBLE_MIGRATION))).not.toMatch(/READER|@model|https:/);
  migrateCompatible(prefs);
  expect(readDefaultVoice(prefs)).toEqual(voice(same));
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([
    voice(same).id, voice(prefix + same).id, voice(prefix + foreign).id, 'azure::a',
  ]);
  expect(JSON.parse(String(prefs.get(memory)))).toEqual({ voice: voice(prefix + foreign), speed: 1.5 });
  expect(prefs.get(doc)).toBe(record(scoped));
  expect(prefs.get(second)).toBe(record(prefix + scoped));
  expect(await requests(prefs)).toEqual([['other-tts', raw]]);
  const completed = [...values];
  expect(migrateCompatible(prefs)).toBeNull();
  expect([...values]).toEqual(completed);
});

it.each([':', '!'])('keeps a full-length converted speaker with %s that could never have fit as a raw ID (#468)', mark => {
  const name = (mark === '!' ? literal : 'eve').padEnd(2036, 'x');
  const tagged = prefix.slice(0, -1) + mark + name;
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

it('does not treat a changed Document voice as the original raw name just because its ID matches (#468)', async () => {
  const { prefs, interrupt } = fixture({
    [globalKey]: JSON.stringify(voice('eve')), [doc]: JSON.stringify({ voice: voice(localName), manual: false, ts: 12 }),
  });
  interrupt(globalKey);
  prefs.set(doc, JSON.stringify({ voice: voice(localName), manual: true, ts: 24 }));
  migrateCompatible(prefs);
  expect(await requests(prefs)).toEqual([]);
  expect(createDocumentVoices(prefs).get('user/READER01')).toMatchObject({ manual: true, ts: 24 });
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
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([
    readDefaultVoice(prefs)!.id, saved.voice.id, voice('@unavailable:' + localName).id,
  ]);
});

it('trusts only the tags covered by the previous checkpoint in mixed favorites (#468)', () => {
  const list = JSON.stringify([voice(same).id, voice(foreignName).id, voice(unavailable).id, 'azure::a']);
  const hash = createHash('sha256').update(JSON.stringify(['readAloud.favoriteVoices', list])).digest('hex');
  const { prefs, interrupt } = fixture({
    [COMPATIBLE_MIGRATION]: JSON.stringify({ ...old, prefix, tags: { [hash]: 'scoped' } }),
    [favorites]: list, [doc]: record('eve'),
  });
  interrupt(doc);
  migrateCompatible(prefs);
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([
    voice(same).id, voice('@unavailable:' + foreignName).id, voice(unavailable).id, 'azure::a',
  ]);
});

it('preserves modern scoped choices alongside ordinary raw names and other Providers (#468)', () => {
  const list = [localName, foreignName, same, foreign, unavailable].map(name => voice(name).id);
  const { prefs, interrupt } = fixture({ [P + 'compatible.officialKey']: false,
    [globalKey]: JSON.stringify(voice(foreignName)), [doc]: record(localName),
    [favorites]: JSON.stringify([...list, 'compatible::amy', 'azure::a']) });
  interrupt(favorites);
  migrateCompatible(prefs);
  expect(readDefaultVoice(prefs)).toEqual(voice(foreignName));
  expect(prefs.get(doc)).toBe(record(localName));
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([...list, voice(prefix + 'amy').id, 'azure::a']);
});

it('does not let inconsistent backup fields authorize a displaced Compatible choice on the winning service (#468)', () => {
  const name = compatibleVoicePrefix(OFFICIAL_ADDRESS) + 'eve';
  const settings = {
    'compatible.baseURL': original, 'compatible.officialKey': false, 'openai-official.enabled': true,
    'readAloud.defaultVoice': JSON.stringify(voice(name)), 'readAloud.favoriteVoices': JSON.stringify([voice(name).id]),
    'documentVoices.user/READER01': record(name),
  };
  const result = convertCompatibleBackup(settings);
  expect(result.report.official).toBe(true);
  const blocked = '@unavailable:' + name;
  expect(result.settings).toMatchObject({
    'readAloud.defaultVoice': JSON.stringify(voice(blocked)),
    'readAloud.favoriteVoices': JSON.stringify([voice(blocked).id]), 'documentVoices.user/READER01': record(blocked),
  });
  expect(convertCompatibleBackup(result.settings).settings).toEqual(result.settings);
});

it('keeps an unavailable choice stable when a partial backup has no account (#468)', () => {
  const choice = { 'readAloud.defaultVoice': JSON.stringify(voice(foreignName)) };
  const first = convertCompatibleBackup(choice).settings;
  expect(first['readAloud.defaultVoice']).toBe(JSON.stringify(voice('@unavailable:' + foreignName)));
  expect(convertCompatibleBackup(first).settings).toEqual(first);
});

it.each([localName, foreignName, unavailable, prefix + literal, foreignName.padEnd(2036, 'x')])(
  'keeps literal speaker %# through a legacy restore, a modern round trip and Settings sync (#468)', async name => {
    const defaults = 'readAloud.defaultVoice', marks = 'readAloud.favoriteVoices';
    const source = fixture({}).prefs;
    migrateCompatible(source);
    const settings = {
      'compatible.enabled': true, 'compatible.baseURL': original, 'compatible.model': 'other-tts',
      'compatible.voices': [name, 'eve', literal].join(','),
      [defaults]: JSON.stringify(voice(name)), [marks]: JSON.stringify([voice(name).id, 'azure::a']),
      'documentVoices.user/READER01': record(name),
    };
    applyBackup(source, parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings })), 20);
    const backup = createBackup(source);
    const restored = fixture({}).prefs, peer = fixture({}).prefs;
    migrateCompatible(restored);
    migrateCompatible(peer);
    applyBackup(restored, parseBackup(serializeBackup(backup)), 25);
    const sent = mergeSharedSettings({ machine: 'A', values: backup.settings,
      stamps: { [defaults]: 60, [marks]: 60, 'compatible.enabled': 60 } }, []);
    const incoming = mergeSharedSettings({ machine: 'B', values: createBackup(peer).settings, stamps: {} }, sent.items);
    for (const { key, value } of incoming.adopt) peer.set(P + key, value);
    for (const prefs of [source, restored, peer]) {
      migrateCompatible(prefs);
      const expected = voice(prefix + name);
      expect(readDefaultVoice(prefs)).toEqual(expected);
      expect(createDocumentVoices(prefs).get('user/READER01')).toMatchObject({ voice: expected, manual: true });
      expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([expected.id, 'azure::a']);
      expect(await requests(prefs)).toEqual([['other-tts', name]]);
      prefs.set(P + 'compatible.baseURL', other);
      expect(await requests(prefs)).toEqual([]);
    }
  },
);

it.each(['done', JSON.stringify({ ...old, cleanup: true })])('leaves completed choices intact with marker %s (#468)', async marker => {
  const { prefs } = fixture({ [COMPATIBLE_MIGRATION]: marker, [globalKey]: JSON.stringify(voice(same)),
    [doc]: record(foreign), [favorites]: JSON.stringify([voice(same).id, voice(foreign).id]) });
  migrateCompatible(prefs);
  expect(readDefaultVoice(prefs)).toEqual(voice(same));
  expect(prefs.get(doc)).toBe(record(foreign));
  expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([voice(same).id, voice(foreign).id]);
  expect(await requests(prefs, true)).toEqual([['demo-tts', 'eve']]);
});

it('keeps migration evidence bounded across repeated batch interruptions and a changed server (#468)', () => {
  const names = ['eve', localName, unavailable, foreignName, literal, same, foreign];
  const sizes: number[] = [];
  for (const count of [500, 14000]) {
    const { prefs, values } = fixture({ [globalKey]: JSON.stringify(voice('eve')) });
    const key = (i: number) => P + 'documentVoices.user/' + String(i).padStart(8, '0');
    for (let i = 0; i < count; i++) values.set(key(i), record(names[i % names.length]));
    let peak = 0;
    const write = prefs.set;
    prefs.set = (k, v) => {
      if (typeof v === 'string') peak = Math.max(peak, Buffer.byteLength(v));
      if (peak > 1024 * 1024) throw Error('Preference limit (#14)');
      write(k, v);
    };
    const order = prefs.keys!;
    for (const stop of [100, 300]) {
      expect(() => migrateCompatible({ ...prefs, set(k, v) {
        prefs.set(k, v);
        if (k === key(stop)) throw Error('interrupted');
      } })).toThrow('interrupted');
      prefs.set(P + 'compatible.baseURL', other);
      prefs.keys = branch => order(branch).reverse();
      expect(loadSettings(prefs).compatible.enabled).toBe(false);
    }
    migrateCompatible(prefs);
    expect(loadSettings(prefs).compatible.baseURL).toBe(other);
    for (let i = 0; i < count; i++) {
      const name = names[i % names.length];
      if (prefs.get(key(i)) !== record(name === literal ? same : prefix + name)) throw Error('Wrong speaker at ' + i);
    }
    expect(prefs.get(COMPATIBLE_MIGRATION)).toBe('done');
    sizes.push(peak);
  }
  expect(sizes[1]).toBeLessThanOrEqual(sizes[0] * 2);
}, 30000);

it('can restart before or after every write, including the advance to the next batch (#468)', () => {
  const original: Record<string, unknown> = {
    [P + 'compatible.enabled']: false, [P + 'openai-official.enabled']: true,
    [P + 'openai-official.model']: 'demo-tts', [P + 'openai-official.voices']: 'eve',
    [P + 'webdav.syncState']: JSON.stringify({ stamps: { 'openai-official.enabled': 24, 'compatible.enabled': 80 } }),
    [globalKey]: JSON.stringify({ id: 'openai-official::eve', lang: 'mul' }),
    [favorites]: JSON.stringify([voice(localName).id, 'openai-official::eve']),
  };
  for (let i = 0; i < 140; i++) {
    const name = i % 2 ? 'openai-official::eve' : voice(compatibleVoicePrefix(OFFICIAL_ADDRESS) + 'eve').id;
    original[P + 'documentVoices.user/' + String(i).padStart(8, '0')] =
      JSON.stringify({ voice: { id: name, lang: 'mul' }, manual: true, ts: 12 });
  }
  const pristine = fixture(original);
  let writes = 0;
  migrateCompatible({ ...pristine.prefs,
    set(k, v) { writes++; pristine.prefs.set(k, v); },
    clear(k) { writes++; pristine.prefs.clear!(k); },
  });
  expect(loadSettings(pristine.prefs).compatible.baseURL).toBe(OFFICIAL_ADDRESS);
  expect(JSON.parse(String(pristine.prefs.get(P + 'webdav.syncState'))).stamps['compatible.enabled']).toBe(24);
  for (const after of [false, true]) for (let stop = 1; stop <= writes; stop++) {
    const { prefs, values } = fixture(original);
    let n = 0;
    const interrupt = (write: () => void) => {
      if (++n !== stop || after) write();
      if (n === stop) throw Error('interrupted');
    };
    expect(() => migrateCompatible({ ...prefs,
      set: (k, v) => interrupt(() => prefs.set(k, v)),
      clear: k => interrupt(() => prefs.clear!(k)),
    })).toThrow('interrupted');
    migrateCompatible(prefs);
    expect(values, 'write ' + stop + ', after=' + after).toEqual(pristine.values);
  }
}, 30000);

it('does not invalidate migrated or waiting choices when another Provider gains a document (#468)', () => {
  const { prefs, values, interrupt } = fixture({ [globalKey]: JSON.stringify(voice('eve')) });
  const key = (i: number) => P + 'documentVoices.user/' + String(i).padStart(8, '0');
  for (let i = 1; i <= 210; i++) values.set(key(i), record(localName));
  interrupt(key(95));
  const unrelated = { id: 'azure::other', lang: 'en' };
  createDocumentVoices(prefs, () => 30).choose('user/00000000', unrelated);
  migrateCompatible(prefs);
  expect(createDocumentVoices(prefs).get('user/00000000')?.voice).toEqual(unrelated);
  for (const i of [1, 94, 95, 210]) expect(prefs.get(key(i))).toBe(record(prefix + localName));
});

it('never authorizes changed namesakes outside the interrupted batch (#468)', () => {
  const { prefs, values, interrupt } = fixture({});
  const key = (i: number) => P + 'documentVoices.user/' + String(i).padStart(8, '0');
  for (let i = 0; i < 200; i++) values.set(key(i), record('eve'));
  interrupt(key(95));
  for (const i of [1, 185]) values.set(key(i), record(foreignName));
  interrupt(key(100));
  migrateCompatible(prefs);
  for (const i of [1, 185]) expect(prefs.get(key(i))).toBe(record('@unavailable:' + foreignName));
  for (const i of [0, 2, 63, 94, 95, 100, 150, 184, 186, 199]) expect(prefs.get(key(i))).toBe(record(localName));
});

it('confines several edits and retries to the selected rows of a mixed transfer (#468)', () => {
  const { prefs, values, interrupt } = fixture({
    [globalKey]: JSON.stringify(voice('eve')), [favorites]: JSON.stringify([voice('eve').id, voice(localName).id]),
  });
  const key = (i: number) => 'user/' + String(i).padStart(8, '0');
  const names = ['eve', foreignName, localName, unavailable];
  const choices = createDocumentVoices(prefs, () => 12);
  for (let i = 1; i <= 150; i++) choices.choose(key(i), voice(names[i % names.length]));
  const picked = { id: 'system::Reader', lang: 'en' };
  for (const [stop, pick] of [[96, 1], [100, 75], [128, 140]]) {
    interrupt(P + 'documentVoices.' + key(stop));
    choices.choose(key(pick), picked);
    writeMemory(prefs, { speed: 1.25, voice: readDefaultVoice(prefs) });
    expect(JSON.stringify(documentVoiceSettings(prefs))).not.toContain('compatibleTransfer');
    expect(serializeBackup(createBackup(prefs))).not.toContain('compatibleTransfer');
  }
  for (let cycle = 0; cycle < 2; cycle++) {
    migrateCompatible(prefs);
    expect(readDefaultVoice(prefs)).toEqual(voice(localName));
    expect(readGlobalSpeed(prefs)).toBe(1.25);
    expect(parseFavoriteVoices(prefs.get(favorites))).toEqual([voice(localName).id, voice(prefix + localName).id]);
    for (let i = 1; i <= 150; i++) {
      const changed = [1, 75, 140].includes(i);
      expect(choices.get(key(i))).toEqual({
        voice: changed ? picked : voice(prefix + names[i % names.length]), manual: true, ts: changed ? 13 : 12,
      });
    }
    expect(JSON.stringify([...values])).not.toContain('compatibleTransfer');
  }
});

it('does not infer a raw document from a prior batch that may have written it already (#468)', () => {
  const marker = { ...old, prefix, format: 'raw', batch: { index: 1, tags: {} } };
  const { prefs } = fixture({ [COMPATIBLE_MIGRATION]: JSON.stringify(marker), [doc]: record(localName) });
  migrateCompatible(prefs);
  expect(prefs.get(doc)).toBe(record('@unavailable:' + localName));
});

it('keeps prior per-choice proofs through a partial recovery and verifies their removal (#468)', () => {
  const { prefs, values, interrupt } = fixture({});
  const key = (i: number) => 'documentVoices.user/' + String(i).padStart(8, '0');
  const tags: Record<string, string> = {};
  for (let i = 0; i < 200; i++) {
    const raw = record(localName);
    values.set(P + key(i), raw);
    const hash = createHash('sha256').update(JSON.stringify([key(i), raw])).digest('hex');
    tags['v2:' + hash] = i % 2 ? 'raw' : 'scoped';
  }
  const marker = JSON.stringify({ ...old, prefix, tags });
  prefs.set(COMPATIBLE_MIGRATION, marker);
  interrupt(P + key(85));
  expect(prefs.get(COMPATIBLE_MIGRATION)).toBe(marker);
  expect(() => migrateCompatible({ ...prefs, clear() {} })).toThrow();
  expect(loadSettings(prefs).compatible.enabled).toBe(false);
  migrateCompatible(prefs);
  expect([...values.keys()].filter(k => k.startsWith(COMPATIBLE_MIGRATION))).toEqual([COMPATIBLE_MIGRATION]);
  for (let i = 0; i < 200; i++) expect(prefs.get(P + key(i))).toBe(record(i % 2 ? prefix + localName : localName));
});

it('retains a retired Disable and its original clock through a batch and a lost sync-state acknowledgment (#468)', () => {
  const sync = P + 'webdav.syncState';
  const { prefs, values, interrupt } = fixture({
    [P + 'compatible.enabled']: false, [P + 'compatible.baseURL']: '',
    [P + 'openai-official.enabled']: false, [P + 'openai-official.apiKey']: 'fixture',
    [sync]: JSON.stringify({ stamps: { 'openai-official.enabled': 2 ** 53, 'openai-official.model': 35,
      'compatible.enabled': 120, 'readAloud.volume': 42 } }),
  });
  for (let i = 0; i < 160; i++) values.set(P + 'documentVoices.user/' + String(i).padStart(8, '0'), record(localName));
  interrupt(P + 'documentVoices.user/00000110');
  interrupt(sync, true);
  migrateCompatible(prefs);
  expect(loadSettings(prefs).compatible).toMatchObject({ enabled: false, baseURL: OFFICIAL_ADDRESS });
  const state = JSON.parse(String(prefs.get(sync)));
  expect(state.undatedDisables).toContain('compatible');
  expect(state.stamps).toMatchObject({ 'compatible.enabled': 35, 'readAloud.volume': 42 });
  expect(state.stamps['openai-official.enabled']).toBeUndefined();
});
