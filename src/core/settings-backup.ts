import { documentReplacementSettings, isDocumentReplacementsKey } from './document-replacements';
import { documentVoiceSettings, isDocumentVoiceKey, parseDocumentVoice } from './document-voices';
import { parseDocumentReplacements, serializeDocumentReplacements } from './replacements';
import { DEFAULTS, fishModelOfFreeOnly, loadSettings, PREF_PREFIX, type PrefsBackend, type Settings } from './settings';

/** The Fish Audio switch issue #182 replaced, as a backup or the sync names it. */
export const FISH_FREE_ONLY_KEY = 'fish.freeOnly';

/**
 * The settings as one JSON file, for moving them to another machine or
 * keeping them across a profile reset. Every setting is included — the API
 * keys too, a backup without them would be of little use — so the file is
 * as sensitive as prefs.js itself, and the pane says so. Restoring goes
 * through the same validation as loading: a value of the wrong kind is
 * skipped and reported, never written, since Zotero's pref branch refuses
 * a value whose type differs from the declared default. Keys the file does
 * not mention (from an older plugin version, say) keep their current values.
 */

export const BACKUP_FORMAT = 'zotero-tts-settings';
export const BACKUP_VERSION = 1;
export const BACKUP_FILENAME = 'zotero-tts-settings.json';

/** This machine's settings file on the server (#41): one per machine, because settings cannot merge. */
export function machineSettingsFilename(machineId: string): string {
  return `zotero-tts-settings_${machineId}.json`;
}

/**
 * Every settings file the pull flow lists: the per-machine files, and the
 * unsuffixed one manual uploads wrote before 1.11. The capture is the
 * machine id, undefined for the legacy file. The positions file does not
 * match — different prefix.
 */
export const SETTINGS_FILE_PATTERN = /^zotero-tts-settings(?:_(.+))?\.json$/;

export type SettingValue = string | number | boolean;
/** `{ 'openai.apiKey': … }`: the pref names without their prefix, as in prefs.js. */
export type FlatSettings = Record<string, SettingValue>;

export interface SettingsBackup {
  format: typeof BACKUP_FORMAT;
  version: number;
  pluginVersion?: string;
  exportedAt?: string;
  /** Which computer wrote it (core/machine-id.ts); absent in files from before 1.11 and in ones old builds write. */
  machine?: string;
  settings: FlatSettings;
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

/** Every setting this version knows, with the kind of value each holds. */
const KNOWN = flattenSettings(DEFAULTS);

export function createBackup(prefs: PrefsBackend, meta: { pluginVersion?: string; exportedAt?: string; machine?: string } = {}): SettingsBackup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, ...meta, settings: { ...flattenSettings(loadSettings(prefs)), ...documentVoiceSettings(prefs), ...documentReplacementSettings(prefs) } };
}

export function serializeBackup(backup: SettingsBackup): string {
  return JSON.stringify(backup, null, 2) + '\n';
}

export class BackupError extends Error {}

export interface ParsedBackup {
  settings: FlatSettings;
  /** Keys that were skipped: unknown to this version, or holding a value of the wrong kind. */
  ignored: string[];
  pluginVersion?: string;
  exportedAt?: string;
  machine?: string;
}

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

export function parseBackup(text: string): ParsedBackup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError('The file is not JSON');
  }
  const backup = data as Partial<SettingsBackup> | null;
  if (!backup || typeof backup !== 'object' || backup.format !== BACKUP_FORMAT || !backup.settings || typeof backup.settings !== 'object') {
    throw new BackupError('The file is not an OpenReader settings backup');
  }
  const settings: FlatSettings = {};
  const ignored: string[] = [];
  for (const [key, raw] of Object.entries(backup.settings)) {
    if (isDocumentVoiceKey(key)) {
      const record = parseDocumentVoice(raw);
      if (record) settings[key] = JSON.stringify(record);
      else ignored.push(key);
      continue;
    }
    if (isDocumentReplacementsKey(key)) {
      const record = parseDocumentReplacements(raw);
      if (record) settings[key] = serializeDocumentReplacements(record);
      else ignored.push(key);
      continue;
    }
    const like = KNOWN[key];
    const value = like === undefined ? undefined : coerceSetting(raw, like);
    if (value === undefined) ignored.push(key);
    else settings[key] = value;
  }
  // A file from before issue #182 chose the Fish Audio model with the free
  // switch: read as the model it stood for, unless the file names one
  const freeOnly = coerceSetting(backup.settings[FISH_FREE_ONLY_KEY], true);
  if (typeof freeOnly === 'boolean') {
    if (!('fish.model' in settings)) settings['fish.model'] = fishModelOfFreeOnly(freeOnly);
    const at = ignored.indexOf(FISH_FREE_ONLY_KEY);
    if (at >= 0) ignored.splice(at, 1);
  }
  // A file from before the WebDAV folder's switch (issue #172) used the
  // folder whenever it held an address: the upgrade's rule, and the
  // restore then checks the folder as Enable would
  const url = settings['webdav.url'];
  if (!('webdav.enabled' in settings) && typeof url === 'string' && url.trim() !== '') settings['webdav.enabled'] = true;
  return {
    settings,
    ignored,
    pluginVersion: typeof backup.pluginVersion === 'string' ? backup.pluginVersion : undefined,
    exportedAt: typeof backup.exportedAt === 'string' ? backup.exportedAt : undefined,
    machine: typeof backup.machine === 'string' ? backup.machine : undefined,
  };
}

/**
 * Writes the parsed settings to the prefs and returns how many. The WebDAV
 * folder's switch is the exception (issue #175): a restore writes it off,
 * whatever the file says, and the pane's check turns it on once the
 * restored address has passed (ui/webdav-rows.ts verifyEnabled) — the
 * sync must not reach that address before.
 */
export function applyBackup(prefs: PrefsBackend, parsed: ParsedBackup, restoredAt = Date.now()): number {
  let applied = 0;
  const pulses = new Set<string>();
  for (const [key, value] of Object.entries(parsed.settings)) {
    const full = PREF_PREFIX + key;
    let restored = key === 'webdav.enabled' ? false : value;
    const voice = isDocumentVoiceKey(key);
    if (voice || isDocumentReplacementsKey(key)) {
      const parse = voice ? parseDocumentVoice : parseDocumentReplacements;
      const record = parse(value);
      if (!record) continue;
      // The sync compares these embedded times. Restoring an old backup is
      // a new edit even when this machine's clock trails the last known edit.
      const previous = parse(prefs.get(full));
      record.ts = Math.min(Number.MAX_SAFE_INTEGER, Math.max(restoredAt, record.ts, (previous?.ts ?? 0) + 1));
      restored = JSON.stringify(record);
      pulses.add(voice ? 'documentVoiceChanged' : 'documentReplacementsChanged');
    }
    prefs.set(full, restored);
    applied++;
  }
  for (const key of pulses) {
    const pulse = PREF_PREFIX + key;
    prefs.set(pulse, String(Number(prefs.get(pulse) || 0) + 1));
  }
  return applied;
}
