import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scripts = new URL('./zotero-dev/scripts/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, scripts), 'utf8');
const root = '/virtual';
const prefix = 'extensions.zotero.zotero-tts.';
const params = { stubPort: 12345, mode: 'pdf' };
const kits = [
  { name: 'Follow', kit: '_shared', file: 'flw', issue: 516 },
  { name: 'Highlight', kit: 'highlight', file: 'hl', issue: 515 },
];

function hold() {
  let resolve!: () => void, reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Only the five kit steps are visible to the real runner. All host state and writes stay in memory.
async function fixture({ kit, file, issue }: typeof kits[number]) {
  // Follow and Highlight keep separate setup scripts and share standalone cleanup.
  const steps = {
    baseline: { kit, script: file + '-baseline.js' },
    stage: { kit, script: file + '-stage.js' },
    teardown: { kit: '_shared', script: 'standalone-attachment-teardown.js' },
    idle: { kit: '_shared', script: 'flw-idle.js' },
    audit: { kit: '_shared', script: 'flw-audit.js' },
  };
  const files = new Map(Object.values(steps).map(({ kit, script }) => {
    return [path.join(root, 'test/zotero-dev/scripts', kit, script), read(kit + '/' + script)];
  }));
  const defaults = new Map<string, unknown>([
    ['backup.numBackups', 0], [prefix + 'readAloud.volume', 0],
    [prefix + 'system.enabled', true], [prefix + 'cacheAudio', true],
  ]);
  const prefs = new Map<string, unknown>(), writes: string[] = [];
  const position = {
    store: { queued: 0, writing: false }, database: { path: '/case/data/zotero-tts.sqlite', userVersion: 6, rows: 0 },
    tabHooks: 0, captureHooks: 0,
  };
  const transport = { running: false, pendingChange: false };
  const diagnostics = {
    position: () => JSON.stringify(position),
    positionSync: () => JSON.stringify({ folder: false, enabled: false, configured: false, transport, tombstones: 0,
      shared: { transport, documents: { identifying: 0, items: 0 } } }),
    settingsSync: () => JSON.stringify({ transport }),
    settingsUpload: () => JSON.stringify({ autoUpload: { pending: false } }),
  };
  const headers = hold(), body = hold();
  const digest = vi.fn(async (_name: string, bytes: Uint8Array) => createHash('sha256').update(bytes).digest());
  const json = vi.fn(async () => {
    await body.promise;
    return { voices: [{ id: 'af_bella' }] };
  });
  // Deliberately ignore abort, so a late fulfillment can still reach the script.
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => {
    await headers.promise;
    return { json };
  });
  const win = { windowState: 2, Zotero_Tabs: { selectedID: 0 }, setTimeout, clearTimeout, AbortController, fetch };
  const original = () => { throw Error('unexpected transport'); };
  const box = { fetch: original };
  let log = '';
  const Zotero = {
    getMainWindow: () => win, Users: { getCurrentUserID: () => null }, Reader: { _readers: [] },
    Prefs: {
      get: (key: string) => prefs.get(key) ?? defaults.get(key) ?? false,
      set(key: string, value: unknown) { writes.push(key); prefs.set(key, value); },
    },
    HTTP: { request: original }, DB: { valueQueryAsync: async () => 0 },
    DBConnection: class { async queryAsync() { return []; } async closeDatabase() {} },
    debug: (line: string) => { log += line; }, getErrors: () => [],
    Debug: { storing: false, setStore(on: boolean) { this.storing = on; }, get: () => log },
    ZoteroTTS: { diagnostics, startup() {} },
  };
  const api = runInNewContext(read('_shared/run.js'), {
    Date, setTimeout, clearTimeout, TextEncoder, Zotero, Cu: { getGlobalForObject: () => box },
    crypto: { subtle: { digest } },
    Services: {
      prefs: { getBoolPref: () => false, prefHasUserValue: (key: string) => prefs.has(key),
        clearUserPref(key: string) { writes.push(key); prefs.delete(key); } },
      wm: { getEnumerator: () => ({ hasMoreElements: () => false }) },
    },
    PathUtils: { ...path, profileDir: '/case/profile', parent: path.dirname, filename: path.basename },
    IOUtils: {
      readUTF8: async (file: string) => {
        if (!files.has(file)) throw Error('unexpected script');
        return files.get(file);
      },
      makeDirectory() {}, writeUTF8() {},
    },
  });
  const one = async (name: keyof typeof steps, params = {}) => {
    const entry = JSON.parse(await api.one({ root, ...steps[name], params }));
    expect(entry.error).toBeNull();
    return JSON.parse(entry.result);
  };
  const baseline = async () => expect(await one('baseline', { issue })).toMatchObject({ ok: true });
  const cleanup = async () => {
    expect(await one('teardown')).toMatchObject({ ok: true, rejected: 0 });
    expect(await one('idle')).toMatchObject({ ok: true });
    const audit = one('audit');
    await vi.advanceTimersByTimeAsync(800);
    expect(await audit).toMatchObject({ ok: true, different: [] });
    expect(prefs.size).toBe(0);
    expect(box.fetch).toBe(original);
    expect(Zotero.HTTP.request).toBe(original);
  };
  await baseline();
  return { api, one, baseline, cleanup, stage: steps.stage, headers, body, fetch, json, digest, prefs, writes, box, original };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

describe.each(kits)('$name voice fixture', kit => {
  it('stages the verified voice, reuses the guard between modes and restores the baseline', async () => {
    const f = await fixture(kit);
    f.headers.resolve();
    f.body.resolve();
    expect(await f.one('stage', { ...params, mode: 'compatible' })).toMatchObject({ ok: true, local: false, bad: 0 });
    expect(f.prefs.get(prefix + 'compatible.enabled')).toBe(true);
    expect(f.prefs.get(prefix + 'readAloud.defaultVoice')).toBe('{"id":"compatible::@b5644f5a272a9faf267b8f2a:af_bella","lang":"mul"}');
    const guard = f.box.fetch;
    expect(guard).not.toBe(f.original);
    expect(await f.one('stage', params)).toMatchObject({ ok: true, local: true, bad: 0 });
    expect(f.box.fetch).toBe(guard);
    expect(f.fetch).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:12345/v1/audio/voices',
      expect.objectContaining({ method: 'GET', redirect: 'error', credentials: 'omit' }));
    expect(f.prefs.get(prefix + 'readAloud.defaultVoice')).toBe('{"id":"local::af_bella","lang":"en"}');
    expect(f.fetch.mock.calls[0][1].signal?.aborted).not.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await f.cleanup();
  });

  it('retries a failed lookup with a fresh proof', async () => {
    const f = await fixture(kit);
    f.fetch.mockRejectedValueOnce(Error('fixture down'));
    expect(await f.one('stage', params)).toMatchObject({ error: 'fixture down' });
    expect(f.box.fetch).toBe(f.original);
    expect(f.writes).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    f.headers.resolve();
    f.body.resolve();
    expect(await f.one('stage', params)).toMatchObject({ ok: true });
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await f.cleanup();
  });

  it('leaves a replacement fetch in place when the proof expires', async () => {
    const f = await fixture(kit);
    const pending = f.one('stage', params);
    await vi.advanceTimersByTimeAsync(100);
    const guard = f.box.fetch;
    const replacement = () => { throw Error('other transport'); };
    f.box.fetch = replacement;
    await vi.advanceTimersByTimeAsync(5000);
    expect((await pending).error).toMatch(/timeout/i);
    expect(f.box.fetch).toBe(replacement);
    expect(f.writes).toHaveLength(0);
    // Remove the temporary override before letting teardown restore the original.
    f.box.fetch = guard;
    await f.cleanup();
  });

  it('does not treat a pending proof as a verified guard for another stage', async () => {
    const f = await fixture(kit);
    const pending = f.one('stage', params);
    await vi.advanceTimersByTimeAsync(0);
    const guard = f.box.fetch;
    expect(guard).not.toBe(f.original);
    expect(await f.one('stage', params)).toHaveProperty('error');
    expect(f.writes).toHaveLength(0);
    expect(f.box.fetch).toBe(guard);
    f.headers.resolve();
    f.body.resolve();
    expect(await pending).toMatchObject({ ok: true });
    await f.cleanup();
  });

  it('cannot commit a pending digest after teardown or reset', async () => {
    const f = await fixture(kit);
    f.headers.resolve();
    f.body.resolve();
    const digest = hold();
    f.digest.mockImplementationOnce(async () => { await digest.promise; return Buffer.alloc(32); });
    const pending = f.one('stage', params);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.digest).toHaveBeenCalledOnce();
    await f.cleanup();
    f.api.reset();
    digest.resolve();
    await pending;
    await vi.advanceTimersByTimeAsync(0);
    expect(f.writes).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  describe.each(['headers', 'body'])('stalled %s', phase => {
    it('rejects a late reply even when the timer callback is delayed', async () => {
      const f = await fixture(kit);
      if (phase === 'body') f.headers.resolve();
      const pending = f.one('stage', params);
      await vi.advanceTimersByTimeAsync(100);
      expect(f.fetch).toHaveBeenCalledOnce();
      // Resume after the bridge window, before the event loop dispatches the timer.
      vi.setSystemTime(Date.now() + 32_000);
      f.headers.resolve();
      f.body.resolve();
      const result = await pending;
      expect.soft(f.writes).toHaveLength(0);
      expect(result).toMatchObject({ error: expect.stringMatching(/timeout/i) });
      expect(f.box.fetch).toBe(f.original);
      await f.cleanup();
    });

    it('teardown cancels one immediately and a late success cannot change the next run', async () => {
      const f = await fixture(kit);
      if (phase === 'body') f.headers.resolve();
      const result = vi.fn();
      const pending = f.one('stage', params).then(result);
      await vi.advanceTimersByTimeAsync(100);
      expect(f.fetch).toHaveBeenCalledOnce();
      await f.cleanup();
      expect.soft(result).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(String) }));
      expect.soft(vi.getTimerCount()).toBe(0);
      expect.soft(f.fetch.mock.calls[0][1].signal?.aborted).toBe(true);
      f.api.reset();
      await f.baseline();
      f.fetch.mockResolvedValueOnce({ json: vi.fn(async () => ({ voices: [{ id: 'af_bella' }] })) });
      expect(await f.one('stage', { ...params, mode: 'compatible' })).toMatchObject({ ok: true, local: false });
      const guard = f.box.fetch;
      const before = f.writes.length;
      f.headers.resolve();
      f.body.resolve();
      await pending;
      await vi.advanceTimersByTimeAsync(6000);
      expect(f.writes).toHaveLength(before);
      expect(f.box.fetch).toBe(guard);
      await f.cleanup();
    });

    it('settles one before the bridge deadline and ignores success after cleanup and reset', async () => {
      const f = await fixture(kit);
      if (phase === 'body') f.headers.resolve();
      const stage = f.one('stage', params);
      const result = vi.fn();
      void stage.then(result);
      await vi.advanceTimersByTimeAsync(29_000);
      expect(f.fetch).toHaveBeenCalledOnce();
      expect(f.json).toHaveBeenCalledTimes(phase === 'body' ? 1 : 0);
      expect.soft(result).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringMatching(/timeout/i) }));
      expect.soft(f.box.fetch).toBe(f.original);
      expect.soft(f.fetch.mock.calls[0][1].signal?.aborted).toBe(true);
      expect(f.writes).toHaveLength(0);
      await f.cleanup();
      f.api.reset();
      await vi.advanceTimersByTimeAsync(2200);
      f.headers.resolve();
      f.body.resolve();
      await stage;
      await vi.advanceTimersByTimeAsync(0);
      expect(f.writes).toHaveLength(0);
      expect(f.box.fetch).toBe(f.original);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('releases the grouped runner for teardown without waiting for the response', async () => {
      const f = await fixture(kit);
      const runId = 'stage';
      expect(JSON.parse(f.api.start({ root, kit: f.stage.kit, scripts: [f.stage.script], runId, params })).started).toBe(true);
      const wait = f.api.wait(runId, 7000);
      await vi.advanceTimersByTimeAsync(4000);
      expect(JSON.parse(f.api.status()).busy).toBe(true);
      if (phase === 'body') f.headers.resolve();
      await vi.advanceTimersByTimeAsync(3000);
      expect(f.fetch).toHaveBeenCalledOnce();
      expect(f.json).toHaveBeenCalledTimes(phase === 'body' ? 1 : 0);
      const run = JSON.parse(await wait);
      expect({ done: run.done, busy: JSON.parse(f.api.status()).busy }).toEqual({ done: true, busy: false });
      expect(run.results[0].ms).toBe(5000);
      expect(JSON.parse(run.results[0].result).error).toMatch(/timeout/i);
      expect(f.box.fetch).toBe(f.original);
      await f.cleanup();
      f.api.reset();
      (phase === 'body' ? f.body : f.headers).reject(Error('late failure'));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(f.writes).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
