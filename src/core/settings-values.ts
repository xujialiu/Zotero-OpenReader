import type { Settings } from './settings';

export type SettingValue = string | number | boolean;
/** `{ 'openai.apiKey': … }`: the pref names without their prefix, as in prefs.js. */
export type FlatSettings = Record<string, SettingValue>;

// Ignore impossible clocks in incoming files without moving a fixed
// saturation point down to another year. Keep a minute of local headroom
// for successive edits at the edge of the one-year skew allowance (#453).
const CLOCK_SKEW_MS = 366 * 86_400_000;
const LOCAL_HEADROOM_MS = 60_000;

export function validSettingTime(value: unknown, source: 'incoming' | 'local' = 'incoming'): value is number {
  const headroom = source === 'local' ? LOCAL_HEADROOM_MS : 0;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    && value <= Math.min(Date.now() + CLOCK_SKEW_MS + headroom, 8_640_000_000_000_000);
}

// Preserve the choice or list a previous build already wrote locally.
// Discard the damaged clock's priority without importing an invalid record.
export type DocumentTimeSource = 'local' | 'incoming' | 'backup';

export function documentTime(ts: unknown, source: DocumentTimeSource): number | null {
  // A backup can be reopened before even a burst of edits has aged.
  if (validSettingTime(ts, source === 'incoming' ? 'incoming' : 'local') && ts > 0) return ts;
  return source === 'local' && typeof ts === 'number' && Number.isInteger(ts) && ts > 0 && ts <= 2 ** 53 ? 1 : null;
}

export function nextSettingTime(now: number, previous = 0): number {
  const clock = validSettingTime(now) ? Math.max(now, 1) : 1;
  // If even the local reserve is spent, the previous value is already
  // outside the incoming window. Resume with this edit's own clock.
  return validSettingTime(previous + 1, 'local') ? Math.max(clock, previous + 1) : clock;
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
