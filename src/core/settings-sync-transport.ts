import { readDocumentPreference, writeDocumentPreference } from './document-preference';
import { compatibleKeys, compatibleSetup, writeCompatible } from './compatible-settings';
import type { SwitchId } from './settings';
import type { FlatSettings, SettingValue } from './settings-backup';
import { localDocumentValue } from './settings-values';
import {
  accountValues,
  COMPATIBLE_ACCOUNT,
  editsPlayerList,
  heldSections,
  isDocumentSetting,
  markDocument,
  mergeSharedSettings,
  parseSharedSettings,
  rememberAttempts,
  rememberPublished,
  resolveSwitchTime,
  sectionOf,
  seedStamps,
  stampEdit,
  stampSetting,
  SERVER_PAIRS,
  serializeSharedSettings,
  SHARED_SETTINGS_FILENAME,
  SHARED_SETTINGS_FORMAT,
  SharedSettingsError,
  type MergePlan,
  type SharedItem,
  type SyncState,
} from './settings-sync';
import { createSingleFlight } from './single-flight';
import { checkWebDAVUploadSize, type WebDAVClient, WebDAVError } from './webdav';

/**
 * Carries the settings both ways over the user's WebDAV folder (#68): the
 * transport over core/settings-sync.ts, the shape of the positions
 * transport (read-aloud/position-transport.ts, #40).
 *
 * Every sync is read-merge-write against the one shared file: download,
 * merge with this machine's values and stamps (mergeSharedSettings), apply
 * what is newer there, upload what is newer here — only when the file's
 * text actually changed. The stamps are kept in the sync state
 * (`webdav.syncState`) through `readState`/`writeState`, re-read before
 * every write so a change the user makes while a sync waits on the network
 * is never overwritten by the sync's own bookkeeping.
 *
 * Applying is silent but never invisible: `onSynced` tells the pane after
 * every completed sync, and the stats say what the last one did. Changes affecting an open reading session wait for its end; unrelated
 * changes apply at once. Provider sections and the favorites pair are
 * evaluated together to avoid applying only half of a related change. A provider section with an adopted setting is
 * checked afterwards, as Enable and a restore check it (#21): one that
 * fails is switched off **on this machine only** — the winning Enable
 * keeps its stamp for recovery after a concurrent upload — and remembered
 * as held with its reason; the next adoption in that section turns it on
 * and checks again, and the user's own Enable ends the hold (#192).
 *
 * Triggers come from outside as pokes (startup, a reader opening, a tab
 * closing, the pane opening, the switch going on) and from inside: a
 * change of any synced setting on this machine stamps it at once and syncs
 * after a quiet moment, so a burst of edits is one round trip. The
 * transport's own writes are marked, so its observer neither stamps nor
 * schedules them. Failures follow the auto-upload's pattern (#41): one
 * report and one retry per window, none for an unusable configuration.
 * The shutdown flush pushes only — no adoption, no checks — inside the
 * caller's bound.
 */

/** A change syncs after this much quiet — several fields edited in a row become one sync. */
export const SETTINGS_SYNC_DEBOUNCE_MS = 10_000;

/** A failed sync retries at most once per window, and says so once per window. */
export const SETTINGS_SYNC_RETRY_MS = 60_000;

export type SettingsSyncClient = Pick<WebDAVClient, 'download' | 'upload'>;

export interface SyncProviderCheck {
  isCurrent(): boolean;
  signal?: AbortSignal;
}

export interface SettingsSyncDeps {
  /** The webdav.syncSettings switch, read per sync so the checkbox applies at once. */
  enabled(): boolean;
  /** A client for the settings as they are now; throws WebDAVError('config') for an unusable URL. */
  client(isCurrent: () => boolean): SettingsSyncClient;
  /** This machine's settings, every key, as they are now (flattenSettings(loadSettings(prefs))). */
  values(): FlatSettings;
  /** Read one preference without enumerating the document branches. */
  read?(key: string): unknown;
  /** This machine's id (core/machine-id.ts), written as an item's `by`. */
  machine(): string;
  readState(): SyncState;
  writeState(state: SyncState): void;
  /** Writes one setting to the prefs; the pref observers fire inside it, this transport's own told to ignore the write. */
  write(key: string, value: SettingValue, confirmationOnly?: boolean): void;
  /** The titles of the tabs a player is open in; non-empty defers the settings that edit the player's list. */
  readingTabs(): string[];
  affectedTabs?(changes: FlatSettings): string[];
  /** The connection check of one provider, or of one of Zotero's tier switches (issue #111), headless and bounded (ui/prefs-pane.ts); rejects are read as failures. */
  checkProvider(id: SwitchId, check: SyncProviderCheck): Promise<{ ok: boolean; message: string }>;
  newAbortController?(): AbortController | null;
  /** After every completed sync (skipped ones excepted): what changed on this machine, or null when nothing did — the pane's status line and redraw. */
  onSynced?(report: SettingsSyncApplied | null): void;
  /** The synced keys with their observer names (relative to `extensions.zotero.`). */
  keys: { key: string; observer: string }[];
  registerObserver(name: string, handler: () => void): unknown;
  unregisterObserver(token: unknown): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
  error(e: unknown): void;
  debug(message: string): void;
}

export interface SettingsSyncApplied {
  at: number;
  /** The keys written on this machine, the provider switches a check moved included. */
  applied: string[];
  /** The machines the adopted values came from. */
  from: string[];
  /** Providers held off on this machine, with the check's message. */
  held: Record<string, string>;
  /** Adoptions left for after the reading stops. */
  deferred: number;
}

export interface SettingsSyncStats {
  /** Observers actually registered; below keys.length means some registrations threw. */
  watching: number;
  /** A change of this machine's is waiting for its quiet moment. */
  pendingChange: boolean;
  /** Sync attempts, skipped ones included. */
  syncs: number;
  lastTrigger: string | null;
  lastOutcome: 'ok' | 'skipped' | 'deferred' | 'error' | null;
  lastAt: number | null;
  lastError: string | null;
  /** The last completed sync's numbers; null before one completes. */
  remoteItems: number | null;
  adopted: number | null;
  deferred: number | null;
  pushed: number | null;
  uploaded: boolean | null;
  /** The last batch that changed something here. */
  lastApplied: SettingsSyncApplied | null;
  /** Providers held off on this machine, with the check's message. */
  held: Record<string, string>;
  running: boolean;
}

export interface SettingsSyncTransport {
  /** Register the observers. */
  start(): void;
  /** Schedule a sync; never blocks, a burst coalesces into one trailing run. */
  poke(trigger: string): void;
  /** One awaited, forced sync. Shutdown's `pushOnly` ends adoption and checks for this instance. The caller bounds the wait. */
  flush(trigger: string, options?: { pushOnly?: boolean }): Promise<void>;
  /**
   * Unregister and cancel; whatever is pending is dropped — flush first at
   * shutdown. Final: a run still in flight records its outcome and arms
   * nothing, and a run queued behind it does not start (issue #220).
   */
  disabled(): void;
  stop(): void;
  stats(): SettingsSyncStats;
}

const isSwitchId = (section: string, ids: readonly string[]): section is SwitchId => ids.includes(section);

// runConnectionCheck verifies only the account on these Providers (#412).
// Model and voice edits do not supersede that result. A new Enable always does.
function changesCheck(id: SwitchId, key: string): boolean {
  if (id === 'fish' || id === 'mimo' || id === 'openrouter') {
    return key === id + '.apiKey' || key === id + '.enabled';
  }
  return true;
}

function clearPending(state: SyncState, id: SwitchId): void {
  if (!state.pendingChecks) return;
  state.pendingChecks = state.pendingChecks.filter(pending => pending !== id);
  if (!state.pendingChecks.length) delete state.pendingChecks;
}

export function createSettingsSyncTransport(deps: SettingsSyncDeps): SettingsSyncTransport {
  const tokens: unknown[] = [];
  const providerIds = [...new Set(deps.keys.map(({ key }) => sectionOf(key)).filter((s) => deps.keys.some(({ key }) => key === `${s}.enabled`)))];
  let timer: unknown = null;
  // Set by stop(): a run still in flight then arms nothing, and a queued one does not start (issue #220)
  let stopped = false;
  let generation = 0;
  let pendingChange = false;
  /** The transport's own pref writes: the observer neither stamps nor schedules them. */
  let applying = false;
  // A manual Disable and successful Enable can restore the exact same
  // settings while an earlier, failing background check is pending (#322).
  const edits = new Map<string, number>();
  const checks = new Map<SwitchId, AbortController>();
  let pushOnly = false;
  let syncs = 0;
  let lastTrigger: string | null = null;
  let lastOutcome: SettingsSyncStats['lastOutcome'] = null;
  let lastAt: number | null = null;
  let lastError: string | null = null;
  let remoteItems: number | null = null;
  let adoptedCount: number | null = null;
  let deferredCount: number | null = null;
  let pushedCount: number | null = null;
  let uploadedFlag: boolean | null = null;
  let lastApplied: SettingsSyncApplied | null = null;
  let lastFailureAt = Number.NEGATIVE_INFINITY;
  let lastReportAt = Number.NEGATIVE_INFINITY;

  function report(e: unknown): void {
    try {
      deps.error(e);
    } catch {
      // Reporting must never be the thing that throws
    }
  }

  /** One report per window: a down server says so once a minute, not once per edit. */
  function reportGated(e: unknown): void {
    const at = deps.now();
    if (at - lastReportAt < SETTINGS_SYNC_RETRY_MS) return;
    lastReportAt = at;
    report(e);
  }

  /** Re-read, change, write: the state on disk is the truth between awaits. */
  function updateState(mutate: (state: SyncState) => void): SyncState {
    const state = deps.readState();
    mutate(state);
    deps.writeState(state);
    return state;
  }

  function silently(fn: () => void): void {
    const was = applying;
    applying = true;
    try {
      fn();
    } finally {
      applying = was;
    }
  }

  function readValue(key: string): unknown {
    return deps.read ? deps.read(key) : deps.values()[key];
  }

  function writeDocument(key: string, value: string, confirmationOnly = false): void {
    writeDocumentPreference({
      get: name => (deps.read || name === key) ? readValue(name) : undefined,
      set: (name, text) => deps.write(name, text, confirmationOnly || name !== key),
    }, key, value);
  }

  // Compare the saved content, not the local clock annotations. A later
  // edit during a PUT must never be confirmed by the old response.
  function markDocuments(items: SharedItem[], preparing?: { tokens: Map<string, string>; undo: Map<string, string> }): void {
    if (!items.length) return;
    const snapshot = deps.read ? null : deps.values();
    for (const { key, ts, value } of items) {
      const token = preparing?.tokens.get(key);
      if (preparing && !token) continue;
      const raw = snapshot ? snapshot[key] : readDocumentPreference({ get: readValue }, key);
      if (typeof raw !== 'string') continue;
      const marked = markDocument(raw, key, ts, value, token);
      if (marked === undefined) continue;
      preparing?.undo.set(key, raw);
      silently(() => writeDocument(key, marked, true));
      if (deps.read && readDocumentPreference({ get: readValue }, key) !== marked) throw Error('Could not save the document sync state.');
    }
  }

  // A PUT can land without a reply. Record the revisions before sending,
  // but roll back preparation if a local write prevents the request itself.
  function prepareUpload(plan: MergePlan): void {
    if (!plan.attempts.length) return;
    const undo = new Map<string, string>();
    try {
      const tokens = new Map(plan.attempts.map(a => [a.key, a.token]));
      markDocuments(plan.confirmations.uploaded, { tokens, undo });
      // Ordinary evidence fits in one pref, written last.
      if (plan.attempts.some(a => !isDocumentSetting(a.key))) updateState(s => rememberAttempts(s, plan.attempts));
    } catch (error) {
      for (const [key, raw] of undo) {
        try { silently(() => writeDocument(key, raw, true)); } catch (rollback) { report(rollback); }
      }
      throw error;
    }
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

  function arm(ms: number, trigger: string): void {
    disarm();
    // A stopped transport is a zombie after an update or a disable: Zotero
    // keeps its scope's timers alive, so one armed now would retry forever
    if (stopped) return;
    try {
      timer = deps.setTimeout(() => {
        timer = null;
        pendingChange = false;
        flight.poke(trigger);
      }, ms);
    } catch (e) {
      report(e);
    }
  }

  /** A setting changed on this machine: stamp it now, switch on or off, and sync after the quiet period when on. */
  function changed(key: string): void {
    if (applying) return;
    const now = deps.now();
    const section = sectionOf(key);
    const superseded = isSwitchId(section, providerIds) && changesCheck(section, key);
    if (superseded) {
      edits.set(section, (edits.get(section) ?? 0) + 1);
      checks.get(section)?.abort();
    }
    try {
      updateState((state) => {
        if (superseded) clearPending(state, section);
        // Later than the stamp it replaces, whatever this clock says (#205):
        // an adopted item keeps the other computer's stamp, which may be
        // ahead of this clock, and a change made here must still outrank it
        // (the rule of document-voices.ts and SYNC-FORMAT.md 6.6)
        const keys = SERVER_PAIRS.find(([url, headers]) => key === url || key === headers) ?? [key];
        stampEdit(state, keys, now, section === 'compatible' ? compatibleKeys : keys);
        // Only a verified Enable resolves an unreadable Disable time (#453).
        if (key === `${section}.enabled` && isSwitchId(section, providerIds)
          && state.undatedDisables?.includes(section)
          && readValue(key) === true) {
          resolveSwitchTime(state, section);
        }
      });
    } catch (e) {
      reportGated(e);
    }
    if (!deps.enabled()) return;
    pendingChange = true;
    arm(Math.max(SETTINGS_SYNC_DEBOUNCE_MS, lastFailureAt + SETTINGS_SYNC_RETRY_MS - now), 'change');
  }

  // A rejected address or a failed credential clear must stop the
  // transaction before any other server's credentials can be installed.
  function writeChecked(key: string, value: SettingValue): void {
    deps.write(key, value);
    if (readValue(key) !== value) throw Error('Could not verify the written setting ' + key);
  }

  // Observers run inside each write. Neither the forward path nor rollback may
  // expose one server's headers with the other's address, even transiently.
  function writeServer(address: SharedItem, headers: SharedItem, before: FlatSettings): void {
    const url = address.key, extra = headers.key;
    if (before[url] === address.value) {
      writeChecked(extra, headers.value);
      return;
    }
    if (before[extra]) writeChecked(extra, '');
    let moved = false;
    try {
      writeChecked(url, address.value);
      moved = true;
      if (headers.value) writeChecked(extra, headers.value);
    } catch (error) {
      if (moved) writeChecked(url, before[url]);
      if (before[extra]) writeChecked(extra, before[extra]);
      throw error;
    }
  }

  function invalidateRun(): void {
    generation++;
    for (const check of checks.values()) check.abort();
  }

  async function safeCheck(id: SwitchId, isCurrent: () => boolean): Promise<{ ok: boolean; message: string }> {
    try {
      const controller = deps.newAbortController?.();
      if (controller) checks.set(id, controller);
      return await deps.checkProvider(id, { isCurrent, signal: controller?.signal });
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    } finally {
      checks.delete(id);
    }
  }

  /** Never throws: outcome and error land in the stats and the gated report. */
  async function sync(trigger: string, force: boolean): Promise<void> {
    // The trailing run the single-flight queued behind the shutdown's push
    if (stopped) return;
    syncs++;
    lastTrigger = trigger;
    lastAt = deps.now();
    if (!deps.enabled()) {
      lastOutcome = 'skipped';
      return;
    }
    if (!force && deps.now() - lastFailureAt < SETTINGS_SYNC_RETRY_MS) {
      lastOutcome = 'skipped';
      return;
    }
    const started = generation;
    const current = () => started === generation && !stopped && deps.enabled();
    const expired = () => {
      if (current()) return false;
      lastOutcome = 'skipped';
      return true;
    };
    let batch: SettingsSyncApplied | null = null;
    try {
      const client = deps.client(current);
      let remoteText: string | null = null;
      try {
        remoteText = await client.download(SHARED_SETTINGS_FILENAME, SHARED_SETTINGS_FORMAT);
      } catch (e) {
        // No file yet is the ordinary first run, not a failure
        if (!(e instanceof WebDAVError) || e.kind !== 'not-found') throw e;
      }
      if (expired()) return;
      let remote: SharedItem[] = [];
      const early: SharedItem[] = [];
      if (remoteText !== null) {
        try {
          remote = parseSharedSettings(remoteText, early);
        } catch (e) {
          // A newer build's file is left strictly alone; a broken one is
          // treated as absent, and the upload below heals it
          if (e instanceof SharedSettingsError && e.kind === 'newer') throw e;
          reportGated(e);
          remoteText = null;
        }
      }
      const remoteByKey = new Map(remote.map((item) => [item.key, item]));

      const account = remoteByKey.get(COMPATIBLE_ACCOUNT);
      const incoming = account && accountValues(account);
      if (account && incoming) {
        remoteByKey.set('compatible.enabled', { ...account, key: 'compatible.enabled', value: incoming['compatible.enabled'] });
      } else remoteByKey.delete('compatible.enabled');

      // Older builds could leave a hold behind a newer restored Disable (#559).
      function retryHeld(state: SyncState, id: SwitchId): boolean {
        const key = id + '.enabled';
        const choice = remoteByKey.get(key);
        return !!state.held[id] && !state.undatedDisables?.includes(id)
          && choice?.value === true && choice.ts >= (state.stamps[key] ?? 0);
      }

      // The first sync with the switch on: what differs from its default
      // counts as set now, what is still at its default takes the file's
      const values = deps.values();
      let state = deps.readState();
      if (!state.seeded) {
        const now = deps.now();
        state = updateState((s) => {
          s.stamps = seedStamps(values, s.stamps, now);
          s.seeded = true;
        });
      }

      const plan = mergeSharedSettings({
        values, stamps: state.stamps, machine: deps.machine(), held: state.held,
        undatedDisables: state.undatedDisables, observed: state.observed,
      }, remote, early);

      markDocuments(plan.confirmations.downloaded);

      // A section the address rule keeps here takes nothing from the file,
      // so a hold on it (a sync from before issue #184 checked one) is moot
      const kept = [...heldSections(values)].filter((section): section is SwitchId => section in state.held);
      if (kept.length) {
        state = updateState((s) => {
          for (const section of kept) delete s.held[section];
        });
      }

      // Apply unrelated groups now; defer only groups affecting a current session.
      const applied: string[] = [];
      const from = new Set<string>();
      let deferred = 0;
      const stamps: Record<string, number> = { ...plan.restamp };
      let reserved: SwitchId[] = [];
      const blocked = new Set<string>();
      if (!pushOnly) {
        const reading = plan.adopt.length > 0 && deps.readingTabs().length > 0;
        const groups = new Map<string, SharedItem[]>();
        for (const item of plan.adopt) {
          const group = item.key === 'readAloud.favoritesOnly' || item.key === 'readAloud.favoriteVoices'
            ? 'favorites' : editsPlayerList(item.key) ? sectionOf(item.key) : item.key;
          const items = groups.get(group) ?? [];
          items.push(item); groups.set(group, items);
        }
        for (const items of groups.values()) {
          const proposal = Object.fromEntries(items.map(item => [item.key, item.value]));
          const affected = deps.affectedTabs ? deps.affectedTabs(proposal).length > 0
            : reading && items.some(item => editsPlayerList(item.key));
          if (affected) for (const item of items) blocked.add(item.key);
        }
        // Persist the obligation before changing a live configuration. If this
        // write fails, nothing has been enabled. If the stamps fail later,
        // another run can still check the exact settings left on this machine.
        reserved = providerIds.filter((id): id is SwitchId => {
          const items = groups.get(id);
          if (!items || blocked.has(items[0].key) || state.pendingChecks?.some(pending => pending === id)) return false;
          const key = id + '.enabled';
          return (items.find(i => i.key === key)?.value ?? values[key]) === true;
        });
        if (reserved.length) state = updateState(s => { s.pendingChecks = [...(s.pendingChecks ?? []), ...reserved]; });
        const accountItems = groups.get('compatible');
        if (accountItems && !blocked.has('compatible.enabled')) {
          const incomingValues = Object.fromEntries(accountItems.map(i => [i.key, i.value]));
          try {
            silently(() => writeCompatible(compatibleSetup(incomingValues), compatibleSetup(values), writeChecked));
          } catch (error) {
            // The account transaction rolled back before any other adoption.
            if (reserved.length) updateState(s => reserved.forEach(id => clearPending(s, id)));
            throw error;
          }
        }
        const written = new Set(compatibleKeys);
        const failed = new Set<string>();
        for (const [url, headers] of SERVER_PAIRS) {
          const section = sectionOf(url);
          const items = groups.get(section);
          const address = items?.find(item => item.key === url);
          const extra = items?.find(item => item.key === headers);
          if (!address || !extra || blocked.has(url)) continue;
          try {
            silently(() => writeServer(address, extra, values));
            written.add(url);
            written.add(headers);
          } catch (error) {
            failed.add(section);
            reportGated(error);
          }
        }
        for (const item of plan.adopt) {
          if (blocked.has(item.key)) { deferred++; continue; }
          if (failed.has(sectionOf(item.key))) continue;
          try {
            if (!written.has(item.key)) {
              if (isDocumentSetting(item.key)) {
                const value = localDocumentValue(String(item.value), item.ts, { shared: true, order: item.ts });
                silently(() => writeDocument(item.key, value));
              } else silently(() => deps.write(item.key, item.value));
            }
          } catch (e) {
            // A value the pref refuses: left out, unstamped, said once
            reportGated(e);
            continue;
          }
          applied.push(item.key);
          if (item.by) from.add(item.by);
          if (!isDocumentSetting(item.key)) stamps[item.key] = item.ts;
        }
      }
      if (Object.keys(stamps).length || reserved.length) {
        try {
          state = updateState((s) => {
            for (const [key, ts] of Object.entries(stamps)) {
              stampSetting(s, key, ts, true);
              const section = sectionOf(key);
              if (isSwitchId(section, providerIds) && key === section + '.enabled') {
                if (readValue(key) === true || applied.includes(key)) resolveSwitchTime(s, section);
                // A shared Disable can match a local hold without a pref write.
                const choice = remoteByKey.get(key)?.value;
                if (choice === false || choice === 'false') delete s.held[section];
              }
            }
            // Persist the obligation before awaiting a check. Disable, a restart
            // or an active reading may postpone it past this transport's lifetime.
            const pending = new Set(s.pendingChecks);
            for (const id of reserved) pending.delete(id);
            for (const section of applied.map(sectionOf)) {
              if (!isSwitchId(section, providerIds)) continue;
              const key = section + '.enabled';
              if (readValue(key) === true || retryHeld(s, section)) pending.add(section);
              else pending.delete(section);
            }
            if (pending.size) s.pendingChecks = [...pending];
            else delete s.pendingChecks;
          });
        } catch (error) {
          // Pending checks survived the failed stamp write. Also undo any
          // new Enable so a persistent storage failure cannot leave it on.
          for (const id of providerIds) {
            const key = id + '.enabled';
            if (values[key] !== false || !applied.includes(key)) continue;
            try { silently(() => writeChecked(key, false)); } catch (rollback) { report(rollback); }
          }
          throw error;
        }
      }

      // The providers a batch touched are checked as Enable checks them (#21):
      // one that fails here goes off here, and only here
      const held: Record<string, string> = {};
      const flipped: string[] = [];
      if (!pushOnly && state.pendingChecks?.length) {
        const toCheck: SwitchId[] = [];
        for (const section of state.pendingChecks) {
          if (!isSwitchId(section, providerIds)) continue;
          const enabledKey = `${section}.enabled`;
          if (blocked.has(enabledKey)) continue;
          let on = readValue(enabledKey) === true;
          const retry = !on && retryHeld(state, section);
          if ((on || retry) && (deps.affectedTabs ? deps.affectedTabs({ [enabledKey]: !on }).length : deps.readingTabs().length)) {
            deferred++; continue;
          }
          if (retry) {
            // Held here since a failed check, and its section just changed: try it again
            try {
              silently(() => writeChecked(enabledKey, true));
              on = true;
              flipped.push(enabledKey);
            } catch (e) {
              reportGated(e);
              continue;
            }
          }
          if (on) toCheck.push(section);
          else updateState(s => clearPending(s, section));
        }
        const outcomes = await Promise.all(toCheck.map(async (id) => {
          const revision = edits.get(id);
          const outcome = await safeCheck(id, () => current() && revision === edits.get(id));
          return { id, revision, outcome };
        }));
        if (expired()) return;
        for (const { id, revision, outcome } of outcomes) {
          if (revision !== edits.get(id)) continue;
          const enabledKey = `${id}.enabled`;
          if (outcome.ok) {
            state = updateState((s) => {
              clearPending(s, id);
              delete s.held[id];
            });
            continue;
          }
          if (deps.affectedTabs?.({ [enabledKey]: false }).length) {
            deferred++; continue;
          }
          try {
            silently(() => writeChecked(enabledKey, false));
            flipped.push(enabledKey);
          } catch (e) {
            reportGated(e);
            continue;
          }
          const now = deps.now();
          state = updateState((s) => {
            clearPending(s, id);
            // The downloaded switch may be older than the Enable that won.
            // Retain its actual time, including no time for an unstamped switch.
            s.held[id] = { ts: now, reason: outcome.message, enabledAt: s.stamps[enabledKey] };
          });
          held[id] = outcome.message;
        }
      }

      // Local writes and stamps survive a failed PUT. The retry cannot
      // rediscover their source or time because it sees matching stamps (#454).
      remoteItems = remote.length;
      adoptedCount = applied.length;
      deferredCount = deferred;
      pushedCount = plan.pushed.length;
      uploadedFlag = false;
      if (applied.length || flipped.length) {
        batch = { at: deps.now(), applied: [...applied, ...flipped], from: [...from], held, deferred };
        lastApplied = batch;
      }
      if (remoteText === null ? plan.items.length > 0 : plan.changed) {
        if (expired()) return;
        const text = serializeSharedSettings(plan.items);
        // An oversized merge cannot have reached the server. Record no PUT attempt.
        checkWebDAVUploadSize(text);
        prepareUpload(plan);
        await client.upload(SHARED_SETTINGS_FILENAME, text);
        if (expired()) return;
        uploadedFlag = true;
        if (plan.pushed.some(key => !isDocumentSetting(key))) updateState(s => rememberPublished(s, plan));
      }

      markDocuments(plan.confirmations.uploaded);

      lastOutcome = deferred > 0 ? 'deferred' : 'ok';
      lastError = null;
      lastFailureAt = Number.NEGATIVE_INFINITY;
      deps.debug(
        `settings sync (${trigger}): ${remote.length} remote, ${applied.length} applied, ${deferred} deferred, ${plan.pushed.length} pushed, ${plan.skipped.length} skipped${uploadedFlag ? ', uploaded' : ''}${Object.keys(held).length ? `, held ${Object.keys(held).join(' ')}` : ''}`,
      );
    } catch (e) {
      if (expired()) return;
      lastOutcome = 'error';
      lastError = String(e);
      lastFailureAt = deps.now();
      reportGated(e);
      // A blank URL or oversized merge needs a change before retrying.
      if (!(e instanceof WebDAVError && (e.kind === 'config' || e.kind === 'upload-too-large'))) arm(SETTINGS_SYNC_RETRY_MS, 'retry');
    }
    try {
      deps.onSynced?.(batch);
    } catch (e) {
      reportGated(e);
    }
  }

  const flight = createSingleFlight(sync);

  return {
    start: () => {
      // Compact older document histories before the first observed edit,
      // including when sync is off. A failed read can retry at the next sync.
      try { deps.readState(); } catch (error) { reportGated(error); }
      for (const { key, observer } of deps.keys) {
        try {
          tokens.push(deps.registerObserver(observer, () => changed(key)));
        } catch (e) {
          report(e);
        }
      }
    },
    poke: flight.poke,
    flush: (trigger, options) => {
      disarm();
      pendingChange = false;
      if (options?.pushOnly) {
        // The backup flush runs alongside us. Retire the earlier download
        // or check now and keep any trailing run push-only too (#570).
        pushOnly = true;
        invalidateRun();
      }
      return flight.flush(trigger);
    },
    disabled: () => {
      invalidateRun();
      disarm();
      pendingChange = false;
      lastFailureAt = Number.NEGATIVE_INFINITY;
    },
    stop: () => {
      stopped = true;
      invalidateRun();
      disarm();
      pendingChange = false;
      for (const token of tokens) {
        try {
          deps.unregisterObserver(token);
        } catch {
          // Already gone at shutdown
        }
      }
      tokens.length = 0;
    },
    stats: () => {
      let held: Record<string, string> = {};
      try {
        held = Object.fromEntries(Object.entries(deps.readState().held).map(([id, entry]) => [id, entry?.reason ?? '']));
      } catch {
        // A state that cannot be read shows as nothing held
      }
      return {
        watching: tokens.length,
        pendingChange,
        syncs,
        lastTrigger,
        lastOutcome,
        lastAt,
        lastError,
        remoteItems,
        adopted: adoptedCount,
        deferred: deferredCount,
        pushed: pushedCount,
        uploaded: uploadedFlag,
        lastApplied,
        held,
        running: flight.running(),
      };
    },
  };
}
