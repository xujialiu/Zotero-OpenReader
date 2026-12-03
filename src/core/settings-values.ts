import type { Settings } from './settings';

export type SettingValue = string | number | boolean;
/** `{ 'openai.apiKey': … }`: the pref names without their prefix, as in prefs.js. */
export type FlatSettings = Record<string, SettingValue>;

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
