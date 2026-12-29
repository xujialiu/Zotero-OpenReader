import { describe, expect, it } from 'vitest';
import { DEFAULTS, PREF_PREFIX, type PrefsBackend } from '../../src/core/settings';
import { flattenSettings, SETTINGS_FILE_PATTERN } from '../../src/core/settings-backup';
import {
  convertFishFreeOnlyItems,
  editsPlayerList,
  heldSections,
  isLocalAddress,
  mergeSharedSettings,
  parseSharedSettings,
  readSyncState,
  seedStamps,
  serializeSharedSettings,
  SHARED_SETTINGS_FILENAME,
  SHARED_SETTINGS_FORMAT,
  SHARED_SETTINGS_VERSION,
  SharedSettingsError,
  SYNC_STATE_PREF,
  SYNCABLE_KEYS,
  writeSyncState,
  type SharedItem,
  type SyncState,
} from '../../src/core/settings-sync';

const defaults = flattenSettings(DEFAULTS);

function fakePrefs(initial: Record<string, unknown> = {}): PrefsBackend & { store: Record<string, unknown> } {
  const store = { ...initial };
  return { store, get: (k) => store[k], set: (k, v) => void (store[k] = v) };
}

const item = (over: Partial<SharedItem> & Pick<SharedItem, 'key' | 'value'>): SharedItem => ({ ts: 1000, by: 'laptop', ...over });

/** This machine's values: the defaults with a few changed. */
const values = (over: Record<string, string | number | boolean> = {}) => ({ ...defaults, ...over });

describe('isLocalAddress', () => {
  it.each([
    'http://localhost:8880',
    'https://foo.localhost/',
    'http://127.0.0.1:8004',
    'http://127.5.5.5',
    'http://10.0.0.1:8880',
    'http://172.16.0.1',
    'http://172.31.255.255:1',
    'http://192.168.1.10:8880',
    'http://169.254.1.1',
    'http://100.64.0.1',
    'http://100.127.255.255',
    'http://0.0.0.0:8880',
    'http://[::1]:8880',
    'http://[fe80::1]',
    'http://[fd00::1]:8880',
    'http://nas:8880',
    'http://DESKTOP-4F2K9J',
    'http://kokoro.local:8880',
    'http://box.lan',
    'http://router.home',
    'http://host.docker.internal:8880',
    '',
    'not a url',
  ])('%s is local', (url) => {
    expect(isLocalAddress(url)).toBe(true);
  });

  it.each([
    'https://api.openai.com',
    'https://h200-kokoro.xujialiu.top',
    'http://8.8.8.8:80',
    'https://172.32.0.1',
    'https://100.128.0.1',
    'https://192.169.1.1',
    'https://11.0.0.1',
    'https://eastasia.tts.speech.microsoft.com/',
    'http://[2001:db8::1]',
  ])('%s is not', (url) => {
    expect(isLocalAddress(url)).toBe(false);
  });
});

describe('local server aliases (#310)', () => {
  it.each(['localhost.', 'box.local.', 'nas.', '[::ffff:127.0.0.1]', '[::ffff:c0a8:109]', '[::ffff:10.0.0.1]'])(
    'keeps %s on its own machine in both directions', host => {
      const here = { values: values({ 'compatible.baseURL': 'http://' + host + ':8000', 'compatible.headers': 'X-Test: local' }),
        machine: 'here', stamps: { 'compatible.baseURL': 20 } };
      const peer = { values: values({ 'compatible.baseURL': 'https://tts.example.org' }),
        machine: 'there', stamps: { 'compatible.baseURL': 30 } };
      expect(mergeSharedSettings(here, []).pushed).toEqual([]);
      expect(mergeSharedSettings(here, mergeSharedSettings(peer, []).items).adopt).toEqual([]);
      expect(mergeSharedSettings(peer, [item({ key: 'compatible.accountWithApiKey', value: JSON.stringify(here.values) })]).adopt).toEqual([]);
    });
  it('leaves public addresses eligible', () => {
    expect(isLocalAddress('https://tts.example.com.')).toBe(false);
    expect(isLocalAddress('http://[::ffff:8.8.8.8]')).toBe(false);
  });
});

describe('the sync set', () => {
  it('is every setting but the WebDAV connection, its switches and the System voices switch', () => {
    const expected = Object.keys(defaults).filter((k) => !k.startsWith('webdav.') && k !== 'system.enabled');
    expect([...SYNCABLE_KEYS].sort()).toEqual(expected.sort());
    expect(SYNCABLE_KEYS).toContain('compatible.apiKey');
    expect(SYNCABLE_KEYS).toContain('compatible.headers');
    expect(SYNCABLE_KEYS).toContain('local.baseURL');
    expect(SYNCABLE_KEYS).toContain('readAloud.volume');
    expect(SYNCABLE_KEYS).toContain('readAloud.speedPercent');
    expect(SYNCABLE_KEYS).toContain('shortcuts.speedUp');
    expect(SYNCABLE_KEYS).not.toContain('webdav.syncSettings');
    expect(SYNCABLE_KEYS).not.toContain('webdav.password');
    // The folder's own switch stays on each computer, like its address (issue #172)
    expect(SYNCABLE_KEYS).not.toContain('webdav.enabled');
    expect(SYNCABLE_KEYS).not.toContain('system.enabled');
  });

  it('holds a provider section whose address is local, by that address alone', () => {
    // Kokoro and Fish Speech start at a localhost address (issue #184)
    expect(heldSections(values())).toEqual(new Set(['local', 'fishspeech']));
    const publicServers = { 'local.baseURL': 'https://k.example.org', 'fishspeech.baseURL': 'https://fish.example.org' };
    expect(heldSections(values(publicServers))).toEqual(new Set());
    expect(heldSections(values({ ...publicServers, 'fishspeech.baseURL': 'http://192.168.1.50:8080' }))).toEqual(new Set(['fishspeech']));
    expect(heldSections(values({ 'local.baseURL': 'https://h200-kokoro.example.org', 'fishspeech.baseURL': 'https://fish.example.org' }))).toEqual(new Set());
    expect(heldSections(values({ ...publicServers, 'compatible.baseURL': 'http://localhost:8004' }))).toEqual(new Set(['compatible']));
    // A partial set (the file's) without the address: not held from that side
    expect(heldSections({ 'compatible.apiKey': 'sk' })).toEqual(new Set());
    // The hosted sections have no address to be local, and an empty address
    // is not a local one: a fresh machine must be able to receive a server (issue #113)
    expect(heldSections(values({ ...publicServers, 'mimo.apiKey': 'k' }))).toEqual(new Set());
    expect(heldSections(values({ ...publicServers, 'compatible.baseURL': '  ' }))).toEqual(new Set());
  });

  it('knows which settings edit the player’s list', () => {
    for (const key of ['mimo.apiKey', 'compatible.baseURL', 'local.voice', 'azure.apiKey', 'zotero-standard.enabled', 'zotero-premium.enabled', 'readAloud.favoritesOnly', 'readAloud.favoriteVoices']) {
      expect(editsPlayerList(key), key).toBe(true);
    }
    for (const key of ['shortcuts.speedUp', 'readAloud.volume', 'highlight.wordColor', 'prefetch', 'readAloud.sentenceDelayMs']) {
      expect(editsPlayerList(key), key).toBe(false);
    }
  });

  it('names a file the restore picker never lists', () => {
    expect(SETTINGS_FILE_PATTERN.test(SHARED_SETTINGS_FILENAME)).toBe(false);
  });
});

describe('the shared file', () => {
  it('serializes canonically: sorted by key, fields in one order', () => {
    const text = serializeSharedSettings([item({ key: 'readAloud.volume', value: 120, ts: 5, by: 'b' }), item({ key: 'azure.apiKey', value: 'k', ts: 3, by: 'a' })]);
    expect(JSON.parse(text)).toEqual({
      format: SHARED_SETTINGS_FORMAT,
      version: SHARED_SETTINGS_VERSION,
      items: [
        { key: 'azure.apiKey', value: 'k', ts: 3, by: 'a' },
        { key: 'readAloud.volume', value: 120, ts: 5, by: 'b' },
      ],
    });
    expect(text.indexOf('"azure.apiKey"')).toBeLessThan(text.indexOf('"readAloud.volume"'));
    expect(parseSharedSettings(text)).toEqual([
      { key: 'azure.apiKey', value: 'k', ts: 3, by: 'a' },
      { key: 'readAloud.volume', value: 120, ts: 5, by: 'b' },
    ]);
  });

  it('drops malformed items and defaults a missing writer', () => {
    const text = JSON.stringify({
      format: SHARED_SETTINGS_FORMAT,
      version: 1,
      items: [
        { key: 'prefetch', value: 3, ts: 1 },
        { value: 'no key', ts: 1, by: 'x' },
        { key: 'shortcuts.speedUp', value: { nested: true }, ts: 1, by: 'x' },
        { key: 'readAloud.volume', value: 100, ts: 'soon', by: 'x' },
        { key: 'readAloud.volume', value: 100, ts: Infinity, by: 'x' },
        'not an item',
      ],
    });
    expect(parseSharedSettings(text)).toEqual([{ key: 'prefetch', value: 3, ts: 1, by: '' }]);
  });

  it('rejects what is not this file, and leaves a newer build’s alone', () => {
    const malformed = (text: string) => {
      try {
        parseSharedSettings(text);
      } catch (e) {
        return e instanceof SharedSettingsError ? e.kind : 'other';
      }
      return 'parsed';
    };
    expect(malformed('{')).toBe('malformed');
    expect(malformed('[]')).toBe('malformed');
    expect(malformed(JSON.stringify({ format: 'zotero-tts-settings', version: 1, settings: {} }))).toBe('malformed');
    expect(malformed(JSON.stringify({ format: SHARED_SETTINGS_FORMAT, version: 1 }))).toBe('malformed');
    expect(malformed(JSON.stringify({ format: SHARED_SETTINGS_FORMAT, version: 2, items: [] }))).toBe('newer');
  });
});

describe('the sync state', () => {
  it('reads an empty state where nothing was written or the pref is garbage', () => {
    expect(readSyncState(fakePrefs())).toEqual({ stamps: {}, held: {}, seeded: false });
    expect(readSyncState(fakePrefs({ [SYNC_STATE_PREF]: '{' }))).toEqual({ stamps: {}, held: {}, seeded: false });
    expect(readSyncState(fakePrefs({ [SYNC_STATE_PREF]: '[]' }))).toEqual({ stamps: {}, held: {}, seeded: false });
  });

  it('round-trips, in an undeclared pref outside the backup set', () => {
    const prefs = fakePrefs();
    const state: SyncState = { stamps: { 'readAloud.volume': 5, 'azure.apiKey': 7 }, held: { azure: { ts: 9, reason: 'Connection failed: 401' } }, seeded: true };
    writeSyncState(prefs, state);
    expect(SYNC_STATE_PREF).toBe(PREF_PREFIX + 'webdav.syncState');
    expect(defaults).not.toHaveProperty('webdav.syncState');
    expect(typeof prefs.store[SYNC_STATE_PREF]).toBe('string');
    expect(readSyncState(prefs)).toEqual(state);
  });

  it('sanitizes what it reads', () => {
    const prefs = fakePrefs({
      [SYNC_STATE_PREF]: JSON.stringify({
        stamps: { 'readAloud.volume': 5, bad: -1, worse: 'x', 'shortcuts.speedUp': Infinity },
        held: { azure: { ts: 1, reason: 'r' }, nope: { ts: 1, reason: 'r' }, openai: { ts: 'x' } },
        seeded: 'yes',
      }),
    });
    expect(readSyncState(prefs)).toEqual({ stamps: { 'readAloud.volume': 5 }, held: { azure: { ts: 1, reason: 'r' } }, seeded: true });
  });
});

describe('seedStamps', () => {
  it('stamps what differs from its default and has no stamp yet, and nothing else', () => {
    const mine = values({ 'azure.apiKey': 'k', 'readAloud.volume': 130, 'shortcuts.speedUp': 'Ctrl+K', 'webdav.url': 'https://dav.example.org/' });
    const stamps = seedStamps(mine, { 'readAloud.volume': 42 }, 1000);
    expect(stamps).toEqual({ 'azure.apiKey': 1000, 'readAloud.volume': 42, 'shortcuts.speedUp': 1000 });
  });
});

describe('mergeSharedSettings', () => {
  const machine = 'desktop';

  it.each(['', 'scopedVoices.'])('skips damaged voice records independently under "%s" (#613)', prefix => {
    const voice = 'readAloud.defaultVoice', favorites = 'readAloud.favoriteVoices';
    const local = { machine, values: values({ [voice]: '{"id":"system::A","lang":"en"}', [favorites]: '["system::A"]' }),
      stamps: { [voice]: 50, [favorites]: 50 } };
    const volume = item({ key: 'readAloud.volume', value: 75 });
    for (const [key, bad, other, good] of [
      [voice, '{', favorites, '[]'], [voice, '{"id":"missing language"}', favorites, ''],
      [favorites, '[', voice, ''], [favorites, '["A",false]', voice, '{"id":"B","lang":"mul"}'],
      [voice, false, favorites, '["B"]'], [favorites, 42, voice, ''],
    ] as const) {
      const broken = item({ key: prefix + key, value: bad });
      const neighbor = item({ key: prefix + other, value: good });
      const plan = mergeSharedSettings(local, [broken, neighbor, volume]);
      expect(plan.skipped).toEqual([key]);
      expect(plan.adopt).toHaveLength(2);
      expect(plan.adopt).toContainEqual({ ...neighbor, key: other });
      expect(plan.adopt).toContainEqual(volume);
      expect(plan.restamp[key]).toBeUndefined();
      expect(plan.items).toContainEqual(broken);
    }
  });

  it('has nothing to say with no stamps and no file', () => {
    const plan = mergeSharedSettings({ values: values({ 'azure.apiKey': 'k' }), stamps: {}, machine }, []);
    expect(plan).toMatchObject({ adopt: [], restamp: {}, items: [], changed: false, pushed: [], skipped: [] });
  });

  it('pushes a stamped setting into an empty file', () => {
    const plan = mergeSharedSettings({ values: values({ 'azure.apiKey': 'k' }), stamps: { 'azure.apiKey': 50 }, machine }, []);
    expect(plan.items).toEqual([{ key: 'azure.apiKey', value: 'k', ts: 50, by: machine }]);
    expect(plan.pushed).toEqual(['azure.apiKey']);
    expect(plan.changed).toBe(true);
    expect(plan.adopt).toEqual([]);
  });

  it('adopts a newer item with a different value and leaves the file as it is', () => {
    const remote = [item({ key: 'readAloud.volume', value: 130, ts: 200 })];
    const plan = mergeSharedSettings({ values: values(), stamps: { 'readAloud.volume': 100 }, machine }, remote);
    expect(plan.adopt).toEqual(remote);
    expect(plan.items).toEqual(remote);
    expect(plan.changed).toBe(false);
    expect(plan.pushed).toEqual([]);
  });

  it('takes only the stamp when a newer item holds the value this machine already has', () => {
    const remote = [item({ key: 'readAloud.volume', value: 130, ts: 200 })];
    const plan = mergeSharedSettings({ values: values({ 'readAloud.volume': 130 }), stamps: {}, machine }, remote);
    expect(plan.adopt).toEqual([]);
    expect(plan.restamp).toEqual({ 'readAloud.volume': 200 });
    expect(plan.changed).toBe(false);
  });

  it('replaces an older item with this machine’s newer value', () => {
    const remote = [item({ key: 'readAloud.volume', value: 130, ts: 200 }), item({ key: 'azure.apiKey', value: 'old', ts: 10 })];
    const plan = mergeSharedSettings({ values: values({ 'readAloud.volume': 90, 'azure.apiKey': 'new' }), stamps: { 'readAloud.volume': 300, 'azure.apiKey': 5 }, machine }, remote);
    expect(plan.items).toEqual([
      { key: 'azure.apiKey', value: 'old', ts: 10, by: 'laptop' },
      { key: 'readAloud.volume', value: 90, ts: 300, by: machine },
    ]);
    expect(plan.pushed).toEqual(['readAloud.volume']);
    expect(plan.adopt).toEqual([item({ key: 'azure.apiKey', value: 'old', ts: 10 })]);
    expect(plan.changed).toBe(true);
  });

  it('does nothing either way at equal stamps, values equal or not', () => {
    const remote = [item({ key: 'azure.enabled', value: true, ts: 200 })];
    const plan = mergeSharedSettings({ values: values({ 'azure.enabled': false }), stamps: { 'azure.enabled': 200 }, machine }, remote);
    expect(plan.adopt).toEqual([]);
    expect(plan.restamp).toEqual({});
    expect(plan.items).toEqual(remote);
    expect(plan.changed).toBe(false);
  });

  it('keeps a section at a local address on this machine: neither up nor down', () => {
    const remote = [item({ key: 'local.baseURL', value: 'https://kokoro.example.org', ts: 500 }), item({ key: 'local.voice', value: 'af_sky', ts: 500 }), item({ key: 'local.enabled', value: true, ts: 500 })];
    const mine = values({ 'local.baseURL': 'http://localhost:8880', 'local.voice': 'af_bella', 'local.enabled': true });
    const plan = mergeSharedSettings({ values: mine, stamps: { 'local.voice': 900, 'local.enabled': 900 }, machine }, remote);
    expect(plan.adopt).toEqual([]);
    expect(plan.pushed).toEqual([]);
    expect(plan.items).toEqual(remote.sort((a, b) => (a.key < b.key ? -1 : 1)));
    expect(plan.changed).toBe(false);
    expect(plan.skipped.sort()).toEqual(['local.baseURL', 'local.enabled', 'local.voice']);
  });

  // Issue #184: a Fish Speech server is one on this machine or the LAN, like Kokoro
  it('keeps a Fish Speech section at a local address on this machine: its address, headers and switch neither up nor down', () => {
    const LAN = 'http://192.168.1.50:8080';
    const pushing = mergeSharedSettings(
      {
        values: values({ 'fishspeech.enabled': true, 'fishspeech.baseURL': LAN, 'fishspeech.headers': 'Authorization: Bearer x' }),
        stamps: { 'fishspeech.enabled': 900, 'fishspeech.baseURL': 900, 'fishspeech.headers': 900 },
        machine,
      },
      [],
    );
    expect(pushing.pushed).toEqual([]);
    expect(pushing.items).toEqual([]);
    const remote = [item({ key: 'fishspeech.baseURL', value: LAN, ts: 900 }), item({ key: 'fishspeech.enabled', value: true, ts: 900 }), item({ key: 'fishspeech.headers', value: 'Authorization: Bearer x', ts: 900 })];
    // This computer's own server, and one still at the default address that never changed it
    for (const mine of [{ values: values({ 'fishspeech.baseURL': 'http://localhost:9000' }), stamps: { 'fishspeech.baseURL': 100 } }, { values: values(), stamps: {} as Record<string, number> }]) {
      const plan = mergeSharedSettings({ ...mine, machine }, remote);
      expect(plan.adopt).toEqual([]);
      expect(plan.skipped.sort()).toEqual(['fishspeech.baseURL', 'fishspeech.enabled', 'fishspeech.headers']);
    }
  });

  it('syncs a Fish Speech server at a public address like a hosted provider', () => {
    const publicMine = values({ 'fishspeech.baseURL': 'https://fish.example.org', 'fishspeech.enabled': true });
    const plan = mergeSharedSettings({ values: publicMine, stamps: { 'fishspeech.baseURL': 900, 'fishspeech.enabled': 900 }, machine }, []);
    expect(plan.pushed.sort()).toEqual(['fishspeech.baseURL', 'fishspeech.enabled', 'fishspeech.headers']);
    expect(plan.items).toContainEqual({ key: 'fishspeech.headers', value: '', ts: 900, by: machine });
  });

  it('never applies a section the file itself puts at a local address, and publishes the new setup separately', () => {
    const remote = [item({ key: 'compatible.baseURL', value: 'http://localhost:8004', ts: 500 }), item({ key: 'compatible.model', value: 'tts-1', ts: 500 })];
    const publicMine = values({ 'compatible.baseURL': 'https://api.groq.com/openai', 'compatible.model': 'playai-tts' });
    const older = mergeSharedSettings({ values: publicMine, stamps: {}, machine }, remote);
    expect(older.adopt).toEqual([]);
    expect(older.skipped.sort()).toEqual(['compatible.baseURL', 'compatible.model']);
    expect(older.changed).toBe(false);
    const newer = mergeSharedSettings({ values: publicMine, stamps: { 'compatible.baseURL': 600, 'compatible.model': 600 }, machine }, remote);
    expect(newer.items.filter(i => i.key === 'compatible.baseURL' || i.key === 'compatible.model')).toEqual(remote);
    expect(newer.items.find(i => i.key === 'compatible.accountWithApiKey')?.value).toContain('playai-tts');
  });

  it('passes through what it does not sync — the connection, the System switch, a newer build’s key, an older build’s — untouched and unapplied', () => {
    const remote = [
      item({ key: 'webdav.password', value: 'leak', ts: 999 }),
      item({ key: 'system.enabled', value: true, ts: 999 }),
      item({ key: 'future.setting', value: 'x', ts: 999 }),
      // The Prefetch pair of a computer from before #166 (ADR 0013): never read, never dropped
      item({ key: 'prefetch', value: 3, ts: 999 }),
      item({ key: 'prefetchEnabled', value: false, ts: 999 }),
      item({ key: 'readAloud.prefetchSentences', value: 9, ts: 999 }),
    ];
    const plan = mergeSharedSettings({ values: values(), stamps: { 'readAloud.prefetchSentences': 1 }, machine }, remote);
    expect(plan.adopt).toEqual([item({ key: 'readAloud.prefetchSentences', value: 9, ts: 999 })]);
    expect(plan.items).toEqual([...remote].sort((a, b) => (a.key < b.key ? -1 : 1)));
    expect(plan.changed).toBe(false);
  });

  it('skips a value of the wrong kind and reads a coercible one as the setting’s kind', () => {
    const remote = [item({ key: 'readAloud.prefetchSentences', value: 'abc', ts: 999 }), item({ key: 'cacheAudio', value: 'false', ts: 999 }), item({ key: 'readAloud.volume', value: '150', ts: 999 })];
    const plan = mergeSharedSettings({ values: values(), stamps: {}, machine }, remote);
    expect(plan.skipped).toEqual(['readAloud.prefetchSentences']);
    expect(plan.adopt).toEqual([item({ key: 'cacheAudio', value: false, ts: 999 }), item({ key: 'readAloud.volume', value: 150, ts: 999 })]);
  });

  it('carries the retired OpenAI items through sync without applying them to current providers', () => {
    const remote = [
      item({ key: 'openai.server', value: 'mimo', ts: 300 }),
      item({ key: 'openai.model', value: 'old-model', ts: 300 }),
      item({ key: 'mimo.model', value: 'current-model', ts: 100 }),
    ];
    const parsed = parseSharedSettings(serializeSharedSettings(remote));
    const plan = mergeSharedSettings({ values: values(), stamps: {}, machine }, parsed);
    expect(plan.adopt).toEqual([remote[2]]);
    expect(plan.items).toEqual(expect.arrayContaining(remote));
  });
});

describe.each(['local', 'fishspeech'])('%s server and Extra headers (#430)', section => {
  const url = section + '.baseURL', headers = section + '.headers';
  const first = 'https://first.example', second = 'https://second.example';
  const marker = 'X-Test: first';

  it('keeps the winning address and headers together in both directions, including an empty set', () => {
    const a = { values: values({ [url]: first, [headers]: marker }), stamps: { [url]: 100, [headers]: 110 }, machine: 'a' };
    const b = { values: values({ [url]: second }), stamps: { [url]: 200 }, machine: 'b' };
    const original = mergeSharedSettings(a, []).items;
    const next = mergeSharedSettings(b, original);
    expect(next.adopt).toEqual([]);
    expect(next.items).toEqual([
      { key: url, value: second, ts: 200, by: 'b' },
      { key: headers, value: '', ts: 200, by: 'b' },
    ]);
    expect(mergeSharedSettings(a, next.items).adopt).toEqual(next.items);
    const rotated = { ...a, stamps: { [url]: 100, [headers]: 300 } };
    const back = mergeSharedSettings(rotated, next.items);
    expect(back.adopt).toEqual([]);
    expect(back.items).toEqual([
      { key: url, value: first, ts: 300, by: 'a' },
      { key: headers, value: marker, ts: 300, by: 'a' },
    ]);
  });

  it('leaves a legacy LAN section intact even when newer local keys are absent from the file', () => {
    const enabled = section + '.enabled';
    const remote = [item({ key: url, value: 'http://box.lan', ts: 100 }), item({ key: headers, value: marker, ts: 101 })];
    const mine = { values: values({ [url]: second, [enabled]: true, 'readAloud.volume': 75 }),
      stamps: { [url]: 200, [enabled]: 210, 'readAloud.volume': 220 }, machine: 'here' };
    const plan = mergeSharedSettings(mine, remote);
    expect(plan.pushed).toEqual(['readAloud.volume']);
    expect(plan.items).toEqual(expect.arrayContaining(remote));
    expect(mergeSharedSettings(mine, plan.items)).toMatchObject({ changed: false, adopt: [] });
  });

  it('never imports a header without its matching address from an older shared file', () => {
    const mine = { values: values({ [url]: second }), stamps: { [url]: 100 }, machine: 'here' };
    const old = item({ key: headers, value: marker, ts: 200, by: 'a' });
    for (const remote of [[old], [old, item({ key: url, value: second, ts: 300, by: 'b' })]]) {
      expect(mergeSharedSettings(mine, remote).adopt).not.toContainEqual(expect.objectContaining({ value: marker }));
    }
  });
});

describe('an older computer\'s Fish Audio switch (issue #182)', () => {
  const item = (key: string, value: string | boolean, ts: number) => ({ key, value, ts, by: 'old' });

  it('reads as the model it stood for, and stays in the file for the older computers', () => {
    expect(convertFishFreeOnlyItems([item('fish.freeOnly', false, 5)])).toEqual([item('fish.freeOnly', false, 5), item('fish.model', 's2.1-pro', 5)]);
    expect(convertFishFreeOnlyItems([item('fish.freeOnly', true, 5)])).toContainEqual(item('fish.model', 's2.1-pro-free', 5));
  });

  it('gives way to a later model, and replaces an earlier one', () => {
    const later = [item('fish.freeOnly', false, 5), item('fish.model', 'drama-3', 9)];
    expect(convertFishFreeOnlyItems(later)).toEqual(later);
    expect(convertFishFreeOnlyItems([item('fish.model', 'drama-3', 3), item('fish.freeOnly', false, 5)])).toEqual([item('fish.freeOnly', false, 5), item('fish.model', 's2.1-pro', 5)]);
  });

  it('is read from the shared file', () => {
    const text = JSON.stringify({ format: SHARED_SETTINGS_FORMAT, version: 1, items: [item('fish.freeOnly', false, 5)] });
    expect(parseSharedSettings(text)).toContainEqual(item('fish.model', 's2.1-pro', 5));
  });
});
