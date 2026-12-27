import { compatibleKeys, compatibleSetup, validSetup } from './compatible-settings';
import { compareDocumentReplacements, GLOBAL_REPLACEMENTS_KEY, isDocumentReplacementsKey } from './document-replacements';
import { compareDocumentVoices, isDocumentVoiceKey, parseDocumentVoice } from './document-voices';
import { isSerializedReplacements, parseDocumentReplacements, serializeDocumentReplacements } from './replacements';
import { DEFAULTS, fishModelOfFreeOnly, PREF_PREFIX, SWITCH_IDS, type PrefsBackend, type SwitchId } from './settings';
import { coerceSetting, FISH_FREE_ONLY_KEY, flattenSettings, nextSettingTime, validSettingTime, type FlatSettings, type SettingValue } from './settings-values';
import { parseShortcut, sameShortcut, type Shortcut } from './shortcuts';

/**
 * Two-way settings sync over the user's WebDAV folder (#68): the pure half.
 *
 * Settings do not merge as a whole — which is why the backup keeps one
 * snapshot file per machine (#41) — but one setting at a time they do, by
 * recency, exactly as the reading positions do per attachment (#40). So the
 * sync has one shared file, `zotero-tts-shared-settings.json`, holding the
 * latest value of each setting with when it was set and by which machine,
 * and every machine keeps, per setting, when it last changed it (the
 * stamps). A sync is read-merge-write: an item newer than this machine's
 * stamp is adopted, a stamp newer than the file's item is pushed, equal
 * stamps do nothing — values equal or not, which is what lets a provider a
 * check switched off here stay off here without switching it off anywhere
 * else (settings-sync-transport.ts).
 *
 * What never travels: the WebDAV connection and its switches (the sync
 * rides on them), the System voices switch (a platform's), and every key
 * of a provider section whose address is local — `localhost`, a private
 * or link-local range, a `.local`/`.lan` name, a bare hostname — decided
 * by the address on this machine and, for a hand-edited file, by the
 * file's own address item. Such a section is neither written into the
 * file nor applied from it, so a Kokoro on this computer's Docker and a
 * Chatterbox on that one's stay where they are (the owner's rule,
 * 2026-09-10: a LAN address is a local one, no exceptions).
 *
 * The stamps live in an undeclared pref, `webdav.syncState`, deliberately
 * outside DEFAULTS like `webdav.machineId`: the backup set is exactly
 * DEFAULTS, and stamps carried by a restore would make one machine claim
 * another's changes as its own.
 */

export const SHARED_SETTINGS_FILENAME = 'zotero-tts-shared-settings.json';
export const SHARED_SETTINGS_FORMAT = 'zotero-tts-shared-settings';
export const SHARED_SETTINGS_VERSION = 1;
export const SYNC_STATE_PREF = PREF_PREFIX + 'webdav.syncState';
/** The switch's pref as Zotero.Prefs.registerObserver wants it: relative to `extensions.zotero.`. */
export const SYNC_SETTINGS_OBSERVER = 'zotero-tts.webdav.syncSettings';

/** One setting's latest value in the shared file: when it was set (ms since the epoch) and by which machine. */
export interface SharedItem {
  key: string;
  value: SettingValue;
  ts: number;
  by: string;
}

export type SharedSettingsErrorKind =
  /** Not this format at all, or unreadable — overwriting it heals it. */
  | 'malformed'
  /** Written by a newer plugin — this build must not touch it. */
  | 'newer';

export class SharedSettingsError extends Error {
  constructor(
    public readonly kind: SharedSettingsErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'SharedSettingsError';
  }
}

/** Every setting this version knows, with its default — the kind of value each holds. */
export const KNOWN_DEFAULTS: FlatSettings = flattenSettings(DEFAULTS);

/** The connection the sync rides on, its switches, and the one switch that is a platform's. */
export function neverSynced(key: string): boolean {
  return key.startsWith('webdav.') || key === 'system.enabled';
}

/** The keys that may travel at all; which of them do on a given sync also depends on the addresses (heldSections). */
export const SYNCABLE_KEYS: readonly string[] = Object.keys(KNOWN_DEFAULTS).filter((key) => !neverSynced(key));

/**
 * The provider sections whose address decides whether they travel, and the
 * key that holds it: every section that names a server of the user's own.
 * Fish Speech is one (issue #184: left out when it got its section, its
 * Address, headers and switch overwrote the other computers' own).
 */
export const ADDRESSED_SECTIONS: Readonly<Record<string, string>> = { compatible: 'compatible.baseURL', local: 'local.baseURL', fishspeech: 'fishspeech.baseURL' };

/** `openai` for `openai.apiKey`; the key itself when it has no dot (`prefetch`). */
export function sectionOf(key: string): string {
  const dot = key.indexOf('.');
  return dot < 0 ? key : key.slice(0, dot);
}

const isSwitchId = (section: string): section is SwitchId => (SWITCH_IDS as readonly string[]).includes(section);

/**
 * Whether a setting edits what the Read Aloud player lists (ui/reading-guard.ts):
 * a provider's switch, address, key or voices, Zotero's two tier switches
 * (issue #111), and the favorites pair. These wait while a tab reads;
 * everything else applies at once.
 */
export function editsPlayerList(key: string): boolean {
  return isSwitchId(sectionOf(key)) || key === 'readAloud.favoritesOnly' || key === 'readAloud.favoriteVoices';
}

// ---- The local-address rule ------------------------------------------------

const v4 = (host: string): number[] | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
};

function isLocalV4(parts: number[]): boolean {
  const [a, b] = parts;
  return (
    a === 0 || // 0.0.0.0/8: "this host"
    a === 127 || // loopback
    a === 10 || // RFC 1918
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) || // link-local
    (a === 100 && b >= 64 && b <= 127) // RFC 6598 shared space: Tailscale and other overlays
  );
}

function isLocalV6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === '::1' || h === '::') return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (mapped) {
    const parts = v4(mapped[1]);
    return parts ? isLocalV4(parts) : true;
  }
  // URL.hostname normally serializes mapped IPv4 as two hexadecimal words.
  const words = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(h);
  if (words) {
    const high = parseInt(words[1], 16), low = parseInt(words[2], 16);
    return isLocalV4([high >> 8, high & 255, low >> 8, low & 255]);
  }
  const first = h.split(':')[0];
  if (first.length === 4 && /^f[cd]/.test(first)) return true; // fc00::/7, unique local
  return /^fe[89ab]/.test(first) && first.length === 4; // fe80::/10, link-local
}

/**
 * Whether an address names this computer or its own network — and so a
 * server that other computers cannot be assumed to reach. `localhost` and
 * `*.localhost`; 127/8, 0/8, 10/8, 172.16/12, 192.168/16, 169.254/16 and
 * 100.64/10; `::1`, `fc00::/7`, `fe80::/10`; names ending in `.local`,
 * `.lan`, `.home`, `.internal` or `.localdomain`; a hostname without a dot;
 * and anything that does not parse as a URL at all.
 */
export function isLocalAddress(raw: string): boolean {
  let host: string;
  try {
    host = new URL(raw.trim()).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return true;
  }
  if (!host) return true;
  if (host.startsWith('[') && host.endsWith(']')) return isLocalV6(host.slice(1, -1));
  if (host.includes(':')) return isLocalV6(host);
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const parts = v4(host);
  if (parts) return isLocalV4(parts);
  if (!host.includes('.')) return true;
  return /\.(local|lan|home|internal|localdomain)$/.test(host);
}

/**
 * The provider sections a set of values puts at a local address; a set
 * without the address key (the file's) holds none for it, and neither does
 * an empty address — a section not configured yet has no server to be
 * local, and holding it would keep a fresh machine from ever receiving one
 * (issue #113: OpenAI Compatible starts with no address).
 */
export function heldSections(values: Partial<FlatSettings>): Set<string> {
  const held = new Set<string>();
  for (const [section, addressKey] of Object.entries(ADDRESSED_SECTIONS)) {
    const address = values[addressKey];
    if (typeof address === 'string' && address.trim() !== '' && isLocalAddress(address)) held.add(section);
  }
  return held;
}

// ---- The shared file --------------------------------------------------------

const byKey = (a: SharedItem, b: SharedItem) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

const canonical = (items: readonly SharedItem[]): SharedItem[] =>
  [...items].sort(byKey).map((item) => ({ key: item.key, value: item.value, ts: item.ts, by: item.by }));

/** The canonical file text for these items; equal content is equal text, so an unchanged file is never re-uploaded. */
export function serializeSharedSettings(items: readonly SharedItem[]): string {
  return JSON.stringify({ format: SHARED_SETTINGS_FORMAT, version: SHARED_SETTINGS_VERSION, items: canonical(items) });
}

const isSettingValue = (value: unknown): value is SettingValue => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

function asItem(raw: unknown): SharedItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const { key, value, ts, by } = raw as Record<string, unknown>;
  if (typeof key !== 'string' || !key || !isSettingValue(value) || !validSettingTime(ts)) return null;
  return { key, value, ts, by: typeof by === 'string' ? by : '' };
}

/**
 * The items of a shared file. Malformed items are dropped. Throws a
 * SharedSettingsError: `malformed` for anything unreadable — the caller
 * treats the file as absent and heals it — and `newer` for a valid file of
 * a later version, which the caller must leave alone.
 */
export function parseSharedSettings(text: string): SharedItem[] {
  let parsed: { format?: unknown; version?: unknown; items?: unknown };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new SharedSettingsError('malformed', 'The shared settings file on the server is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.format !== SHARED_SETTINGS_FORMAT) {
    throw new SharedSettingsError('malformed', 'The file on the server is not an OpenReader shared settings file.');
  }
  if (typeof parsed.version !== 'number' || !Array.isArray(parsed.items)) {
    throw new SharedSettingsError('malformed', 'The shared settings file on the server has no readable items.');
  }
  if (parsed.version > SHARED_SETTINGS_VERSION) {
    throw new SharedSettingsError(
      'newer',
      `The shared settings file on the server is version ${parsed.version}; this build reads up to ${SHARED_SETTINGS_VERSION}. Update OpenReader on this computer.`,
    );
  }
  return convertFishFreeOnlyItems(parsed.items.map(asItem).filter((item): item is SharedItem => item !== null));
}

/**
 * An older computer's Fish Audio switch (issue #182), read as the model it
 * stood for: the later of that and a `fish.model` item wins. The switch's
 * own item stays in the file for the older computers.
 */
export function convertFishFreeOnlyItems(items: readonly SharedItem[]): SharedItem[] {
  const legacy = items.find((item) => item.key === FISH_FREE_ONLY_KEY);
  const freeOnly = legacy ? coerceSetting(legacy.value, true) : undefined;
  if (!legacy || typeof freeOnly !== 'boolean') return [...items];
  const current = items.find((item) => item.key === 'fish.model');
  if (current && current.ts >= legacy.ts) return [...items];
  const derived: SharedItem = { key: 'fish.model', value: fishModelOfFreeOnly(freeOnly), ts: legacy.ts, by: legacy.by };
  return [...items.filter((item) => item.key !== 'fish.model'), derived];
}

// ---- This machine's record ----------------------------------------------------

export interface HeldProvider {
  /** When the check failed here. */
  ts: number;
  /** The check's message, for the pane's status line. */
  reason: string;
}

export interface SyncState {
  /** Machine-local only. An invalid clock cannot undo a Disable or send it to peers (#453). */
  undatedDisables?: SwitchId[];
  /** Adopted Providers still awaiting a verdict for the configuration in stamps. */
  pendingChecks?: SwitchId[];
  /** Per setting, when this machine last changed it; absent means never since the stamps began, and the file's value is taken. */
  stamps: Record<string, number>;
  /** Providers, and Zotero's tier switches (#111), the sync switched off on this machine because their check failed here (#21); retried on the next adoption in their section. */
  held: Partial<Record<SwitchId, HeldProvider>>;
  /** Whether the stamps were seeded at the first sync with the switch on. */
  seeded: boolean;
}

const emptyState = (): SyncState => ({ stamps: {}, held: {}, seeded: false });

// Both persisted state and a direct merge may contain invalid clocks.
// A missing time is ordinary on a fresh installation. An unreadable time
// for a local Disable cannot authorize a remote Enable, or vice versa.
function localHistory(raw: unknown, previous: unknown, value: (key: string) => unknown): Pick<SyncState, 'stamps' | 'undatedDisables'> {
  const stamps: Record<string, number> = {};
  const uncertain = new Set<SwitchId>();
  if (Array.isArray(previous)) {
    for (const id of SWITCH_IDS) if (previous.includes(id) && !neverSynced(id + '.enabled')) uncertain.add(id);
  }
  if (raw && typeof raw === 'object') {
    for (const [key, ts] of Object.entries(raw)) {
      if (validSettingTime(ts, 'local')) stamps[key] = ts;
      // The entire Compatible account shares one time (#306).
      else if (compatibleKeys.includes(key)) uncertain.add('compatible');
      else {
        const id = sectionOf(key);
        if (isSwitchId(id) && key === id + '.enabled' && !neverSynced(key)) uncertain.add(id);
      }
    }
  }
  const off = [...uncertain].filter(id => {
    const key = id + '.enabled';
    return (value(key) ?? KNOWN_DEFAULTS[key]) === false;
  });
  return { stamps, undatedDisables: off.length ? off : undefined };
}

export function readSyncState(prefs: PrefsBackend): SyncState {
  const raw = prefs.get(SYNC_STATE_PREF);
  if (typeof raw !== 'string' || !raw) return emptyState();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyState();
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return emptyState();
  const { stamps, held, seeded, pendingChecks, undatedDisables } = data as Record<string, unknown>;
  const state: SyncState = {
    ...localHistory(stamps, undatedDisables, key => prefs.get(PREF_PREFIX + key)),
    held: {}, seeded: !!seeded,
  };
  if (Array.isArray(pendingChecks)) {
    const ids = SWITCH_IDS.filter(id => !neverSynced(id + '.enabled') && pendingChecks.includes(id));
    if (ids.length) state.pendingChecks = ids;
  }
  if (held && typeof held === 'object') {
    for (const [id, entry] of Object.entries(held as Record<string, unknown>)) {
      if (!isSwitchId(id) || !entry || typeof entry !== 'object') continue;
      const { ts, reason } = entry as Record<string, unknown>;
      if (validSettingTime(ts) && typeof reason === 'string') state.held[id] = { ts, reason };
    }
  }
  return state;
}

export function writeSyncState(prefs: PrefsBackend, state: SyncState): void {
  const { stamps, held, seeded, pendingChecks, undatedDisables } = state;
  prefs.set(SYNC_STATE_PREF, JSON.stringify({ stamps, held, seeded, pendingChecks, undatedDisables }));
}

/**
 * The stamps at the first sync with the switch on: every setting that
 * differs from its default and has no stamp yet counts as set now, so the
 * computer that was configured seeds the file whichever computer turns the
 * switch on first, and a fresh install — everything at its default, no
 * stamps — joins and receives. A setting set differently on two configured
 * computers goes to the one that turned the switch on later.
 */
export function seedStamps(values: FlatSettings, stamps: Record<string, number>, now: number): Record<string, number> {
  const out = { ...stamps };
  for (const key of SYNCABLE_KEYS) {
    if (out[key] === undefined && values[key] !== KNOWN_DEFAULTS[key]) out[key] = nextSettingTime(now);
  }
  return out;
}

// ---- The merge --------------------------------------------------------------

export interface MergeInput extends Pick<SyncState, 'undatedDisables'> {
  /** A failed check left the local switch off without changing the shared choice. */
  compatibleHeld?: boolean;
  /** This machine's settings, every key (flattenSettings(loadSettings(prefs))). */
  values: FlatSettings;
  /** When this machine last changed each; absent is never. */
  stamps: Record<string, number>;
  /** This machine's id, written as the item's `by`. */
  machine: string;
}

export interface MergePlan {
  /** Items to apply on this machine: newer than its stamp, with a value it does not have; each adopted key's stamp becomes the item's `ts`. */
  adopt: SharedItem[];
  /** Keys whose stamp moves to the file's `ts` without a write: newer there, same value here. */
  restamp: Record<string, number>;
  /** The file's next content, canonical. */
  items: SharedItem[];
  /** Whether `items` differs from what came down. */
  changed: boolean;
  /** Keys this machine wrote into the file. */
  pushed: string[];
  /** Keys the file offered that this machine does not take: a section held on either side, a value of the wrong kind. */
  skipped: string[];
}

// The name also lets old diagnostic clients mask the entire value (#203).
export const COMPATIBLE_ACCOUNT = 'compatible.accountWithApiKey';
const scoped = 'scopedVoices.';
const voiceSetting = (key: string) => key === 'readAloud.defaultVoice' || key === 'readAloud.favoriteVoices' || isDocumentVoiceKey(key);
const mentionsServer = (value: unknown) => typeof value === 'string' && /"(?:compatible|openai-official)::/.test(value);

export function compatibleStamp(stamps: Record<string, number>): number {
  return Math.max(0, ...compatibleKeys.map(key => stamps[key] ?? 0));
}

/** Keep the existing wire keys, but publish the two fields with one writer and time (#430). */
export const SERVER_PAIRS = [
  ['local.baseURL', 'local.headers'],
  ['fishspeech.baseURL', 'fishspeech.headers'],
] as const;

function mergeServerPair(
  [url, headers]: typeof SERVER_PAIRS[number], local: MergeInput, next: Map<string, SharedItem>,
  plan: Pick<MergePlan, 'adopt' | 'restamp' | 'pushed' | 'skipped'>,
): void {
  const address = next.get(url), extra = next.get(headers);
  const ts = Math.max(local.stamps[url] ?? 0, local.stamps[headers] ?? 0);
  const remoteTime = Math.max(address?.ts ?? 0, extra?.ts ?? 0);
  if (ts > remoteTime) {
    for (const key of [url, headers]) {
      next.set(key, { key, value: local.values[key], ts, by: local.machine });
      plan.pushed.push(key);
    }
    return;
  }
  if (ts === remoteTime) return;
  // An old file may have an orphaned header or combine two machines' settings.
  // Leave an ambiguous pair alone. An address alone has no gateway headers.
  const paired = address?.by && address.by === extra?.by && address.ts === extra.ts;
  if (!address || typeof address.value !== 'string' || (extra && (typeof extra.value !== 'string' || (extra.value && !paired)))) {
    if (address) plan.skipped.push(url);
    if (extra) plan.skipped.push(headers);
    return;
  }
  const value = extra?.value ?? '';
  if (address.value === local.values[url] && value === local.values[headers]) {
    plan.restamp[url] = plan.restamp[headers] = remoteTime;
  } else {
    plan.adopt.push({ ...address, ts: remoteTime }, { key: headers, value, ts: remoteTime, by: address.by });
  }
}

/** A single shared item prevents the per-field merge from joining different servers' credentials. */
export function accountValues(item: SharedItem): FlatSettings | null {
  if (typeof item.value !== 'string') return null;
  let fields;
  try { fields = JSON.parse(item.value); } catch { return null; }
  if (!fields || !compatibleKeys.every(key => typeof fields[key] === typeof KNOWN_DEFAULTS[key])) return null;
  const values = Object.fromEntries(compatibleKeys.map(key => [key, fields[key]]));
  return validSetup(compatibleSetup(values)) ? values : null;
}

function mergeAccount(local: MergeInput, next: Map<string, SharedItem>, plan: Omit<MergePlan, 'items' | 'changed'>): void {
  const theirs = next.get(COMPATIBLE_ACCOUNT);
  const incoming = theirs && accountValues(theirs);
  const mine = compatibleSetup(local.values);
  if (heldSections(local.values).has('compatible') || !validSetup(mine)) {
    if (theirs) plan.skipped.push(theirs.key);
    return;
  }
  const ts = compatibleStamp(local.stamps);
  if (theirs && (!incoming || heldSections(incoming).has('compatible'))) {
    plan.skipped.push(theirs.key);
    return;
  }
  // An account cannot be merged without its switch. Keep both copies
  // intact and remember the peer clock for the next explicit local edit.
  if (local.undatedDisables?.includes('compatible')) {
    if (theirs) {
      plan.skipped.push(theirs.key);
      if (theirs.ts > ts) plan.restamp['compatible.enabled'] = theirs.ts;
    }
    return;
  }
  if (theirs && incoming && theirs.ts > ts) {
    // Deliver the entire group to the guarded writer, even unchanged fields.
    if (compatibleKeys.some(key => incoming[key] !== local.values[key])) {
      for (const key of compatibleKeys) plan.adopt.push({ ...theirs, key, value: incoming[key] });
    } else {
      for (const key of compatibleKeys) plan.restamp[key] = theirs.ts;
    }
  } else if (ts && (!theirs || ts > theirs.ts)) {
    const fields = Object.fromEntries(compatibleKeys.map(key => [key, local.values[key]]));
    // A Model or key edit publishes the entire account, including its switch.
    // A local hold is not a request to disable the other computers (#445).
    if (local.compatibleHeld && (!theirs || (local.stamps['compatible.enabled'] ?? 0) <= theirs.ts)) {
      fields['compatible.enabled'] = incoming?.['compatible.enabled'] ?? true;
    }
    const value = JSON.stringify(fields);
    next.set(COMPATIBLE_ACCOUNT, { key: COMPATIBLE_ACCOUNT, value, ts, by: local.machine });
    plan.pushed.push(COMPATIBLE_ACCOUNT);
  }
}

/** Two offline edits can both pass the recorder but claim the same physical
 * key (#360). The newest claim wins. An equal time uses a stable action
 * order, independent of which device is merging. Publish the cleared
 * binding too, so the other computer won't keep dispatching the old one. */
function reconcileShortcuts(local: MergeInput, next: Map<string, SharedItem>, plan: Pick<MergePlan, 'adopt' | 'restamp' | 'pushed'>): void {
  const assignments: SharedItem[] = [];
  for (const action of Object.keys(DEFAULTS.shortcuts)) {
    const key = 'shortcuts.' + action;
    const item = next.get(key);
    if (item && typeof item.value === 'string') assignments.push(item);
    else assignments.push({ key, value: local.values[key], ts: local.stamps[key] ?? 0, by: local.machine });
  }
  assignments.sort((a, b) => b.ts - a.ts || byKey(a, b));
  const claimed: Shortcut[] = [];
  for (const { key, value, ts } of assignments) {
    const binding = typeof value === 'string' && parseShortcut(value);
    if (!binding) continue;
    if (!claimed.some(other => sameShortcut(binding, other))) {
      claimed.push(binding);
      continue;
    }
    const cleared = { key, value: '', ts: nextSettingTime(0, ts), by: local.machine };
    next.set(key, cleared);
    if (!plan.pushed.includes(key)) plan.pushed.push(key);
    const incoming = plan.adopt.findIndex(item => item.key === key);
    if (incoming >= 0) plan.adopt.splice(incoming, 1);
    if (local.values[key] === '') plan.restamp[key] = cleared.ts;
    else {
      delete plan.restamp[key];
      plan.adopt.push(cleared);
    }
  }
}

export function mergeSharedSettings(input: MergeInput, remote: readonly SharedItem[]): MergePlan {
  const local = { ...input, ...localHistory(input.stamps, input.undatedDisables, key => input.values[key]) };
  const remoteByKey = new Map<string, SharedItem>();
  const remoteValues: Partial<FlatSettings> = {};
  for (const item of remote) {
    if (!validSettingTime(item.ts)) continue;
    remoteByKey.set(item.key, item);
    remoteValues[item.key] = item.value;
  }
  const heldHere = heldSections(local.values);
  const heldThere = heldSections(remoteValues);
  // Everything the file holds passes through unless this machine has newer:
  // keys it does not sync, and a newer build's keys, stay as they are
  const next = new Map(remoteByKey);
  const adopt: SharedItem[] = [];
  const restamp: Record<string, number> = {};
  const pushed: string[] = [];
  const skipped: string[] = [];

  mergeAccount(local, next, { adopt, restamp, pushed, skipped });
  // Only choices involving these servers need a new namespace. Old clients
  // retain their own records and pass the unknown ones through unchanged.
  const wireKey = (key: string) => voiceSetting(key) &&
    (remoteByKey.has(scoped + key) || mentionsServer(local.values[key]) || mentionsServer(remoteByKey.get(key)?.value))
    ? scoped + key : key;
  // On the first scoped write a safe ordinary choice may already win (#444).
  // Once scoped, never consult a legacy client's later edit of the old key.
  const incomingItem = (key: string, wire: string) => {
    const incoming = remoteByKey.get(wire);
    if (incoming || key === wire) return incoming;
    const ordinary = remoteByKey.get(key);
    return mentionsServer(ordinary?.value) ? undefined : ordinary;
  };
  for (const key of SYNCABLE_KEYS) {
    if (compatibleKeys.includes(key)) {
      if (remoteByKey.has(key)) skipped.push(key);
      continue;
    }
    const section = sectionOf(key);
    const wire = wireKey(key);
    const theirs = incomingItem(key, wire);
    const mine = local.values[key];
    const myTs = local.stamps[key] ?? (wire !== key && mentionsServer(mine) ? 1 : 0);
    if (heldHere.has(section) || heldThere.has(section)) {
      if (theirs) skipped.push(key);
      continue;
    }
    if (key === section + '.enabled' && isSwitchId(section) && local.undatedDisables?.includes(section)) {
      if (theirs) {
        skipped.push(key);
        if (theirs.ts > myTs) restamp[key] = theirs.ts;
      }
      continue;
    }
    const pair = SERVER_PAIRS.find(([url, headers]) => key === url || key === headers);
    if (pair) {
      if (key === pair[0]) mergeServerPair(pair, local, next, { adopt, restamp, pushed, skipped });
      continue;
    }
    if (theirs) {
      const value = key === GLOBAL_REPLACEMENTS_KEY && !isSerializedReplacements(theirs.value)
        ? undefined : coerceSetting(theirs.value, KNOWN_DEFAULTS[key]);
      if (value === undefined) {
        skipped.push(key);
      } else if (theirs.ts > myTs) {
        if (value !== mine) adopt.push({ ...theirs, key, value });
        else restamp[key] = theirs.ts;
        continue;
      }
    }
    if (myTs > 0 && (!theirs || myTs > theirs.ts)) {
      next.set(wire, { key: wire, value: mine, ts: myTs, by: local.machine });
      pushed.push(key);
    }
  }

  reconcileShortcuts(local, next, { adopt, restamp, pushed });

  // Document records carry their own intent and timestamp; sync bookkeeping
  // must never turn a downloaded or inherited choice into a manual edit.
  // Document replacements (issue #237) are such records too: the newer list wins whole.
  const kinds = [
    { is: isDocumentVoiceKey, parse: parseDocumentVoice, compare: compareDocumentVoices, write: (r: unknown) => JSON.stringify(r) },
    { is: isDocumentReplacementsKey, parse: parseDocumentReplacements, compare: compareDocumentReplacements, write: serializeDocumentReplacements },
  ] as const;
  const remoteKeys = [...remoteByKey.keys()].map(key => key.startsWith(scoped) ? key.slice(scoped.length) : key);
  const documentKeys = new Set([...Object.keys(local.values), ...remoteKeys].filter(key => kinds.some(kind => kind.is(key))));
  for (const key of documentKeys) {
    const kind = kinds.find((k) => k.is(key))!;
    const compare = kind.compare as (a: unknown, b: unknown) => number;
    const write = kind.write as (record: unknown) => string;
    const mine = kind.parse(local.values[key], 'local');
    const wire = wireKey(key);
    const theirs = incomingItem(key, wire);
    const other = kind.parse(theirs?.value);
    if (mine && (!other || compare(mine, other) > 0)) {
      next.set(wire, { key: wire, value: write(mine), ts: mine.ts, by: local.machine });
      pushed.push(key);
    } else if (other && (!mine || compare(other, mine) > 0)) {
      adopt.push({ key, value: write(other), ts: other.ts, by: theirs!.by });
    }
  }

  const items = canonical([...next.values()]);
  const changed = serializeSharedSettings(items) !== serializeSharedSettings(remote);
  return { adopt, restamp, items, changed, pushed, skipped };
}
