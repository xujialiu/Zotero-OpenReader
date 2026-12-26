import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_UPLOAD_DEBOUNCE_MS,
  AUTO_UPLOAD_RETRY_MS,
  createSettingsAutoUpload,
  createSettingsUploadQueue,
  type SettingsAutoUploadDeps,
} from '../../src/core/settings-autoupload';
import { createWebDAVClient, WebDAVError } from '../../src/core/webdav';
import { BACKUP_FORMAT, serializeBackup } from '../../src/core/settings-backup';

function harness(over: Partial<SettingsAutoUploadDeps> = {}) {
  let clock = 0;
  const timers: { fn: () => void; at: number; handle: number }[] = [];
  let nextHandle = 1;
  const errors: unknown[] = [];
  const observers = new Map<string, () => void>();
  const unregistered: unknown[] = [];
  let enabled = true;
  /** What the next uploads do; empty means succeed. */
  const failures: unknown[] = [];
  const upload = vi.fn(async () => {
    const failure = failures.shift();
    if (failure) throw failure;
    return { name: 'zotero-tts-settings_office-pc.json', count: 46 };
  });

  const deps: SettingsAutoUploadDeps = {
    enabled: () => enabled,
    keys: ['zotero-tts.compatible.apiKey', 'zotero-tts.prefetch'],
    registerObserver: (name, handler) => {
      observers.set(name, handler);
      return name;
    },
    unregisterObserver: (token) => void unregistered.push(token),
    upload,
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
    ...over,
  };

  const auto = createSettingsAutoUpload(deps);

  /** Advance the clock, firing every timer that comes due, and let the async runs settle. */
  const advance = async (ms: number) => {
    const target = clock + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      clock = due.at;
      due.fn();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    clock = target;
  };

  return {
    auto,
    upload,
    errors,
    observers,
    unregistered,
    timers,
    advance,
    fail: (e: unknown) => failures.push(e),
    setEnabled: (v: boolean) => (enabled = v),
  };
}

describe('createSettingsAutoUpload', () => {
  it('keeps the prior backup without retrying an oversized snapshot until the settings change (#452)', async () => {
    let body = 'previous', value = '字'.repeat(3_500_000);
    const upload = vi.fn(async () => {
      body = serializeBackup({ format: BACKUP_FORMAT, version: 1, settings: { 'readAloud.replacements': value } }, 'server');
      return { name: 'desktop', count: 1 };
    });
    const h = harness({ upload });
    h.auto.changed();
    await h.auto.flush();
    expect(h.auto.stats()).toMatchObject({ lastOutcome: 'error', pending: false, uploads: 0 });
    expect(body === 'previous').toBe(true);
    await h.advance(AUTO_UPLOAD_RETRY_MS * 2);
    expect(upload).toHaveBeenCalledOnce();
    value = '[]';
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.auto.stats()).toMatchObject({ lastOutcome: 'ok', uploads: 1 });
    expect(JSON.parse(body).settings['readAloud.replacements']).toBe('[]');
  });

  it('queues a backup after a failed same-file write and leaves other names independent (#449)', async () => {
    const queue = createSettingsUploadQueue();
    let reject!: (e: Error) => void;
    const first = queue.run('a', () => new Promise<void>((_, fail) => { reject = fail; }));
    const task = vi.fn(async () => 75);
    const second = queue.run('a', task);
    expect(await queue.run('b', async () => 55)).toBe(55);
    expect(task).not.toHaveBeenCalled();
    reject(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    expect(await second).toBe(75);
  });

  it('expires the backup client across a folder restart during PUT (#406)', async () => {
    let release!: (r: Response) => void;
    const first = new Promise<Response>(resolve => { release = resolve; });
    const fetch = vi.fn(async () => new Response(null, { status: 201 })).mockReturnValueOnce(first);
    const h = harness({ upload: async isCurrent => {
      await createWebDAVClient({ url: 'https://dav.example/', username: '', password: '' }, { fetch, isCurrent }).upload('settings.json', '{}');
      return { name: 'settings.json', count: 1 };
    } });
    h.auto.changed();
    const running = h.auto.flush();
    h.setEnabled(false);
    h.auto.changed();
    h.setEnabled(true);
    release(new Response(null, { status: 409 }));
    await running;
    expect(fetch).toHaveBeenCalledOnce();
    expect(h.errors).toEqual([]);
  });

  it('start() watches every key, and a pref change uploads after the quiet period', async () => {
    const h = harness();
    h.auto.start();
    expect(h.observers.size).toBe(2);
    h.observers.get('zotero-tts.compatible.apiKey')!();
    expect(h.upload).not.toHaveBeenCalled();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.auto.stats()).toMatchObject({ uploads: 1, lastOutcome: 'ok', pending: false, lastName: 'zotero-tts-settings_office-pc.json', lastCount: 46 });
  });

  it('a burst of changes becomes one upload, the quiet period restarting each time', async () => {
    const h = harness();
    h.auto.start();
    for (let i = 0; i < 5; i++) {
      h.observers.get('zotero-tts.prefetch')!();
      await h.advance(AUTO_UPLOAD_DEBOUNCE_MS / 2);
    }
    expect(h.upload).not.toHaveBeenCalled(); // never a full quiet period yet
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.upload).toHaveBeenCalledOnce();
  });

  it('a change while the switch is off is not queued', async () => {
    const h = harness();
    h.auto.start();
    h.setEnabled(false);
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS * 2);
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.auto.stats().pending).toBe(false);
  });

  it('a change queued while on is dropped when the switch goes off before it fires', async () => {
    const h = harness();
    h.auto.start();
    h.auto.changed();
    h.setEnabled(false);
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.auto.stats().pending).toBe(false);
  });

  it('resumes uploads after the quiet timer fired while disabled', async () => {
    const h = harness();
    h.auto.changed();
    h.setEnabled(false);
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    h.setEnabled(true);
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.auto.stats().pending).toBe(false);
  });

  it('a failed upload reports once per window and retries once the window passes', async () => {
    const h = harness();
    h.auto.start();
    h.fail(new WebDAVError('network', 'no reply'));
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.errors).toHaveLength(1);
    expect(h.auto.stats()).toMatchObject({ lastOutcome: 'error', pending: true });
    // The retry is armed for the window, not the debounce
    await h.advance(AUTO_UPLOAD_RETRY_MS);
    expect(h.upload).toHaveBeenCalledTimes(2);
    expect(h.auto.stats()).toMatchObject({ lastOutcome: 'ok', pending: false });
    expect(h.errors).toHaveLength(1);
  });

  it('an unusable configuration does not retry on a timer — the next change tries again', async () => {
    const h = harness();
    h.auto.start();
    h.fail(new WebDAVError('config', 'Set the WebDAV URL first.'));
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.errors).toHaveLength(1);
    expect(h.auto.stats()).toMatchObject({ lastOutcome: 'error', pending: false });
    await h.advance(AUTO_UPLOAD_RETRY_MS * 3);
    expect(h.upload).toHaveBeenCalledOnce(); // nothing rearmed
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(h.upload).toHaveBeenCalledTimes(2);
  });

  it('flush() uploads what is pending at once, and is a no-op with nothing pending', async () => {
    const h = harness();
    h.auto.start();
    await h.auto.flush();
    expect(h.upload).not.toHaveBeenCalled();
    h.auto.changed();
    await h.auto.flush();
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.timers).toHaveLength(0); // the debounce timer went with it
  });

  it('stop() unregisters everything and cancels the pending work', async () => {
    const h = harness();
    h.auto.start();
    h.auto.changed();
    h.auto.stop();
    expect(h.unregistered).toEqual(['zotero-tts.compatible.apiKey', 'zotero-tts.prefetch']);
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS * 2);
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.auto.stats().watching).toBe(0);
  });

  // Issue #204: the quiet timer of a change made during an upload can fire
  // into that upload, and the upload was built before the change
  it('a change made while an upload runs goes up once that upload ends, though its quiet period ended first', async () => {
    const finish: Array<() => void> = [];
    const upload = vi.fn(() => new Promise<{ name: string; count: number }>((resolve) => finish.push(() => resolve({ name: 'f.json', count: 1 }))));
    const h = harness({ upload });
    h.auto.start();
    h.auto.changed(); // t = 0
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS); // t = 10 s: upload 1 starts, the server is slow
    expect(upload).toHaveBeenCalledTimes(1);
    await h.advance(3_000);
    h.auto.changed(); // t = 13 s, upload 1 still running
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS); // t = 23 s: its quiet period ends inside upload 1
    finish[0]!(); // upload 1 ends at t = 23 s
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    finish[1]!();
    await settle();
    await h.advance(5 * 60_000);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(h.auto.stats()).toMatchObject({ pending: false, uploads: 2, lastOutcome: 'ok' });
  });

  it('a change whose quiet timer is still armed when the upload ends waits for that timer', async () => {
    const finish: Array<() => void> = [];
    const upload = vi.fn(() => new Promise<{ name: string; count: number }>((resolve) => finish.push(() => resolve({ name: 'f.json', count: 1 }))));
    const h = harness({ upload });
    h.auto.start();
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS); // t = 10 s: upload 1 starts
    await h.advance(1_000);
    h.auto.changed(); // t = 11 s: its timer is due at 21 s
    await h.advance(1_000);
    finish[0]!(); // t = 12 s
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS - 1_000); // t = 21 s
    expect(upload).toHaveBeenCalledTimes(2);
  });

  // Issue #220: the shutdown gives the flush its bound, then stops the
  // instance while a request to a hanging server is still in flight
  it('a run still in flight at stop() arms no retry when it fails afterwards', async () => {
    let fail!: (e: unknown) => void;
    const upload = vi.fn(() => new Promise<never>((_, reject) => (fail = reject)));
    const h = harness({ upload });
    h.auto.start();
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    expect(upload).toHaveBeenCalledOnce();
    h.auto.stop();
    fail(new WebDAVError('network', 'No reply within 15 s.'));
    await settle();
    expect(h.timers).toEqual([]);
    await h.advance(10 * AUTO_UPLOAD_RETRY_MS);
    expect(upload).toHaveBeenCalledOnce();
    expect(h.auto.stats().pending).toBe(false);
  });

  it('a change after stop() is not uploaded, even when the run in flight then succeeds', async () => {
    let finish!: () => void;
    const upload = vi.fn(() => new Promise<{ name: string; count: number }>((resolve) => (finish = () => resolve({ name: 'f.json', count: 1 }))));
    const h = harness({ upload });
    h.auto.start();
    h.auto.changed();
    await h.advance(AUTO_UPLOAD_DEBOUNCE_MS);
    h.auto.stop();
    h.auto.changed(); // the machine-id rename's prod, from a pane still open
    finish();
    await settle();
    await h.advance(10 * AUTO_UPLOAD_RETRY_MS);
    expect(upload).toHaveBeenCalledOnce();
    expect(h.timers).toEqual([]);
  });
});

/** Lets an upload's resolution and the run's finally run out. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
