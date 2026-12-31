import { isPositionEntry, nextPositionTime, normalizePosition, samePosition, type PdfCapture, type PositionEntry } from './read-aloud-position';
import type { ProtoPatchDeps } from './proto-patches';
import type { StoredPosition } from './position-store';
import type { SharedItem } from './xujialiu-positions-file';
import type { SharedCapture } from './sdt-anchor';
import type { DocumentPositions } from './document-positions';

/**
 * Fills the reading-position store in from the open readers.
 *
 * Read savedPosition after Zotero has published an active Segment. The
 * reader callback catches a whole session between ticks. The timer remains
 * the fallback and the retry heartbeat. Positions are copied before use.
 *
 * The sampler stays synchronous; everything asynchronous lives in
 * position-store.ts. A changed sentence becomes one `save(entry)` into the
 * store's write queue — one row REPLACE, a fraction of a millisecond, so
 * the throttle the pref rewrite needed is gone (Zotero itself persists its
 * own copy on every change, reader.js:1037). The tick doubles as the
 * store's retry heartbeat: `retryWrites()` every pass, so a failed write
 * is retried once its window passes even when no sentence changes; the
 * store gates the cadence.
 *
 * The tick's interval changes with activity (ACTIVE_TICK_MS vs IDLE_TICK_MS),
 * so it is a recursive `setTimeout` rather than a fixed `setInterval` — which
 * the sandbox does provide, contrary to what this comment used to claim
 * (`plugins.js` assigns setInterval/clearInterval/requestIdleCallback;
 * verified again 2026-08-30 by reading the live sandbox global).
 *
 * Recording is sentence-triggered — an entry is only touched when the
 * sentence actually changes — so the tick is just how fast that change
 * is noticed. While a session is open it runs twice a second, well under
 * the length of any sentence; the rest of the time nothing can move and
 * the cheap interval is enough. The tick alone still loses the last
 * ≤500 ms at close (resuming then lands one sentence early), so the moment
 * of closing is covered separately: `captureClose` reads the closing
 * reader one final time, called from a wrap of the tab's `onClose`
 * (index.ts; runs synchronously inside `Zotero_Tabs.close` on every close
 * path, before the deferred DOM removal) with a `reader.uninit` wrap as
 * backstop for separate windows and the late close notification. An
 * iframe 'unload' hook was tried first and never fired: removing the
 * iframe's node does not dispatch unload. The capture also
 * works on a session already deactivated by closing the popup, since
 * deactivate freezes but does not clear `savedPosition`
 * (`_resetReadAloudSegmentState` only resets segmentAnnotations) — and it
 * then *freezes* that reader: a closed reader can linger in `_readers`
 * while Zotero's teardown regresses its `savedPosition`, and copying that
 * would corrupt the store (the 2026-08-26 incident). Ticks therefore read
 * open sessions only. Details: notes/NOTES.md (2026-08-26).
 */

/**
 * Twice a second while a session is open — paused included, since the arrow
 * keys move the position without playing: shorter than any sentence, so
 * none is missed.
 */
export const ACTIVE_TICK_MS = 500;
/** Nothing is moving — a few property reads to notice when that changes. */
export const IDLE_TICK_MS = 3000;

export interface Attachment {
  lib: number;
  key: string;
}

export interface PositionSyncDeps {
  /** The rows the store loaded at startup — or the legacy pref, when the database could not open. */
  initial: StoredPosition[];
  /** One changed bookmark, into position-store's write queue. Synchronous, never awaited. */
  save(entry: PositionEntry, incoming?: boolean): void;
  /** The tick's nudge: retry a failed store write once its window has passed. */
  retryWrites(): void;
  /** `Zotero.Reader._readers`. */
  readers(): unknown[];
  /** The reader's attachment (`Zotero.Items.get(reader.itemID)`), or null when it has none. */
  attachmentOf(reader: unknown): Attachment | null;
  /** An old window can keep reading a document after its file was replaced. */
  isCurrentReader?(reader: unknown, lib: number, key: string): boolean;
  deferCapture?: DocumentPositions['deferCapture'];
  /** `reader._internalReader._readAloudManager`. `active` means the session is open; paused leaves it true. */
  managerOf(reader: unknown): { active?: boolean; paused?: boolean; activeSegment?: unknown } | null;
  /** `reader._internalReader._state.readAloudState.savedPosition`. */
  savedPositionOf(reader: unknown): unknown;
  /** Check a new PDF point against the live Segment before comparing or saving it. */
  pdfCaptureOf?(reader: unknown): PdfCapture | null;
  /**
   * The shared half of the sentence just recorded — the active segment's
   * locator and text anchor, read off the reader and copied
   * (docs/spec/SYNC-FORMAT.md 6.4, 6.5, 6.10) — or null when the
   * reader has no mapped Segment or supported format. Without it
   * nothing is captured for the Positions File.
   */
  sharedCaptureOf?(reader: unknown): SharedCapture | null;
  /** An obsolete desktop row can still arrive from a peer after a replacement. */
  retiredThrough?(lib: number, key: string): number | undefined;
  incomingEdition?(entry: PositionEntry): 'current' | 'retired' | 'unknown';
  sharedItemOf?(attachment: Attachment): SharedItem | null;
  /** The capture above, for the attachment, at the entry's `ts`; document-positions.ts names the document and writes it. */
  recordedShared?(attachment: Attachment, capture: SharedCapture, ts: number, confirm: (stamp: number) => boolean): void;
  checking?: DocumentPositions['checking'];
  /**
   * A Read Aloud session on some reader went from speaking to paused, or
   * from open to closed (spec 6.8: the desktop syncs at once on a pause,
   * issue #161). Called once per pass that saw such a transition.
   */
  onPauseOrStop?(): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
  error(e: unknown): void;
}

export interface PositionSync {
  start(): void;
  /** Clears the tick, after one last read of every open reader — the final sentence must not ride on the tick. */
  stop(): void;
  /** One pass over the open readers. */
  sample(): void;
  /** Resume is not a new reading until the listener leaves this Segment. */
  holdPdf(reader: object, sourcePosition: unknown): void;
  /**
   * One last read of a closing reader, called from the `reader.uninit`
   * wrap while the state is still whole. Reads even a deactivated session
   * (the popup was closed earlier; savedPosition is frozen), then freezes
   * that reader so nothing it does during teardown
   * can be copied over the captured value.
   */
  captureClose(reader: unknown): void;
  /** The stored position for a reader's attachment, or null. */
  lookup(reader: unknown): unknown | null;
  /** The desktop entry available for resume, or null while its edition is unverified. */
  entryOf(lib: number, key: string): PositionEntry | null;
  /** A different Position received while this reader was paused. */
  incoming(reader: unknown): PositionEntry | null;
  /** Every entry held, for the WebDAV transport's merge (position-transport.ts). */
  list(): PositionEntry[];
  /**
   * One entry from another machine (position-transport.ts): taken only when
   * strictly newer than what this machine holds, written through the same
   * store queue as the sampler's own saves. The reader itself is never
   * touched — an open document picks the position up at its next resume,
   * and an actively read one reclaims the entry with its next sentence.
   */
  adopt(entry: PositionEntry): boolean;
  /**
   * The deletion observer's call (#51): a permanently deleted attachment's
   * entry leaves the map at once, so no sync of this session re-uploads it,
   * and the key stays dead for the session — neither a lingering reader's
   * read nor a remote entry can bring it back. Returns what was held, or
   * null; the store's row and tombstone are the observer's next call.
   */
  remove(lib: number, key: string): PositionEntry | null;
}

export function createPositionSync(deps: PositionSyncDeps): PositionSync {
  /** The in-memory store, by `lib/key` — every lookup is one hash hit. */
  const entries = new Map<string, PositionEntry>();
  const incoming = new WeakSet<PositionEntry>();
  const cutoff = (lib: number, key: string) => deps.retiredThrough?.(lib, key) ?? -Infinity;
  function entryOf(lib: number, key: string): PositionEntry | null {
    // A slow identity check can outlast the bounded resume wait (#584).
    // Keep the row for comparisons without handing its CFI to another book.
    return deps.checking?.(lib, key) ? null : heldEntry(lib, key);
  }
  function heldEntry(lib: number, key: string): PositionEntry | null {
    const entry = entries.get(lib + '/' + key);
    if (!entry || entry.ts <= cutoff(lib, key)) return null;
    // Either file can finish first. Keep an unpaired row for the merge,
    // but never use its selector to resume or derive a different edition.
    if (incoming.has(entry) && deps.incomingEdition && deps.incomingEdition(entry) !== 'current') return null;
    return entry;
  }
  // Normalized on the way in: rows from the database already are, but the
  // legacy-pref fallback can carry pre-#14 rect lists
  for (const { incoming: pending, ...e } of deps.initial) {
    if (!isPositionEntry(e)) continue;
    const entry = { ...e, pos: normalizePosition(e.pos) };
    entries.set(e.lib + '/' + e.key, entry);
    if (pending) incoming.add(entry);
  }
  let tick: unknown = null;
  let running = false;
  let anyActive = false;
  // A document can be open in several readers (#206). Observations belong
  // to each reader, not the shared attachment: an idle duplicate is not a
  // pause of the speaking reader, nor is its older sentence a new position.
  interface ReaderState {
    id: string;
    hadSession: boolean;
    open: boolean;
    speaking: boolean;
    lastSeen?: string;
  }
  const readers = new Map<object, ReaderState>();
  const resumed = new WeakMap<object, string>();
  // Both close hooks may run, even after the reader left the list. Freeze
  // the handle without keeping a closed window alive; a reopen is a new one.
  const closed = new WeakSet<object>();
  // Attachments permanently deleted this session: never recorded or adopted
  // again, however long the closing reader lingers in _readers — the row is
  // gone, and the map must not put it back (#51)
  const erased = new Set<string>();

  function report(e: unknown): void {
    try { deps.error(e); } catch { /* A failing reporter must not stop the sampler. */ }
  }

  // One broken reader must not stop the pass: a reader torn down mid-tick
  // throws on any property read.
  function guard<T>(fn: () => T, fallback: T): T {
    try {
      return fn();
    } catch (e) {
      report(e);
      return fallback;
    }
  }

  const clock = (): number => guard(() => deps.now(), 0);

  interface Seen {
    reader: object;
    attachment: Attachment;
    id: string;
    active: boolean;
    speaking: boolean;
    /** A changed sentence, copied out of the reader; null means no write. */
    text: string | null;
  }

  /**
   * Nothing read from the reader is ever *kept*. What Zotero hands back
   * lives in the reader's compartment: holding that reference means holding
   * a pointer into a window that dies with its tab, and every later touch
   * then throws `TypeError: can't access dead object` — which is what
   * silently broke resuming (2026-08-26: the row on disk was correct, the
   * copy in memory was a corpse, and cloneInto threw on it). So the position
   * is serialized on the way in; it has to survive as plain data anyway,
   * since it goes into a database row.
   */
  /** Set by observation or disappearance; sample() announces it once. */
  let stopped = false;

  function currentAttachment(reader: unknown, sampling = false): Attachment | null {
    const a = deps.attachmentOf(reader);
    // Continue observing a duplicate that could be the same edition. Only
    // recording may defer a decision. An unverified reader cannot resume.
    if (sampling && a && deps.deferCapture && deps.checking?.(a.lib, a.key, reader)) return a;
    return a && deps.isCurrentReader?.(reader, a.lib, a.key) === false ? null : a;
  }

  function observe(reader: unknown, force = false): Seen | null {
    if (!reader || typeof reader !== 'object' || closed.has(reader)) return null;
    const attachment = guard(() => currentAttachment(reader, true), null);
    if (!attachment) return null;
    const id = attachment.lib + '/' + attachment.key;
    const previous = readers.get(reader);
    const state: ReaderState = previous?.id === id ? previous : { id, hadSession: false, open: false, speaking: false };
    readers.set(reader, state);
    const manager = guard(() => deps.managerOf(reader), null);
    const active = !!manager?.active;
    const speaking = active && !manager?.paused;
    const beganSpeaking = speaking && !state.speaking;
    // A Skip while the first clip is pending can publish the session's
    // first Segment already paused. This reader was present before the Skip.
    const wasPreparing = state.open && !state.hadSession;
    const openedPaused = previous === state && !state.open && active && !!manager?.paused && manager.activeSegment !== null;
    const justClosed = state.open && !active && state.hadSession;
    if ((state.speaking && !speaking) || justClosed || openedPaused) stopped = true;
    if (active && !state.open) {
      state.hadSession = false;
      delete state.lastSeen;
    }
    state.open = active;
    state.speaking = speaking;
    const seen: Seen = { reader, attachment, id, active, speaking, text: null };
    if (erased.has(id)) return seen;
    // Preparation, gaps and unmapped Segments retain an older savedPosition
    // (#345, #628). Zotero updates it only for a mapped Segment (10.0.11
    // reader.js 83961–83966, 11.0 reader.js 89609–89614).
    if (active && guard(() => {
      const segment = manager?.activeSegment as { sourcePosition?: unknown } | null | undefined;
      return segment === null || segment?.sourcePosition === null;
    }, true)) return seen;
    if (active) state.hadSession = true;
    // A normal Player close leaves the manager paused with a frozen
    // savedPosition. Consume it once, before the close sync. Further changes
    // on the inactive manager belong to teardown, not to this session.
    else if (justClosed && manager?.paused) state.hadSession = false;
    else if (!force || !state.hadSession) return seen;
    const raw = guard(() => deps.savedPositionOf(reader), null);
    if (raw === null || raw === undefined) return seen;
    const text = guard(() => JSON.stringify(raw), null);
    if (text === null || text === undefined) return seen;
    const first = state.lastSeen === undefined;
    const changed = state.lastSeen !== text;
    // Observe even a losing duplicate so its unchanged sentence cannot
    // take over later, after the speaking reader pauses or closes.
    state.lastSeen = text;
    const held = resumed.get(reader);
    if (held !== undefined) {
      if (held === text) return seen;
      resumed.delete(reader);
    }
    if (!changed && !beganSpeaking) return seen;
    // An upgrade can discover a paused reader with just the phone item
    // saved. Replaying that sentence is not a new desktop observation.
    if (first && !speaking && !openedPaused && !wasPreparing) {
      if (heldEntry(attachment.lib, attachment.key)) return seen;
      if (guard(() => deps.sharedItemOf?.(attachment) || deps.checking?.(attachment.lib, attachment.key), false)) return seen;
    }
    seen.text = text;
    return seen;
  }

  function capturedPosition(reader: unknown, pos: unknown): unknown {
    return guard(() => normalizePosition(pos, deps.pdfCaptureOf?.(reader)), null) ?? normalizePosition(pos);
  }

  // Retain only copied data through identification. The current reader
  // saves its native row immediately. A duplicate must wait for a match
  // and can replace only the row it observed, including an empty slot.
  function confirmation(id: string, entry: PositionEntry, current: boolean) {
    const expected = current ? entry : entries.get(id);
    const started = running;
    return (stamp: number): boolean => {
      if (!current && ((started && !running) || erased.has(id))) return false;
      if (entries.get(id) !== expected || stamp <= cutoff(entry.lib, entry.key)) return false;
      if (!current || stamp !== entry.ts) {
        const confirmed = { ...entry, ts: stamp };
        entries.set(id, confirmed);
        guard(() => deps.save(confirmed), undefined);
      }
      return true;
    };
  }

  function record(seen: Seen): void {
    const { attachment, id, text } = seen;
    if (text === null) return;
    const pos = guard(() => JSON.parse(text) as unknown, null);
    if (pos === null) return;
    // Normalized before the comparison, so the store's point and the
    // reader's raw rect list for the same sentence read as equal — compared
    // raw, every restart would re-write every open document once
    const norm = capturedPosition(seen.reader, pos);
    const previous = heldEntry(attachment.lib, attachment.key);
    const shared = guard(() => deps.sharedItemOf?.(attachment), null);
    const current = deps.isCurrentReader?.(seen.reader, attachment.lib, attachment.key) !== false;
    // The stored row predates a duplicate's pending capture. A paused Skip
    // back to that row must still replace the pending sentence (#659).
    const same = current && samePosition(previous?.pos, norm);
    // During reidentification the shared item is hidden. A real return to
    // the same native sentence still has to compete with that item (#488).
    const checking = seen.speaking && deps.checking?.(attachment.lib, attachment.key, seen.reader);
    if (same && !checking && (!shared || shared.stamp.at <= (previous?.ts ?? -Infinity))) {
      // Arrival consumes the pending Jump without changing the synced time.
      if (previous && seen.active && incoming.delete(previous)) guard(() => deps.save(previous), undefined);
      return;
    }
    const capture = guard(() => deps.sharedCaptureOf?.(seen.reader) ?? null, null);
    if (same && (!capture || !seen.speaking)) return;
    // Both copies must advance together, even after adopting a faster clock (#350).
    const last = Math.max(entries.get(id)?.ts ?? -Infinity, shared?.stamp.at ?? -Infinity, cutoff(attachment.lib, attachment.key));
    const ts = nextPositionTime(clock(), last);
    if (ts === null) {
      report(new Error('zotero-tts: cannot advance Position timestamp'));
      return;
    }
    const entry: PositionEntry = { lib: attachment.lib, key: attachment.key, pos: norm, ts };
    if (!isPositionEntry(entry)) return;
    if (!current) {
      guard(() => deps.deferCapture?.(seen.reader, entry, capture, confirmation(id, entry, current)), undefined);
      return;
    }
    entries.set(id, entry);
    guard(() => deps.save(entry), undefined);
    if (capture) guard(() => deps.recordedShared?.(attachment, capture, entry.ts, confirmation(id, entry, current)), undefined);
  }

  /** Observe all readers before recording once per attachment, at most. */
  function recordPass(force: boolean): void {
    stopped = false;
    anyActive = false;
    const present = new Set<object>();
    const writers = new Map<string, Seen>();
    for (const reader of guard(() => deps.readers(), [] as unknown[])) {
      const seen = observe(reader, force);
      if (!seen) continue;
      present.add(seen.reader);
      if (seen.active) anyActive = true;
      const chosen = writers.get(seen.id);
      // Even an unchanged speaking sentence blocks a stale paused writer.
      if (!chosen || (!chosen.speaking && (seen.speaking || seen.text !== null))) writers.set(seen.id, seen);
    }
    for (const [reader, state] of readers) {
      if (present.has(reader)) continue;
      readers.delete(reader);
      if (state.speaking) stopped = true;
    }
    for (const seen of writers.values()) record(seen);
  }

  function sample(): void {
    recordPass(false);
    if (stopped) guard(() => deps.onPauseOrStop?.(), undefined);
    // The store retries a failed write on this heartbeat — gated there to
    // one attempt per window, so an idle pass costs a size check
    guard(() => deps.retryWrites(), undefined);
  }

  function captureClose(reader: unknown): void {
    if (!reader || typeof reader !== 'object' || closed.has(reader)) return;
    const seen = observe(reader, true);
    if (seen) {
      // A paused duplicate closing is not new reading while its sibling
      // speaks. Do not consume the sibling's observation or pause signal.
      const siblingSpeaking = !seen.speaking && guard(() => {
        for (const other of deps.readers()) {
          if (other === reader || !other || typeof other !== 'object' || closed.has(other)) continue;
          if (guard(() => {
            const attachment = currentAttachment(other, true);
            if (attachment?.lib !== seen.attachment.lib || attachment?.key !== seen.attachment.key) return false;
            const manager = deps.managerOf(other);
            return !!manager?.active && !manager.paused;
          }, false)) return true;
        }
        return false;
      }, false);
      if (!siblingSpeaking) record(seen);
    }
    closed.add(reader);
    readers.delete(reader);
  }

  function arm(delay: number): void {
    tick = guard(
      () =>
        deps.setTimeout(() => {
          tick = null;
          if (!running) return;
          try {
            sample();
          } catch (e) {
            // Every dep call is guarded already; this is the backstop that
            // keeps one unexpected throw from ending the heartbeat silently
            try {
              deps.error(e);
            } catch {
              // Reporting must never be the thing that stops the tick
            }
          } finally {
            if (running) arm(anyActive ? ACTIVE_TICK_MS : IDLE_TICK_MS);
          }
        }, delay),
      null,
    );
  }

  function start(): void {
    if (running) return;
    running = true;
    // Nothing observed yet, so start on the cheap interval
    arm(IDLE_TICK_MS);
  }

  function stop(): void {
    if (running) {
      // One last look while the readers are still there (plugin shutdown,
      // Zotero quitting), so the final sentence does not ride on the tick.
      // Forced: a popup closed earlier still holds its frozen savedPosition.
      recordPass(true);
    }
    running = false;
    anyActive = false;
    readers.clear();
    erased.clear();
    if (tick !== null) {
      guard(() => deps.clearTimeout(tick), undefined);
      tick = null;
    }
  }

  function lookup(reader: unknown): unknown | null {
    const attachment = guard(() => currentAttachment(reader), null);
    if (!attachment) return null;
    return entryOf(attachment.lib, attachment.key)?.pos ?? null;
  }

  function list(): PositionEntry[] {
    return [...entries.values()].filter(e => e.ts > cutoff(e.lib, e.key));
  }

  function adopt(entry: PositionEntry): boolean {
    const id = entry.lib + '/' + entry.key;
    if (erased.has(id) || !isPositionEntry(entry) || entry.ts <= cutoff(entry.lib, entry.key)) return false;
    const existing = entries.get(id);
    if (existing && existing.ts >= entry.ts) return false;
    const edition = deps.incomingEdition?.(entry);
    if (edition === 'retired' || (edition === 'unknown' && heldEntry(entry.lib, entry.key))) return false;
    const taken: PositionEntry = { lib: entry.lib, key: entry.key, pos: normalizePosition(entry.pos), ts: entry.ts };
    entries.set(id, taken);
    incoming.add(taken);
    guard(() => deps.save(taken, true), undefined);
    return true;
  }

  function remove(lib: number, key: string): PositionEntry | null {
    const id = lib + '/' + key;
    const held = entries.get(id) ?? null;
    entries.delete(id);
    erased.add(id);
    return held;
  }

  return {
    start, stop, sample, captureClose, lookup, entryOf, list, adopt, remove,
    holdPdf(reader, sourcePosition) {
      if (sourcePosition) resumed.set(reader, JSON.stringify(sourcePosition));
    },
    incoming(reader) {
      const a = currentAttachment(reader);
      const entry = a && entryOf(a.lib, a.key);
      if (!entry || !incoming.has(entry)) return null;
      const paused = guard(() => JSON.parse(JSON.stringify(deps.savedPositionOf(reader))), null);
      return samePosition(capturedPosition(reader, paused), entry.pos) ? null : entry;
    },
  };
}

/** Sample after Zotero updates savedPosition (reader.js 83961–83966).
 * Ignore word changes, which can arrive at frame rate. */
export function watchPositionChanges(
  internal: any, sample: () => void, deps: ProtoPatchDeps & { waiveXrays?(value: any): any },
): () => void {
  const key = '_onReadAloudEngineStateChanged';
  const original = internal?.[key];
  if (typeof original !== 'function') return () => {};
  const own = Object.getOwnPropertyDescriptor(internal, key);
  let active = false;
  let paused = true;
  let segment: unknown = null;
  const changed = () => {
    const result = Reflect.apply(original, internal, []);
    try {
      const manager = internal._readAloudManager;
      if (active !== manager.active || paused !== manager.paused || segment !== manager.activeSegment) {
        active = manager.active;
        paused = manager.paused;
        segment = manager.activeSegment;
        sample();
      }
    } catch (error) { deps.error(error); }
    return result;
  };
  const hook = deps.exportFunction?.(changed, internal) ?? changed;
  internal[key] = hook;
  return () => {
    const waive = deps.waiveXrays ?? ((value: any) => value);
    if (deps.isDead?.(internal) || waive(internal[key]) !== waive(hook)) return;
    if (own) Object.defineProperty(internal, key, own);
    else delete internal[key];
  };
}
