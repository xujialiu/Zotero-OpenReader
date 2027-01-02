import { isPlayerOpen } from './player-stop';
import type { AnyFn, ProtoPatchDeps } from './proto-patches';
import type { VoiceChoice } from './read-aloud-memory';
import { decodeVoiceId, matchesVoiceChoice, type CatalogSource, type VoiceCatalogSnapshot } from './voice-catalog';

type ListingProblem = { kind: 'key' | 'unreachable'; source: CatalogSource };
export type StartProblem =
  | { kind: 'no-voice' }
  | { kind: 'unavailable'; id: string }
  | { kind: 'timeout'; source: CatalogSource }
  | ListingProblem;

export const voiceSource = (id: string): CatalogSource => decodeVoiceId(id)?.provider ?? 'zotero';

/** A failed listing says nothing about whether the Provider removed this voice. */
export function listingProblem(snapshot: VoiceCatalogSnapshot | null, source: CatalogSource): ListingProblem | null {
  if (snapshot?.sources[source] !== 'failed') return null;
  return { kind: source !== 'zotero' && snapshot.rejectedKeys.includes(source) ? 'key' : 'unreachable', source };
}

/** Retry can repeat a failed Play only when the Player shows that failure
 * (#415). A different favorite's listing error only retries discovery (#528). */
export function catalogStatus(
  snapshot: VoiceCatalogSnapshot | null, saved: VoiceChoice | null, favorites: readonly string[],
  failedStart: StartProblem | null, describe: (problem: StartProblem) => string,
): { error: string; retry: 'catalog' | 'start' } | null {
  let listing: ListingProblem | null = null;
  if (snapshot) {
    if (saved && !snapshot.offered.some(v => matchesVoiceChoice(saved, v.id, v.language))) {
      listing = listingProblem(snapshot, voiceSource(saved.id));
    }
    for (const favorite of favorites) {
      if (listing) break;
      if (!snapshot.offered.some(v => v.id === favorite)) listing = listingProblem(snapshot, voiceSource(favorite));
    }
  }
  if (!listing) return failedStart ? { error: describe(failedStart), retry: 'start' } : null;
  const blockedPlay = failedStart?.kind === listing.kind && failedStart.source === listing.source;
  return { error: describe(listing), retry: blockedPlay ? 'start' : 'catalog' };
}

interface Clock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
interface ReadingStartDeps extends ProtoPatchDeps {
  waiveXrays?<T>(value: T): T;
  cloneForReader?(reader: unknown, value: object): unknown;
  needsVoice?(reader: unknown): boolean;
  refuseFailedStart?(reader: unknown): boolean;
  ownsCatalog(reader: unknown): boolean;
  choice(reader: unknown): VoiceChoice | null;
  catalog(reader: unknown): VoiceCatalogSnapshot | null;
  readers(): readonly unknown[];
  playbackRequested?(reader: unknown): void;
  cancelResume?(reader: unknown): void;
  resuming?(reader: unknown): boolean;
  report(reader: unknown, problem: StartProblem): void;
  timeoutMs?: number;
  clock?: Clock;
}

/** A Play is permission for one document, one voice and one initial position. */
export function createReadingStart(deps: ReadingStartDeps) {
  type Entry = {
    internal: any; undo: (() => void)[]; captured?: { position: unknown };
    error?: { problem: StartProblem; choice: VoiceChoice | null };
  };
  type Attempt = { reader: unknown; choice: VoiceChoice; armed: boolean; delayed: boolean; timer?: unknown };
  const entries = new Map<unknown, Entry>();
  const clock: Clock = deps.clock ?? {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const waive = <T>(value: T): T => deps.waiveXrays ? deps.waiveXrays(value) : value;
  let pending: Attempt | null = null;
  let latest: { reader: unknown; token: number } | null = null;
  let sequence = 0;
  let continuing: unknown = null;
  let disposed = false;

  function retire(): void {
    const attempt = pending;
    pending = null;
    if (attempt?.timer != null) clock.clearTimeout(attempt.timer);
  }

  function cancel(reader: unknown): void {
    if (pending?.reader === reader) retire();
    if (latest?.reader === reader) latest = null;
    deps.cancelResume?.(reader);
  }

  function playerFailed(reader: unknown): boolean {
    if (!deps.refuseFailedStart?.(reader)) return false;
    cancel(reader);
    return true;
  }

  function fail(reader: unknown, problem: StartProblem, choice: VoiceChoice | null): void {
    cancel(reader);
    const entry = entries.get(reader);
    if (entry) entry.error = { problem, choice };
    deps.report(reader, problem);
  }

  function takeOver(reader: unknown): number {
    retire();
    const token = ++sequence;
    latest = { reader, token };
    deps.playbackRequested?.(reader);
    const entry = entries.get(reader);
    if (entry) delete entry.error;
    for (const other of deps.readers()) if (other !== reader) {
      try {
        deps.cancelResume?.(other);
        const manager = (other as any)?._internalReader?._readAloudManager;
        if (manager?.active && !manager.paused) manager.pause();
      } catch (error) { deps.error(error); }
    }
    return token;
  }

  function otherReaderBusy(reader: unknown): boolean {
    if (pending && pending.reader !== reader) return true;
    for (const other of deps.readers()) if (other !== reader) {
      try {
        if (deps.resuming?.(other)) return true;
        const manager = (other as any)?._internalReader?._readAloudManager;
        if (manager?.active && !manager.paused) return true;
      } catch (error) { deps.error(error); }
    }
    return false;
  }

  function reserve(reader: unknown): number {
    const token = takeOver(reader);
    const choice = deps.choice(reader);
    if (!choice) return token;
    const attempt: Attempt = { reader, choice: { ...choice }, armed: false, delayed: false };
    pending = attempt;
    attempt.timer = clock.setTimeout(() => {
      if (pending === attempt) fail(reader, { kind: 'timeout', source: voiceSource(choice.id) }, attempt.choice);
    }, deps.timeoutMs ?? 30_000);
    return token;
  }

  function readiness(attempt: Attempt): 'ready' | 'waiting' | StartProblem {
    const snapshot = deps.catalog(attempt.reader);
    if (snapshot?.offered.some(voice => matchesVoiceChoice(attempt.choice, voice.id, voice.language))) return 'ready';
    const source = voiceSource(attempt.choice.id);
    if (!snapshot || snapshot.sources[source] === 'loading') return 'waiting';
    if (snapshot.unresolvedFavorites?.length && snapshot.published.some(voice => matchesVoiceChoice(attempt.choice, voice.id, voice.language))) {
      for (const favorite of snapshot.unresolvedFavorites) {
        const failure = listingProblem(snapshot, favorite);
        if (failure) return failure;
      }
      return 'waiting';
    }
    return listingProblem(snapshot, source) ?? { kind: 'unavailable', id: attempt.choice.id };
  }

  function sameVoice(attempt: { choice: VoiceChoice | null }, choice: VoiceChoice | null): boolean {
    return attempt.choice?.id === choice?.id && attempt.choice?.lang === choice?.lang;
  }

  function currentError(reader: unknown): StartProblem | null {
    const entry = entries.get(reader);
    if (!entry?.error) return null;
    // A second window can change the Document voice without a pick here.
    // Recheck at dispatch too, before a stale Retry can start that Voice (#561).
    if (sameVoice(entry.error, deps.choice(reader))) return entry.error.problem;
    delete entry.error;
    return null;
  }

  function catalogChanged(reader: unknown): void {
    // A refresh can restore a missing locale or resolve a listing failure
    // after fail() retired the Play. Keep timeouts and live attempts separate
    // from those recovered errors (#458, #528).
    const entry = entries.get(reader);
    const failure = currentError(reader);
    if (entry && (failure?.kind === 'unavailable' || failure?.kind === 'unreachable' || failure?.kind === 'key')) {
      const snapshot = deps.catalog(reader);
      const choice = deps.choice(reader);
      const recovered = failure.kind === 'unavailable' ? choice?.id === failure.id : snapshot?.sources[failure.source] === 'ready';
      if (recovered && choice && snapshot?.offered.some(v => matchesVoiceChoice(choice, v.id, v.language))) delete entry.error;
    }
    const attempt = pending;
    if (!attempt || attempt.reader !== reader || !attempt.armed) return;
    if (!sameVoice(attempt, deps.choice(reader))) { cancel(reader); return; }
    const state = readiness(attempt);
    if (typeof state !== 'string') fail(reader, state, attempt.choice);
  }

  /** Called only for an inactive manager's activation. Publication itself does not grant it. */
  function mayActivate(reader: unknown, choice: VoiceChoice | null): boolean {
    const attempt = pending;
    const entry = entries.get(reader);
    if (!entry || !attempt?.armed || attempt.reader !== reader || !sameVoice(attempt, choice)
      || readiness(attempt) !== 'ready' || playerFailed(reader)) return false;
    const manager = entry.internal._readAloudManager;
    if (!manager._voice || !matchesVoiceChoice(attempt.choice, manager.selectedVoiceID, manager._voice.language)) return false;
    if (attempt.delayed) {
      entry.captured = { position: manager.targetPosition ?? null };
      // Native unpause can initiate a second start from an unconsumed selection.
      const view = entry.internal._lastView;
      if (view?.getSelectionPosition?.()) view.clearSelection?.();
    }
    retire();
    return true;
  }

  function attach(reader: any): boolean {
    if (disposed || !deps.ownsCatalog(reader)) return false;
    const internal = waive(reader?._internalReader);
    if (typeof internal?.startReadAloudAtPosition !== 'function') return false;
    const previous = entries.get(reader);
    if (previous?.internal === internal) return true;
    if (previous) detach(reader);
    const entry: Entry = { internal, undo: [] };
    entries.set(reader, entry);
    function shadow(target: any, name: string, wrap: (original: AnyFn, self: unknown, args: unknown[]) => unknown) {
      const original = target?.[name];
      if (typeof original !== 'function') return;
      const own = Object.getOwnPropertyDescriptor(target, name);
      const call = function(this: unknown, ...args: unknown[]) { return wrap(original, this, args); };
      const hook = deps.exportFunction ? deps.exportFunction(call, target) : call;
      target[name] = hook;
      entry.undo.push(() => {
        // Gecko can hand back a different wrapper of the same exported
        // function. A leftover own Play bypasses the next upgrade (#695).
        if (deps.isDead?.(target) || waive(target[name]) !== waive(hook)) return;
        if (own) Object.defineProperty(target, name, own);
        else delete target[name];
      });
    }
    shadow(internal, 'startReadAloudAtPosition', (original, self, args) => {
      const manager = internal._readAloudManager;
      if (internal._enableReadAloud === false) return Reflect.apply(original, self, args);
      if (playerFailed(reader) || deps.needsVoice?.(reader)) return;
      if (manager?.active) {
        if (continuing !== reader) takeOver(reader);
        return Reflect.apply(original, self, args);
      }
      // A native command in this tab supersedes even an unarmed Position
      // pull. Only delivery of that Play may reuse its reservation (#485).
      if (continuing !== reader || !pending || pending.reader !== reader || pending.armed) reserve(reader);
      const attempt = pending;
      delete entry.captured;
      if (attempt) {
        attempt.delayed = readiness(attempt) !== 'ready';
        attempt.armed = true;
      }
      if (internal._state?.readAloudFirstRunPopup) internal._updateState?.(deps.cloneForReader?.(reader, { readAloudFirstRunPopup: false }) ?? { readAloudFirstRunPopup: false });
      const result = Reflect.apply(original, self, args);
      if (!attempt) fail(reader, { kind: 'no-voice' }, null);
      else {
        catalogChanged(reader);
        // Reusing a ready catalog need not emit a new voice-list update.
        if (pending === attempt && readiness(attempt) === 'ready') manager?._stateChanged?.();
      }
      return result;
    });
    shadow(internal, 'toggleReadAloudPopup', (original, self, args) => {
      const opening = args[0] === undefined ? !isPlayerOpen(reader) : !!args[0];
      if (opening && !internal._readAloudManager?.active && internal._enableReadAloud !== false) {
        return Reflect.apply(internal.startReadAloudAtPosition, self, []);
      }
      if (!opening) { cancel(reader); delete entry.captured; delete entry.error; }
      return Reflect.apply(original, self, args);
    });
    shadow(internal, 'toggleReadAloudPaused', (original, self, args) => {
      const manager = internal._readAloudManager;
      if (manager?.active && manager.paused && args[0] !== true) {
        if (playerFailed(reader)) return;
        if (!deps.resuming?.(reader)) takeOver(reader);
      }
      return Reflect.apply(original, self, args);
    });
    shadow(waive(internal._readAloudManager), 'play', (original, self, args) => {
      // A system Play and the hidden audio element's late 'playing' event
      // share this callback. Only explicit commands can displace a different
      // reader that is playing or waiting to start (#261, #626).
      if (internal._readAloudManager.paused && otherReaderBusy(reader)) return;
      if (playerFailed(reader)) return;
      return Reflect.apply(original, self, args);
    });
    shadow(internal, '_captureReadAloudStart', (original, self, args) => {
      const captured = entry.captured;
      if (!captured) return Reflect.apply(original, self, args);
      delete entry.captured;
      internal._readAloudManager.consumeTargetPosition();
      return captured.position;
    });
    return true;
  }

  function detach(reader: unknown): void {
    cancel(reader);
    const entry = entries.get(reader);
    entries.delete(reader);
    for (const undo of entry?.undo.reverse() ?? []) {
      try { undo(); } catch (error) { deps.error(error); }
    }
  }

  return {
    attach, detach, cancel, catalogChanged, mayActivate, takeOver,
    hasPending: () => !!pending,
    cancelZoteroStart() {
      if (pending && voiceSource(pending.choice.id) === 'zotero') cancel(pending.reader);
    },
    cancelAll() {
      if (latest) cancel(latest.reader);
      retire();
    },
    /** Reserve before an asynchronous reading-position lookup so a newer Play can supersede it. */
    prepare(reader: unknown): void { if (attach(reader)) reserve(reader); },
    /** A position pull belonging to an already accepted Play is not a new user action. */
    continueAt(reader: unknown, start: () => void): void {
      const previous = continuing;
      continuing = reader;
      try { start(); } finally { continuing = previous; }
    },
    token(reader: unknown): number | null { return latest && latest.reader === reader ? latest.token : null; },
    current(reader: unknown, token: number | null): boolean {
      return !disposed && (token === null ? !deps.ownsCatalog(reader) : !!latest && latest.reader === reader && latest.token === token);
    },
    pendingVoice(reader: unknown): string | null { return pending && pending.reader === reader ? pending.choice.id : null; },
    waiting(reader: unknown): CatalogSource | null {
      return pending && pending.reader === reader && pending.armed && readiness(pending) === 'waiting' ? voiceSource(pending.choice.id) : null;
    },
    error: currentError,
    clearError(reader: unknown) { const entry = entries.get(reader); if (entry) delete entry.error; },
    dispose() { disposed = true; retire(); latest = null; for (const reader of [...entries.keys()]) detach(reader); },
  };
}
