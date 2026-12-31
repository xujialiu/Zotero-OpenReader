import { createDocumentVoices } from '../../src/core/document-voices';
import { compatibleVoicePrefix } from '../../src/core/providers/compatible-voice';
import { createDocumentReplacements } from '../../src/core/document-replacements';
import { affectedReading } from '../../src/read-aloud/settings-impact';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, PREF_PREFIX, SWITCH_IDS, type PrefsBackend, type SwitchId } from '../../src/core/settings';
import { applyBackup, createBackup, flattenSettings, parseBackup, serializeBackup, type SettingValue } from '../../src/core/settings-backup';
import {
  COMPATIBLE_ACCOUNT,
  mergeSharedSettings,
  parseSharedSettings,
  readSyncState,
  writeSyncState,
  serializeSharedSettings,
  SHARED_SETTINGS_FILENAME,
  SHARED_SETTINGS_FORMAT,
  SYNCABLE_KEYS,
  type SharedItem,
  type SyncState,
} from '../../src/core/settings-sync';
import {
  createSettingsSyncTransport,
  SETTINGS_SYNC_DEBOUNCE_MS,
  SETTINGS_SYNC_RETRY_MS,
  type SettingsSyncApplied,
  type SettingsSyncDeps,
} from '../../src/core/settings-sync-transport';
import { createWebDAVClient, WebDAVError } from '../../src/core/webdav';
import { runConnectionCheck } from '../../src/ui/prefs-pane';

const defaults = flattenSettings(DEFAULTS);
const item = (over: Partial<SharedItem> & Pick<SharedItem, 'key' | 'value'>): SharedItem => ({ ts: 500, by: 'laptop', ...over });
const file = (...items: SharedItem[]) => serializeSharedSettings(items);

/** Lets the sync's chain of awaits run out: two macrotask turns cover a download, the checks and an upload. */
const settle = async () => {
  await new Promise<void>((r) => setTimeout(r, 0));
  await new Promise<void>((r) => setTimeout(r, 0));
};

function harness(opts: { values?: Record<string, SettingValue>; state?: SyncState; remote?: string | Error | null; over?: Partial<SettingsSyncDeps> } = {}) {
  let clock = 1_000_000;
  const timers: { fn: () => void; at: number; handle: number }[] = [];
  let nextHandle = 1;
  const errors: unknown[] = [];
  const observers = new Map<string, () => void>();
  const unregistered: unknown[] = [];
  let enabled = true;
  let remote: string | Error | null = opts.remote ?? null;
  const uploads: { name: string; text: string }[] = [];
  const downloads: string[] = [];
  const store: Record<string, SettingValue> = { ...defaults, ...opts.values };
  const writes: { key: string; value: SettingValue }[] = [];
  let state: SyncState = opts.state ?? { stamps: {}, held: {}, seeded: false };
  let readingTabs: string[] = [];
  const checks: SwitchId[] = [];
  const checkOutcomes: Partial<Record<SwitchId, { ok: boolean; message: string } | Error>> = {};
  const applied: SettingsSyncApplied[] = [];
  const synced: (SettingsSyncApplied | null)[] = [];
  /** Keys the fake pref refuses to write. */
  const refused = new Set<string>();

  const deps: SettingsSyncDeps = {
    enabled: () => enabled,
    client: () => ({
      download: async (name) => {
        downloads.push(name);
        if (remote instanceof Error) throw remote;
        if (remote === null) throw new WebDAVError('not-found', 'no file yet', 404);
        return remote;
      },
      upload: async (name, text) => {
        uploads.push({ name, text });
        remote = text;
      },
    }),
    values: () => ({ ...store }),
    machine: () => 'desktop',
    readState: () => JSON.parse(JSON.stringify(state)) as SyncState,
    writeState: (s) => {
      state = JSON.parse(JSON.stringify(s)) as SyncState;
    },
    // A write lands in the store and fires the key's observer synchronously, as Zotero.Prefs.set does
    write: (key, value) => {
      if (refused.has(key)) throw new Error(`refused ${key}`);
      writes.push({ key, value });
      store[key] = value;
      observers.get('zotero-tts.' + key)?.();
    },
    readingTabs: () => readingTabs,
    checkProvider: async (id) => {
      checks.push(id);
      const outcome = checkOutcomes[id];
      if (outcome instanceof Error) throw outcome;
      return outcome ?? { ok: true, message: 'Connected.' };
    },
    onSynced: (report) => {
      synced.push(report);
      if (report) applied.push(report);
    },
    keys: SYNCABLE_KEYS.map((key) => ({ key, observer: 'zotero-tts.' + key })),
    registerObserver: (name, handler) => {
      observers.set(name, handler);
      return name;
    },
    unregisterObserver: (token) => void unregistered.push(token),
    setTimeout: (fn, ms) => {
      const handle = nextHandle++;
      timers.push({ fn, at: clock + ms, handle });
      return handle;
    },
    clearTimeout: (handle) => {
      const i = timers.findIndex((t) => t.handle === handle);
      if (i >= 0) timers.splice(i, 1);
    },
    now: () => clock,
    error: (e) => void errors.push(e),
    debug: () => {},
    ...opts.over,
  };
  const transport = createSettingsSyncTransport(deps);
  transport.start();

  /** The user changes a setting: the store moves and the pref observer fires. */
  const userSets = (key: string, value: SettingValue) => {
    store[key] = value;
    observers.get('zotero-tts.' + key)?.();
  };
  /** Moves the clock, firing due timers in order and letting each one's work settle. */
  const advance = async (ms: number) => {
    const until = clock + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      clock = due.at;
      timers.splice(timers.indexOf(due), 1);
      due.fn();
      await settle();
    }
    clock = until;
  };
  const remoteItems = () => (typeof remote === 'string' ? parseSharedSettings(remote) : []);

  return {
    transport,
    deps,
    store,
    writes,
    uploads,
    downloads,
    errors,
    checks,
    checkOutcomes,
    applied,
    synced,
    timers,
    unregistered,
    refused,
    userSets,
    advance,
    remoteItems,
    now: () => clock,
    state: () => state,
    setRemote: (text: string | Error | null) => {
      remote = text;
    },
    setEnabled: (on: boolean) => {
      enabled = on;
    },
    setReading: (titles: string[]) => {
      readingTabs = titles;
    },
  };
}

describe('a disabled Provider with an unreadable local switch time (#453)', () => {
  const exhausted = 8_640_000_000_000_000;

  // Use the real persisted stamp filter on every read, including after restart.
  function setup(values: Record<string, SettingValue>, remote: string, state: SyncState) {
    const h = harness({ values, remote });
    const data = new Map<string, unknown>();
    const prefs: PrefsBackend = {
      get: key => data.get(key) ?? h.store[key.slice(PREF_PREFIX.length)],
      set: (key, value) => { data.set(key, value); },
    };
    writeSyncState(prefs, state);
    h.deps.readState = () => readSyncState(prefs);
    h.deps.writeState = next => writeSyncState(prefs, next);
    return { ...h, prefs };
  }

  it.each([exhausted, exhausted - 1, 2 ** 53])('never checks a retained OpenRouter key after losing time %s', async ts => {
    const enabled = 'openrouter.enabled';
    const h = setup({ [enabled]: false, 'openrouter.apiKey': 'fixture' },
      file(item({ key: enabled, value: true }), item({ key: 'readAloud.volume', value: 75 })),
      { stamps: { [enabled]: ts, 'openrouter.apiKey': ts }, seeded: true, held: {} });
    const requests: string[] = [];
    h.deps.checkProvider = id => runConnectionCheck(h.prefs, id, {
      fetch: async url => { requests.push(new URL(String(url)).pathname); return Response.json({ data: { label: 'fixture' } }); },
      newRequestId: () => '', getWebSocket: () => WebSocket,
    });
    await h.transport.flush('startup');
    await h.transport.flush('again');
    expect(requests).toEqual([]);
    expect(h.store).toMatchObject({ [enabled]: false, 'readAloud.volume': 75 });
    expect(h.writes.some(write => write.key === enabled)).toBe(false);
    expect(h.remoteItems().find(row => row.key === enabled)?.value).toBe(true);
  });

  it.each(SWITCH_IDS.filter(id => id !== 'system' && id !== 'compatible'))('keeps %s off across restart until a local decision', async id => {
    const enabled = id + '.enabled';
    const values: Record<string, SettingValue> = { [enabled]: false };
    if (id === 'local' || id === 'fishspeech') values[id + '.baseURL'] = 'https://fixture.example';
    const remote = item({ key: enabled, value: true, ts: 500 });
    const h = setup(values, file(remote), { stamps: { [enabled]: exhausted }, held: {}, seeded: true });
    h.userSets('readAloud.volume', 65);
    await h.transport.flush('startup');
    expect(h.store[enabled]).toBe(false);
    expect(h.checks).toEqual([]);
    expect(h.remoteItems()).toContainEqual(remote);
    h.transport.stop();
    const b = setup(h.store, file(...h.remoteItems()), h.deps.readState());
    await b.transport.flush('restart');
    await b.transport.flush('repeat');
    expect(b.store[enabled]).toBe(false);
    expect(b.checks).toEqual([]);
    // Enable has passed its own check. The following Disable is a new decision.
    b.userSets(enabled, true);
    b.userSets(enabled, false);
    await b.transport.flush('disable');
    expect(b.remoteItems().find(row => row.key === enabled)?.value).toBe(false);
    b.setRemote(file(item({ key: enabled, value: true, ts: b.now() + 100 })));
    await b.transport.flush('newer edit');
    expect(b.store[enabled]).toBe(true);
    expect(b.checks).toEqual([id]);
  });

  it('keeps the whole Compatible account on each side and never runs a stale check', async () => {
    const key = 'compatible.enabled';
    const account = { ...DEFAULTS.compatible, enabled: true, baseURL: 'https://peer.example', model: 'peer-tts' };
    const remote = item({ key: COMPATIBLE_ACCOUNT, value: JSON.stringify(
      Object.fromEntries(Object.entries(account).map(([field, value]) => ['compatible.' + field, value]))) });
    const values = { [key]: false, 'compatible.baseURL': 'https://here.example', 'compatible.model': 'here-tts' };
    const h = setup(values, file(remote), { seeded: true, held: {}, stamps: { [key]: exhausted } });
    await h.transport.flush('startup');
    expect(h.store).toMatchObject(values);
    expect(h.checks).toEqual([]);
    h.userSets('compatible.model', 'edited-tts');
    h.userSets('readAloud.volume', 65);
    await h.transport.flush('edited');
    expect(h.remoteItems()).toContainEqual(remote);
    const b = setup(h.store, file(...h.remoteItems()), h.deps.readState());
    await b.transport.flush('restart');
    expect(b.checks).toEqual([]);
    expect(b.store[key]).toBe(false);
    b.userSets(key, true);
    await b.transport.flush('enable');
    const sent = b.remoteItems().find(row => row.key === COMPATIBLE_ACCOUNT);
    expect(JSON.parse(String(sent?.value))).toMatchObject({ ...values, [key]: true, 'compatible.model': 'edited-tts' });
  });

  it('does not revive a failed or pending check on a later Model edit', async () => {
    const key = 'openrouter.enabled';
    const h = setup({ [key]: false }, file(item({ key, value: true }), item({ key: 'openrouter.model', value: 'other' })),
      { seeded: true, held: { openrouter: { ts: 100, reason: 'offline' } }, pendingChecks: ['openrouter'], stamps: { [key]: exhausted } });
    await h.transport.flush('startup');
    await h.transport.flush('repeat');
    expect(h.checks).toEqual([]);
    expect(h.store).toMatchObject({ [key]: false, 'openrouter.model': 'other' });
    expect(h.deps.readState().pendingChecks).toBeUndefined();
  });

  it('keeps an explicit Enable and Disable ahead of a fast peer after the blocked sync', async () => {
    const key = 'openrouter.enabled';
    const h = setup({ [key]: false }, file(item({ key, value: true, ts: 1_060_000 })),
      { seeded: true, held: {}, stamps: { [key]: exhausted } });
    await h.transport.flush('startup');
    expect(h.store[key]).toBe(false);
    h.userSets(key, true);
    h.userSets(key, false);
    await h.transport.flush('disable');
    expect(h.store[key]).toBe(false);
    expect(h.remoteItems().find(row => row.key === key)).toMatchObject({ value: false, ts: 1_060_002 });
    expect(h.checks).toEqual([]);
  });

  it('guards a disabled Compatible account when an account field supplied its previous time', async () => {
    const key = 'compatible.enabled';
    const peer = harness({ values: { [key]: true, 'compatible.baseURL': 'https://peer.example' } });
    await peer.transport.flush('startup');
    const h = setup({ [key]: false, 'compatible.baseURL': 'https://here.example' }, file(...peer.remoteItems()),
      { seeded: true, held: {}, stamps: { [key]: 200, 'compatible.model': exhausted } });
    await h.transport.flush('startup');
    expect(h.checks).toEqual([]);
    expect(h.store).toMatchObject({ [key]: false, 'compatible.baseURL': 'https://here.example' });
    expect(h.remoteItems()).toEqual(peer.remoteItems());
  });

  it('does not turn a rejected switch time into a shared Disable as the clock catches up', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      const key = 'openrouter.enabled', ts = Date.now() + 366 * 86_400_000 + 60_001;
      const h = setup({ [key]: false }, file(), { seeded: true, held: {}, stamps: { [key]: ts } });
      await h.transport.flush('startup');
      clock.mockReturnValue(Date.now() + 60_002);
      const original = item({ key, value: true });
      h.setRemote(file(original));
      await h.transport.flush('repeat');
      expect(h.remoteItems()).toEqual([original]);
      expect(h.store[key]).toBe(false);
      expect(h.checks).toEqual([]);
    } finally { clock.mockRestore(); }
  });

  it('does not let a damaged local clock replace a valid shared Enable in a direct merge', () => {
    const key = 'openrouter.enabled';
    const remote = item({ key, value: true });
    const plan = mergeSharedSettings({ values: defaults, stamps: { [key]: exhausted }, machine: 'here' }, [remote]);
    expect(plan.items).toEqual([remote]);
    expect(plan.adopt).toEqual([]);
    expect(plan.changed).toBe(false);
  });

  it('keeps first-sync nondefault settings and server pairs without publishing the local Disable', async () => {
    const key = 'fishspeech.enabled', url = 'fishspeech.baseURL', headers = 'fishspeech.headers';
    const original = item({ key, value: true });
    const values = { [key]: false, [url]: 'https://fixture.example', [headers]: 'X-Option: test', 'readAloud.volume': 75 };
    const h = setup(values, file(original), { seeded: false, held: {}, stamps: { [key]: exhausted } });
    h.setEnabled(false);
    await h.transport.flush('startup');
    expect(h.downloads).toEqual([]);
    expect(h.uploads).toEqual([]);
    h.setEnabled(true);
    await h.transport.flush('switch-on');
    await h.transport.flush('repeat');
    expect(h.store[key]).toBe(false);
    expect(h.checks).toEqual([]);
    expect(h.remoteItems()).toContainEqual(original);
    for (const field of [url, headers, 'readAloud.volume'] as const) {
      expect(h.remoteItems()).toContainEqual({ key: field, value: values[field], by: 'desktop', ts: h.now() });
    }
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0].text).not.toContain('undatedDisables');
    expect(serializeBackup(createBackup(h.prefs))).not.toContain('undatedDisables');
  });

  it('adopts a normal remote Disable when the Provider is on', async () => {
    const key = 'openrouter.enabled';
    const h = setup({ [key]: true }, file(item({ key, value: false })),
      { seeded: true, held: {}, stamps: { [key]: exhausted } });
    await h.transport.flush('startup');
    expect(h.store[key]).toBe(false);
    expect(h.checks).toEqual([]);
    expect(h.uploads).toEqual([]);
  });

  it.each([undefined, 0, 100])('still adopts a valid newer switch over a default or time %s', async ts => {
    const key = 'openrouter.enabled';
    const h = setup({}, file(item({ key, value: true })), { seeded: true, held: {}, stamps: ts === undefined ? {} : { [key]: ts } });
    await h.transport.flush('startup');
    expect(h.store[key]).toBe(true);
    expect(h.checks).toEqual(['openrouter']);
  });
});

describe('createSettingsSyncTransport', () => {
  it.each([false, true])('retains only the actual local change through retry, failed PUT=%s (#454)', async fail => {
    const h = harness({ remote: file(item({ key: 'readAloud.volume', value: 80, ts: 10, by: 'earlier' })) });
    await h.transport.flush('startup');
    await h.advance(100);
    h.setRemote(file(item({ key: 'readAloud.volume', value: 75, ts: 20, by: 'office' })));
    h.userSets('readAloud.speedPercent', 125);
    const client = h.deps.client(() => true);
    let attempts = 0;
    h.deps.client = () => ({ ...client, upload: async (name, text) => {
      if (++attempts === 1 && fail) throw new WebDAVError('http', '503', 503);
      await client.upload(name, text);
    } });
    const at = h.now();
    await h.transport.flush('change');
    expect(h.store['readAloud.volume']).toBe(75);
    const batch = { at, applied: ['readAloud.volume'], from: ['office'], held: {}, deferred: 0 };
    expect(h.transport.stats()).toMatchObject({ lastOutcome: fail ? 'error' : 'ok', lastApplied: batch });
    if (fail) await h.advance(SETTINGS_SYNC_RETRY_MS);
    else await h.transport.flush('again');
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', lastApplied: batch, adopted: 0 });
    expect(h.remoteItems().find(i => i.key === 'readAloud.speedPercent')?.value).toBe(125);
    expect(h.synced.slice(1)).toEqual([batch, null]);
  });

  it.each(['resume', 'manual enable'])('remembers unfinished key verification through restart: %s (#447)', async action => {
    const remote = file(item({ key: 'openrouter.enabled', value: true }), item({ key: 'openrouter.apiKey', value: 'fixture' }));
    let finish!: (value: { ok: boolean; message: string }) => void;
    const pending = new Promise<{ ok: boolean; message: string }>(resolve => { finish = resolve; });
    const h = harness({ remote, over: { checkProvider: () => pending } });
    const sync = h.transport.flush('startup');
    await settle();
    h.setEnabled(false);
    h.transport.disabled();
    h.userSets('openrouter.model', 'other');
    if (action === 'manual enable') {
      h.userSets('openrouter.enabled', false);
      h.userSets('openrouter.enabled', true);
    }
    h.transport.stop();
    finish({ ok: false, message: 'abandoned' });
    await sync;
    expect(h.store['openrouter.enabled']).toBe(true);
    expect(h.uploads).toEqual([]);
    expect(JSON.stringify(h.state())).not.toContain('fixture');
    const next = harness({ remote, state: h.state(), values: h.store });
    next.checkOutcomes.openrouter = { ok: false, message: 'rejected' };
    next.setEnabled(false);
    await next.transport.flush('startup');
    expect(next.downloads).toEqual([]);
    next.setEnabled(true);
    next.deps.affectedTabs = () => ['Reading'];
    await next.transport.flush('switch-on');
    expect(next.checks).toEqual([]);
    next.deps.affectedTabs = () => [];
    await next.transport.flush('player-close');
    await next.transport.flush('again');
    expect(next.checks).toEqual(action === 'resume' ? ['openrouter'] : []);
    expect(next.store['openrouter.enabled']).toBe(action === 'manual enable');
    expect(next.remoteItems().find(i => i.key === 'openrouter.enabled')?.value).toBe(true);
  });

  it.each(['openrouter', 'fish', 'mimo'] as const)('keeps the pending %s key check through a Model change (#446)', async id => {
    let finish!: (reply: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const requests: string[] = [];
    const h = harness({ remote: file(item({ key: id + '.enabled', value: true }), item({ key: id + '.apiKey', value: 'fixture' })) });
    h.deps.checkProvider = provider => runConnectionCheck({
      get: key => h.store[key.slice(PREF_PREFIX.length)], set: () => {},
    }, provider, {
      fetch: async (_, init) => { requests.push(init?.method ?? 'GET'); return pending; },
      getWebSocket: () => WebSocket, newRequestId: () => '',
    });
    const sync = h.transport.flush('startup');
    await settle();
    expect(requests).toEqual(['GET']);
    h.userSets(id + '.model', 'other');
    finish(new Response(null, { status: 401 }));
    await sync;
    await h.transport.flush('again');
    expect(h.store[id + '.enabled']).toBe(false);
    expect(h.transport.stats().held[id]).toBeTruthy();
    expect(h.remoteItems().find(i => i.key === id + '.enabled')?.value).toBe(true);
    expect(requests).toEqual(['GET']);
  });

  it.each(['key', 'switch'])('discards a superseded OpenRouter check after a %s change (#446)', async edit => {
    let finish!: (value: { ok: boolean; message: string }) => void;
    const pending = new Promise<{ ok: boolean; message: string }>(resolve => { finish = resolve; });
    const h = harness({ remote: file(item({ key: 'openrouter.enabled', value: true })),
      over: { checkProvider: () => pending } });
    const sync = h.transport.flush('startup');
    await settle();
    if (edit === 'key') h.userSets('openrouter.apiKey', 'replaced');
    else {
      h.userSets('openrouter.enabled', false);
      h.userSets('openrouter.enabled', true);
    }
    finish({ ok: false, message: 'previous' });
    await sync;
    expect(h.store['openrouter.enabled']).toBe(true);
    expect(h.transport.stats().held).toEqual({});
  });

  it.each([404, 200])('keeps shared settings after a redirected HTTP %s error (#675)', async status => {
    const methods: string[] = [];
    const h = harness({ values: { 'readAloud.volume': 25 }, over: {
      client: isCurrent => createWebDAVClient({ url: 'https://fixture.invalid/', username: '', password: '' }, {
        isCurrent,
        fetch: async (_, init) => {
          methods.push(init!.method!);
          if (init!.method === 'PUT') return new Response(null, { status: 201 });
          const error = status === 404 ? new Response(null, { status }) : Response.json({ error: 'Sign in' });
          return Object.defineProperties(error, {
            redirected: { value: true }, url: { value: 'https://fixture.invalid/login' },
          });
        },
      }),
    } });
    await h.transport.flush('startup');
    expect(methods).toEqual(['GET']);
    expect(h.transport.stats().lastOutcome).toBe('error');
    expect(h.writes).toEqual([]);
  });

  it('leaves shared settings untouched when a complete range arrives one byte short (#678)', async () => {
    const original = file(item({ key: 'readAloud.speedPercent', value: 125 }));
    let server = original;
    const size = new TextEncoder().encode(server).length;
    const h = harness({ values: { 'readAloud.volume': 25 }, over: {
      client: isCurrent => createWebDAVClient({ url: 'https://fixture.invalid/', username: '', password: '' }, {
        isCurrent,
        fetch: async (_, init) => {
          if (init!.method === 'PUT') {
            server = String(init!.body);
            return new Response(null, { status: 204 });
          }
          return new Response(server.slice(0, -1), { headers: { 'Content-Range': `bytes 0-${size - 1}/${size}` } });
        },
      }),
    } });
    await h.transport.flush('startup');
    expect(server).toBe(original);
    expect(h.transport.stats().lastOutcome).toBe('error');
    expect(h.writes).toEqual([]);
  });

  it('expires the sync client before MKCOL on a late 409 (#406)', async () => {
    let release!: (reply: Response) => void;
    const methods: string[] = [];
    const h = harness({ values: { 'readAloud.volume': 25 }, over: {
      client: isCurrent => createWebDAVClient({ url: 'https://dav.example/', username: '', password: '' }, {
        isCurrent,
        fetch: async (_, init) => {
          methods.push(init!.method!);
          if (methods.length === 1) return new Response(null, { status: 404 });
          if (methods.length === 2) return new Promise<Response>(resolve => { release = resolve; });
          return new Response(null, { status: 201 });
        },
      }),
    } });
    const running = h.transport.flush('startup');
    await settle();
    h.transport.disabled();
    release(new Response(null, { status: 409 }));
    await running;
    expect(methods).toEqual(['GET', 'PUT']);
  });

  it.each(['new region', 'same region'])('protects a later manual Enable from an old failed check: %s (#322)', async variant => {
    let finish!: (reply: { ok: boolean; message: string }) => void;
    const pending = new Promise<{ ok: boolean; message: string }>(resolve => { finish = resolve; });
    const h = harness({
      remote: file(item({ key: 'azure.enabled', value: true }), item({ key: 'azure.region', value: 'westus' })),
      over: { checkProvider: () => pending },
    });
    const sync = h.transport.flush('startup');
    await settle();
    expect(h.store['azure.enabled']).toBe(true);
    h.userSets('azure.enabled', false);
    if (variant === 'new region') h.userSets('azure.region', 'eastus');
    h.userSets('azure.enabled', true);
    const enabledAt = h.state().stamps['azure.enabled'];
    finish({ ok: false, message: 'earlier failure' });
    await sync;
    expect(h.store['azure.enabled']).toBe(true);
    expect(h.state().stamps['azure.enabled']).toBe(enabledAt);
    expect(h.state().held.azure).toBeUndefined();
  });

  it('syncs an edit automatically after the server becomes available inside the retry window', async () => {
    const h = harness({ remote: new Error('offline') });
    await h.transport.flush('startup');
    await h.advance(5000);
    h.setRemote(file());
    h.userSets('readAloud.speedPercent', 125);
    await h.advance(SETTINGS_SYNC_RETRY_MS);
    expect(h.remoteItems()).toContainEqual(expect.objectContaining({ key: 'readAloud.speedPercent', value: 125 }));
    expect(h.downloads).toHaveLength(2);
  });

  it.each([false, true])('drops a late download after Disable, re-enabled=%s', async (reenabled) => {
    let release!: (text: string) => void;
    const uploads: string[] = [];
    const h = harness({ over: { client: () => ({
      download: () => new Promise(resolve => { release = resolve; }),
      upload: async (_name, text) => { uploads.push(text); },
    }) } });
    const sync = h.transport.flush('startup');
    h.setEnabled(false);
    h.transport.disabled();
    h.userSets('readAloud.speedPercent', 125);
    if (reenabled) h.setEnabled(true);
    release(file(item({ key: 'readAloud.volume', value: 75 })));
    await sync;
    expect(h.store['readAloud.volume']).toBe(defaults['readAloud.volume']);
    expect(uploads).toEqual([]);
  });

  it('publishes restored Document voices and replacements over the last synced choices', async () => {
    const h = harness();
    const prefs: PrefsBackend = {
      get: key => h.store[key.slice(PREF_PREFIX.length)],
      set: (key, value) => h.userSets(key.slice(PREF_PREFIX.length), value as SettingValue),
      keys: prefix => Object.keys(h.store).map(key => PREF_PREFIX + key).filter(key => key.startsWith(prefix)),
    };
    // A locally known edit can already be ahead of this computer's clock.
    let time = 2000;
    const voices = createDocumentVoices(prefs, () => time);
    const replacements = createDocumentReplacements(prefs, () => time);
    const key = 'user/ABCDEFGH';
    voices.choose(key, { id: 'voice-A', lang: 'en' });
    replacements.save(key, []);
    const backup = parseBackup(serializeBackup(createBackup(prefs)));
    time++;
    voices.choose(key, { id: 'voice-B', lang: 'en' });
    replacements.save(key, [{ text: 'Dr', readAs: 'Drive', mode: 'exact', matchCase: true }]);
    await h.transport.flush('change');
    applyBackup(prefs, backup, 1000);
    await h.transport.flush('switch-on');
    expect(voices.get(key)).toMatchObject({ voice: { id: 'voice-A' }, manual: true });
    expect(replacements.get(key)?.rows).toEqual([]);
    for (const prefix of ['documentVoices.', 'documentReplacements.']) {
      const record = h.remoteItems().find(item => item.key === prefix + key);
      const stored = JSON.parse(String(prefs.get(PREF_PREFIX + prefix + key)));
      const { shared, ...content } = stored;
      expect(shared).toBe(record!.ts);
      expect(record?.value).toBe(JSON.stringify(content));
      expect(record!.ts).toBeGreaterThan(time);
    }
    h.transport.stop();
  });

  it('syncs document voices individually while a player is open, preserving manual intent across repeated syncs', async () => {
    const key = 'documentVoices.user/ABCDEFGH', other = 'documentVoices.user/BCDEFGHJ';
    const manual = JSON.stringify({ voice: { id: 'fish::a', lang: 'en' }, manual: true, ts: 100 });
    const inherited = JSON.stringify({ voice: { id: 'fish::b', lang: 'en' }, manual: false, ts: 900 });
    const h = harness({ values: { [key]: manual }, remote: file(
      item({ key, value: inherited, ts: 900 }), item({ key: other, value: inherited, ts: 900 }),
    ) });
    h.setReading(['Fixture']);
    await h.transport.flush('test');
    expect(JSON.parse(String(h.store[key]))).toEqual({ ...JSON.parse(manual), shared: 100 });
    expect(JSON.parse(String(h.store[other]))).toEqual({ ...JSON.parse(inherited), shared: 900, order: 900 });
    expect(h.remoteItems().find(item => item.key === other)?.value).toBe(inherited);
    expect(h.remoteItems().find(item => item.key === key)?.value).toBe(manual);
    expect(h.transport.stats().deferred).toBe(0);
    const uploads = h.uploads.length;
    await h.transport.flush('repeat');
    expect(h.uploads).toHaveLength(uploads);
    expect(h.errors).toEqual([]);
    h.transport.stop();
  });
  it('does nothing over the network while the switch is off, but still stamps a change', async () => {
    const h = harness({ over: { enabled: () => false } });
    h.transport.poke('startup');
    await settle();
    expect(h.downloads).toEqual([]);
    expect(h.transport.stats()).toMatchObject({ syncs: 1, lastOutcome: 'skipped', lastTrigger: 'startup', watching: SYNCABLE_KEYS.length });
    h.userSets('readAloud.volume', 130);
    expect(h.state().stamps['readAloud.volume']).toBe(h.now());
    expect(h.timers).toEqual([]);
    expect(h.transport.stats().pendingChange).toBe(false);
  });

  it('seeds the stamps on the first sync and uploads only what differs from its default', async () => {
    const h = harness({ values: { 'azure.apiKey': 'az-key', 'readAloud.volume': 130 } });
    h.transport.poke('switch-on');
    await settle();
    expect(h.downloads).toEqual([SHARED_SETTINGS_FILENAME]);
    expect(h.state().seeded).toBe(true);
    expect(h.state().stamps).toEqual({ 'azure.apiKey': h.now(), 'readAloud.volume': h.now() });
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0].name).toBe(SHARED_SETTINGS_FILENAME);
    expect(h.remoteItems()).toEqual([
      { key: 'azure.apiKey', value: 'az-key', ts: h.now(), by: 'desktop' },
      { key: 'readAloud.volume', value: 130, ts: h.now(), by: 'desktop' },
    ]);
    expect(h.writes).toEqual([]);
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', remoteItems: 0, adopted: 0, pushed: 2, uploaded: true });
  });

  it('a fresh install joins and receives, and the adoption is neither stamped as its own nor re-uploaded', async () => {
    const h = harness({ remote: file(item({ key: 'azure.apiKey', value: 'az-key', ts: 500 }), item({ key: 'shortcuts.speedUp', value: 'Ctrl+K', ts: 600, by: 'office' })) });
    h.transport.poke('startup');
    await settle();
    expect(h.writes).toEqual([
      { key: 'azure.apiKey', value: 'az-key' },
      { key: 'shortcuts.speedUp', value: 'Ctrl+K' },
    ]);
    expect(h.store['azure.apiKey']).toBe('az-key');
    // The observer fired inside each write, and stamped nothing of its own
    expect(h.state().stamps).toEqual({ 'azure.apiKey': 500, 'shortcuts.speedUp': 600 });
    expect(h.uploads).toEqual([]);
    expect(h.timers).toEqual([]);
    expect(h.applied).toHaveLength(1);
    expect(h.applied[0]).toMatchObject({ applied: ['azure.apiKey', 'shortcuts.speedUp'], from: ['laptop', 'office'], held: {}, deferred: 0 });
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', remoteItems: 2, adopted: 2, pushed: 0, uploaded: false });
  });

  it('pushes a change of this machine’s after the quiet period, a burst as one sync', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true } });
    h.userSets('readAloud.volume', 110);
    const first = h.now();
    expect(h.transport.stats().pendingChange).toBe(true);
    await h.advance(4_000);
    h.userSets('readAloud.volume', 120);
    h.userSets('highlight.wordColor', '#ff0000');
    const last = h.now();
    await h.advance(SETTINGS_SYNC_DEBOUNCE_MS - 1);
    expect(h.downloads).toEqual([]);
    await h.advance(1);
    expect(h.downloads).toEqual([SHARED_SETTINGS_FILENAME]);
    expect(h.uploads).toHaveLength(1);
    expect(h.remoteItems()).toEqual([
      { key: 'highlight.wordColor', value: '#ff0000', ts: last, by: 'desktop' },
      { key: 'readAloud.volume', value: 120, ts: last, by: 'desktop' },
    ]);
    expect(last).toBeGreaterThan(first);
    expect(h.transport.stats()).toMatchObject({ pendingChange: false, lastTrigger: 'change', pushed: 2, uploaded: true });
  });

  it('defers the settings that edit the player’s list while a tab reads, and applies them on the next poke after', async () => {
    const h = harness({
      state: { stamps: {}, held: {}, seeded: true },
      remote: file(item({ key: 'azure.apiKey', value: 'az-key' }), item({ key: 'readAloud.favoritesOnly', value: true }), item({ key: 'readAloud.volume', value: 130 })),
    });
    h.setReading(['Paper.pdf']);
    h.transport.poke('reader-open');
    await settle();
    expect(h.writes).toEqual([{ key: 'readAloud.volume', value: 130 }]);
    expect(h.checks).toEqual([]);
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'deferred', adopted: 1, deferred: 2 });
    expect(h.applied[0]).toMatchObject({ applied: ['readAloud.volume'], deferred: 2 });
    h.setReading([]);
    h.transport.poke('reader-close');
    await settle();
    expect(h.writes.slice(1)).toEqual([
      { key: 'azure.apiKey', value: 'az-key' },
      { key: 'readAloud.favoritesOnly', value: true },
    ]);
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', adopted: 2, deferred: 0 });
    expect(h.uploads).toEqual([]);
  });

  it('checks a provider whose section changed, and one that fails goes off here alone', async () => {
    const remote = [item({ key: 'azure.apiKey', value: 'bad-key', ts: 700 }), item({ key: 'azure.enabled', value: true, ts: 300 })];
    const h = harness({ values: { 'azure.enabled': true, 'azure.apiKey': 'old-key' }, state: { stamps: { 'azure.enabled': 300, 'azure.apiKey': 100 }, held: {}, seeded: true }, remote: file(...remote) });
    h.checkOutcomes.azure = { ok: false, message: 'Connection failed: 401' };
    h.transport.poke('startup');
    await settle();
    expect(h.checks).toEqual(['azure']);
    expect(h.writes).toEqual([
      { key: 'azure.apiKey', value: 'bad-key' },
      { key: 'azure.enabled', value: false },
    ]);
    expect(h.store['azure.enabled']).toBe(false);
    // The flip sits at the file's stamp: never pushed, never re-applied
    expect(h.state().stamps).toEqual({ 'azure.enabled': 300, 'azure.apiKey': 700 });
    expect(h.state().held.azure).toEqual({ ts: h.now(), reason: 'Connection failed: 401', enabledAt: 300 });
    expect(h.uploads).toEqual([]);
    expect(h.applied[0]).toMatchObject({ applied: ['azure.apiKey', 'azure.enabled'], held: { azure: 'Connection failed: 401' } });
    expect(h.transport.stats().held).toEqual({ azure: 'Connection failed: 401' });
    // The same file again: nothing to adopt, nothing checked, the file untouched
    h.transport.poke('reader-open');
    await settle();
    expect(h.checks).toEqual(['azure']);
    expect(h.writes).toHaveLength(2);
    expect(h.uploads).toEqual([]);
    // The key is fixed on the other machine: adopted, the held provider tried again, and it stays on
    h.setRemote(file(item({ key: 'azure.apiKey', value: 'good-key', ts: 900 }), item({ key: 'azure.enabled', value: true, ts: 300 })));
    h.checkOutcomes.azure = { ok: true, message: 'Connected.' };
    h.transport.poke('reader-open');
    await settle();
    expect(h.writes.slice(2)).toEqual([
      { key: 'azure.apiKey', value: 'good-key' },
      { key: 'azure.enabled', value: true },
    ]);
    expect(h.checks).toEqual(['azure', 'azure']);
    expect(h.store['azure.enabled']).toBe(true);
    expect(h.state().held).toEqual({});
    expect(h.uploads).toEqual([]);
  });

  it('a switch the file has no item for is flipped without an opinion, so it is never pushed', async () => {
    const h = harness({ values: { 'mimo.apiKey': 'old', 'mimo.enabled': true }, state: { stamps: { 'mimo.apiKey': 100 }, held: {}, seeded: true }, remote: file(item({ key: 'mimo.apiKey', value: 'bad', ts: 700 })) });
    h.checkOutcomes.mimo = new Error('boom');
    h.transport.poke('startup');
    await settle();
    expect(h.store['mimo.enabled']).toBe(false);
    expect(h.state().stamps).toEqual({ 'mimo.apiKey': 700 });
    expect(h.state().held.mimo).toMatchObject({ reason: 'boom' });
    h.transport.poke('reader-open');
    await settle();
    expect(h.uploads).toEqual([]);
    expect(h.remoteItems().find((i) => i.key === 'mimo.enabled')).toBeUndefined();
  });

  it('a value the pref refuses is left out and unstamped; the rest of the batch still applies', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true }, remote: file(item({ key: 'readAloud.prefetchSentences', value: 7 }), item({ key: 'readAloud.volume', value: 130 })) });
    h.refused.add('readAloud.prefetchSentences');
    h.transport.poke('startup');
    await settle();
    expect(h.writes).toEqual([{ key: 'readAloud.volume', value: 130 }]);
    expect(h.state().stamps).toEqual({ 'readAloud.volume': 500 });
    expect(h.errors).toHaveLength(1);
  });

  it('backs off after a failure, retries once the window passes, and reports once per window', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true }, remote: new Error('503 from the server') });
    h.transport.poke('startup');
    await settle();
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'error', lastError: 'Error: 503 from the server' });
    expect(h.errors).toHaveLength(1);
    h.transport.poke('reader-open');
    await settle();
    expect(h.transport.stats().lastOutcome).toBe('skipped');
    expect(h.downloads).toHaveLength(1);
    h.setRemote(null);
    await h.advance(SETTINGS_SYNC_RETRY_MS);
    expect(h.downloads).toHaveLength(2);
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', lastTrigger: 'retry' });
    expect(h.errors).toHaveLength(1);
  });

  it('rejects an oversized merge before recording a PUT and recovers with a smaller file (#616)', async () => {
    const key = 'readAloud.volume';
    // The peer's item fits on its own. The local change pushes the merge above the limit.
    const peer = item({ key: 'peer.data', value: '' });
    const limit = 10 * 1024 * 1024;
    const remote = file({ ...peer, value: 'x'.repeat(limit - file(peer).length) });
    expect(remote.length).toBe(limit);
    const h = harness({ remote });
    h.userSets(key, 73);
    await h.transport.flush('change');
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'error', uploaded: false, lastError: expect.stringContaining('10 MiB') });
    expect(h.uploads).toHaveLength(0);
    expect(h.state().observed?.[key]?.attempt).toBeUndefined();
    await h.advance(SETTINGS_SYNC_RETRY_MS * 2);
    expect(h.downloads).toHaveLength(1);
    h.setRemote(file(peer));
    await h.transport.flush('reader-open');
    expect(h.transport.stats().lastOutcome).toBe('ok');
    expect(h.remoteItems()).toContainEqual(expect.objectContaining({ key, value: 73 }));
  });

  it('an unusable configuration is reported and arms no retry', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true }, over: { client: () => { throw new WebDAVError('config', 'WebDAV URL is not set'); } } });
    h.transport.poke('startup');
    await settle();
    expect(h.transport.stats().lastOutcome).toBe('error');
    expect(h.errors).toHaveLength(1);
    expect(h.timers).toEqual([]);
  });

  it('treats a broken file as absent and heals it; leaves a newer build’s file alone', async () => {
    const broken = harness({ values: { 'readAloud.volume': 130 }, remote: '{ not json' });
    broken.transport.poke('startup');
    await settle();
    expect(broken.errors).toHaveLength(1);
    expect(broken.uploads).toHaveLength(1);
    expect(broken.remoteItems()).toEqual([{ key: 'readAloud.volume', value: 130, ts: broken.now(), by: 'desktop' }]);
    const newer = harness({ values: { 'readAloud.volume': 130 }, remote: JSON.stringify({ format: SHARED_SETTINGS_FORMAT, version: 2, items: [] }) });
    newer.transport.poke('startup');
    await settle();
    expect(newer.uploads).toEqual([]);
    expect(newer.writes).toEqual([]);
    expect(newer.transport.stats().lastOutcome).toBe('error');
    expect(String(newer.errors[0])).toContain('version 2');
  });

  it.each([{}, undefined])('protects version 2 with items %j before checking the v1 layout (#607)', async items => {
    const values = { 'readAloud.volume': 73 };
    const remote = (version: number) => JSON.stringify({ format: SHARED_SETTINGS_FORMAT, version, items });
    const h = harness({ values, remote: remote(2) });
    await h.transport.flush('startup');
    await h.transport.flush('shutdown', { pushOnly: true });
    expect(h.uploads).toEqual([]);
    expect(h.writes).toEqual([]);
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'error', lastError: expect.stringContaining('version 2') });

    const broken = harness({ values, remote: remote(1) });
    await broken.transport.flush('startup');
    expect(broken.uploads).toHaveLength(1);
    expect(broken.remoteItems()).toContainEqual(expect.objectContaining({ key: 'readAloud.volume', value: 73 }));
  });

  it('a push-only flush uploads this machine’s changes and applies nothing', async () => {
    const h = harness({ values: { 'readAloud.volume': 90 }, state: { stamps: { 'readAloud.volume': 800 }, held: {}, seeded: true }, remote: file(item({ key: 'azure.apiKey', value: 'az-key', ts: 700 })) });
    h.userSets('highlight.wordColor', '#00ff00');
    await h.transport.flush('shutdown', { pushOnly: true });
    expect(h.writes).toEqual([]);
    expect(h.checks).toEqual([]);
    expect(h.uploads).toHaveLength(1);
    expect(h.remoteItems().map((i) => i.key)).toEqual(['azure.apiKey', 'highlight.wordColor', 'readAloud.volume']);
    expect(h.timers).toEqual([]);
    expect(h.transport.stats().pendingChange).toBe(false);
  });

  it('a change waiting for its quiet moment is dropped by stop, and the observers come off', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true } });
    h.userSets('readAloud.volume', 110);
    expect(h.timers).toHaveLength(1);
    h.transport.stop();
    expect(h.timers).toEqual([]);
    expect(h.unregistered).toHaveLength(SYNCABLE_KEYS.length);
    expect(h.transport.stats()).toMatchObject({ watching: 0, pendingChange: false });
  });
});


describe('retiring a background Provider check (#597)', () => {
  const remote = file(item({ key: 'cloudflare.enabled', value: true }),
    item({ key: 'cloudflare.apiToken', value: 'fixture' }), item({ key: 'cloudflare.accountId', value: 'fixture' }));
  const models = () => Response.json({ result: [{ name: '@cf/myshell-ai/melotts' }] });
  function setup(fetch: typeof globalThis.fetch, controller = true) {
    const h = harness({ remote });
    const prefs = { get: (name: string) => h.store[name.slice(PREF_PREFIX.length)], set: () => {} };
    h.deps.newAbortController = () => controller ? new AbortController() : null;
    h.deps.checkProvider = (id, check) => runConnectionCheck(prefs, id, {
      fetch, getWebSocket: () => WebSocket, newRequestId: () => '',
    }, check);
    return h;
  }

  it.each(['provider', 'folder', 'stop', 'shutdown', 're-enable', 'current'])('checks before submitting speech after %s', async action => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const requests: string[] = [];
    const h = setup(async (_, init) => {
      requests.push(init?.method ?? 'GET');
      return init?.method === 'POST' ? Response.json({ result: { audio: 'AQ==' } }) : pending;
    }, action !== 're-enable');
    const sync = h.transport.flush('startup');
    await settle();
    expect(requests).toEqual(['GET']);
    let shutdown: Promise<void> | undefined;
    if (action === 'provider' || action === 're-enable') h.userSets('cloudflare.enabled', false);
    if (action === 're-enable') h.userSets('cloudflare.enabled', true);
    if (action === 'folder') { h.setEnabled(false); h.transport.disabled(); }
    if (action === 'stop') h.transport.stop();
    if (action === 'shutdown') shutdown = h.transport.flush('shutdown', { pushOnly: true });
    finish(models());
    await sync;
    await shutdown;
    expect(requests).toEqual(action === 'current' ? ['GET', 'POST'] : ['GET']);
    expect(h.transport.stats().held).toEqual({});
  });

  it.each([true, false])('cancels a refused probe before its retry, controller=%s', async controller => {
    vi.useFakeTimers();
    try {
      const methods: string[] = [];
      const h = setup(async (_, init) => {
        methods.push(init?.method ?? 'GET');
        return init?.method === 'POST' ? new Response(null, { status: 500 }) : models();
      }, controller);
      const sync = h.transport.flush('startup');
      await vi.advanceTimersByTimeAsync(1);
      expect(methods).toEqual(['GET', 'POST']);
      h.userSets('cloudflare.enabled', false);
      await vi.advanceTimersByTimeAsync(1000);
      await sync;
      expect(methods).toEqual(['GET', 'POST']);
    } finally { vi.useRealTimers(); }
  });
});

describe('a push-only shutdown overlapping Settings sync (#570)', () => {
  const enabled = 'cloudflare.enabled';
  const remote = file(item({ key: enabled, value: true }), item({ key: 'readAloud.volume', value: 77 }));

  it.each(['startup', 'shutdown'])('defers the %s download and late triggers until restart', async trigger => {
    const h = harness({ remote });
    h.userSets('readAloud.speedPercent', 125);
    if (trigger === 'startup') h.transport.poke('startup');
    const shutdown = h.transport.flush('shutdown', { pushOnly: true });
    // The download has started but hasn't resumed from its await yet.
    h.transport.poke('reader-close');
    await shutdown;
    await settle();
    h.transport.stop();
    expect(h.writes).toEqual([]);
    expect(h.checks).toEqual([]);
    expect(h.remoteItems().find(i => i.key === 'readAloud.speedPercent')?.value).toBe(125);

    const next = harness({ values: h.store, state: h.state(), remote: file(...h.remoteItems()) });
    await next.transport.flush('startup');
    expect(next.checks).toEqual(['cloudflare']);
    expect(next.store).toMatchObject({ [enabled]: true, 'readAloud.volume': 77, 'readAloud.speedPercent': 125 });
  });

  it('leaves an unfinished verification for the next start', async () => {
    let finish!: (result: { ok: boolean; message: string }) => void;
    const h = harness({ remote, over: { checkProvider: () => new Promise(resolve => { finish = resolve; }) } });
    h.transport.poke('startup');
    await settle();
    const shutdown = h.transport.flush('shutdown', { pushOnly: true });
    finish({ ok: false, message: 'retired' });
    await shutdown;
    h.transport.stop();
    expect(h.store[enabled]).toBe(true);
    expect(h.transport.stats().held).toEqual({});
    const next = harness({ values: h.store, state: h.state(), remote });
    await next.transport.flush('startup');
    expect(next.checks).toEqual(['cloudflare']);
  });
});

// Issue #220: the shutdown's flush gives up at its bound and stop() follows,
// while the request to a hanging server is still in flight
describe('a settings sync stopped with a run in flight', () => {
  function hanging() {
    const downloads: Array<(e: unknown) => void> = [];
    const h = harness({
      state: { stamps: {}, held: {}, seeded: true },
      over: { client: () => ({ download: () => new Promise<string>((_, reject) => void downloads.push(reject)), upload: async () => {} }) },
    });
    return { h, downloads };
  }

  it('arms no retry when that run fails after stop()', async () => {
    const { h, downloads } = hanging();
    const flushing = h.transport.flush('shutdown', { pushOnly: true });
    expect(downloads).toHaveLength(1);
    h.transport.stop();
    downloads[0]!(new WebDAVError('network', 'No reply within 15 s.'));
    await flushing;
    expect(h.timers).toEqual([]);
    await h.advance(10 * SETTINGS_SYNC_RETRY_MS);
    expect(downloads).toHaveLength(1);
  });

  it('starts no run that was queued behind it', async () => {
    const { h, downloads } = hanging();
    const flushing = h.transport.flush('shutdown', { pushOnly: true });
    h.transport.poke('tab-close'); // folded into one trailing run
    h.transport.stop();
    downloads[0]!(new WebDAVError('network', 'No reply within 15 s.'));
    await flushing;
    await settle();
    expect(downloads).toHaveLength(1);
    expect(h.timers).toEqual([]);
  });

  it('still retries a failure that lands before stop(), until stop() disarms it (control)', async () => {
    const { h, downloads } = hanging();
    const flushing = h.transport.flush('shutdown', { pushOnly: true });
    downloads[0]!(new WebDAVError('network', 'No reply within 15 s.'));
    await flushing;
    expect(h.timers).toHaveLength(1);
    h.transport.stop();
    expect(h.timers).toEqual([]);
  });
});

describe('settings sync during reading', () => {
  it('defers a failed provider check if playback starts while the check is pending', async () => {
    let reading = false, checks = 0;
    const h = harness({ state: { stamps: {}, held: {}, seeded: true }, values: { 'azure.enabled': true },
      remote: file(item({ key: 'azure.apiKey', value: 'new' })),
      over: { checkProvider: async () => { if (++checks === 1) reading = true; return { ok: false, message: 'Unavailable' }; } },
    });
    h.deps.affectedTabs = changes => affectedReading(h.store, changes, reading ? [{ title: 'Paper', voices: [{ id: 'azure::ava', provider: 'azure' }] }] : []);
    h.transport.poke('test'); await settle();
    expect(h.store['azure.enabled']).toBe(true);
    reading = false;
    h.transport.poke('player-close'); await settle();
    expect(h.store['azure.enabled']).toBe(false);
  });
  it('evaluates the favorites filter and marks together before applying either', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true },
      values: { 'readAloud.favoritesOnly': true, 'readAloud.favoriteVoices': '["azure::ava"]' },
      remote: file(item({ key: 'readAloud.favoritesOnly', value: false }), item({ key: 'readAloud.favoriteVoices', value: '[]' })),
    });
    h.deps.affectedTabs = changes => affectedReading(h.store, changes, [{ title: 'Paper', voices: [{ id: 'azure::ava', provider: 'azure' }] }]);
    h.transport.poke('test'); await settle();
    expect(h.store['readAloud.favoritesOnly']).toBe(false);
    expect(h.store['readAloud.favoriteVoices']).toBe('[]');
    expect(h.transport.stats().deferred).toBe(0);
  });
  it('defers a Fish key change during OpenRouter personal speech and adopts it after closure (#466)', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true }, values: {
      'fish.apiKey': 'current', 'openrouter.enabled': true, 'openrouter.includeOwn': true,
    }, remote: file(item({ key: 'fish.apiKey', value: 'next' })) });
    const sessions = [{ title: 'Paper', voices: [{ provider: 'openrouter', id: 'openrouter::fish-audio/s3-pro#' + 'a'.repeat(32) }] }];
    h.deps.affectedTabs = changes => affectedReading(h.store, changes, sessions);
    h.transport.poke('test'); await settle();
    expect(h.store['fish.apiKey']).toBe('current');
    expect(h.transport.stats().deferred).toBe(1);
    sessions.pop();
    h.transport.poke('player-close'); await settle();
    expect(h.store['fish.apiKey']).toBe('next');
  });

  it('applies unused-provider changes and defers only changes affecting a paused session', async () => {
    let reading = true;
    const h = harness({ state: { stamps: {}, held: {}, seeded: true },
      values: { 'azure.enabled': true }, remote: file(
        item({ key: 'azure.apiKey', value: 'new' }),
        item({ key: 'fish.apiKey', value: 'unused' }),
        item({ key: 'shortcuts.speedUp', value: 'Ctrl+K' }),
      ),
    });
    h.deps.readingTabs = () => reading ? ['Paper'] : [];
    h.deps.affectedTabs = changes => affectedReading(h.store, changes, reading ? [{ title: 'Paper', voices: [{ id: 'azure::ava', provider: 'azure' }] }] : []);
    h.transport.poke('test'); await settle();
    expect(h.store['azure.apiKey']).toBe('');
    expect(h.store['fish.apiKey']).toBe('unused');
    expect(h.store['shortcuts.speedUp']).toBe('Ctrl+K');
    expect(h.transport.stats().deferred).toBe(1);
    reading = false;
    h.transport.poke('player-close'); await settle();
    expect(h.store['azure.apiKey']).toBe('new');
  });
});

// Issue #184: a Fish Speech server is one on this machine or the LAN
// (README "What stays on each computer"), kept per computer like Kokoro's
describe('a Fish Speech server at a local address under the settings sync', () => {
  const LAN = 'http://192.168.1.50:8080';
  const OWN = 'http://localhost:9000';

  it('computer A writes neither its address, its headers nor its switch into the shared file', async () => {
    const h = harness({
      values: { 'fishspeech.baseURL': LAN, 'fishspeech.enabled': true, 'fishspeech.headers': 'Authorization: Bearer x' },
      state: { stamps: { 'fishspeech.baseURL': 900, 'fishspeech.enabled': 900, 'fishspeech.headers': 900 }, held: {}, seeded: true },
    });
    await h.transport.flush('test');
    expect(h.remoteItems().filter((i) => i.key.startsWith('fishspeech.'))).toEqual([]);
  });

  it('computer B keeps its own working server and switch when the file carries A’s, and checks nothing', async () => {
    const h = harness({
      values: { 'fishspeech.baseURL': OWN, 'fishspeech.enabled': true },
      state: { stamps: { 'fishspeech.baseURL': 100, 'fishspeech.enabled': 100 }, held: {}, seeded: true },
      remote: file(item({ key: 'fishspeech.baseURL', value: LAN, ts: 900 }), item({ key: 'fishspeech.enabled', value: true, ts: 900 }), item({ key: 'fishspeech.headers', value: 'Authorization: Bearer x', ts: 900 })),
    });
    await h.transport.flush('test');
    expect([h.store['fishspeech.baseURL'], h.store['fishspeech.enabled'], h.store['fishspeech.headers']]).toEqual([OWN, true, '']);
    expect(h.checks).toEqual([]);
    expect(h.transport.stats().held).toEqual({});
  });

  it('drops a hold a sync from before the fix left on a section the address rule now keeps here', async () => {
    const h = harness({
      values: { 'fishspeech.baseURL': OWN },
      state: { stamps: { 'fishspeech.baseURL': 900, 'fishspeech.enabled': 900 }, held: { fishspeech: { ts: 1, reason: 'Cannot reach Fish Speech' }, azure: { ts: 1, reason: 'Connection failed: 401' } }, seeded: true },
      remote: file(item({ key: 'fishspeech.baseURL', value: LAN, ts: 900 }), item({ key: 'fishspeech.enabled', value: true, ts: 900 })),
    });
    await h.transport.flush('test');
    expect(h.transport.stats().held).toEqual({ azure: 'Connection failed: 401' });
    expect(h.store['fishspeech.enabled']).toBe(false);
  });
});

describe.each(['local', 'fishspeech'] as const)('%s server changes (#430)', section => {
  const url = section + '.baseURL', headers = section + '.headers', enabled = section + '.enabled';
  const first = 'https://first.example', second = 'https://second.example';
  const marker = 'X-Test: first';

  function recordChecks(h: ReturnType<typeof harness>) {
    const requests: { origin: string; marker: string | null }[] = [];
    h.deps.checkProvider = id => runConnectionCheck({
      get: key => h.store[key.slice(PREF_PREFIX.length)], set: () => {},
    }, id, {
      fetch: async (target, init) => {
        requests.push({ origin: new URL(String(target)).origin, marker: new Headers(init?.headers).get('X-Test') });
        return Response.json({ voices: [], reference_ids: [] });
      },
      getWebSocket: () => WebSocket, newRequestId: () => '',
    });
    return requests;
  }

  it('checks only complete pairs across two computers, including a same-address rotation', async () => {
    const a = harness({ values: { [url]: first, [headers]: marker, [enabled]: true } });
    await a.transport.flush('startup');
    const b = harness({ values: { [url]: second, [enabled]: true }, remote: file(...a.remoteItems()),
      over: { machine: () => 'b', now: () => a.now() + 100 } });
    const requestsA = recordChecks(a), requestsB = recordChecks(b);
    await b.transport.flush('startup');
    a.setRemote(file(...b.remoteItems()));
    await a.transport.flush('reader-open');
    expect(requestsB).toEqual([]);
    const calls = section === 'local' ? 1 : 2;
    expect(requestsA).toEqual(Array(calls).fill({ origin: second, marker: null }));
    expect(a.state().stamps).toMatchObject({ [url]: b.deps.now(), [headers]: b.deps.now() });

    a.userSets(headers, 'X-Test: rotated');
    await a.transport.flush('edit');
    b.setRemote(file(...a.remoteItems()));
    await b.transport.flush('reader-open');
    await b.transport.flush('again');
    expect(requestsB).toEqual(Array(calls).fill({ origin: second, marker: 'rotated' }));
    expect(b.state().stamps).toMatchObject({ [url]: b.deps.now() + 1, [headers]: b.deps.now() + 1 });
    expect(b.transport.stats()).toMatchObject({ uploaded: false, adopted: 0 });
  });

  it('never checks a public server with headers left in a legacy LAN section', async () => {
    const h = harness({ values: { [url]: second, [enabled]: true }, remote: file(
      item({ key: url, value: 'http://localhost:8080' }), item({ key: headers, value: marker }),
    ) });
    const requests = recordChecks(h);
    await h.transport.flush('startup');
    await h.transport.flush('again');
    expect(requests).toEqual([]);
    expect(h.uploads).toEqual([]);
    expect(h.store[headers]).toBe('');
  });

  it.each(['baseURL', 'headers'])('leaves no partial configuration when %s is refused', async field => {
    const remote = file(item({ key: url, value: second }), item({ key: headers, value: 'X-Test: second' }));
    const h = harness({ values: { [url]: first, [headers]: marker, [enabled]: true },
      state: { seeded: true, held: {}, stamps: { [url]: 100, [headers]: 100 } }, remote });
    const write = h.deps.write;
    const snapshots: SettingValue[][] = [];
    h.deps.write = (key, value) => {
      if (key === headers && value === 'X-Test: second' && h.refused.has('new headers')) throw Error('refused new headers');
      write(key, value);
      snapshots.push([h.store[url], h.store[headers]]);
    };
    h.refused.add(field === 'headers' ? 'new headers' : url);
    await h.transport.flush('startup');
    expect(h.store).toMatchObject({ [url]: first, [headers]: marker });
    expect(h.state().stamps).toEqual({ [url]: 100, [headers]: 100 });
    expect(h.checks).toEqual([]);
    expect(h.errors).toHaveLength(1);
    h.refused.clear();
    await h.transport.flush('retry');
    expect(h.store).toMatchObject({ [url]: second, [headers]: 'X-Test: second' });
    expect(h.checks).toEqual([section]);
    expect(snapshots).not.toContainEqual([second, marker]);
    expect(snapshots).not.toContainEqual([first, 'X-Test: second']);
  });
});

describe('a failed local check after a concurrent settings upload (#579)', () => {
  const key = 'azure.enabled';
  const on = item({ key, value: true, ts: 100 });
  const credential = item({ key: 'azure.apiKey', value: 'fixture', ts: 100 });

  it.each(['older', 'missing'])('repairs the %s switch after restart without changing the local hold', async copy => {
    const a = harness({ values: { [key]: true, [credential.key]: credential.value }, over: { now: () => 100 } });
    await a.transport.flush('enable');
    const b = harness({ remote: file(...a.remoteItems()) });
    b.checkOutcomes.azure = { ok: false, message: 'offline' };
    await b.transport.flush('startup');
    expect(b.store[key]).toBe(false);
    expect(b.remoteItems().find(i => i.key === key)?.value).toBe(true);
    b.transport.stop();

    // A late PUT replaces the shared file with the copy from before A's edit.
    const data = new Map<string, unknown>();
    const prefs = { get: (name: string) => data.get(name), set: (name: string, value: unknown) => { data.set(name, value); } };
    writeSyncState(prefs, b.state());
    const restarted = harness({ values: b.store, state: readSyncState(prefs),
      remote: copy === 'older' ? file(item({ key, value: false, ts: 50 })) : file() });
    await restarted.transport.flush('startup');
    await restarted.transport.flush('repeat');
    expect(restarted.remoteItems().find(i => i.key === key)).toMatchObject({ value: true, ts: 100 });
    expect(restarted.store[key]).toBe(false);
    expect(restarted.transport.stats().held).toEqual({ azure: 'offline' });
    expect(restarted.checks).toEqual([]);
    const next = harness({ remote: file(...restarted.remoteItems()) });
    await next.transport.flush('join');
    expect(next.store[key]).toBe(true);
    expect(next.checks).toEqual(['azure']);
  });

  it.each(['azure', 'openrouter'] as const)('clears the %s failure on a newer shared Disable', async id => {
    const key = id + '.enabled';
    const h = harness({ remote: file({ ...on, key }) });
    h.checkOutcomes[id] = { ok: false, message: 'offline' };
    await h.transport.flush('startup');
    expect(h.transport.stats().held[id]).toBe('offline');
    h.setRemote(file(item({ key, value: false, ts: 200 })));
    await h.transport.flush('disable');
    expect(h.transport.stats().held).toEqual({});
    h.setRemote(file());
    await h.transport.flush('repair');
    expect(h.remoteItems().find(i => i.key === key)).toMatchObject({ value: false, ts: 200 });
    expect(h.checks).toEqual([id]);
  });

  it('preserves a newer local Enable when verification of an incoming key fails', async () => {
    const h = harness({ values: { [key]: true }, state: { stamps: { [key]: 300 }, held: {}, seeded: true },
      remote: file({ ...on, value: false }, credential) });
    h.checkOutcomes.azure = { ok: false, message: 'offline' };
    await h.transport.flush('startup');
    await h.transport.flush('repeat');
    expect(h.checks).toEqual(['azure']);
    expect(h.store[key]).toBe(false);
    expect(h.remoteItems().find(i => i.key === key)).toMatchObject({ value: true, ts: 300 });
  });

  it('does not guess which switch an older build had confirmed before losing the file', async () => {
    const h = harness({ values: { [key]: false }, remote: file(), state: {
      stamps: { [key]: 100 }, observed: { [key]: { ts: 100, shared: true } },
      held: { azure: { ts: 200, reason: 'offline' } }, seeded: true,
    } });
    await h.transport.flush('startup');
    expect(h.remoteItems()).toEqual([]);
    expect(h.checks).toEqual([]);
  });
});

describe('restoring a Provider held off on this computer (#559)', () => {
  const enabled = item({ key: 'cloudflare.enabled', value: true });
  const account = item({ key: 'cloudflare.accountId', value: 'fixture' });
  const token = item({ key: 'cloudflare.apiToken', value: 'first' });

  it('keeps a restored Disable on both sides when a newer token arrives', async () => {
    const h = harness({ remote: file(enabled, account, token) });
    const prefs: PrefsBackend = {
      get: key => h.store[key.slice(PREF_PREFIX.length)],
      set: (key, value) => {
        if (prefs.get(key) !== value) h.userSets(key.slice(PREF_PREFIX.length), value as SettingValue);
      },
    };
    h.deps.readState = () => readSyncState(prefs);
    h.deps.writeState = state => writeSyncState(prefs, state);
    const requests: string[] = [];
    h.deps.checkProvider = id => runConnectionCheck(prefs, id, {
      getWebSocket: () => WebSocket, newRequestId: () => '',
      fetch: async (_, init) => {
        requests.push(init?.method ?? 'GET');
        if (requests.length === 1) return new Response(null, { status: 401 });
        if (init?.method === 'POST') return Response.json({ result: { audio: 'AQ==' } });
        return Response.json({ result: [{ name: '@cf/myshell-ai/melotts' }] });
      },
    });
    await h.transport.flush('startup');
    expect(h.transport.stats().held.cloudflare).toBeTruthy();
    expect(h.store[enabled.key]).toBe(false);
    applyBackup(prefs, parseBackup(serializeBackup(createBackup(prefs))), h.now());
    h.setRemote(file(enabled, account, { ...token, ts: h.now() + 100, value: 'corrected' }));
    await h.transport.flush('restore');
    await h.transport.flush('again');
    expect(requests).toEqual(['GET']);
    expect(h.store[token.key]).toBe('corrected');
    expect(h.store[enabled.key]).toBe(false);
    expect(h.remoteItems().find(i => i.key === enabled.key)?.value).toBe(false);
    expect(h.transport.stats().held).toEqual({});
  });

  it('does not retry a hold left by an earlier build over a newer local Disable', async () => {
    const h = harness({
      remote: file(enabled, account, { ...token, ts: 900 }),
      state: { seeded: true, held: { cloudflare: { ts: 600, reason: 'offline' } }, stamps: { [enabled.key]: 800 } },
    });
    await h.transport.flush('startup');
    expect(h.checks).toEqual([]);
    expect(h.store[enabled.key]).toBe(false);
    expect(h.remoteItems().find(i => i.key === enabled.key)?.value).toBe(false);
  });
});

// Issue #192: the hold is the sync's, and the user's own Enable ends it
describe('a provider the settings sync held off, then enabled by hand', () => {
  async function heldAzure() {
    const h = harness({
      values: { 'azure.enabled': true, 'azure.apiKey': 'old-key' },
      state: { stamps: { 'azure.enabled': 300, 'azure.apiKey': 100 }, held: {}, seeded: true },
      remote: file(item({ key: 'azure.apiKey', value: 'new-key', ts: 700 }), item({ key: 'azure.enabled', value: true, ts: 300 })),
    });
    h.checkOutcomes.azure = { ok: false, message: 'Connection failed: 401' };
    await h.transport.flush('startup');
    expect(h.store['azure.enabled']).toBe(false);
    expect(h.transport.stats().held).toEqual({ azure: 'Connection failed: 401' });
    return h;
  }

  it('is no longer reported held once the user switches it on', async () => {
    const h = await heldAzure();
    h.checkOutcomes.azure = { ok: true, message: 'Connected.' };
    // The pane's Enable: its own check passed, the pref goes on
    h.userSets('azure.enabled', true);
    expect(h.state().held).toEqual({});
    await h.advance(SETTINGS_SYNC_DEBOUNCE_MS);
    expect(h.store['azure.enabled']).toBe(true);
    expect(h.transport.stats()).toMatchObject({ lastOutcome: 'ok', held: {} });
  });

  it('stays held through another setting’s change, and through the sync’s own writes', async () => {
    const h = await heldAzure();
    h.userSets('readAloud.volume', 130);
    h.userSets('azure.region', 'westus');
    await h.advance(SETTINGS_SYNC_DEBOUNCE_MS);
    expect(h.store['azure.enabled']).toBe(false);
    expect(h.transport.stats().held).toEqual({ azure: 'Connection failed: 401' });
  });
});

// Issue #205: an adopted item keeps the other computer's stamp, which may be
// ahead of this computer's clock; a change made here must still outrank it
describe('a setting changed here right after it was adopted from a computer whose clock runs ahead', () => {
  it.each([
    8_640_000_000_000_000, 8_639_999_999_999_999, Date.UTC(10000, 0, 1) - 1,
    1_700_086_400_000,
  ])('keeps consecutive edits after a peer clock at %s and a restart (#453)', async ts => {
    const key = 'readAloud.volume';
    let h = harness({ remote: file(item({ key, value: 60, ts }), item({ key: 'readAloud.speedPercent', value: 125 })) });
    await h.transport.flush('startup');
    expect(h.store['readAloud.speedPercent']).toBe(125);
    for (const value of [75, 85, 65]) {
      h.userSets(key, value);
      await h.transport.flush('change');
      const rows = h.remoteItems();
      expect(rows.find(i => i.key === key)?.value).toBe(value);
      h.transport.stop();
      h = harness({ state: h.state(), values: h.store, remote: file(...rows) });
      await h.transport.flush('restart');
      expect(h.store[key]).toBe(value);
    }
  });

  it('keeps a burst of edits at the future clock limit through restart until the receiving clock catches up (#453)', async () => {
    const time = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      const key = 'readAloud.volume', ts = Date.now() + 366 * 86_400_000;
      const h = harness({ remote: file(item({ key, value: 60, ts })) });
      await h.transport.flush('startup');
      expect(h.store[key]).toBe(60);
      for (let i = 1; i <= 13; i++) h.userSets(key, 60 + i);
      expect(h.errors).toEqual([]);
      const data = new Map<string, unknown>();
      const prefs: PrefsBackend = { get: k => data.get(k), set: (k, v) => { data.set(k, v); } };
      writeSyncState(prefs, h.state());
      const restart = harness({ values: h.store, state: readSyncState(prefs), remote: file(...h.remoteItems()) });
      time.mockReturnValue(Date.now() + 13);
      await restart.transport.flush('restart');
      expect(restart.remoteItems().find(i => i.key === key)).toMatchObject({ value: 73, ts: ts + 13 });
    } finally { time.mockRestore(); }
  });

  it.each([Number.MAX_SAFE_INTEGER, 2 ** 53, 1e100, 1.5, -1])('rejects unusable stamp %s without blocking the next edit (#453)', async ts => {
    const key = 'readAloud.volume';
    const h = harness({ remote: file(item({ key, value: 60, ts }), item({ key: 'readAloud.speedPercent', value: 125 })) });
    await h.transport.flush('startup');
    expect(h.store['readAloud.speedPercent']).toBe(125);
    expect(h.store[key]).toBe(defaults[key]);
    h.userSets(key, 75);
    await h.transport.flush('edit');
    expect(h.remoteItems().find(i => i.key === key)).toMatchObject({ value: 75, ts: h.now() });
  });

  it('keeps the user’s value through the next sync, and pushes it', async () => {
    const h = harness({ state: { stamps: {}, held: {}, seeded: true } });
    const ahead = h.now() + 60_000;
    h.setRemote(file(item({ key: 'readAloud.volume', value: 120, ts: ahead })));
    await h.transport.flush('startup');
    expect(h.store['readAloud.volume']).toBe(120);
    expect(h.state().stamps['readAloud.volume']).toBe(ahead);
    await h.advance(5_000);
    h.userSets('readAloud.volume', 80);
    expect(h.state().stamps['readAloud.volume']).toBe(ahead + 1);
    await h.advance(SETTINGS_SYNC_DEBOUNCE_MS);
    expect(h.store['readAloud.volume']).toBe(80);
    expect(h.remoteItems().find((i) => i.key === 'readAloud.volume')).toEqual({ key: 'readAloud.volume', value: 80, ts: ahead + 1, by: 'desktop' });
  });

  it('stamps a change with the plain clock once the clock is past every stamp (control)', async () => {
    const h = harness({ state: { stamps: { 'readAloud.volume': 5 }, held: {}, seeded: true } });
    h.userSets('readAloud.volume', 80);
    expect(h.state().stamps['readAloud.volume']).toBe(h.now());
  });
});

describe('Compatible accounts across upgrades (#306)', () => {
  it.each([150, 300])('keeps the manual choice at %i when another computer inherits Compatible at 200 (#444)', async ts => {
    const key = 'documentVoices.user/ABCD2345';
    const record = (id: string, manual: boolean, ts: number) => JSON.stringify({ voice: { id, lang: 'mul' }, manual, ts });
    const manual = record('azure::chosen', true, ts);
    const a = harness({ values: { [key]: manual } });
    await a.transport.flush('change');
    const inherited = 'compatible::' + compatibleVoicePrefix('https://speech.example') + 'alloy';
    const b = harness({ values: { [key]: record(inherited, false, 200) },
      remote: file(...a.remoteItems()) });
    await b.transport.flush('startup');
    await b.transport.flush('again');
    const c = harness({ remote: file(...b.remoteItems()) });
    await c.transport.flush('startup');
    for (const h of [b, c]) {
      expect(JSON.parse(String(h.store[key]))).toEqual({ ...JSON.parse(manual), shared: ts, order: ts });
      expect(h.remoteItems().find(i => i.key === key)?.value).toBe(manual);
    }
    expect(b.transport.stats()).toMatchObject({ adopted: 0, uploaded: false });
  });

  const setup = {
    'compatible.enabled': true, 'compatible.officialKey': true, 'compatible.apiKey': 'test',
    'compatible.baseURL': 'https://api.openai.com', 'compatible.headers': '',
    'compatible.voices': 'alloy', 'compatible.model': 'gpt-4o-mini-tts',
  };
  const remote = file(item({ key: 'compatible.accountWithApiKey', value: JSON.stringify(setup), ts: 2_000_000 }),
    item({ key: 'compatible.baseURL', value: 'https://old.example', ts: 3_000_000 }),
    item({ key: 'compatible.headers', value: 'X-Test: old', ts: 3_000_000 }));

  it('defers as one unit, checks once and stamps the next local edit above the whole account', async () => {
    const h = harness({ remote });
    h.setReading(['Paper']);
    await h.transport.flush('startup');
    expect(h.checks).toEqual([]);
    expect(h.store['compatible.apiKey']).toBe('');
    h.setReading([]);
    await h.transport.flush('player-close');
    expect(h.checks).toEqual(['compatible']);
    expect(h.store).toMatchObject(setup);
    h.userSets('compatible.voices', 'nova');
    await h.transport.flush('edit');
    expect(h.remoteItems().find(i => i.key === 'compatible.accountWithApiKey')?.ts).toBe(2_000_001);
    expect(h.remoteItems().find(i => i.key === 'compatible.baseURL')?.value).toBe('https://old.example');
  });

  it('does not check partial writes, and retries after a rejected setting', async () => {
    const h = harness({ remote, values: { 'compatible.baseURL': 'https://other.example', 'compatible.headers': 'X-Test: original' } });
    h.refused.add('compatible.baseURL');
    await h.transport.flush('startup');
    expect(h.checks).toEqual([]);
    expect(h.store['compatible.apiKey']).toBe('');
    expect(h.store['compatible.headers']).toBe('X-Test: original');
    expect(h.uploads).toHaveLength(0);
    h.refused.clear();
    await h.transport.flush('retry');
    expect(h.checks).toEqual(['compatible']);
    expect(h.store).toMatchObject(setup);
  });

  it('does not turn off the originating computer on a failed local check', async () => {
    const h = harness({ remote });
    h.checkOutcomes.compatible = { ok: false, message: 'offline' };
    await h.transport.flush('startup');
    await h.transport.flush('again');
    expect(h.checks).toEqual(['compatible']);
    expect(h.store['compatible.enabled']).toBe(false);
    expect(h.uploads).toHaveLength(0);
    expect(h.state().held.compatible?.reason).toBe('offline');
  });

  it.each(['model', 'apiKey'])('keeps a local hold private when editing Compatible %s (#445)', async field => {
    const a = harness({ values: setup });
    await a.transport.flush('startup');
    const b = harness({ remote: file(...a.remoteItems()) });
    b.checkOutcomes.compatible = { ok: false, message: 'offline' };
    await b.transport.flush('startup');
    b.userSets('readAloud.volume', 70);
    b.userSets('compatible.' + field, 'updated');
    await b.transport.flush('edit');
    const account = b.remoteItems().find(i => i.key === 'compatible.accountWithApiKey')!;
    expect(JSON.parse(String(account.value))).toMatchObject({ 'compatible.enabled': true, ['compatible.' + field]: 'updated' });
    expect(b.store['compatible.enabled']).toBe(false);
    expect(b.transport.stats().held.compatible).toBe('offline');
    a.setRemote(file(...b.remoteItems()));
    await a.transport.flush('return');
    expect(a.store).toMatchObject({ 'compatible.enabled': true, 'readAloud.volume': 70 });
    a.userSets('compatible.voices', 'nova');
    await a.transport.flush('edit');
    b.setRemote(file(...a.remoteItems()));
    delete b.checkOutcomes.compatible;
    await b.transport.flush('retry');
    expect(b.store['compatible.enabled']).toBe(true);
    expect(b.transport.stats().held).toEqual({});
    b.userSets('compatible.enabled', false);
    await b.transport.flush('disable');
    a.setRemote(file(...b.remoteItems()));
    await a.transport.flush('receive');
    expect(a.store['compatible.enabled']).toBe(false);
  });

  it.each(['old PUT', 'missing file and lost reply'])('keeps the Disable published with a newer Model across repair after %s (#643)', async copy => {
    const enabled = 'compatible.enabled';
    const model = 'compatible.model';
    const h = harness({ remote, over: { now: () => 3_000_000 } });
    h.checkOutcomes.compatible = { ok: false, message: 'offline' };
    await h.transport.flush('startup');
    expect(h.transport.stats().held.compatible).toBe('offline');

    // The peer's Disable wins the switch while the local edit wins the account.
    const disabled = item({ key: COMPATIBLE_ACCOUNT, ts: 2_000_100, value: JSON.stringify({ ...setup, [enabled]: false }) });
    h.setRemote(file(disabled));
    h.userSets(model, 'tts-1');
    if (copy === 'missing file and lost reply') {
      const client = h.deps.client(() => true);
      h.deps.client = () => ({ ...client, upload: async (name, text) => {
        await client.upload(name, text);
        throw new WebDAVError('network', 'lost reply');
      } });
    }
    await h.transport.flush('edit');
    const published = h.remoteItems()[0];
    expect(published.ts).toBe(3_000_000);
    expect(JSON.parse(String(published.value))).toEqual({ ...setup, [enabled]: false, [model]: 'tts-1' });
    h.transport.stop();

    const stale = copy === 'old PUT' ? file({ ...disabled, ts: 1_000_000 }) : null;
    const restarted = harness({ state: h.state(), values: h.store, remote: stale });
    await restarted.transport.flush('repair');
    const joiner = harness({ remote: file(...restarted.remoteItems()) });
    const requests: string[] = [];
    joiner.deps.checkProvider = (id, check) => runConnectionCheck({
      get: key => joiner.store[key.slice(PREF_PREFIX.length)], set: () => {},
    }, id, {
      getWebSocket: () => WebSocket, newRequestId: () => '',
      fetch: async (_, init) => {
        requests.push(init?.method ?? 'GET');
        return init?.method === 'POST' ? new Response('audio') : Response.json({ data: [{ id: 'tts-1' }] });
      },
    }, check);
    await joiner.transport.flush('join');
    expect(requests).toEqual([]);
    expect(joiner.store).toMatchObject({ [enabled]: false, [model]: 'tts-1' });
    expect(restarted.remoteItems()).toEqual([published]);
    expect(restarted.transport.stats().held).toEqual({});
  });

  it('retires a stale hold when reading back a matching Disable published by an earlier build (#643)', async () => {
    const enabled = 'compatible.enabled';
    const model = 'compatible.model';
    const values = { ...setup, [enabled]: false, [model]: 'tts-1' };
    const h = harness({ values, remote: file(item({ key: COMPATIBLE_ACCOUNT, ts: 300, value: JSON.stringify(values) })),
      state: { seeded: true, stamps: { [enabled]: 100, [model]: 300 }, observed: { [model]: { ts: 300, shared: true } },
        held: { compatible: { ts: 150, enabledAt: 100, reason: 'offline' } } } });
    await h.transport.flush('startup');
    expect(h.uploads).toHaveLength(0);
    expect(h.transport.stats().held).toEqual({});
    h.setRemote(null);
    await h.transport.flush('repair');
    expect(JSON.parse(String(h.remoteItems()[0].value))).toEqual(values);
    expect(h.checks).toEqual([]);
  });

  it('repairs a stale Compatible account without publishing the failed check (#579)', async () => {
    const h = harness({ remote });
    h.checkOutcomes.compatible = { ok: false, message: 'offline' };
    await h.transport.flush('startup');
    h.setRemote(file(item({ key: COMPATIBLE_ACCOUNT, ts: 100, value: JSON.stringify({ ...setup, 'compatible.enabled': false }) })));
    await h.transport.flush('repair');
    expect(JSON.parse(String(h.remoteItems().find(i => i.key === COMPATIBLE_ACCOUNT)?.value))).toEqual(setup);
    expect(h.store['compatible.enabled']).toBe(false);
    expect(h.checks).toEqual(['compatible']);
  });

  it('ends a Compatible hold on a later shared Disable even when already off here (#445)', async () => {
    const h = harness({ remote });
    h.checkOutcomes.compatible = { ok: false, message: 'offline' };
    await h.transport.flush('startup');
    h.setRemote(file(item({ key: 'compatible.accountWithApiKey', ts: 3_000_000,
      value: JSON.stringify({ ...setup, 'compatible.enabled': false }) })));
    await h.transport.flush('disable');
    expect(h.transport.stats().held).toEqual({});
    expect(h.checks).toEqual(['compatible']);
  });
});
