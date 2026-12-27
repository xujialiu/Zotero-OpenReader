import { readDocumentPreference, writeDocumentPreference } from './document-preference';
import { COMPATIBLE_MIGRATION, type PrefsBackend, type Settings } from './settings';

export type SettingValue = string | number | boolean;
/** `{ 'openai.apiKey': … }`: the pref names without their prefix, as in prefs.js. */
export type FlatSettings = Record<string, SettingValue>;

// Ignore impossible clocks in incoming files without moving a fixed
// saturation point down to another year. Keep a minute of local headroom
// for successive edits at the edge of the one-year skew allowance (#453).
const CLOCK_SKEW_MS = 366 * 86_400_000;
const LOCAL_HEADROOM_MS = 60_000;

const MAX_TIME = 8_640_000_000_000_000;

function localLimit(): number {
  return Math.min(Date.now() + CLOCK_SKEW_MS + LOCAL_HEADROOM_MS, MAX_TIME);
}

export function validSettingTime(value: unknown, source: 'incoming' | 'local' = 'incoming', observed?: unknown): value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= MAX_TIME) return false;
  // Only the exact time previously accepted or written here survives a clock
  // reversal. Never extend the window for another key or for incoming data.
  return source === 'local' ? value === observed || value <= localLimit() : value <= Date.now() + CLOCK_SKEW_MS;
}

export type DocumentTimeSource = 'local' | 'incoming' | 'backup';

export function documentTime(raw: Record<string, unknown>, source: DocumentTimeSource): number | null {
  const { ts, observed, shared, attempt } = raw;
  const exact = shared === ts || validAttempt(attempt) ? ts : observed;
  if (validSettingTime(ts, source === 'incoming' ? 'incoming' : 'local', source === 'local' ? exact : undefined) && ts > 0) return ts;
  return source === 'local' && typeof ts === 'number' && Number.isInteger(ts) && ts > 0 && ts <= 2 ** 53 ? 1 : null;
}

// A local write attempt has a short revision digest and, if the server
// already held this item, a second digest of that prior version.
export function validAttempt(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[0-9a-f]{24}){1,2}$/.test(value);
}

// These fields describe the local revision only. Both public parsers
// return just the voice/list and its ordinary v1 fields.
type DocumentHistory = { shared?: boolean; attempt?: string; order?: number };
export function localDocumentValue(value: string, ts: number, history: DocumentHistory = {}): string {
  const { shared, attempt, order } = history;
  const future = ts > Date.now();
  if (!future && !shared && !attempt && !order) return value;
  const { observed: priorTime, shared: receipt, attempt: pending, order: priorOrder, ...raw } = JSON.parse(value);
  return JSON.stringify({ ...raw, observed: future || (order && !shared) ? ts : undefined,
    shared: shared ? ts : undefined, attempt, order: order ?? priorOrder });
}

export function documentEvidence(value: unknown, ts: number): true | string | undefined {
  if (typeof value !== 'string') return;
  try {
    const raw = JSON.parse(value);
    if (raw?.ts !== ts) return;
    if (raw.shared === ts) return true;
    if (validAttempt(raw.attempt)) return raw.attempt;
  } catch { /* No usable local evidence. */ }
}

export function readLocalDocument<T extends { ts: number }>(
  prefs: PrefsBackend, key: string, parse: (raw: unknown, source: DocumentTimeSource) => T | null, raw = readDocumentPreference(prefs, key),
): T | null {
  const record = parse(raw, 'local');
  // Retire the rejected time on first use, even if there is no subsequent
  // edit or upload. Preserve the original choice and any unrelated fields.
  if (record && (record.ts === 1 || record.ts > Date.now()) && typeof raw === 'string') {
    // A pending Compatible transfer fingerprints the original bytes (#468).
    const migration = prefs.get(COMPATIBLE_MIGRATION);
    if (migration && migration !== 'done') return record;
    const original = JSON.parse(raw);
    let repaired: string | undefined;
    if (original.ts !== record.ts) {
      original.ts = record.ts;
      delete original.observed;
      delete original.shared;
      delete original.attempt;
      delete original.order;
      repaired = JSON.stringify(original);
    } else if (record.ts > Date.now() && original.observed !== record.ts) {
      // A previous build may already hold this valid future choice.
      repaired = localDocumentValue(raw, record.ts, {
        shared: original.shared === record.ts, attempt: validAttempt(original.attempt) ? original.attempt : undefined,
        order: legacyOrder(original, record.ts),
      });
    }
    if (repaired !== undefined) {
      writeDocumentPreference(prefs, key, repaired);
      if (readDocumentPreference(prefs, key) !== repaired) throw Error('Could not save the document timestamp.');
    }
  }
  return record;
}

export function exportDocument<T extends { ts: number }>(
  record: T, serialize: (record: T) => string, target: 'sync' | 'backup', raw: unknown,
): string {
  // A backup restored immediately must be readable even after a clock
  // reversal. Project only the copy, never the local edit or its successor.
  if (target === 'backup') return serialize({ ...record, ts: Math.min(record.ts, localLimit()) });
  const evidence = documentEvidence(raw, record.ts);
  const order = typeof raw === 'string' && record.ts > Date.now() ? legacyOrder(JSON.parse(raw), record.ts) : undefined;
  return localDocumentValue(serialize(record), record.ts, {
    shared: evidence === true, attempt: typeof evidence === 'string' ? evidence : undefined, order,
  });
}

/** The caller has validated the predecessor at its storage boundary. */
export function nextSettingTime(now: number, previous = 0): number {
  const clock = validSettingTime(now) ? Math.max(now, 1) : 1;
  return Number.isInteger(previous) && previous >= 0 && previous + 1 < MAX_TIME
    ? Math.max(clock, previous + 1) : clock;
}

// A receipt identifies a revision for retry. Only a previously accepted
// peer/backup time (and its logical successors) constrains an edit after
// this computer corrects a calendar outside the receiving window.
export function orderedTime(previous: number, order = 0): number {
  if (validSettingTime(previous, 'local')) return previous;
  return Number.isInteger(order) && order > 0 && order <= previous ? order : 0;
}

export function editTime(now: number, previous = 0, order = 0, restored = 0) {
  const floor = Number.isInteger(order) && order > 0 && order <= previous ? order : 0;
  const prior = orderedTime(previous, floor);
  const ts = Math.max(restored, nextSettingTime(now, prior));
  const advanced = floor && ts === floor + 1 ? ts : floor;
  return { ts, order: Math.max(advanced, restored === ts && restored >= now ? restored : 0) || undefined };
}

function legacyOrder(raw: Record<string, unknown>, ts: number): number | undefined {
  if (typeof raw.order === 'number') return raw.order;
  if (!raw.observed && !raw.shared && !raw.attempt && ts > Date.now() && validSettingTime(ts, 'local')) return ts;
}

export function documentEditTime(
  prefs: PrefsBackend, key: string, parse: (raw: unknown, source: DocumentTimeSource) => { ts: number } | null,
  now: number, restored?: number,
) {
  const raw = readDocumentPreference(prefs, key);
  const previous = readLocalDocument(prefs, key, parse, raw);
  const order = previous && typeof raw === 'string' ? legacyOrder(JSON.parse(raw), previous.ts) : undefined;
  return editTime(now, previous?.ts, order, restored);
}

export function flattenSettings(s: Settings): FlatSettings {
  const out: FlatSettings = {};
  const walk = (value: unknown, prefix: string) => {
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, prefix ? `${prefix}.${k}` : k);
    } else {
      out[prefix] = value as SettingValue;
    }
  };
  walk(s, '');
  return out;
}

/** The Fish Audio switch issue #182 replaced, as a backup or the sync names it. */
export const FISH_FREE_ONLY_KEY = 'fish.freeOnly';

/** The value as the kind `like` is, when the reading is unambiguous; undefined otherwise. */
export function coerceSetting(value: unknown, like: SettingValue): SettingValue | undefined {
  switch (typeof like) {
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true') return true;
      if (value === 'false') return false;
      return undefined;
    case 'number': {
      const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
      return Number.isFinite(n) ? n : undefined;
    }
    default:
      if (typeof value === 'string') return value;
      return typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined;
  }
}
