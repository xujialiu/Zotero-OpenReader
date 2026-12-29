import { readDocumentPreference, writeDocumentPreference } from './document-preference';
import { miMoChoiceGuard } from './mimo-migration';
import { sha256Hex } from './document-id/sha256';
import { webDAVResourceURL } from './webdav';
import { compatibleKeys, compatibleSetup, validSetup } from './compatible-settings';
import { compareDocumentReplacements, GLOBAL_REPLACEMENTS_KEY, isDocumentReplacementsKey } from './document-replacements';
import { compareDocumentVoices, DEFAULT_VOICE_KEY, isDocumentVoiceKey, parseDocumentVoice, parseVoice } from './document-voices';
import { isSerializedReplacements, parseDocumentReplacements, serializeDocumentReplacements } from './replacements';
import { COMPATIBLE_MIGRATION, DEFAULTS, fishModelOfFreeOnly, PREF_PREFIX, SWITCH_IDS, type PrefsBackend, type SwitchId } from './settings';
import { coerceSetting, editTime, documentEvidence, localDocumentValue, FISH_FREE_ONLY_KEY, flattenSettings, nextSettingTime, orderedTime, validAttempt, validSettingTime, type FlatSettings, type SettingValue } from './settings-values';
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

/** Validate embedded records before backup or sync can mistake damage for a clear (#492, #613). */
export function importedSetting(key: string, raw: unknown): SettingValue | undefined {
  if (key === GLOBAL_REPLACEMENTS_KEY) return isSerializedReplacements(raw) ? raw : undefined;
  if (key === DEFAULT_VOICE_KEY || key === 'readAloud.favoriteVoices') {
    if (typeof raw !== 'string') return undefined;
    if (raw === '') return raw; // Both preferences default to the empty string.
    let value: unknown;
    try { value = JSON.parse(raw); } catch { return undefined; }
    if (key === DEFAULT_VOICE_KEY) return parseVoice(value) ? raw : undefined;
    return Array.isArray(value) && value.every(id => typeof id === 'string' && id !== '') ? raw : undefined;
  }
  return Object.hasOwn(KNOWN_DEFAULTS, key) ? coerceSetting(raw, KNOWN_DEFAULTS[key]) : undefined;
}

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

function asItem(raw: unknown, early?: SharedItem[]): SharedItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const { key, value, ts, by } = raw as Record<string, unknown>;
  if (typeof key !== 'string' || !key || !isSettingValue(value) || typeof ts !== 'number') return null;
  const item = { key, value, ts, by: typeof by === 'string' ? by : '' };
  if (validSettingTime(ts)) return item;
  // A peer can be one edit ahead of this clock's cutoff. Preserve its
  // item on unrelated uploads, without feeding it to any adoption/check.
  if (Number.isSafeInteger(ts) && ts > Date.now()) early?.push(item);
  return null;
}

/**
 * The items of a shared file. Malformed items are dropped. Throws a
 * SharedSettingsError: `malformed` for anything unreadable — the caller
 * treats the file as absent and heals it — and `newer` for a valid file of
 * a later version, which the caller must leave alone.
 */
export function parseSharedSettings(text: string, early?: SharedItem[]): SharedItem[] {
  let parsed: { format?: unknown; version?: unknown; items?: unknown };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new SharedSettingsError('malformed', 'The shared settings file on the server is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.format !== SHARED_SETTINGS_FORMAT) {
    throw new SharedSettingsError('malformed', 'The file on the server is not an OpenReader shared settings file.');
  }
  // A newer version need not have a v1 items array. Never try to repair it.
  if (typeof parsed.version === 'number' && parsed.version > SHARED_SETTINGS_VERSION) {
    throw new SharedSettingsError(
      'newer',
      `The shared settings file on the server is version ${parsed.version}; this build reads up to ${SHARED_SETTINGS_VERSION}. Update OpenReader on this computer.`,
    );
  }
  if (typeof parsed.version !== 'number' || !Array.isArray(parsed.items)) {
    throw new SharedSettingsError('malformed', 'The shared settings file on the server has no readable items.');
  }
  return convertFishFreeOnlyItems(parsed.items.map(raw => asItem(raw, early)).filter((item): item is SharedItem => item !== null));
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
  /** The Enable this local failure masks. Absent on older builds or without a switch stamp. */
  enabledAt?: number;
  /** The check's message, for the pane's status line. */
  reason: string;
}

export function isDocumentSetting(key: string): boolean {
  return isDocumentVoiceKey(key) || isDocumentReplacementsKey(key);
}

// Compare the actual document revision, independent of JSON field order
// or local metadata. Earlier versions stored only the accepted timestamp.
export function markDocument(raw: unknown, key: string, ts: number, sent?: SettingValue, attempt?: string): string | undefined {
  if (typeof raw !== 'string') return;
  const evidence = documentEvidence(raw, ts);
  if (evidence === true || (attempt && evidence === attempt)) return;
  if (isDocumentVoiceKey(key)) {
    const record = parseDocumentVoice(raw, 'local');
    if (record?.ts !== ts || (sent !== undefined && JSON.stringify(record) !== sent)) return;
  } else {
    const record = parseDocumentReplacements(raw, 'local');
    if (record?.ts !== ts || (sent !== undefined && serializeDocumentReplacements(record) !== sent)) return;
  }
  return localDocumentValue(raw, ts, { shared: !attempt, attempt });
}

type UndatedSwitch = SwitchId | 'openai-official';
type ObservedTimes = Record<string, { ts: number; shared: boolean; attempt?: string; order?: number }>;

export interface SyncState {
  /** Exact times seen in the file or future successors generated here. Local only. */
  observed?: ObservedTimes;
  /** A damaged switch clock protects a local Disable until the next
   * verified decision. Retain it even if Disable follows cleanup (#453). */
  undatedDisables?: UndatedSwitch[];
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
function localHistory(raw: unknown, previous: unknown, evidence: unknown, values?: FlatSettings): Pick<SyncState, 'stamps' | 'undatedDisables' | 'observed'> {
  const observed: ObservedTimes = {};
  const known = evidence && typeof evidence === 'object' ? evidence as Record<string, unknown> : {};
  const stamps: Record<string, number> = {};
  const uncertain = new Set<UndatedSwitch>();
  if (Array.isArray(previous)) {
    if (previous.includes('openai-official')) uncertain.add('openai-official');
    for (const id of SWITCH_IDS) if (previous.includes(id) && !neverSynced(id + '.enabled')) uncertain.add(id);
  }
  if (raw && typeof raw === 'object') {
    for (const [key, ts] of Object.entries(raw)) {
      // Older versions copied every document into the one ordinary state pref.
      if (isDocumentSetting(key)) continue;
      const mark = known[key] as ObservedTimes[string] | undefined;
      if (validSettingTime(ts, 'local', mark?.ts)) {
        stamps[key] = ts;
        if (mark?.ts === ts) observed[key] = {
          order: typeof mark.order === 'number' && mark.order <= ts ? mark.order : undefined,
          ts, shared: mark.shared === true, attempt: !mark.shared && validAttempt(mark.attempt) ? mark.attempt : undefined,
        };
        continue;
      }
      // The entire Compatible account shares one time (#306).
      if (key === 'openai-official.enabled') uncertain.add('openai-official');
      else if (compatibleKeys.includes(key)) uncertain.add('compatible');
      else {
        const id = sectionOf(key);
        if (isSwitchId(id) && key === id + '.enabled' && !neverSynced(key)) uncertain.add(id);
      }
    }
  }
  // Only the merge narrows this to switches that are currently off.
  const guarded = [...uncertain].filter(id => {
    const key = id + '.enabled';
    return !values || (values[key] ?? KNOWN_DEFAULTS[key]) === false;
  });
  return { stamps, undatedDisables: guarded.length ? guarded : undefined, observed: Object.keys(observed).length ? observed : undefined };
}

/** Record only verified edits and adoptions, never arbitrary persisted input. */
export function stampSetting(state: SyncState, key: string, ts: number, shared = false, order?: number): void {
  if (shared) {
    // Confirmation of our own PUT must not turn its wall time into peer order.
    if (state.stamps[key] === ts) order = state.observed?.[key]?.order;
    else order = ts;
  }
  state.stamps[key] = ts;
  if (shared || order || ts > Date.now()) (state.observed ??= {})[key] = { ts, shared, order };
  else if (state.observed) delete state.observed[key];
}

export function stampEdit(state: SyncState, keys: readonly string[], now: number, group = keys): void {
  const prior = Math.max(...group.map(k => state.stamps[k] ?? 0));
  const floor = Math.max(...group.map(k => state.observed?.[k]?.order ?? 0));
  const { ts, order } = editTime(now, prior, floor);
  for (const key of keys) {
    stampSetting(state, key, ts, false, order);
    // A restored Disable can match the held value and fire no observer (#559).
    const id = sectionOf(key);
    if (key === id + '.enabled' && isSwitchId(id)) delete state.held[id];
  }
}

export function resolveSwitchTime(state: SyncState, id: UndatedSwitch): void {
  if (!state.undatedDisables) return;
  state.undatedDisables = state.undatedDisables.filter(other => other !== id);
  if (!state.undatedDisables.length) delete state.undatedDisables;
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
  const { stamps, held, seeded, pendingChecks, undatedDisables, observed } = data as Record<string, unknown>;
  const state: SyncState = {
    ...localHistory(stamps, undatedDisables, observed),
    held: {}, seeded: !!seeded,
  };
  if (Array.isArray(pendingChecks)) {
    const ids = SWITCH_IDS.filter(id => !neverSynced(id + '.enabled') && pendingChecks.includes(id));
    if (ids.length) state.pendingChecks = ids;
  }
  if (held && typeof held === 'object') {
    for (const [id, entry] of Object.entries(held as Record<string, unknown>)) {
      if (!isSwitchId(id) || !entry || typeof entry !== 'object') continue;
      const { ts, reason, enabledAt } = entry as Record<string, unknown>;
      if (validSettingTime(ts) && typeof reason === 'string') {
        state.held[id] = { ts, reason };
        if (enabledAt && enabledAt === state.stamps[id + '.enabled']) state.held[id].enabledAt = enabledAt;
      }
    }
  }
  // Retire rejected stamps even on an unchanged file. Otherwise waiting
  // alone can turn a discarded local Enable into a newer shared edit.
  let repair = false;
  if (stamps && typeof stamps === 'object' && Object.keys(stamps).length !== Object.keys(state.stamps).length) {
    // Move old receipts once, before dropping the unbounded document list.
    // A pending Compatible migration owns the original voice bytes (#468).
    const migration = prefs.get(COMPATIBLE_MIGRATION);
    for (const [key, ts] of Object.entries(stamps)) {
      if (!isDocumentSetting(key) || !validSettingTime(ts, 'local')) continue;
      const full = PREF_PREFIX + key;
      const value = readDocumentPreference(prefs, full);
      if (isDocumentVoiceKey(key) && migration !== 'done' && (migration || mentionsServer(value))) continue;
      const confirmed = markDocument(value, key, ts);
      if (confirmed !== undefined) {
        writeDocumentPreference(prefs, full, confirmed);
        if (readDocumentPreference(prefs, full) !== confirmed) throw Error('Could not move the shared document timestamp.');
      }
    }
    repair = true;
  }
  // Upgrade a valid future stamp even when the file already matches it.
  const now = Date.now();
  for (const [key, ts] of Object.entries(state.stamps)) {
    if (ts > now && !state.observed?.[key]) {
      stampSetting(state, key, ts, false, ts);
      repair = true;
    }
  }
  if (repair) writeSyncState(prefs, state);
  return state;
}

export function writeSyncState(prefs: PrefsBackend, state: SyncState): void {
  const { stamps, held, seeded, pendingChecks, undatedDisables, observed } = state;
  const saved = JSON.stringify({ stamps, held, seeded, pendingChecks, undatedDisables, observed });
  prefs.set(SYNC_STATE_PREF, saved);
  if (prefs.get(SYNC_STATE_PREF) !== saved) throw Error('Could not save the settings sync state.');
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

export interface MergeInput extends Pick<SyncState, 'undatedDisables' | 'observed'> {
  /** Failed checks leave the local switches off without changing the shared choices. */
  held?: SyncState['held'];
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
  /** File times to record without a pref change, including an exact read-back after a lost PUT reply. */
  restamp: Record<string, number>;
  /** A matching GET is authoritative even if the following PUT fails. */
  confirmations: { downloaded: SharedItem[]; uploaded: SharedItem[] };
  /** Pending writes for this snapshot. Only digests go into local prefs. */
  attempts: UploadAttempt[];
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
  if (ts === remoteTime) {
    // A retry can see both fields after a successful PUT lost its reply.
    if (address?.ts === ts && extra?.ts === ts && address.by === extra.by
      && address.value === local.values[url] && extra.value === local.values[headers]) {
      for (const key of [url, headers]) {
        if (local.stamps[key] === ts && !sharedCopy(local, key, ts)) plan.restamp[key] = ts;
      }
    }
    return;
  }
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

// A failed check cannot contribute a Disable when repairing an older or
// missing file (#579). Older builds could retain a hold even after adopting
// a Disable. A receipt without the choice cannot settle that ambiguity.
function switchForUpload(local: MergeInput, id: SwitchId): SettingValue | undefined {
  const key = id + '.enabled';
  const hold = local.held?.[id];
  if (hold?.enabledAt && hold.enabledAt === local.stamps[key]) return true;
  if (hold && local.observed?.[key]?.shared) return undefined;
  return local.values[key];
}

function mergeAccount(local: MergeInput, next: Map<string, SharedItem>, plan: Pick<MergePlan, 'adopt' | 'restamp' | 'pushed' | 'skipped'>): void {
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
  const switchTime = local.stamps['compatible.enabled'] ?? 0;
  const peerSwitch = theirs && incoming && switchTime <= theirs.ts ? incoming['compatible.enabled'] : undefined;
  const matches = theirs && incoming && theirs.ts === ts && compatibleKeys.every(key => incoming[key] === local.values[key]);
  // A later Model edit can win the account while the peer's Disable wins
  // the switch. Retire the hold before PUT, or on a matching read-back
  // from an older build, so a later repair cannot revive the Enable (#643).
  if (local.held?.compatible && !mine.enabled && theirs && peerSwitch === false
    && (theirs.ts < ts || (matches && switchTime < ts))) {
    plan.restamp['compatible.enabled'] = theirs.ts;
  }
  if (theirs && incoming && theirs.ts > ts) {
    // Deliver the entire group to the guarded writer, even unchanged fields.
    if (compatibleKeys.some(key => incoming[key] !== local.values[key])) {
      for (const key of compatibleKeys) plan.adopt.push({ ...theirs, key, value: incoming[key] });
    } else {
      for (const key of compatibleKeys) plan.restamp[key] = theirs.ts;
    }
  } else if (matches && !sharedCopy(local, COMPATIBLE_ACCOUNT, ts)) {
    for (const key of compatibleKeys) if (local.stamps[key] === ts) plan.restamp[key] = ts;
  } else if (ts && (!theirs || ts > theirs.ts)) {
    const fields = Object.fromEntries(compatibleKeys.map(key => [key, local.values[key]]));
    // A Model or key edit publishes the entire account, including its switch.
    // A local hold is not a request to disable the other computers (#445).
    if (local.held?.compatible) {
      const choice = peerSwitch ?? switchForUpload(local, 'compatible');
      if (choice === undefined) {
        plan.skipped.push(COMPATIBLE_ACCOUNT);
        return;
      }
      fields['compatible.enabled'] = choice;
    }
    const value = JSON.stringify(fields);
    next.set(COMPATIBLE_ACCOUNT, { key: COMPATIBLE_ACCOUNT, value, ts, by: local.machine });
    plan.pushed.push(COMPATIBLE_ACCOUNT);
  }
}

type UploadAttempt = { key: string; ts: number; token: string };
const pairFor = (key: string) => SERVER_PAIRS.find(([url, headers]) => key === url || key === headers);
const stampKeys = (key: string) => key === COMPATIBLE_ACCOUNT ? compatibleKeys : pairFor(key) ?? [key];

function evidenceFor(local: MergeInput, key: string, ts: number): true | string | undefined {
  if (isDocumentSetting(key)) return documentEvidence(local.values[key], ts);
  for (const k of stampKeys(key)) {
    const mark = local.observed?.[k];
    if (mark?.ts === ts && (mark.shared || mark.attempt)) return mark.shared || mark.attempt;
  }
}

function sharedCopy(local: MergeInput, key: string, ts: number): boolean {
  return evidenceFor(local, key, ts) === true;
}

const digest = (data: unknown) => sha256Hex(new TextEncoder().encode(JSON.stringify(data))).slice(0, 24);

// Bind the attempt to the folder, local edit and original server item.
// Never move that baseline forward on a read or an unrelated upload.
function uploadHistory(local: MergeInput, received: (key: string) => SharedItem | undefined) {
  const folder = webDAVResourceURL(String(local.values['webdav.url'] ?? '').trim(), SHARED_SETTINGS_FILENAME);
  const source = digest([folder, local.values['webdav.username'] ?? '']);
  function token(key: string, item: SharedItem): string {
    const pair = pairFor(key);
    const sent = digest([source, pair?.[0] ?? key, item.ts, pair ? pair.map(k => local.values[k]) : item.value]);
    const prior = (pair ?? [item.key]).map(received);
    return prior.some(Boolean) ? sent + digest([source, prior]) : sent;
  }
  return {
    changedSinceAttempt(key: string, item: SharedItem): boolean {
      const saved = evidenceFor(local, key, item.ts);
      if (typeof saved !== 'string') return false;
      const current = token(key, item);
      return saved.slice(0, 24) === current.slice(0, 24) && saved !== current;
    },
    pending(keys: readonly string[], outgoing: Map<string, SharedItem>): UploadAttempt[] {
      const result: UploadAttempt[] = [];
      for (const key of keys) {
        const pair = pairFor(key);
        if (pair && key !== pair[0]) continue;
        const item = voiceSetting(key) && outgoing.has(scoped + key) ? outgoing.get(scoped + key) : outgoing.get(key);
        if (!item) continue;
        const evidence = evidenceFor(local, key, item.ts);
        if (evidence === true) continue;
        const marker = token(key, item);
        if (marker !== evidence) result.push({ key, ts: item.ts, token: marker });
      }
      return result;
    },
  };
}

export function rememberAttempts(state: SyncState, attempts: UploadAttempt[]): void {
  for (const { key, ts, token } of attempts) {
    if (isDocumentSetting(key)) continue;
    for (const k of stampKeys(key)) {
      if (state.stamps[k] === ts) {
        (state.observed ??= {})[k] = { ts, shared: false, attempt: token, order: state.observed?.[k]?.order };
        break;
      }
    }
  }
}

/** A successful PUT confirms only the snapshot sent. A later edit made
 * during the upload still needs its own turn. */
export function rememberPublished(state: SyncState, plan: MergePlan): void {
  const pushed = new Set(plan.pushed.filter(key => !isDocumentSetting(key)));
  if (!pushed.size) return;
  for (const item of plan.items) {
    const key = item.key.startsWith(scoped) ? item.key.slice(scoped.length) : item.key;
    if (!pushed.has(key)) continue;
    const keys = key === COMPATIBLE_ACCOUNT ? compatibleKeys : [key];
    for (const k of keys) {
      if (state.stamps[k] === item.ts) {
        stampSetting(state, k, item.ts, true);
      }
    }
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

export function mergeSharedSettings(input: MergeInput, remote: readonly SharedItem[], early: readonly SharedItem[] = []): MergePlan {
  const local = { ...input, ...localHistory(input.stamps, input.undatedDisables, input.observed, input.values) };
  const remoteByKey = new Map<string, SharedItem>();
  const remoteValues: Partial<FlatSettings> = {};
  const earlyKeys = new Map(early.map(item => [item.key, item]));
  for (const item of remote) {
    if (!validSettingTime(item.ts)) {
      if (Number.isSafeInteger(item.ts) && item.ts > Date.now()) earlyKeys.set(item.key, item);
      continue;
    }
    remoteByKey.set(item.key, item);
    remoteValues[item.key] = item.value;
  }
  // A later edit of the shared Voices field must not revive an ambiguous
  // speaker. Preserve the original choice's time, machine and wire key.
  const guard = miMoChoiceGuard(remoteValues['mimo.voices']);
  if (guard) for (const [wire, item] of remoteByKey) {
    const key = wire.startsWith(scoped) ? wire.slice(scoped.length) : wire;
    if (!voiceSetting(key)) continue;
    const value = guard(key, item.value);
    if (value !== undefined) remoteByKey.set(wire, { ...item, value });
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
  const history = uploadHistory(local, key => remoteByKey.get(key) ?? earlyKeys.get(key));
  const wireKey = (key: string) => voiceSetting(key) &&
    (earlyKeys.has(scoped + key) || remoteByKey.has(scoped + key) || mentionsServer(local.values[key]) || mentionsServer(remoteByKey.get(key)?.value))
    ? scoped + key : key;
  // On the first scoped write a safe ordinary choice may already win (#444).
  // Once scoped, never consult a legacy client's later edit of the old key.
  const incomingItem = (key: string, wire: string) => {
    const incoming = remoteByKey.get(wire);
    if (incoming || key === wire || earlyKeys.has(wire)) return incoming;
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
    const savedTs = local.stamps[key] ?? (wire !== key && mentionsServer(mine) ? 1 : 0);
    const myTs = isSwitchId(section) ? savedTs : orderedTime(savedTs, local.observed?.[key]?.order);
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
    const pair = pairFor(key);
    if (pair) {
      if (key !== pair[0]) continue;
      const ts = Math.max(...pair.map(k => local.stamps[k] ?? 0));
      if (pair.some(k => earlyKeys.has(k)) && history.changedSinceAttempt(key, { key, value: mine, ts, by: local.machine })) {
        skipped.push(...pair);
        continue;
      }
      mergeServerPair(pair, local, next, { adopt, restamp, pushed, skipped });
      continue;
    }
    if (theirs) {
      const value = importedSetting(key, theirs.value);
      if (value === undefined) {
        skipped.push(key);
      } else if (theirs.ts === myTs && theirs.value === mine && myTs > 0 && !sharedCopy(local, key, myTs)) {
        restamp[key] = myTs;
      } else if (theirs.ts > myTs) {
        if (value !== mine) adopt.push({ ...theirs, key, value });
        else restamp[key] = theirs.ts;
        continue;
      }
    }
    // An old wall-clock value cannot be republished as an edit at a
    // different time. A new local edit will assign its own timestamp.
    if (myTs !== savedTs) continue;
    if (myTs > 0 && (!theirs || myTs > theirs.ts)) {
      const value = key === section + '.enabled' && isSwitchId(section) ? switchForUpload(local, section) : mine;
      if (value === undefined) {
        skipped.push(key);
        continue;
      }
      next.set(wire, { key: wire, value, ts: myTs, by: local.machine });
      pushed.push(key);
    }
  }

  reconcileShortcuts(local, next, { adopt, restamp, pushed });

  // Document records carry their own intent and timestamp; sync bookkeeping
  // must never turn a downloaded or inherited choice into a manual edit.
  // Document replacements (issue #237) are such records too: the newer list wins whole.
  const confirmations: MergePlan['confirmations'] = { downloaded: [], uploaded: [] };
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
    const raw = local.values[key];
    const stored = kind.parse(raw, 'local');
    const mine = stored && !validSettingTime(stored.ts, 'local')
      ? { ...stored, ts: orderedTime(stored.ts, JSON.parse(String(raw)).order) }
      : stored;
    const wire = wireKey(key);
    const theirs = incomingItem(key, wire);
    const other = kind.parse(theirs?.value);
    // Opening a document is not a manual edit. Leave an unseen choice
    // intact, including the ordinary row on the first scoped sync (#444).
    if (mine && 'manual' in mine && !mine.manual && !other
      && (theirs || earlyKeys.has(wire) || earlyKeys.has(key))) {
      skipped.push(key);
      continue;
    }
    if (mine && (!other || compare(mine, other) > 0)) {
      if (mine.ts !== stored?.ts) continue;
      const outgoing = { key: wire, value: write(mine), ts: mine.ts, by: local.machine };
      next.set(wire, outgoing);
      pushed.push(key);
      if (!sharedCopy(local, key, mine.ts)) confirmations.uploaded.push({ ...outgoing, key });
    } else if (other && (!mine || compare(other, mine) > 0)) {
      adopt.push({ key, value: write(other), ts: other.ts, by: theirs!.by });
    } else if (mine && theirs && theirs.ts === mine.ts && !sharedCopy(local, key, mine.ts) && theirs.value === write(mine)) {
      confirmations.downloaded.push({ ...theirs, key });
    }
  }

  // Never put a stale copy back just because a newer row was too early
  // to read. An actual local edit may still replace an unusable timestamp.
  const retained = new Set<string>();
  for (const row of earlyKeys.values()) {
    if (remoteByKey.has(row.key)) continue;
    const key = row.key.startsWith(scoped) ? row.key.slice(scoped.length) : row.key;
    const copy = next.get(row.key);
    if (copy && !sharedCopy(local, key, copy.ts)) {
      // An exact copy confirms a local write even before this clock can
      // accept a peer timestamp. It supplies no new time or value.
      if (row.ts !== copy.ts || row.value !== copy.value) {
        if (!history.changedSinceAttempt(key, copy)) continue;
        skipped.push(key);
      } else if (isDocumentSetting(key)) confirmations.downloaded.push({ ...copy, key });
      else {
        for (const k of key === COMPATIBLE_ACCOUNT ? compatibleKeys : [key]) {
          if (local.stamps[k] === copy.ts) restamp[k] = copy.ts;
        }
      }
    }
    next.set(row.key, row);
    // A legacy and a scoped row can coexist for the same local key.
    // Retaining one cannot cancel the other's upload or confirmation.
    retained.add(row.key);
  }
  if (retained.size) confirmations.uploaded = confirmations.uploaded.filter(item => !retained.has(wireKey(item.key)));
  const items = canonical([...next.values()]);
  const changed = serializeSharedSettings(items) !== serializeSharedSettings([...remote, ...early]);
  const sending = pushed.filter(key => !retained.has(wireKey(key)));
  const attempts = changed ? history.pending(sending, next) : [];
  return { adopt, restamp, confirmations, attempts, items, changed, pushed: sending, skipped };
}
