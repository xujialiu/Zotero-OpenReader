import { describe, expect, it, vi } from 'vitest';
import { migrateCompatible } from '../../src/core/compatible-migration';
import { createProvider } from '../../src/core/providers/factory';
import { DEFAULTS, loadSettings, PREF_PREFIX as P, PROVIDER_IDS, type PrefsBackend } from '../../src/core/settings';
import { applyBackup, BACKUP_FORMAT, createBackup, parseBackup, serializeBackup } from '../../src/core/settings-backup';
import { mergeSharedSettings } from '../../src/core/settings-sync';

const signal = new AbortController().signal;
const official = 'https://api.openai.com';
const other = 'https://other.example';
const doc = 'documentVoices.user/ABCDEFGH';
const choice = (id: string) => ({ id, lang: 'mul' });
const globalKey = 'readAloud.defaultVoice';
const favorites = 'readAloud.favoriteVoices';
const account = {
  'openai-official.apiKey': 'fixture', 'openai-official.enabled': true, 'openai-official.voices': 'alloy',
  'compatible.baseURL': other, 'compatible.headers': 'X-Test: gateway', 'compatible.apiKey': 'other', 'compatible.voices': 'alloy',
  [globalKey]: JSON.stringify(choice('openai-official::alloy')),
  [doc]: JSON.stringify({ voice: choice('compatible::alloy'), manual: true, ts: 12 }),
  [favorites]: JSON.stringify(['openai-official::alloy', 'compatible::alloy', 'azure::a']),
};
function profile(setup: Record<string, unknown>) {
  const values = new Map(Object.entries(setup).map(([key,value]) => [P + key, value]));
  const prefs: PrefsBackend = {
    keys: prefix => [...values.keys()].filter(k => k.startsWith(prefix)),
    get: key => values.get(key), set: (key,v) => { values.set(key,v); },
    has: key => values.has(key), clear: key => { values.delete(key); },
  };
  return { prefs, values, read: (key: string) => JSON.parse(String(prefs.get(P + key))) };
}

describe('one Compatible setup (#306)', () => {
  it.each([
    { 'compatible.model': [] },
    { 'compatible.enabled': 0, 'compatible.baseURL': 'https://new.example', 'compatible.headers': 'X-Test: new' },
    { 'openai-official.enabled': true, 'openai-official.apiKey': null, 'compatible.baseURL': other },
    { 'compatible.officialKey': {}, 'compatible.apiKey': 'new', 'compatible.baseURL': other },
  ])('skips a damaged account before filling in defaults, case %# (#590)', broken => {
    const { prefs, read } = profile({ 'compatible.enabled': true, 'compatible.baseURL': 'https://current.example',
      'compatible.model': 'tts-1', 'compatible.apiKey': 'current', 'compatible.headers': 'X-Test: current' });
    const before = loadSettings(prefs).compatible;
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: { ...broken, 'readAloud.volume': 60 } }));
    expect(parsed.ignored).toEqual(Object.keys(broken));
    expect(parsed.conflict).toBeUndefined();
    expect(applyBackup(prefs, parsed, 100)).toBe(1);
    expect(loadSettings(prefs).compatible).toEqual(before);
    expect(loadSettings(prefs).readAloud.volume).toBe(60);
    expect(read('webdav.syncState').stamps).toEqual({ 'readAloud.volume': 100 });
  });

  it('distinguishes a damaged key in a full backup from an explicit clear (#590)', () => {
    const source = profile({ 'compatible.baseURL': 'https://new.example', 'compatible.enabled': true }).prefs;
    const { prefs } = profile({ 'compatible.baseURL': other, 'compatible.apiKey': 'current' });
    const backup = createBackup(source);
    const damaged = { ...backup.settings, 'compatible.apiKey': [] };
    const parsed = parseBackup(JSON.stringify({ ...backup, settings: damaged }));
    expect(parsed.ignored).toEqual(Object.keys(damaged).filter(key => key.startsWith('compatible.')));
    applyBackup(prefs, parsed);
    expect(loadSettings(prefs).compatible).toMatchObject({ baseURL: other, apiKey: 'current', enabled: false });
    applyBackup(prefs, parseBackup(serializeBackup(backup)));
    expect(loadSettings(prefs).compatible).toMatchObject({ baseURL: 'https://new.example', apiKey: '', enabled: true });
  });

  it('preserves proven scoped choices but cannot assign a raw name to a damaged account (#590)', () => {
    const fields = { 'compatible.baseURL': other, 'compatible.enabled': true, [globalKey]: JSON.stringify(choice('compatible::eve')) };
    const parse = (settings: Record<string, unknown>) => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings })).settings;
    const migrated = parse(fields);
    expect(parse({ ...migrated, 'compatible.model': [] })[globalKey]).toBe(migrated[globalKey]);
    expect(parse({ ...fields, 'compatible.model': [] })[globalKey]).toBe(JSON.stringify(choice('compatible::@unavailable:eve')));
  });

  it.each([
    [true, true, other], [true, false, official], [false, true, other], [false, false, other],
  ] as const)('official %s, compatible %s keeps %s and only its own voices', async (a, b, address) => {
    const { prefs, read, values } = profile({ ...account, 'compatible.model': 'tts-1', 'openai-official.enabled': a, 'compatible.enabled': b });
    expect(migrateCompatible(prefs)?.conflict).toBe(true);
    const settings = loadSettings(prefs);
    expect(PROVIDER_IDS).not.toContain('openai-official');
    expect(settings.compatible).toMatchObject({ enabled: a || b, baseURL: address, apiKey: address === other ? 'other' : 'fixture',
      headers: address === other ? 'X-Test: gateway' : '', model: address === other ? 'tts-1' : 'gpt-4o-mini-tts', officialKey: address === official });
    expect([...values.keys()].some(k => k.includes('openai-official.'))).toBe(false);
    const fetch = vi.fn(async () => new Response(new Blob(['audio'])));
    const provider = createProvider('compatible', settings, { fetch, newRequestId: () => '', getWebSocket: vi.fn() });
    const [voice] = await provider.listVoices();
    expect(voice.label).toBe('alloy');
    const active = 'compatible::' + voice.id;
    expect(read(doc)).toMatchObject({ manual: true, ts: 12 });
    const ids = [read(globalKey).id, read(doc).voice.id];
    const winner = address === official ? 0 : 1;
    expect(ids[winner]).toBe(active);
    expect(ids[1-winner]).not.toBe(active);
    expect(read(favorites)).toEqual([...ids, 'azure::a']);
    expect(fetch).not.toHaveBeenCalled();
    await provider.synthesize('hello', { voice: voice.id, signal });
    expect(fetch).toHaveBeenCalledWith(address + '/v1/audio/speech', expect.objectContaining({ body: expect.stringContaining('"voice":"alloy"') }));
    const before = [...values];
    expect(migrateCompatible(prefs)).toBeNull();
    expect([...values]).toEqual(before);
  });

  it('preserves an unscoped document choice without guessing its Model after migrating an empty Model', async () => {
    const { prefs, read } = profile({ ...account, 'compatible.enabled': true });
    migrateCompatible(prefs);
    const settings = loadSettings(prefs);
    expect(settings.compatible.model).toBe('');
    const record = read(doc);
    expect(record).toMatchObject({ manual: true, ts: 12 });
    const fetch = vi.fn();
    const provider = createProvider('compatible', settings, { fetch, newRequestId: () => '', getWebSocket: vi.fn() });
    await expect(provider.synthesize('Hello', { voice: record.voice.id.slice('compatible::'.length), signal })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('retains a disabled official account over an empty address and ignores stale defaults', () => {
    const { prefs } = profile({ 'openai-official.apiKey': 'test' });
    expect(migrateCompatible(prefs)?.conflict).toBe(false);
    expect(loadSettings(prefs).compatible).toMatchObject({ enabled: false, baseURL: official, apiKey: 'test' });
    const empty = profile({}).prefs;
    empty.get = k => k.endsWith('openai-official.model') ? 'gpt-4o-mini-tts' : undefined;
    migrateCompatible(empty);
    expect(loadSettings(empty).compatible).toEqual(DEFAULTS.compatible);
  });

  it('recovers after interruption at each write, even between cleanup writes', () => {
    for (let at = 1; at <= 32; at++) {
      const { prefs, read } = profile(account);
      const fail = () => { if (++count === at) throw Error('interrupted'); };
      let count = 0;
      try { migrateCompatible({ ...prefs, set: (k,v) => { fail(); prefs.set(k,v); }, clear: k => { fail(); prefs.clear!(k); } }); }
      catch (e) { expect(String(e)).toContain('interrupted'); }
      migrateCompatible(prefs);
      expect(loadSettings(prefs).compatible).toMatchObject({ enabled: true, baseURL: official, apiKey: 'fixture', headers: '', officialKey: true });
      expect(read(globalKey).id).not.toEqual(read(doc).voice.id);
      expect(read(favorites)).toEqual([read(globalKey).id, read(doc).voice.id, 'azure::a']);
      expect(prefs.get(P + 'openai-official.apiKey')).toBeUndefined();
    }
  });

  it('restores old backups and round trips key protection, rejects old selections after a server change', async () => {
    const { prefs, read } = profile({});
    applyBackup(prefs, parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: account })));
    const saved = read(globalKey).id;
    const newCopy = profile({});
    applyBackup(newCopy.prefs, parseBackup(serializeBackup(createBackup(prefs))));
    expect(newCopy.read(globalKey).id).toBe(saved);
    expect(loadSettings(newCopy.prefs).compatible.officialKey).toBe(true);
    const settings = loadSettings(newCopy.prefs);
    const fetch = vi.fn();
    const provider = () => createProvider('compatible', settings, { fetch, newRequestId: () => '', getWebSocket: vi.fn() });
    settings.compatible.baseURL = official + '/v1/';
    settings.compatible.model = 'changed';
    const [voice] = await provider().listVoices();
    expect(saved).toBe('compatible::' + voice.id);
    settings.compatible.baseURL = other;
    await expect(provider().listModels!()).rejects.toThrow();
    settings.compatible.apiKey = '';
    settings.compatible.officialKey = false;
    await expect(provider().synthesize('hello', { voice: voice.id, signal })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('isolates affected settings in both directions, keeps other settings, and holds LAN servers', () => {
    const { prefs } = profile(account);
    migrateCompatible(prefs);
    const local = createBackup(prefs).settings;
    const remote = Object.entries({ ...account, 'readAloud.volume': 53 }).map(([key,value]) => ({ key,value,ts: 80,by: 'old' }));
    const send = mergeSharedSettings({ values: local, machine: 'new', stamps: { 'compatible.apiKey': 50, [globalKey]: 50, [favorites]: 50 } }, remote);
    expect(send.adopt.map(i => i.key)).toEqual(['readAloud.volume']);
    expect(send.items.filter(item => item.by === 'new').every(item => !Object.hasOwn(account, item.key))).toBe(true);
    const receive = (address: string) => mergeSharedSettings({
      values: { ...createBackup(profile({}).prefs).settings, 'compatible.baseURL': address }, stamps: {}, machine: 'new2',
    }, send.items);
    const adopted = Object.fromEntries(receive('').adopt.map(i => [i.key,i.value]));
    expect(adopted).toMatchObject({ 'compatible.apiKey': 'fixture', 'compatible.baseURL': official, 'compatible.officialKey': true, [globalKey]: local[globalKey], [doc]: local[doc], [favorites]: local[favorites] });
    expect(receive('http://localhost:1234').adopt.some(i => i.key.startsWith('compatible.'))).toBe(false);
  });
});

it('compares safe ordinary records on first using a scoped voice, keeping legacy server choices isolated (#444)', () => {
  const chosen = choice('azure::chosen');
  const mine = choice('compatible::@unavailable:alloy');
  const local = { machine: 'here', stamps: { [globalKey]: 200, [favorites]: 200 },
    values: { [globalKey]: JSON.stringify(mine), [favorites]: JSON.stringify([mine.id]) } };
  const remote = (voice: typeof chosen) => [
    { key: globalKey, value: JSON.stringify(voice), ts: 300, by: 'other' },
    { key: favorites, value: JSON.stringify([voice.id]), ts: 300, by: 'other' },
  ];
  expect(mergeSharedSettings(local, remote(chosen)).adopt).toEqual(remote(chosen));
  for (const id of ['compatible::alloy', 'openai-official::alloy']) {
    expect(mergeSharedSettings(local, remote(choice(id))).adopt).toEqual([]);
  }
});

it('uses the newer scoped document voice despite a namesake chosen later by an old client', () => {
  const old = { key: doc, value: JSON.stringify({ voice: choice('compatible::alloy'), manual: true, ts: 300 }), ts: 300, by: 'old' };
  const value = JSON.stringify({ voice: choice('compatible::@unavailable:alloy'), manual: true, ts: 22 });
  const next = { key: 'scopedVoices.' + doc, value, ts: 22, by: 'new' };
  const mine = JSON.stringify({ voice: choice('azure::x'), manual: true, ts: 15 });
  const result = mergeSharedSettings({ values: { [doc]: mine }, stamps: {}, machine: 'here' }, [old, next]);
  expect(result.adopt).toEqual([{ ...next, key: doc }]);
  expect(result.items).toContainEqual(old);
});

it('never restores a transferred key with a mismatched address', () => {
  expect(() => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: {
    'compatible.baseURL': other, 'compatible.officialKey': true, 'compatible.apiKey': 'test',
  } }))).toThrow(/official address/);
});

it('transfers saved sync times from the selected service, leaving a displaced local server behind', () => {
  const { prefs, read } = profile({ ...account, 'webdav.syncState': JSON.stringify({
    stamps: { 'openai-official.apiKey': 72, 'compatible.baseURL': 99, 'readAloud.volume': 20 },
    held: { compatible: { ts: 44, reason: 'other' } }, seeded: true,
  }) });
  migrateCompatible(prefs);
  const state = read('webdav.syncState');
  expect(state.stamps['compatible.baseURL']).toBe(72);
  expect(state.stamps['openai-official.apiKey']).toBeUndefined();
  expect(state.stamps['readAloud.volume']).toBe(20);
  expect(state.held.compatible).toBeUndefined();
});

it('keeps the key bound across a restore that changes only the /v1 spelling with the pane open', () => {
  const { prefs } = profile(account);
  migrateCompatible(prefs);
  const file = createBackup(prefs);
  file.settings['compatible.baseURL'] = official + '/v1';
  const pane: PrefsBackend = { ...prefs, set(key, value) {
    prefs.set(key, value);
    if (key === P + 'compatible.apiKey' && !value) prefs.set(P + 'compatible.officialKey', false);
  } };
  applyBackup(pane, parseBackup(serializeBackup(file)));
  expect(loadSettings(prefs).compatible.officialKey).toBe(true);
});

it('preserves the previous maximum Voice ID plus the server qualifier (#370)', () => {
  const name = 'v'.repeat(2048 - 'compatible::'.length);
  const voice = choice('compatible::' + name);
  const { prefs } = profile({ 'compatible.enabled': true, 'compatible.baseURL': other, [globalKey]: JSON.stringify(voice),
    [doc]: JSON.stringify({ voice, manual: true, ts: 22 }) });
  migrateCompatible(prefs);
  const stored = createBackup(prefs).settings;
  expect(stored[doc]).toBeDefined();
  expect(JSON.parse(String(stored[doc]))).toMatchObject({ manual: true, ts: 22, voice: JSON.parse(String(stored[globalKey])) });
  expect(parseBackup(serializeBackup(createBackup(prefs))).settings[doc]).toBe(stored[doc]);
});
