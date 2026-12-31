import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateCompatible } from '../../src/core/compatible-migration';
import { createDocumentVoices, documentVoiceSettings } from '../../src/core/document-voices';
import { createDocumentReplacements, documentReplacementSettings } from '../../src/core/document-replacements';
import { COMPATIBLE_MIGRATION, loadSettings, PREF_PREFIX as P, type PrefsBackend } from '../../src/core/settings';
import { applyBackup, BACKUP_FORMAT, createBackup, flattenSettings, parseBackup, serializeBackup } from '../../src/core/settings-backup';
import {
  COMPATIBLE_ACCOUNT, KNOWN_DEFAULTS, mergeSharedSettings, readSyncState, serializeSharedSettings, SYNCABLE_KEYS, SYNC_STATE_PREF,
  writeSyncState, type SharedItem,
} from '../../src/core/settings-sync';
import { createSettingsSyncTransport } from '../../src/core/settings-sync-transport';
import { runConnectionCheck } from '../../src/ui/prefs-pane';

const now = 1_700_000_000_000, edge = now + 366 * 86_400_000, reserve = edge + 60_000;
const volume = 'readAloud.volume', speed = 'readAloud.speedPercent', enabled = 'openrouter.enabled';
const doc = 'user/READER01', voiceKey = 'documentVoices.' + doc, rowsKey = 'documentReplacements.' + doc;
const voice = (name: string) => ({ id: 'local::' + name, lang: 'en' });
const row = { text: 'a', readAs: 'old', mode: 'exact' as const, matchCase: true };
const documents = (ts: number) => ({
  [voiceKey]: JSON.stringify({ voice: voice('z'), manual: true, ts }),
  [rowsKey]: JSON.stringify({ rows: [row], ts }),
});
const item = (key: string, value: SharedItem['value'], ts: number, by = 'other') => ({ key, value, ts, by });
const documentItems = (ts: number) => Object.entries(documents(ts)).map(([key, value]) => item(key, value, ts));
const file = (...items: SharedItem[]) => ({ text: serializeSharedSettings(items), puts: 0, fail: false, loseReply: false, duringPut: () => {} });

/** Keep the real persisted sync state and document prefs across transport lifetimes. */
function machine(server: ReturnType<typeof file>, initial: Record<string, unknown> = {}, stamps = {}, name = 'here') {
  const data = new Map<string, unknown>(Object.entries(initial).map(([key, value]) => [P + key, value]));
  data.set(SYNC_STATE_PREF, JSON.stringify({ seeded: true, held: {}, stamps }));
  const observers = new Map<string, () => void>();
  const refused = new Set<string>();
  const prefs: PrefsBackend = {
    get: key => data.get(key) ?? KNOWN_DEFAULTS[key.slice(P.length)], has: key => data.has(key),
    clear: key => { data.delete(key); }, keys: prefix => [...data.keys()].filter(key => key.startsWith(prefix)),
    set(key, value) {
      if (refused.has(key)) throw Error('refused');
      const changed = prefs.get(key) !== value;
      data.set(key, value);
      if (changed) observers.get(key.slice(P.length))?.();
    },
  };
  const requests: string[] = [];
  const host = { paused: false, rejectKey: false, sync: true, mismatchedRequests: 0 };
  function start() {
    migrateCompatible(prefs);
    const transport = createSettingsSyncTransport({
      enabled: () => host.sync, machine: () => name,
      values: () => ({ ...flattenSettings(loadSettings(prefs)), ...documentVoiceSettings(prefs), ...documentReplacementSettings(prefs) }),
      read: key => prefs.get(P + key),
      readState: () => readSyncState(prefs), writeState: state => writeSyncState(prefs, state),
      write: (key, value) => prefs.set(P + key, value),
      keys: [...SYNCABLE_KEYS, 'documentVoiceChanged', 'documentReplacementsChanged'].map(key => ({ key, observer: key })),
      registerObserver: (k, fn) => { observers.set(k, fn); return k; },
      unregisterObserver: k => { observers.delete(String(k)); },
      client: () => ({
        download: async () => server.text,
        upload: async (_, text) => {
          if (server.fail) throw Error('failed PUT');
          server.puts++;
          server.duringPut();
          server.text = text;
          if (server.loseReply) throw Error('lost reply');
        },
      }),
      checkProvider: id => runConnectionCheck(prefs, id, {
        newRequestId: () => '', getWebSocket: () => WebSocket,
        fetch: async (url, init) => {
          if (new URL(String(url)).hostname === 'previous.invalid'
            && new Headers(init?.headers).get('Authorization') === 'Bearer new-fixture') host.mismatchedRequests++;
          const path = new URL(String(url)).pathname;
          requests.push(path);
          if (path.endsWith('/key') && host.rejectKey) return new Response(null, { status: 401 });
          if (path.endsWith('/key')) return Response.json({ data: { label: 'fixture' } });
          if (path.endsWith('/models')) return Response.json({ data: [{ id: 'gpt-4o-mini-tts' }] });
          if (path.endsWith('/voices')) return Response.json({ voices: ['alloy'] });
          return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
        },
      }),
      readingTabs: () => host.paused ? ['Paper'] : [], now: () => Date.now(), setTimeout: () => 1, clearTimeout() {}, error() {}, debug() {},
    });
    transport.start();
    return transport;
  }
  let sync: ReturnType<typeof start> | undefined;
  return {
    prefs, refused, requests, host, voices: createDocumentVoices(prefs), rules: createDocumentReplacements(prefs),
    get: (key: string) => prefs.get(P + key),
    set: (key: string, value: unknown) => prefs.set(P + key, value),
    restart() { sync?.stop(); sync = start(); },
    async flush(outcome = 'ok') {
      sync ??= start();
      await sync.flush('startup');
      expect(sync.stats().lastOutcome).toBe(outcome);
    },
  };
}

describe('interrupted Provider writes during restore (#671)', () => {
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(['throw', 'ignore', 'sync state'])('keeps the previous switches and sync history after %s', async failure => {
    const server = file(item(enabled, true, now - 100), item('openrouter.apiKey', 'fixture', now - 100));
    const m = machine(server);
    m.host.rejectKey = true;
    await m.flush();
    const before = readSyncState(m.prefs);
    expect(before.held.openrouter).toBeDefined();
    const key = 'compatible.enabled';
    const backup = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: {
      [enabled]: true, 'openrouter.apiKey': 'changed', 'system.enabled': true,
      [key]: true, 'compatible.baseURL': 'https://restored.invalid', 'compatible.model': 'tts-1',
    } }));
    const write = m.prefs.set;
    m.prefs.set = (name, value) => {
      if (failure === 'sync state' ? name === SYNC_STATE_PREF : name === P + 'compatible.model') {
        if (failure === 'ignore') return;
        throw Error('refused');
      }
      write(name, value);
    };
    expect(() => applyBackup(m.prefs, backup)).toThrow();
    m.prefs.set = write;
    expect(m.get(enabled)).toBe(false);
    expect(m.get('openrouter.apiKey')).toBe('fixture');
    expect(m.get('system.enabled')).toBe(false);
    expect(m.get(key)).toBe(false);
    expect(m.get('compatible.baseURL')).toBe('');
    expect(readSyncState(m.prefs)).toEqual(before);
    m.restart();
    await m.flush();
    expect(server.puts).toBe(0);
    expect(m.requests).toHaveLength(1);
  });
});

describe('settings clocks across restart and other computers (#453)', () => {
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([false, true])('migrates a retired Disable before any Compatible check, interrupted=%s', async interrupted => {
    const old = 'openai-official.', server = file();
    const peer = machine(server, { [old + 'apiKey']: 'fixture', [old + 'enabled']: true },
      { [old + 'enabled']: now - 1000 }, 'peer');
    await peer.flush();
    const local = machine(server, { [old + 'apiKey']: 'fixture' },
      { [old + 'enabled']: reserve + 1, [old + 'apiKey']: now - 3000 });
    if (interrupted) {
      local.refused.add(P + 'compatible.baseURL');
      expect(local.restart).toThrow('refused');
      expect(local.prefs.get(COMPATIBLE_MIGRATION)).toBeTruthy();
      local.refused.clear();
      vi.mocked(Date.now).mockReturnValue(now + 120_000);
    }
    local.restart();
    await local.flush();
    local.restart();
    await local.flush();
    expect(local.requests).toEqual([]);
    expect(local.get('compatible.enabled')).toBe(false);
    expect(server.puts).toBe(1);
    local.set('compatible.enabled', true);
    local.set('compatible.enabled', false);
    await local.flush();
    const account = JSON.parse(server.text).items.find((i: SharedItem) => i.key === COMPATIBLE_ACCOUNT);
    expect(JSON.parse(account.value)['compatible.enabled']).toBe(false);
  });

  it.each([60_000, 120_000])('keeps a later Disable and document edits after a %i ms rollback and failed PUT', async delta => {
    const server = file(item(enabled, true, edge), item(volume, 60, edge), ...documentItems(edge));
    const local = machine(server, { 'openrouter.apiKey': 'fixture' });
    await local.flush();
    expect(local.requests).toHaveLength(1);
    vi.mocked(Date.now).mockReturnValue(now - delta);
    local.set(volume, 75);
    local.set(speed, 125); // Force a PUT even if a regression loses all four edits.
    local.set(enabled, false);
    local.voices.choose(doc, voice('a'));
    local.rules.save(doc, []);
    vi.mocked(Date.now).mockReturnValue(now + 10);
    server.fail = true;
    await local.flush('error');
    server.fail = false;
    local.restart();
    await local.flush();
    expect(local.requests).toHaveLength(1);
    expect(local.get(enabled)).toBe(false);
    const peer = machine(server, {}, {}, 'peer');
    await peer.flush();
    expect(peer.get(volume)).toBe(75);
    expect(peer.voices.get(doc)?.voice).toEqual(voice('a'));
    expect(peer.rules.get(doc)?.rows).toEqual([]);
    expect(peer.get(enabled)).toBe(false);
  });

  it('remembers an unchanged legacy copy at the cutoff before a clock reversal', async () => {
    const server = file(item(volume, 60, edge), ...documentItems(edge));
    const local = machine(server, { [volume]: 60, ...documents(edge) }, { [volume]: edge });
    await local.flush();
    expect(server.puts).toBe(0);
    vi.mocked(Date.now).mockReturnValue(now - 120_000);
    local.restart();
    local.set(volume, 75);
    local.voices.choose(doc, voice('a'));
    local.rules.save(doc, []);
    vi.mocked(Date.now).mockReturnValue(now + 1);
    await local.flush();
    expect(local.get(volume)).toBe(75);
    expect(local.voices.get(doc)?.voice).toEqual(voice('a'));
    expect(local.rules.rows(doc)).toEqual([]);
  });

  it('keeps consecutive edits after a backup at the last accepted millisecond', async () => {
    const server = file(...documentItems(now + 1000));
    const m = machine(server);
    m.restart();
    const restored = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: documents(reserve) }));
    expect(applyBackup(m.prefs, restored)).toBe(2);
    for (const name of ['c', 'b', 'a']) {
      m.voices.choose(doc, voice(name));
      m.rules.save(doc, []);
    }
    m.restart();
    await m.flush();
    const copy = parseBackup(serializeBackup(createBackup(m.prefs)));
    expect(copy.ignored).toEqual([]);
    expect(JSON.parse(String(copy.settings[voiceKey])).voice).toEqual(voice('a'));
    expect(JSON.parse(String(copy.settings[rowsKey])).rows).toEqual([]);
    vi.mocked(Date.now).mockReturnValue(now + 60_010);
    const peer = machine(server, {}, {}, 'peer');
    await peer.flush();
    expect(peer.voices.get(doc)?.voice).toEqual(voice('a'));
    expect(peer.rules.get(doc)?.rows).toEqual([]);
  });

  it('does not transfer a discarded setup’s clock to the selected account', async () => {
    const server = file();
    const peer = machine(server, { 'openai-official.apiKey': 'fixture', 'openai-official.enabled': true },
      { 'openai-official.enabled': now - 1000 }, 'peer');
    await peer.flush();
    const local = machine(server, { 'openai-official.apiKey': 'fixture' },
      { 'openai-official.enabled': now - 3000, 'compatible.model': reserve + 1 });
    await local.flush();
    expect(local.get('compatible.enabled')).toBe(true);
    expect(local.requests.filter(path => path.endsWith('/speech'))).toHaveLength(1);
  });

  it('does not complete migration when the repaired switch history was not saved', async () => {
    const m = machine(file(), { 'openai-official.apiKey': 'fixture' }, { 'openai-official.enabled': reserve + 1 });
    const write = m.prefs.set;
    m.prefs.set = (key, value) => { if (key !== SYNC_STATE_PREF) write(key, value); };
    expect(m.restart).toThrow();
    expect(m.prefs.get(COMPATIBLE_MIGRATION)).not.toBe('done');
    m.prefs.set = write;
    m.restart();
    await m.flush();
    expect(readSyncState(m.prefs).undatedDisables).toContain('compatible');
  });

  it('does not publish a repaired document time until the local write succeeds', async () => {
    const server = file();
    const m = machine(server, documents(reserve + 1));
    const write = m.prefs.set;
    m.prefs.set = (key, value) => { if (key !== P + rowsKey) write(key, value); };
    await m.flush('error');
    expect(server.puts).toBe(0);
    m.prefs.set = write;
    await m.flush();
    vi.mocked(Date.now).mockReturnValue(now + 120_000);
    m.restart();
    expect(m.rules.get(doc)?.ts).toBe(1);
    expect(m.rules.rows(doc)).toEqual([row]);
  });

  it('keeps an edit made during a PUT pending across restart', async () => {
    const server = file();
    const m = machine(server);
    m.restart();
    m.set(volume, 60);
    m.voices.choose(doc, voice('z'));
    server.duringPut = () => {
      if (server.puts === 1) {
        m.set(volume, 75);
        m.voices.choose(doc, voice('a'));
      }
    };
    await m.flush();
    m.restart();
    await m.flush();
    const peer = machine(server, {}, {}, 'peer');
    await peer.flush();
    expect(peer.get(volume)).toBe(75);
    expect(peer.voices.get(doc)?.voice).toEqual(voice('a'));
  });

  it('does not rewrite a voice covered by a still pending migration fingerprint', () => {
    const prior = documents(reserve + 1);
    const m = machine(file(), prior);
    m.prefs.set(COMPATIBLE_MIGRATION, JSON.stringify({ official: false, stamp: 10, conflict: false, tags: {} }));
    expect(m.voices.get(doc)?.voice).toEqual(voice('z'));
    expect(m.get(voiceKey)).toBe(prior[voiceKey]);
    migrateCompatible(m.prefs);
    expect(m.voices.get(doc)?.ts).toBe(1);
    expect(JSON.parse(String(m.get(voiceKey))).ts).toBe(1);
  });

  it('keeps a Disable made after a damaged Enable was retired but before the first download', async () => {
    const server = file(item(enabled, true, now + 1000));
    const m = machine(server, { [enabled]: true, 'openrouter.apiKey': 'fixture' }, { [enabled]: reserve + 1 });
    m.restart();
    m.set(volume, 75);
    m.set(enabled, false);
    m.restart();
    await m.flush();
    expect(m.requests).toEqual([]);
    expect(m.get(enabled)).toBe(false);
    m.set(enabled, true);
    m.set(enabled, false);
    await m.flush();
    expect(JSON.parse(server.text).items).toContainEqual(expect.objectContaining({ key: enabled, value: false }));
  });

  it('retains the old switch evidence through a state read before migration', async () => {
    const server = file();
    const peer = machine(server, { 'openai-official.apiKey': 'fixture', 'openai-official.enabled': true },
      { 'openai-official.enabled': now - 1000 }, 'peer');
    await peer.flush();
    const local = machine(server, { 'openai-official.apiKey': 'fixture' }, { 'openai-official.enabled': reserve + 1 });
    readSyncState(local.prefs);
    await local.flush();
    expect(local.requests).toEqual([]);
    expect(local.get('compatible.enabled')).toBe(false);
  });

  it('removes the uncertainty when a valid shared Disable replaces a damaged Enable', async () => {
    const server = file(item(enabled, false, now - 1));
    const m = machine(server, { [enabled]: true, 'openrouter.apiKey': 'fixture' }, { [enabled]: reserve + 1 });
    await m.flush();
    expect(m.get(enabled)).toBe(false);
    server.text = serializeSharedSettings([item(enabled, true, now)]);
    m.restart();
    await m.flush();
    expect(m.requests).toHaveLength(1);
    expect(m.get(enabled)).toBe(true);
  });

  it('retires a rejected Enable even if the first merge changes nothing', async () => {
    const server = file();
    const a = machine(server, { [enabled]: true }, { [enabled]: reserve + 1 });
    await a.flush();
    expect(server.puts).toBe(0);
    const b = machine(server, { [enabled]: true, 'openrouter.apiKey': 'fixture' }, {}, 'peer');
    b.restart();
    b.set(enabled, false);
    await b.flush();
    vi.mocked(Date.now).mockReturnValue(now + 120_000);
    a.restart();
    await a.flush();
    await b.flush();
    expect(b.requests).toEqual([]);
    expect(a.get(enabled)).toBe(false);
    expect(server.puts).toBe(1);
  });

  it('does not give a discarded local document time priority again after restart', async () => {
    const server = file();
    const a = machine(server, documents(reserve + 1));
    await a.flush();
    const b = machine(server, {}, {}, 'peer');
    await b.flush();
    b.voices.choose(doc, voice('a'));
    b.rules.save(doc, []);
    await b.flush();
    vi.mocked(Date.now).mockReturnValue(now + 120_000);
    a.restart();
    await a.flush();
    await b.flush();
    for (const m of [a, b]) {
      expect(m.voices.get(doc)?.voice).toEqual(voice('a'));
      expect(m.rules.get(doc)?.rows).toEqual([]);
    }
  });

  it('preserves the other computer’s next edit even when this computer published the first one', async () => {
    const server = file();
    const a = machine(server, { [volume]: 60, ...documents(edge) }, { [volume]: edge });
    const b = machine(server, {}, {}, 'peer');
    await a.flush();
    await b.flush();
    b.set(volume, 75);
    b.voices.choose(doc, voice('a'));
    b.rules.save(doc, []);
    await b.flush();
    a.restart();
    await a.flush();
    expect(server.puts).toBe(2);
    vi.mocked(Date.now).mockReturnValue(now + 1);
    await a.flush();
    expect(a.get(volume)).toBe(75);
    expect(a.voices.get(doc)?.voice).toEqual(voice('a'));
    expect(a.rules.get(doc)?.rows).toEqual([]);
  });

  it('does not expose local clock evidence or accept it from a file', async () => {
    const server = file(...documentItems(edge));
    const m = machine(server);
    await m.flush();
    m.voices.choose(doc, voice('a'));
    m.rules.save(doc, []);
    await m.flush();
    expect(server.text).not.toContain('observed');
    expect(serializeBackup(createBackup(m.prefs))).not.toContain('observed');
    const invalid = documentItems(reserve + 1).map(i => ({
      ...i, ts: now, value: JSON.stringify({ ...JSON.parse(String(i.value)), observed: reserve + 1 }),
    }));
    const peer = machine(file(...invalid));
    await peer.flush();
    expect(peer.voices.get(doc)).toBeNull();
    expect(peer.rules.get(doc)).toBeNull();
    expect(parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings:
      Object.fromEntries(invalid.map(i => [i.key, i.value])) })).ignored).toHaveLength(2);
  });

  it('can replace an unusable file time with a real local edit while another early key stays untouched', async () => {
    const server = file(item(volume, 60, now - 50));
    const m = machine(server);
    await m.flush();
    const waiting = item(speed, 125, edge + 10);
    server.text = serializeSharedSettings([item(volume, 100, 8_640_000_000_000_000), waiting]);
    m.set(volume, 75);
    await m.flush();
    expect(JSON.parse(server.text).items).toContainEqual(waiting);
    expect(JSON.parse(server.text).items).toContainEqual(expect.objectContaining({ key: volume, value: 75 }));
  });

  it('clears a damaged Enable history when the file confirms the enabled switch', async () => {
    const server = file(item(enabled, true, now + 5000));
    const m = machine(server, { [enabled]: true }, { [enabled]: reserve + 1 });
    await m.flush();
    m.set(enabled, false);
    await m.flush();
    expect(JSON.parse(server.text).items).toContainEqual(expect.objectContaining({ key: enabled, value: false, ts: now + 5001 }));
  });

  it.each([false, true])('leaves the next peer edit intact while it is too early to receive it, existing=%s', async existing => {
    const server = file(item(volume, 60, edge), ...documentItems(edge));
    const a = machine(server), b = machine(server, {}, {}, 'peer');
    await a.flush();
    if (existing) await b.flush();
    else b.restart();
    a.set(volume, 75);
    a.voices.choose(doc, voice('a'));
    a.rules.save(doc, []);
    await a.flush();
    b.set(speed, 125);
    await b.flush();
    expect(b.get(volume)).not.toBe(75);
    vi.mocked(Date.now).mockReturnValue(now + 1);
    b.restart();
    await b.flush();
    expect(b.get(volume)).toBe(75);
    expect(b.voices.get(doc)?.voice).toEqual(voice('a'));
    expect(b.rules.get(doc)?.rows).toEqual([]);
    await a.flush();
    expect(a.get(speed)).toBe(125);
  });

  it('checks a Provider after importing a large library under the single-pref limit', async () => {
    const ts = now + 3_600_000;
    const count = 10_000;
    const entries = Array.from({ length: count }, (_, i) =>
      item('documentVoices.user/' + String(i).padStart(8, '0'), documents(ts)[voiceKey], ts));
    const server = file(...entries, item(enabled, true, ts), item('openrouter.apiKey', 'fixture', ts), item(volume, 75, ts));
    const m = machine(server);
    m.host.rejectKey = true;
    const write = m.prefs.set;
    let peak = 0;
    m.prefs.set = (key, value) => {
      if (key === SYNC_STATE_PREF) peak = Math.max(peak, Buffer.byteLength(String(value)));
      if (typeof value === 'string' && Buffer.byteLength(value) > 1_048_576) throw Error('single preference limit');
      write(key, value);
    };
    await m.flush();
    m.restart();
    await m.flush();
    expect(m.get(enabled)).toBe(false);
    expect(m.requests).toHaveLength(1);
    expect(m.get(volume)).toBe(75);
    expect(m.prefs.keys!(P + 'documentVoices.')).toHaveLength(count);
    expect(m.get('webdav.syncState')).not.toContain('documentVoices.');
    expect(peak).toBeLessThan(1024);
    expect(server.puts).toBe(0);
  });

  it('keeps both document branches out of ordinary state on publication, adoption and upgrade', async () => {
    const server = file();
    const a = machine(server, documents(edge), { [voiceKey]: edge, [rowsKey]: edge, [speed]: now });
    const b = machine(server, {}, {}, 'peer');
    await a.flush();
    await b.flush();
    for (const m of [a, b]) {
      const state = String(m.prefs.get(SYNC_STATE_PREF));
      expect(state).not.toContain(voiceKey);
      expect(state).not.toContain(rowsKey);
      expect(m.voices.get(doc)?.voice).toEqual(voice('z'));
      expect(m.rules.rows(doc)).toEqual([row]);
    }
    expect(b.get(speed)).toBe(a.get(speed));
  });

  it('does not enumerate the library for switch or volume edits with sync off', async () => {
    const m = machine(file(), documents(now));
    m.host.sync = false;
    m.restart();
    const keys = vi.spyOn(m.prefs, 'keys');
    m.set(enabled, true);
    m.set(volume, 75);
    m.set(enabled, false);
    expect(keys).not.toHaveBeenCalled();
    expect(readSyncState(m.prefs).stamps[enabled]).toBe(now + 1);
  });

  it.each(['throw', 'ignore'])('does not leave an unverified Enable when state writes %s, then retries after restart', async failure => {
    const server = file(item(enabled, true, now), item('openrouter.apiKey', 'fixture', now));
    const m = machine(server);
    m.host.rejectKey = true;
    m.restart();
    const write = m.prefs.set;
    m.prefs.set = (key, value) => {
      if (key !== SYNC_STATE_PREF) return write(key, value);
      if (failure === 'throw') throw Error('storage full');
    };
    await m.flush('error');
    expect(m.get(enabled)).toBe(false);
    expect(m.requests).toHaveLength(0);
    m.prefs.set = write;
    m.host.paused = true;
    m.restart();
    await m.flush('deferred');
    expect(m.get(enabled)).toBe(false);
    expect(m.requests).toHaveLength(0);
    m.host.paused = false;
    await m.flush();
    expect(m.get(enabled)).toBe(false);
    expect(m.requests).toHaveLength(1);
    expect(readSyncState(m.prefs).held.openrouter).toBeDefined();
    expect(server.puts).toBe(0);
  });

  it.each([false, true])('confirms a lost PUT on an exact GET, retaining a later peer edit with restart=%s', async restart => {
    const server = file(item(enabled, false, edge), item(volume, 55, edge), ...documentItems(edge));
    const a = machine(server, { 'openrouter.apiKey': 'fixture' });
    await a.flush();
    a.set(enabled, true);
    a.set(volume, 60);
    a.voices.choose(doc, voice('first'));
    a.rules.save(doc, [row]);
    server.loseReply = true;
    await a.flush('error');
    server.loseReply = false;
    vi.mocked(Date.now).mockReturnValue(now + 61_000);
    if (restart) a.restart();
    await a.flush();
    expect(server.puts).toBe(1);
    vi.mocked(Date.now).mockReturnValue(edge + 90_000);
    const b = machine(server, { 'openrouter.apiKey': 'fixture' }, {}, 'peer');
    await b.flush();
    b.set(enabled, false);
    b.set(volume, 75);
    b.voices.choose(doc, voice('last'));
    b.rules.save(doc, []);
    await b.flush();
    vi.mocked(Date.now).mockReturnValue(now + 40_000);
    if (restart) a.restart();
    a.set(speed, 125);
    await a.flush();
    expect(a.get(volume)).toBe(60);
    vi.mocked(Date.now).mockReturnValue(now + 100_000);
    await a.flush();
    expect(a.get(enabled)).toBe(false);
    expect(a.get(volume)).toBe(75);
    expect(a.voices.get(doc)?.voice).toEqual(voice('last'));
    expect(a.rules.get(doc)?.rows).toEqual([]);
    const observer = machine(server, { 'openrouter.apiKey': 'fixture' }, {}, 'observer');
    await observer.flush();
    expect(observer.requests).toHaveLength(0);
    expect(observer.get(volume)).toBe(75);
  });

  it('does not rely on a later stamp write to remember a check after a restart', async () => {
    const server = file(item(enabled, true, now), item('openrouter.apiKey', 'fixture', now));
    const m = machine(server);
    m.host.rejectKey = true;
    m.restart();
    const write = m.prefs.set;
    m.prefs.set = (key, value) => {
      if (key === SYNC_STATE_PREF && JSON.parse(String(value)).stamps[enabled]) throw Error('stamps refused');
      write(key, value);
    };
    await m.flush('error');
    expect(readSyncState(m.prefs).pendingChecks).toContain('openrouter');
    expect(m.get(enabled)).toBe(false);
    m.prefs.set = write;
    m.restart();
    await m.flush();
    expect(m.get(enabled)).toBe(false);
    expect(m.requests).toHaveLength(1);
    expect(readSyncState(m.prefs).pendingChecks).toBeUndefined();
  });

  it('keeps a read-back confirmation when an unrelated PUT fails in the same run', async () => {
    const server = file(...documentItems(edge));
    const m = machine(server);
    await m.flush();
    m.voices.choose(doc, voice('first'));
    m.rules.save(doc, []);
    server.loseReply = true;
    await m.flush('error');
    vi.mocked(Date.now).mockReturnValue(now + 100);
    server.fail = true;
    m.set(speed, 120);
    await m.flush('error');
    server.fail = server.loseReply = false;
    server.text = serializeSharedSettings(documentItems(edge + 200));
    m.restart();
    await m.flush();
    vi.mocked(Date.now).mockReturnValue(now + 201);
    await m.flush();
    expect(m.voices.get(doc)?.voice).toEqual(voice('z'));
    expect(m.rules.rows(doc)).toEqual([row]);
  });

  it('does not confirm different content at the same time or a subsequent edit', async () => {
    const server = file(item(volume, 55, edge), ...documentItems(edge));
    const m = machine(server);
    await m.flush();
    m.set(volume, 60);
    m.voices.choose(doc, voice('mine'));
    m.rules.save(doc, []);
    vi.mocked(Date.now).mockReturnValue(now + 1);
    server.text = serializeSharedSettings([item(volume, 70, edge + 1), ...documentItems(edge + 1)]);
    await m.flush();
    expect(m.get(volume)).toBe(60);
    m.set(volume, 75);
    m.voices.choose(doc, voice('last'));
    m.rules.save(doc, []);
    server.text = serializeSharedSettings([item(volume, 70, edge + 1000), ...documentItems(edge + 1000)]);
    await m.flush();
    const items: SharedItem[] = JSON.parse(server.text).items;
    expect(items.find(r => r.key === volume)?.value).toBe(75);
    expect(JSON.parse(String(items.find(r => r.key === voiceKey)?.value)).voice).toEqual(voice('last'));
    expect(JSON.parse(String(items.find(r => r.key === rowsKey)?.value)).rows).toEqual([]);
  });

  it('confirms a matching GET after the observed document clock is no longer ahead', async () => {
    const server = file(...documentItems(now + 50));
    const m = machine(server);
    await m.flush();
    m.voices.choose(doc, voice('fresh'));
    m.rules.save(doc, []);
    server.loseReply = true;
    await m.flush('error');
    server.loseReply = false;
    vi.mocked(Date.now).mockReturnValue(now + 100);
    m.restart();
    await m.flush();
    server.text = serializeSharedSettings(documentItems(edge + 200));
    await m.flush();
    expect(server.puts).toBe(1);
    vi.mocked(Date.now).mockReturnValue(now + 201);
    await m.flush();
    expect(m.voices.get(doc)?.voice).toEqual(voice('z'));
    expect(m.rules.rows(doc)).toEqual([row]);
  });

  it('recognizes its own stored PUT on a matching read even before the receiver catches up', async () => {
    const server = file(item(volume, 55, edge), ...documentItems(edge));
    const m = machine(server);
    await m.flush();
    m.set(volume, 60);
    m.voices.choose(doc, voice('first'));
    server.loseReply = true;
    await m.flush('error');
    server.loseReply = false;
    await m.flush();
    expect(server.puts).toBe(1);
    server.text = serializeSharedSettings([item(volume, 75, edge + 100), ...documentItems(edge + 100)]);
    await m.flush();
    expect(server.puts).toBe(1);
    expect(m.get(volume)).toBe(60);
    vi.mocked(Date.now).mockReturnValue(now + 100);
    await m.flush();
    expect(m.get(volume)).toBe(75);
    expect(m.voices.get(doc)?.voice).toEqual(voice('z'));
  });

  it('does not let a rejected Compatible account change cause a stale check', async () => {
    const server = file();
    const peer = machine(server, { 'openai-official.apiKey': 'fixture', 'openai-official.enabled': true },
      { 'openai-official.enabled': now }, 'peer');
    await peer.flush();
    const local = machine(server, { 'compatible.baseURL': 'https://prior.invalid', 'compatible.enabled': true });
    local.refused.add(P + 'compatible.baseURL');
    await local.flush('error');
    expect(local.get('compatible.baseURL')).toBe('https://prior.invalid');
    expect(local.requests).toEqual([]);
    local.refused.clear();
    server.text = serializeSharedSettings([]);
    local.restart();
    await local.flush();
    expect(local.requests).toEqual([]);
  });

  it('preserves a legacy document confirmation when the first peer edit is still too early', async () => {
    const newer = documentItems(edge + 100).map(i => ({ ...i, value: JSON.stringify(i.key === voiceKey
      ? { voice: voice('new'), manual: true, ts: i.ts } : { rows: [], ts: i.ts }) }));
    const server = file(...newer);
    const m = machine(server, { ...documents(now), compatibleMigration: 'done' }, { [voiceKey]: now, [rowsKey]: now });
    await m.flush();
    expect(server.puts).toBe(0);
    expect(String(m.prefs.get(SYNC_STATE_PREF))).not.toContain(voiceKey);
    vi.mocked(Date.now).mockReturnValue(now + 100);
    m.restart();
    await m.flush();
    expect(m.voices.get(doc)?.voice).toEqual(voice('new'));
    expect(m.rules.get(doc)?.rows).toEqual([]);
  });

  it('does not consult the unscoped voice while a scoped peer update is too early', async () => {
    const scoped = 'scopedVoices.' + voiceKey;
    const saved = item(scoped, documents(now)[voiceKey], now);
    const server = file(saved);
    const m = machine(server);
    await m.flush();
    const legacy = JSON.stringify({ voice: voice('legacy'), manual: true, ts: now + 1 });
    server.text = serializeSharedSettings([item(voiceKey, legacy, now + 1),
      item(scoped, documents(edge + 1)[voiceKey], edge + 1)]);
    await m.flush();
    expect(m.voices.get(doc)?.voice).toEqual(voice('z'));
    expect(server.puts).toBe(0);
  });

  it('does not check new Compatible credentials at the old address after a silently refused write', async () => {
    const server = file();
    const peer = machine(server, {
      'compatible.enabled': true, 'compatible.baseURL': 'https://new.invalid',
      'compatible.apiKey': 'new-fixture', 'compatible.model': 'gpt-4o-mini-tts',
    }, { 'compatible.enabled': now }, 'peer');
    await peer.flush();
    const m = machine(server, { 'compatible.baseURL': 'https://previous.invalid', 'compatible.apiKey': 'previous-fixture' });
    const write = m.prefs.set;
    m.prefs.set = (key, value) => { if (key !== P + 'compatible.baseURL') write(key, value); };
    m.restart();
    await m.flush('error');
    expect(m.host.mismatchedRequests).toBe(0);
    expect(m.requests).toEqual([]);
    expect(m.get('compatible.enabled')).toBe(false);
    expect(m.get('compatible.apiKey')).toBe('previous-fixture');
    expect(m.get('compatible.baseURL')).toBe('https://previous.invalid');
    m.prefs.set = write;
    m.restart();
    await m.flush();
    expect(m.get('compatible.enabled')).toBe(true);
    expect(m.get('compatible.baseURL')).toBe('https://new.invalid');
    expect(m.host.mismatchedRequests).toBe(0);
    expect(m.requests.filter(path => path.endsWith('/speech'))).toHaveLength(1);
  });

  it.each(['attempt', 'receipt'])('recovers after a refused document %s without overwriting an intervening edit', async stage => {
    const server = file();
    const m = machine(server);
    m.restart();
    m.voices.choose(doc, voice('first'));
    const write = m.prefs.set;
    m.prefs.set = (key, value) => {
      if (key !== P + voiceKey || (stage === 'receipt' && !server.puts)) write(key, value);
    };
    await m.flush('error');
    expect(server.puts).toBe(stage === 'receipt' ? 1 : 0);
    m.prefs.set = write;
    m.restart();
    m.voices.choose(doc, voice('later'));
    await m.flush();
    const peer = machine(server, {}, {}, 'peer');
    await peer.flush();
    expect(peer.voices.get(doc)?.voice).toEqual(voice('later'));
  });
});

describe('an uncertain PUT before the next matching download (#453)', () => {
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
  afterEach(() => { vi.restoreAllMocks(); });
  const at = (time: number) => vi.mocked(Date.now).mockReturnValue(time);
  const rows = (server: ReturnType<typeof file>): SharedItem[] => JSON.parse(server.text).items;
  const value = (server: ReturnType<typeof file>, key: string) => rows(server).find(r => r.key === key)?.value;

  it.each([false, true])('keeps both copies until the clock catches up, restart=%s', async restart => {
    const server = file(), a = machine(server), b = machine(server, {}, {}, 'peer');
    a.restart();
    a.set(volume, 60);
    server.loseReply = true;
    await a.flush('error');
    server.loseReply = false;
    at(edge + 20_000);
    await b.flush();
    expect(b.get(volume)).toBe(60);
    at(edge + 30_000);
    b.set(volume, 75);
    await b.flush();
    at(now + 20_000);
    if (restart) a.restart();
    await a.flush();
    expect(server.puts).toBe(2);
    expect(a.get(volume)).toBe(60);
    expect(value(server, volume)).toBe(75);
    a.set(speed, 125);
    at(now + 29_999);
    await a.flush();
    expect(value(server, speed)).toBe(125);
    expect(value(server, volume)).toBe(75);
    expect(a.get(volume)).toBe(60);
    at(now + 30_000);
    await a.flush();
    expect(a.get(volume)).toBe(75);
    expect(server.puts).toBe(3);
  });

  it('protects a peer Disable, a new manual choice and a clear through switch-off and restart', async () => {
    const server = file();
    const a = machine(server), b = machine(server, { 'openrouter.apiKey': 'fixture' }, {}, 'peer');
    a.restart();
    a.set(enabled, true);
    a.voices.choose(doc, voice('first'));
    a.rules.save(doc, [row]);
    server.loseReply = true;
    await a.flush('error');
    server.loseReply = false;
    a.host.sync = false;
    at(edge + 5000);
    await b.flush();
    expect(b.get(enabled)).toBe(true);
    b.set(enabled, false);
    b.voices.choose(doc, voice('last'));
    b.rules.save(doc, []);
    await b.flush();
    const fresh = server.text;
    at(now + 1000);
    a.restart();
    await a.flush('skipped');
    a.host.sync = true;
    await a.flush();
    expect(server.text).toBe(fresh);
    expect(a.get(enabled)).toBe(true);
    expect(a.voices.get(doc)?.voice).toEqual(voice('first'));
    expect(a.rules.rows(doc)).toEqual([row]);
    at(now + 5000);
    const observer = machine(server, { 'openrouter.apiKey': 'fixture' }, {}, 'observer');
    await observer.flush();
    expect(observer.requests).toEqual([]);
    await a.flush();
    expect(a.get(enabled)).toBe(false);
    expect(a.voices.get(doc)?.voice).toEqual(voice('last'));
    expect(a.rules.get(doc)?.rows).toEqual([]);
    expect(a.requests).toEqual([]);
  });

  it.each([false, true])('retries a failed PUT over an unchanged server item, already too early=%s', async early => {
    const ts = early ? edge + 2000 : now - 1;
    const server = file(item(volume, 55, ts), ...documentItems(ts));
    const m = machine(server);
    m.restart();
    m.set(volume, 60);
    m.voices.choose(doc, voice('mine'));
    m.rules.save(doc, []);
    server.fail = true;
    await m.flush('error');
    expect(value(server, volume)).toBe(55);
    m.restart();
    server.fail = false;
    server.text = serializeSharedSettings([...rows(server), item(speed, 140, now)]);
    await m.flush();
    expect(m.get(speed)).toBe(140);
    expect(value(server, volume)).toBe(60);
    expect(JSON.parse(String(value(server, voiceKey))).voice).toEqual(voice('mine'));
    expect(JSON.parse(String(value(server, rowsKey))).rows).toEqual([]);
  });

  it('does not roll the original server evidence forward on repeated reads', async () => {
    const ts = edge + 2000;
    const server = file(item(volume, 55, ts));
    const m = machine(server);
    m.restart();
    m.set(volume, 60);
    server.fail = true;
    await m.flush('error');
    server.fail = false;
    server.text = serializeSharedSettings([item(volume, 75, ts)]);
    for (let i = 0; i < 3; i++) {
      m.restart();
      await m.flush();
      expect(value(server, volume)).toBe(75);
      expect(m.get(volume)).toBe(60);
    }
    m.set(volume, 65);
    await m.flush();
    expect(value(server, volume)).toBe(65);
  });

  it('lets a faster local edit replace only its own attempt during a lost PUT', async () => {
    const server = file(item(volume, 50, edge), ...documentItems(edge));
    const a = machine(server);
    await a.flush();
    a.set(volume, 60);
    a.voices.choose(doc, voice('first'));
    a.rules.save(doc, []);
    server.duringPut = () => {
      a.set(volume, 65);
      a.voices.choose(doc, voice('second'));
    };
    server.loseReply = true;
    await a.flush('error');
    server.duringPut = () => {};
    server.loseReply = false;
    const peerRules = documentItems(edge + 2000)[1];
    server.text = serializeSharedSettings([item(volume, 75, edge + 2000), ...documentItems(edge + 2000)]);
    a.restart();
    await a.flush();
    expect(value(server, volume)).toBe(65);
    expect(JSON.parse(String(value(server, voiceKey))).voice).toEqual(voice('second'));
    expect(rows(server)).toContainEqual(peerRules);
    expect(a.rules.get(doc)?.rows).toEqual([]);
  });

  it.each(['url', 'username'])('does not transfer uncertain writes across a change of WebDAV %s', async field => {
    const server = file();
    const a = machine(server, { 'webdav.url': 'https://a.invalid/', 'webdav.username': 'account-a' });
    a.restart();
    a.set(volume, 60);
    server.loseReply = true;
    await a.flush('error');
    server.loseReply = false;
    a.set('webdav.' + field, field === 'url' ? 'https://b.invalid/' : 'account-b');
    server.text = serializeSharedSettings([item(volume, 75, edge + 2000)]);
    a.restart();
    await a.flush();
    expect(value(server, volume)).toBe(60);
  });

  it('keeps evidence local and bounded when a whole library has no reply', async () => {
    const server = file();
    const a = machine(server, { 'webdav.url': 'https://private.invalid/', 'webdav.username': 'account-z' });
    const write = a.prefs.set;
    let largest = 0;
    a.prefs.set = (key, v) => {
      if (typeof v === 'string') largest = Math.max(largest, Buffer.byteLength(v));
      if (largest > 1_048_576) throw Error('single preference limit');
      write(key, v);
    };
    a.restart();
    a.set('openrouter.apiKey', 'fixture-local');
    for (let i = 0; i < 10000; i++) a.voices.choose('user/' + String(i).padStart(8, '0'), voice('mine'));
    server.loseReply = true;
    await a.flush('error');
    server.loseReply = false;
    expect(rows(server)).toHaveLength(10001);
    expect(largest).toBeLessThan(1024);
    const state = String(a.prefs.get(SYNC_STATE_PREF));
    expect(state).not.toMatch(/fixture-local|private\.invalid|account-z|documentVoices\./);
    const key = 'documentVoices.user/00000000';
    expect(JSON.parse(String(value(server, key)))).toEqual({ voice: voice('mine'), manual: true, ts: now });
    const saved = createBackup(a.prefs);
    expect(JSON.parse(String(saved.settings[key]))).toEqual(JSON.parse(String(value(server, key))));
    expect(saved.settings['webdav.syncState']).toBeUndefined();
    server.text = serializeSharedSettings([item(key, documents(edge + 1000)[voiceKey], edge + 1000),
      item('openrouter.apiKey', 'fixture-remote', edge + 1000)]);
    a.restart();
    await a.flush();
    expect(value(server, 'openrouter.apiKey')).toBe('fixture-remote');
    expect(JSON.parse(String(value(server, key))).voice).toEqual(voice('z'));
  });

  it('tracks a legacy document by its canonical content despite different field order', async () => {
    const server = file();
    const a = machine(server, { [voiceKey]: JSON.stringify({ ts: now, manual: true, voice: voice('first') }) });
    server.loseReply = true;
    await a.flush('error');
    server.loseReply = false;
    server.text = serializeSharedSettings(documentItems(edge + 1000));
    const remote = server.text;
    a.restart();
    await a.flush();
    expect(server.text).toBe(remote);
    expect(a.voices.get(doc)?.voice).toEqual(voice('first'));
  });

  it('does not send a batch until the ordinary write attempt can survive restart', async () => {
    const server = file();
    const m = machine(server);
    m.restart();
    m.set(volume, 60);
    m.refused.add(SYNC_STATE_PREF);
    await m.flush('error');
    expect(server.puts).toBe(0);
    m.refused.clear();
    m.restart();
    await m.flush();
    expect(value(server, volume)).toBe(60);
  });

  it('keeps a disabled Compatible account separate from a new early peer account', async () => {
    const local = { 'compatible.enabled': false, 'compatible.baseURL': 'https://local.example',
      'compatible.apiKey': 'synthetic-one', 'compatible.model': 'gpt-4o-mini-tts' };
    const server = file();
    const a = machine(server, local, { 'compatible.enabled': now });
    server.loseReply = true;
    await a.flush('error');
    server.loseReply = false;
    const peer = machine(server, {}, {}, 'peer');
    at(edge + 20);
    await peer.flush();
    peer.set('compatible.apiKey', 'synthetic-two');
    peer.set('compatible.baseURL', 'https://peer.example');
    peer.set('compatible.enabled', true);
    await peer.flush();
    const account = value(server, COMPATIBLE_ACCOUNT);
    at(now + 5);
    a.restart();
    a.set(volume, 75);
    await a.flush();
    expect(a.requests).toEqual([]);
    expect(a.get('compatible.enabled')).toBe(false);
    expect(a.get('compatible.baseURL')).toBe(local['compatible.baseURL']);
    expect(value(server, COMPATIBLE_ACCOUNT)).toBe(account);
    expect(value(server, volume)).toBe(75);
    expect(String(a.prefs.get(SYNC_STATE_PREF))).not.toMatch(/synthetic|https:/);
    a.set('compatible.model', 'new-pick');
    await a.flush();
    expect(JSON.parse(String(value(server, COMPATIBLE_ACCOUNT)))).toMatchObject({ ...local, 'compatible.model': 'new-pick' });
  });

  it('defers the whole server pair and keeps a later explicit Disable independent', async () => {
    const url = 'fishspeech.baseURL', header = 'fishspeech.headers', toggle = 'fishspeech.enabled';
    const server = file();
    const m = machine(server, { [url]: 'https://a.example', [header]: 'X-Test: first', [toggle]: true },
      { [url]: now, [toggle]: now });
    server.loseReply = true;
    await m.flush('error');
    server.loseReply = false;
    const remote = [item(url, 'https://b.example', edge + 5000), item(header, 'X-Test: second', edge + 5000),
      item(toggle, true, edge + 5000)];
    server.text = serializeSharedSettings(remote);
    m.restart();
    m.set(toggle, false);
    await m.flush();
    expect(value(server, toggle)).toBe(false);
    expect(value(server, url)).toBe('https://b.example');
    expect(value(server, header)).toBe('X-Test: second');
    expect(m.get(url)).toBe('https://a.example');
    expect(m.get(header)).toBe('X-Test: first');
    expect(m.requests).toEqual([]);
    expect(String(m.prefs.get(SYNC_STATE_PREF))).not.toMatch(/https:|X-Test/);
    at(now + 5000);
    await m.flush();
    expect(m.get(url)).toBe('https://b.example');
    expect(m.get(header)).toBe('X-Test: second');
    expect(m.get(toggle)).toBe(false);
  });

  it('keeps a new local Disable when a previous Enable lost its reply', async () => {
    const server = file(item(enabled, false, edge));
    const m = machine(server, { 'openrouter.apiKey': 'fixture' });
    await m.flush();
    m.set(enabled, true);
    server.loseReply = true;
    await m.flush('error');
    server.loseReply = false;
    server.text = serializeSharedSettings([item(enabled, true, edge + 10)]);
    m.restart();
    m.host.sync = false;
    m.set(enabled, false);
    await m.flush('skipped');
    m.host.sync = true;
    await m.flush();
    expect(value(server, enabled)).toBe(false);
    expect(m.get(enabled)).toBe(false);
    expect(m.requests).toEqual([]);
    expect(rows(server)[0].ts).toBe(edge + 2);
  });

  it('cleans up partial evidence when local refusal prevents the PUT itself', async () => {
    const server = file();
    const m = machine(server);
    m.restart();
    m.set(volume, 60);
    m.voices.choose(doc, voice('mine'));
    m.rules.save(doc, []);
    m.refused.add(P + rowsKey);
    await m.flush('error');
    expect(server.puts).toBe(0);
    m.refused.clear();
    m.restart();
    server.text = serializeSharedSettings([item(volume, 75, edge + 1), ...documentItems(edge + 1)]);
    await m.flush();
    expect(value(server, volume)).toBe(60);
    expect(JSON.parse(String(value(server, voiceKey))).voice).toEqual(voice('mine'));
    expect(JSON.parse(String(value(server, rowsKey))).rows).toEqual([]);
  });

  it('retains evidence through an interrupted upload even with the switch off', async () => {
    const server = file();
    const a = machine(server);
    a.restart();
    a.set(volume, 60);
    server.duringPut = () => { a.host.sync = false; };
    await a.flush('skipped');
    expect(value(server, volume)).toBe(60);
    a.restart();
    server.duringPut = () => {};
    server.text = serializeSharedSettings([item(volume, 75, edge + 100)]);
    await a.flush('skipped');
    a.host.sync = true;
    await a.flush();
    expect(a.get(volume)).toBe(60);
    expect(value(server, volume)).toBe(75);
    at(now + 100);
    await a.flush();
    expect(a.get(volume)).toBe(75);
  });

  it('keeps evidence for the scoped voice when an older client also left an early unscoped row', async () => {
    const scoped = 'scopedVoices.' + voiceKey;
    const legacy = item(voiceKey, documents(edge + 8000)[voiceKey], edge + 8000, 'legacy');
    const server = file(legacy, item(scoped, documents(now - 100)[voiceKey], now - 100));
    const a = machine(server);
    a.restart();
    a.voices.choose(doc, voice('first'));
    server.loseReply = true;
    await a.flush('error');
    expect(JSON.parse(String(value(server, scoped))).voice).toEqual(voice('first'));
    server.loseReply = false;
    const next = item(scoped, documents(edge + 1000)[voiceKey], edge + 1000);
    server.text = serializeSharedSettings([legacy, next]);
    a.restart();
    await a.flush();
    expect(rows(server)).toContainEqual(next);
    expect(rows(server)).toContainEqual(legacy);
    at(now + 1000);
    await a.flush();
    expect(a.voices.get(doc)?.voice).toEqual(voice('z'));
  });
});

describe('clock correction, full lists and automatic inheritance (#453)', () => {
  const far = Date.UTC(2099, 0, 1), day = 86_400_000;
  const global = 'readAloud.replacements';
  const at = (time: number) => vi.mocked(Date.now).mockReturnValue(time);
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
  afterEach(() => { vi.restoreAllMocks(); });

  function edit(m: ReturnType<typeof machine>, n: number) {
    m.set(volume, n);
    m.set(speed, n + 60);
    m.set(global, JSON.stringify([{ ...row, readAs: String(n) }]));
    m.voices.choose(doc, voice(String(n)));
    m.rules.save(doc, [{ ...row, readAs: String(n) }]);
  }

  function expectEdit(m: ReturnType<typeof machine>, n: number) {
    expect([m.get(volume), m.get(speed)]).toEqual([n, n + 60]);
    expect(JSON.parse(String(m.get(global)))[0].readAs).toBe(String(n));
    expect(m.voices.get(doc)?.voice).toEqual(voice(String(n)));
    expect(m.rules.rows(doc)[0].readAs).toBe(String(n));
  }

  it.each(['ack', 'lost', 'failed', 'unsent'])('dates new edits and restores after a corrected calendar (%s)', async mode => {
    const server = file(), a = machine(server), b = machine(server, {}, {}, 'peer');
    a.restart();
    edit(a, 60);
    await a.flush();
    await b.flush();
    const saved = parseBackup(serializeBackup(createBackup(a.prefs)));
    at(far);
    // Exercise successors from both the wall clock and repeated edits in one tick.
    for (const n of [70, 71, 72]) edit(a, n);
    server.loseReply = mode === 'lost';
    server.fail = mode === 'failed';
    if (mode !== 'unsent') await a.flush(mode === 'ack' ? 'ok' : 'error');
    server.loseReply = server.fail = false;
    at(now + day);
    a.restart();
    await a.flush();
    applyBackup(a.prefs, saved);
    await a.flush();
    await b.flush();
    expectEdit(b, 60);
    at(now + day + 1000);
    edit(a, 75);
    await a.flush();
    b.restart();
    await b.flush();
    expectEdit(b, 75);
    for (const key of [volume, speed, global, voiceKey, rowsKey]) {
      expect(JSON.parse(server.text).items.find((i: SharedItem) => i.key === key).ts).toBe(now + day + 1000);
    }
  });

  it('keeps a previously adopted order across an unrelated bad wall clock', async () => {
    const server = file(item(volume, 50, edge), ...documentItems(edge));
    const a = machine(server);
    await a.flush();
    at(far);
    edit(a, 60);
    await a.flush();
    at(now - 120_000);
    a.restart();
    edit(a, 65);
    edit(a, 75);
    await a.flush();
    for (const key of [volume, voiceKey, rowsKey]) {
      expect(JSON.parse(server.text).items.find((i: SharedItem) => i.key === key).ts).toBe(edge + 2);
    }
    at(now + 2);
    const b = machine(server, {}, {}, 'peer');
    await b.flush();
    expectEdit(b, 75);
  });

  it('does not republish an old local calendar over eligible peer edits after correction', async () => {
    const server = file(), a = machine(server), b = machine(server, {}, {}, 'peer');
    a.restart(); b.restart();
    at(far);
    edit(a, 60);
    await a.flush();
    at(now);
    edit(b, 75);
    await b.flush();
    const saved = server.text;
    a.restart();
    await a.flush();
    expect(server.text).toBe(saved);
    expectEdit(a, 75);
  });

  it('keeps the order of an adopted edit even when the peer clock was slightly behind', async () => {
    const server = file(item(volume, 60, edge), ...documentItems(edge));
    at(edge + 1);
    const a = machine(server);
    await a.flush();
    at(now - 120_000);
    a.restart();
    edit(a, 75);
    at(now + 5);
    await a.flush();
    expectEdit(a, 75);
    for (const key of [volume, voiceKey, rowsKey]) {
      expect(JSON.parse(server.text).items.find((i: SharedItem) => i.key === key).ts).toBe(edge + 1);
    }
  });

  it('does not let an inherited voice erase a manual choice with a premature embedded clock', async () => {
    const server = file(item(voiceKey, documents(edge + 1)[voiceKey], now));
    const a = machine(server, { 'readAloud.defaultVoice': JSON.stringify(voice('first')) });
    expect(a.voices.open(doc)?.manual).toBe(false);
    await a.flush();
    expect(server.puts).toBe(0);
    at(now + 1);
    await a.flush();
    expect(a.voices.get(doc)).toMatchObject({ manual: true, voice: voice('z') });
  });

  it.each([false, true])('waits for an early manual voice before publishing an inheritance, scoped=%s', async scoped => {
    const server = file(item(voiceKey, documents(edge + 1)[voiceKey], edge + 1));
    const original = JSON.parse(server.text).items[0];
    const inherited = scoped ? { id: 'compatible::example', lang: 'en' } : voice('first');
    const m = machine(server, { compatibleMigration: 'done', 'readAloud.defaultVoice': JSON.stringify(inherited) });
    await m.flush();
    expect(m.voices.open(doc)?.manual).toBe(false);
    m.set(speed, 125);
    await m.flush();
    const items: SharedItem[] = JSON.parse(server.text).items;
    expect(items.filter(i => i.key.endsWith(voiceKey))).toEqual([original]);
    expect(items).toContainEqual(expect.objectContaining({ key: speed, value: 125 }));
    expect(m.voices.get(doc)?.voice).toEqual(inherited);
    at(now + 1);
    m.restart();
    await m.flush();
    expect(m.voices.get(doc)).toMatchObject({ manual: true, voice: voice('z') });
  });

  it('also preserves an early manual record in a direct merge', () => {
    const inherited = JSON.stringify({ voice: voice('first'), manual: false, ts: now });
    const manual = item(voiceKey, documents(edge + 1)[voiceKey], edge + 1);
    const plan = mergeSharedSettings({ machine: 'here', stamps: {}, values: { [voiceKey]: inherited } }, [manual]);
    expect(plan.adopt).toEqual([]);
    expect(plan.pushed).toEqual([]);
    expect(plan.items).toEqual([manual]);
  });

  it('keeps an explicit local pick eligible when the remote voice is too early', async () => {
    const server = file(item(voiceKey, documents(edge + 1)[voiceKey], edge + 1));
    const m = machine(server);
    m.voices.choose(doc, voice('chosen'));
    await m.flush();
    expect(JSON.parse(JSON.parse(server.text).items[0].value)).toMatchObject({ manual: true, voice: voice('chosen') });
  });
});

describe('a large Document replacements preference (#453)', () => {
  const limit = 1_048_576;
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
  afterEach(() => { vi.restoreAllMocks(); });

  function fullList(slack: number) {
    const rows = Array.from({ length: 259 }, (_, i) => ({ ...row, text: 'IL-' + i, readAs: 'a'.repeat(4000) }));
    const size = () => new TextEncoder().encode(JSON.stringify({ rows, ts: now })).length;
    let excess = size() - limit + slack;
    for (const r of rows) {
      const cut = Math.min(excess, 3900);
      r.readAs = r.readAs.slice(cut);
      if (!(excess -= cut)) break;
    }
    expect(size()).toBe(limit - slack);
    return rows;
  }

  function capped(server: ReturnType<typeof file>, name: string) {
    const m = machine(server, {}, {}, name), write = m.prefs.set;
    m.prefs.set = (key, value) => {
      if (typeof value === 'string' && Buffer.byteLength(value) > limit) throw Error('preference full');
      write(key, value);
    };
    m.restart();
    return m;
  }

  it('keeps a failed restore from publishing an unchecked Compatible Enable after restart (#671)', async () => {
    const key = 'compatible.enabled';
    const setup = { [key]: false, 'compatible.baseURL': 'https://fixture.invalid',
      'compatible.model': 'gpt-4o-mini-tts', 'compatible.voices': 'alloy' };
    const server = file();
    const a = machine(server, setup, { [key]: now - 100 }, 'a');
    await a.flush();
    const b = capped(server, 'b');
    await b.flush();
    const before = server.text;
    const rows = [...fullList(0), { ...row, text: 'overflow' }];
    const backup = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, settings: {
      ...setup, [key]: true, [rowsKey]: JSON.stringify({ rows, ts: now }),
    } }));
    expect(() => applyBackup(b.prefs, backup)).toThrow('preference full');
    b.restart();
    await b.flush();
    await a.flush();
    expect(a.requests).toEqual([]);
    expect(server.text).toBe(before);
    expect(b.get(key)).toBe(false);
    expect(a.get(key)).toBe(false);
  });

  it('removes overflow evidence after replacing a full list with a short one', async () => {
    const server = file(), a = capped(server, 'a');
    a.rules.save(doc, fullList(0));
    await a.flush();
    a.rules.save(doc, []);
    await a.flush();
    expect(a.prefs.keys!(P + 'webdav.replacementClock.').map(key => a.prefs.get(key)).filter(Boolean)).toEqual([]);
  });

  it.each([0, 32])('keeps one copy, a lost reply and neighboring edits with %i bytes free', async slack => {
    const server = file(), a = capped(server, 'a'), b = capped(server, 'b');
    const rows = fullList(slack);
    a.rules.save(doc, rows);
    a.set(volume, 60);
    server.loseReply = true;
    await a.flush('error');
    expect(server.puts).toBe(1);
    server.loseReply = false;
    await b.flush();
    expect(b.get(volume)).toBe(60);
    expect(b.rules.rows(doc)).toEqual(rows);
    const backup = parseBackup(serializeBackup(createBackup(b.prefs)));
    expect(JSON.parse(String(backup.settings[rowsKey]))).toEqual({ rows, ts: now });
    vi.mocked(Date.now).mockReturnValue(edge + 100);
    b.rules.save(doc, []);
    await b.flush();
    vi.mocked(Date.now).mockReturnValue(now + 99);
    a.restart();
    a.set(speed, 125);
    await a.flush();
    expect(a.rules.rows(doc)).toEqual(rows);
    expect(JSON.parse(JSON.parse(server.text).items.find((i: SharedItem) => i.key === rowsKey).value).rows).toEqual([]);
    expect(JSON.parse(server.text).items).toContainEqual(expect.objectContaining({ key: speed, value: 125 }));
    for (const k of a.prefs.keys!(P)) if (k !== P + rowsKey) expect(String(a.prefs.get(k)).length).toBeLessThan(1024);
    vi.mocked(Date.now).mockReturnValue(now + 100);
    await a.flush();
    expect(a.rules.get(doc)?.rows).toEqual([]);
    applyBackup(a.prefs, backup);
    a.restart();
    await a.flush();
    vi.mocked(Date.now).mockReturnValue(now + 105);
    await b.flush();
    expect(b.rules.rows(doc)).toEqual(rows);
    expect(server.text).not.toMatch(/"attempt"|webdav\.syncState/);
  });
});
