import { WebDAVError } from './webdav';
import { BackupError } from './settings-backup';

/**
 * Keeps this machine's settings file on the server fresh (#41): observe
 * every settings pref, and a quiet moment after the last change, upload —
 * to this machine's own `zotero-tts-settings_<id>.json`, so no two machines
 * ever contend for a file. Upload only, by design: settings from another
 * machine are never applied by anything but the user's own pull.
 *
 * The module is only the debounce and the gating; what an upload actually
 * is — build the backup, name the file, PUT it — comes in as one injected
 * `upload()`, so this stays pure and the tests drive it with fake timers.
 *
 * Failure behavior follows the transport's (#40): reported once per window,
 * retried once per window — except a `config` failure (no usable URL),
 * which drops the pending work instead of retrying every minute forever;
 * the next actual change tries again. A change while the switch is off is
 * simply not queued: turning the switch on is itself a pref change, so the
 * current settings upload moments later anyway.
 */

/** A change uploads after this much quiet — several fields edited in a row become one upload. */
export const AUTO_UPLOAD_DEBOUNCE_MS = 10_000;

/** A failed upload retries at most once per window, and says so once per window. */
export const AUTO_UPLOAD_RETRY_MS = 60_000;

/** Manual and automatic backups share a filename. Keep a PUT and any
 * conflict retry together, and take the next snapshot only after both (#449). */
export function createSettingsUploadQueue() {
  const tails = new Map<string, Promise<unknown>>();
  function run<T>(target: string, write: () => Promise<T>): Promise<T> {
    const previous = tails.get(target);
    const job = previous ? previous.then(write, write) : write();
    tails.set(target, job);
    const remove = () => { if (tails.get(target) === job) tails.delete(target); };
    void job.then(remove, remove);
    return job;
  }
  return { run, drain: () => Promise.allSettled(tails.values()) };
}

export interface SettingsAutoUploadDeps {
  /** The webdav.autoUploadSettings switch, read at change and again at fire time. */
  enabled(): boolean;
  /** The pref names to observe, relative to `extensions.zotero.` — every DEFAULTS key. */
  keys: string[];
  registerObserver(name: string, handler: () => void): unknown;
  unregisterObserver(token: unknown): void;
  /** One real upload; resolves with what was written, for the stats. */
  upload(isCurrent: () => boolean): Promise<{ name: string; count: number }>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
  error(e: unknown): void;
  debug(message: string): void;
}

export interface SettingsAutoUploadStats {
  /** Observers actually registered; below keys.length means some registrations threw. */
  watching: number;
  /** A change is waiting for its quiet moment or its retry window. */
  pending: boolean;
  uploads: number;
  lastOutcome: 'ok' | 'error' | null;
  lastAt: number | null;
  lastError: string | null;
  lastName: string | null;
  lastCount: number | null;
}

export interface SettingsAutoUpload {
  start(): void;
  /** One prod from outside the observed prefs — the machine-id rename (webdav-rows). */
  changed(): void;
  /** Upload whatever is pending, now; a no-op when nothing is. The caller bounds the wait. */
  flush(): Promise<void>;
  /**
   * Unregister and cancel; whatever is still pending is dropped — flush
   * first at shutdown. Final: a run still in flight records its outcome
   * and arms nothing (issue #220).
   */
  stop(): void;
  stats(): SettingsAutoUploadStats;
}

export function createSettingsAutoUpload(deps: SettingsAutoUploadDeps): SettingsAutoUpload {
  const tokens: unknown[] = [];
  let pending = false;
  let timer: unknown = null;
  let running: Promise<void> | null = null;
  // Set by stop(): a run still in flight then arms nothing when it ends (issue #220)
  let stopped = false;
  let generation = 0;
  let uploads = 0;
  let lastOutcome: SettingsAutoUploadStats['lastOutcome'] = null;
  let lastAt: number | null = null;
  let lastError: string | null = null;
  let lastName: string | null = null;
  let lastCount: number | null = null;
  let lastReportAt = Number.NEGATIVE_INFINITY;

  function report(e: unknown): void {
    try {
      deps.error(e);
    } catch {
      // Reporting must never be the thing that throws
    }
  }

  function reportGated(e: unknown): void {
    const at = deps.now();
    if (at - lastReportAt < AUTO_UPLOAD_RETRY_MS) return;
    lastReportAt = at;
    report(e);
  }

  function disarm(): void {
    if (timer === null) return;
    try {
      deps.clearTimeout(timer);
    } catch {
      // A dead timer host at shutdown; nothing left to cancel
    }
    timer = null;
  }

  function arm(ms: number): void {
    disarm();
    // A stopped instance is a zombie after an update or a disable: Zotero
    // keeps its scope's timers alive, so one armed now would retry forever
    if (stopped) return;
    try {
      timer = deps.setTimeout(() => {
        timer = null;
        void run();
      }, ms);
    } catch (e) {
      report(e);
    }
  }

  /** Never rejects: outcome and error land in the stats and the gated report. */
  function run(): Promise<void> {
    if (running) return running;
    if (!pending) return Promise.resolve();
    running = (async () => {
      if (!deps.enabled()) {
        // Switched off while the change waited: the change is not wanted
        pending = false;
        return;
      }
      pending = false;
      const started = generation;
      const current = () => !stopped && started === generation && deps.enabled();
      try {
        const { name, count } = await deps.upload(current);
        if (!current()) return;
        uploads++;
        lastOutcome = 'ok';
        lastAt = deps.now();
        lastError = null;
        lastName = name;
        lastCount = count;
        deps.debug(`settings auto-upload: ${count} settings to ${name}`);
      } catch (e) {
        if (!current()) return;
        lastOutcome = 'error';
        lastAt = deps.now();
        lastError = String(e);
        reportGated(e);
        // A blank URL or oversized snapshot can recover on the next edit.
        if (!stopped && !(e instanceof BackupError) && !(e instanceof WebDAVError && e.kind === 'config')) {
          pending = true;
          arm(AUTO_UPLOAD_RETRY_MS);
        }
      }
    })().finally(() => {
      running = null;
      // A change made during the upload whose quiet timer already fired
      // into it (issue #204): the upload was built before the change, and
      // nothing else is scheduled, so it goes now. One still waiting on
      // its timer, or on a failure's retry, is left to it.
      if (pending && timer === null && !stopped) void run();
    });
    return running;
  }

  function changed(): void {
    if (stopped) return;
    if (!deps.enabled()) {
      generation++;
      pending = false;
      disarm();
      return;
    }
    pending = true;
    arm(AUTO_UPLOAD_DEBOUNCE_MS);
  }

  return {
    start: () => {
      for (const name of deps.keys) {
        try {
          tokens.push(deps.registerObserver(name, changed));
        } catch (e) {
          report(e);
        }
      }
    },
    changed,
    flush: async () => {
      disarm();
      if (running) await running;
      await run();
    },
    stop: () => {
      stopped = true;
      disarm();
      pending = false;
      for (const token of tokens) {
        try {
          deps.unregisterObserver(token);
        } catch {
          // Already gone at shutdown
        }
      }
      tokens.length = 0;
    },
    stats: () => ({
      watching: tokens.length,
      pending,
      uploads,
      lastOutcome,
      lastAt,
      lastError,
      lastName,
      lastCount,
    }),
  };
}
