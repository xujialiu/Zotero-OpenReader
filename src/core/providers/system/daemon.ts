/**
 * The client for the speech daemon: one long-lived helper process for the
 * whole Zotero session, started at the first request, refreshed on a
 * connection check and killed at plugin shutdown (nothing reaps it for us).
 *
 * Everything Zotero-flavored is injected — spawning, the clock, the log — so
 * the whole lifecycle is exercised against a fake process in the tests: the
 * handshake, the serial queue, a request that times out, a daemon that dies
 * mid-session, one that will not start at all.
 *
 * Three rules it exists to keep:
 *
 * - **Serial.** The daemon is one PowerShell runspace and answers one
 *   request at a time; a second frame written while the first is being
 *   spoken would sit in the pipe anyway. So requests queue here, where the
 *   waiting is visible, instead of in a pipe where it is not. Warm
 *   round trips are 10–100 ms (measured), well inside the prefetch horizon.
 * - **Never hang.** Every request is bounded (core/timeout.ts). A daemon
 *   that misses its deadline is not merely slow — the protocol is
 *   lock-step, so a missing reply desynchronizes every later one — and it
 *   is killed, not waited for.
 * - **Restart once, then stay down.** A process that dies is restarted for
 *   the next request, but a daemon that dies repeatedly is a broken
 *   environment (PowerShell in ConstrainedLanguage, AppLocker, a killed
 *   host), and retrying it forever would spawn a process per sentence. After
 *   `MAX_STARTS` failures the provider reports the last error and stops
 *   trying until something calls `reset` — which the settings pane's Test
 *   connection does.
 */

import { SynthesisError } from '../errors';
import { withTimeout } from '../../timeout';
import type { SpeechBackend } from './backend';
import { decodeFrameBody, decodeFrameLength, encodeFrame, type SystemRequestBody, type SystemResponse } from './protocol';

/**
 * One running helper process. `read` resolves with exactly `length` bytes,
 * or rejects once the process has closed its output — which is what
 * `Subprocess`'s own pipe does (`ERROR_END_OF_FILE`), so the Zotero side of
 * this is a thin wrapper.
 */
export interface DaemonProcess {
  write(bytes: Uint8Array): Promise<unknown>;
  read(length: number): Promise<Uint8Array>;
  kill(): void;
}

export interface DaemonDeps {
  /** Starts the helper. Rejects when the platform has none, or when the host refuses to run it. */
  spawn(): Promise<DaemonProcess>;
  /** How long any one request, the handshake included, may take. */
  timeoutMs: number;
  /** Ring for the debug output; one line per start, stop and failure. */
  debug?(message: string): void;
  log?(e: unknown): void;
}

/** How many times a session will start the helper before giving up on it. */
export const MAX_STARTS = 3;

/** The Windows backend (backend.ts): the helper process, with word marks from both APIs. */
export interface Daemon extends SpeechBackend {
  readonly platform: 'win';
  readonly wordTimestamps: true;
  /**
   * Kills the helper and empties the queue: every request sent before the
   * call rejects, and none of them starts a helper (issue #191). The next
   * `send` starts a new one.
   */
  stop(): void;
  /** Queues a fresh helper and retry budget after prior requests, so installed voices are listed anew without interrupting synthesis. */
  reset(): void;
  /** Plain data for the diagnostics: whether it is up, what it has done, and why it last stopped. */
  state(): { running: boolean; starts: number; sent: number; queued: number; lastError: string | null };
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function createDaemon(deps: DaemonDeps): Daemon {
  let process: DaemonProcess | null = null;
  /** The serial queue has at most one current launch. Its handle is not ready for requests yet. */
  let cancelStart: (() => void) | undefined;
  /** The tail of the serial queue: every send chains onto it, so one request is in flight at a time. */
  let queue: Promise<unknown> = Promise.resolve();
  let queued = 0;
  let starts = 0;
  let sent = 0;
  let nextId = 1;
  let lastError: string | null = null;
  /**
   * Advanced by every `stop()`. A request carries the generation it was sent
   * in, and one from before a stop ends where it stands: queued, it never
   * reaches `ensureProcess`; starting, the helper it started is killed
   * instead of kept. Swapping the queue alone left the exchanges already
   * chained onto the old tail running, and the first of them started a
   * fresh helper right behind the kill, one nothing held any more (#191).
   */
  let generation = 0;

  const stopped = () => new SynthesisError('unknown', 'The Windows speech helper was stopped: the plugin is shutting down');

  function kill(proc: DaemonProcess): void {
    try {
      proc.kill();
    } catch (e) {
      deps.log?.(e);
    }
  }

  /** Drops the process without waiting for it; the next request starts a fresh one. */
  function discard(why: string): void {
    if (!process) return;
    const dying = process;
    process = null;
    deps.debug?.(`speech daemon stopped: ${why}`);
    kill(dying);
  }

  async function readFrame(proc: DaemonProcess): Promise<SystemResponse> {
    const length = decodeFrameLength(await proc.read(4));
    return decodeFrameBody(await proc.read(length));
  }

  /** A started helper that has already announced itself, or a rejection saying why there is none. */
  async function ensureProcess(mine: number): Promise<DaemonProcess> {
    if (mine !== generation) throw stopped();
    if (process) return process;
    if (starts >= MAX_STARTS) {
      throw new SynthesisError('local-server-down', `The Windows speech helper failed to start ${starts} times: ${lastError ?? 'unknown error'}`);
    }
    starts += 1;
    let starting: DaemonProcess | undefined;
    let expired = false;
    // Stop can reach the handle during the handshake. End the wait even
    // if the pipe takes longer to close than the plugin does (#688).
    const canceled = new Promise<never>((_, reject) => {
      cancelStart = () => {
        reject(stopped());
        if (starting) kill(starting);
      };
    });
    // A timeout can release the queue before Subprocess returns a handle.
    // Only this launch can ever publish or dispose of that handle (#441).
    const launch = async () => {
      const proc = await deps.spawn();
      if (expired || mine !== generation) {
        kill(proc);
        throw stopped();
      }
      starting = proc;
      // System.Speech is ready only after the unprompted handshake.
      const hello = await readFrame(proc);
      if (!hello.ready) throw new Error(`the helper's first message was not its handshake: ${JSON.stringify(hello)}`);
      return proc;
    };
    let started: DaemonProcess;
    try {
      started = await withTimeout(
        Promise.race([launch(), canceled]),
        deps.timeoutMs,
        () => new SynthesisError('network', `The Windows speech helper did not start within ${Math.round(deps.timeoutMs / 1000)} s`),
        () => { expired = true; },
      );
      if (mine !== generation) throw stopped();
    } catch (e) {
      if (mine !== generation) throw stopped();
      if (starting) kill(starting);
      lastError = message(e);
      const reason = starting ? 'The Windows speech helper failed to start' : 'Cannot start the Windows speech helper';
      throw e instanceof SynthesisError ? e : new SynthesisError('local-server-down', `${reason}: ${lastError}`);
    } finally {
      if (mine === generation) cancelStart = undefined;
    }
    process = started;
    deps.debug?.(`speech daemon started (attempt ${starts})`);
    return started;
  }

  async function exchange(request: SystemRequestBody, mine: number, checkDemand?: () => void): Promise<SystemResponse> {
    checkDemand?.();
    const proc = await ensureProcess(mine);
    if (mine !== generation) throw stopped();
    // Cancellation before a write leaves the helper in sync and reusable.
    checkDemand?.();
    const id = nextId++;
    let response: SystemResponse;
    try {
      // The input pipe can stall too. Keep the whole exchange within the
      // same bound and never read from a discarded helper after a late write.
      const reply = proc.write(encodeFrame({ ...request, id })).then(() => {
        if (mine !== generation || process !== proc) throw stopped();
        return readFrame(proc);
      });
      response = await withTimeout(
        reply,
        deps.timeoutMs,
        () => new SynthesisError('network', `The Windows speech helper did not answer within ${Math.round(deps.timeoutMs / 1000)} s`),
      );
      if (mine !== generation) throw stopped();
      if (response.id !== id) throw new Error(`the helper answered request ${response.id} while ${id} was in flight`);
    } catch (e) {
      // The pipe or the protocol broke — a dead process, a desynchronized
      // stream, a deadline missed. None of that is recoverable in place, so
      // the helper goes and the next request starts a fresh one.
      if (mine !== generation || process !== proc) throw stopped();
      lastError = message(e);
      discard(lastError);
      throw e instanceof SynthesisError ? e : new SynthesisError('unknown', `The Windows speech helper failed: ${lastError}`);
    }
    sent += 1;
    // An error the helper itself reported is the one failure the process
    // survives: it answered in step and is ready for the next request.
    if (!response.ok) {
      lastError = response.error || 'the Windows speech helper reported an error';
      throw new SynthesisError('unknown', lastError);
    }
    return response;
  }

  function send(request: SystemRequestBody, checkDemand?: () => void): Promise<SystemResponse> {
    queued += 1;
    const mine = generation;
    // Chain onto the tail whether it settled or threw, so one failed request
    // never wedges the queue behind it
    const run = () => exchange(request, mine, checkDemand);
    const result = queue.then(run, run);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result.finally(() => {
      queued -= 1;
    });
  }

  return {
    platform: 'win',
    get generation() { return generation; },
    wordTimestamps: true,
    send,
    stop: () => {
      generation += 1;
      const cancel = cancelStart;
      cancelStart = undefined;
      cancel?.();
      discard('the plugin is shutting down');
      queue = Promise.resolve();
    },
    reset: () => {
      // System.Speech caches installed voices for the entire process (#241).
      // A check must replace it, but only after work already in the serial
      // queue. A reset overtaken by stop() must not touch a newer helper.
      const mine = generation;
      const refresh = () => {
        if (mine !== generation) return;
        discard('refreshing the installed voice list');
        starts = 0;
        lastError = null;
      };
      queue = queue.then(refresh, refresh);
    },
    state: () => ({ running: !!process, starts, sent, queued, lastError }),
  };
}
