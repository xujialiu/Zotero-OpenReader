import { writeDocumentPreference } from './document-preference';
import { miMoChoiceGuard } from './mimo-migration';
import { convertCompatibleBackup, type MigrationReport } from './compatible-migration';
import { compatibleKeys, compatibleSetup, validSetup, writeCompatible } from './compatible-settings';
import { importedSetting, readSyncState, sectionOf, stampEdit, SYNCABLE_KEYS, SYNC_STATE_PREF, writeSyncState } from './settings-sync';
import { coerceSetting, FISH_FREE_ONLY_KEY, flattenSettings, localDocumentValue, documentEditTime, type FlatSettings, type SettingValue } from './settings-values';
import { documentReplacementSettings, isDocumentReplacementsKey } from './document-replacements';
import { documentVoiceSettings, isDocumentVoiceKey, parseDocumentVoice } from './document-voices';
import { parseDocumentReplacements, serializeDocumentReplacements } from './replacements';
import { fishModelOfFreeOnly, loadSettings, PREF_PREFIX, settleShortcutConflicts, SWITCH_IDS, WEBDAV_ENABLED_PREF, type PrefsBackend, type SwitchId } from './settings';
import { WEBDAV_MAX_REPLY_BYTES } from './webdav';

export { coerceSetting, FISH_FREE_ONLY_KEY, flattenSettings, type FlatSettings, type SettingValue } from './settings-values';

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

export interface SettingsBackup {
  format: typeof BACKUP_FORMAT;
  version: number;
  pluginVersion?: string;
  exportedAt?: string;
  /** Which computer wrote it (core/machine-id.ts); absent in files from before 1.11 and in ones old builds write. */
  machine?: string;
  settings: FlatSettings;
}

export function createBackup(prefs: PrefsBackend, meta: { pluginVersion?: string; exportedAt?: string; machine?: string } = {}): SettingsBackup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, ...meta, settings: { ...flattenSettings(loadSettings(prefs)), ...documentVoiceSettings(prefs, 'backup'), ...documentReplacementSettings(prefs, 'backup') } };
}

export function serializeBackup(backup: SettingsBackup, target: 'file' | 'server' = 'file'): string {
  const text = JSON.stringify(backup, null, 2) + '\n';
  // A successful PUT replaces the last restorable copy. Match the GET limit
  // in bytes, including indentation and the final newline (#452).
  if (target === 'server' && new TextEncoder().encode(text).length > WEBDAV_MAX_REPLY_BYTES) {
    throw new BackupError(`This backup exceeds the ${WEBDAV_MAX_REPLY_BYTES / 1024 / 1024} MiB server restore limit. Save it to a file instead.`);
  }
  return text;
}

export class BackupError extends Error {}

export interface ParsedBackup {
  conflict?: MigrationReport;
  settings: FlatSettings;
  /** Keys that were skipped: unknown to this version, or holding a value of the wrong kind. */
  ignored: string[];
  /** Account groups rejected as a whole. Do not probe the retained accounts on their behalf. */
  skippedProviders?: SwitchId[];
  pluginVersion?: string;
  exportedAt?: string;
  machine?: string;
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
  const converted = convertCompatibleBackup(backup.settings);
  const ignored = [...converted.ignored];
  if (!validSetup(compatibleSetup(converted.settings))) throw new BackupError('The OpenAI key requires the official address.');
  const guard = miMoChoiceGuard(converted.settings['mimo.voices'], backup.pluginVersion);
  for (const [key, original] of Object.entries(converted.settings)) {
    const raw = guard?.(key, original) ?? original;
    if (isDocumentVoiceKey(key)) {
      const record = parseDocumentVoice(raw, 'backup');
      if (record) settings[key] = JSON.stringify(record);
      else ignored.push(key);
      continue;
    }
    if (isDocumentReplacementsKey(key)) {
      const record = parseDocumentReplacements(raw, 'backup');
      if (record) settings[key] = serializeDocumentReplacements(record);
      else ignored.push(key);
      continue;
    }
    const value = importedSetting(key, raw);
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
  if (!('webdav.enabled' in backup.settings) && typeof url === 'string' && url.trim() !== '') settings['webdav.enabled'] = true;
  return {
    settings,
    ignored,
    ...(converted.ignored.length ? { skippedProviders: ['compatible'] } : {}),
    ...(converted.report.conflict ? { conflict: converted.report } : {}),
    pluginVersion: typeof backup.pluginVersion === 'string' ? backup.pluginVersion : undefined,
    exportedAt: typeof backup.exportedAt === 'string' ? backup.exportedAt : undefined,
    machine: typeof backup.machine === 'string' ? backup.machine : undefined,
  };
}

// One folder across all Settings windows. Closing it during restore can be
// an unchanged preference write, and a later error can skip verification (#634).
export let webDAVRestoreRevision = 0;

const providerSections = new Set<string>(SWITCH_IDS);

function stampRestored(prefs: PrefsBackend, keys: string[], restoredAt: number): void {
  if (!keys.length) return;
  const state = readSyncState(prefs);
  for (const key of keys) stampEdit(state, [key], restoredAt);
  writeSyncState(prefs, state);
}

// Only a completed restore reaches the pane's Provider checks (#21). Commit
// the Provider sections last so a refused document or other setting cannot
// leave an unchecked account active here or publish it to a peer (#671).
function restoreProviders(prefs: PrefsBackend, settings: FlatSettings, restoredAt: number): number {
  const keys = Object.keys(settings).filter(key => !compatibleKeys.includes(key));
  const hasCompatible = compatibleKeys.some(key => key in settings);
  if (!keys.length && !hasCompatible) return 0;

  const undo: Array<() => void> = [];
  function remember(name: string): void {
    const previous = prefs.get(name);
    const clear = previous === undefined || prefs.has?.(name) === false;
    undo.push(() => {
      if (prefs.get(name) === previous) return;
      if (clear && prefs.clear) prefs.clear(name);
      else prefs.set(name, previous);
      if (prefs.get(name) !== previous) throw new BackupError('Could not roll back ' + name);
    });
  }
  function write(key: string, value: SettingValue): void {
    const name = PREF_PREFIX + key;
    prefs.set(name, value);
    if (prefs.get(name) !== value) throw new BackupError('Could not save ' + key);
  }

  // Observers run inside set(), including on rollback. Restore the prior
  // stamps, holds and pending checks after the last preference is back.
  remember(SYNC_STATE_PREF);
  try {
    for (const key of keys) {
      remember(PREF_PREFIX + key);
      write(key, settings[key]);
    }
    if (hasCompatible) {
      const previous = loadSettings(prefs).compatible;
      // Use the account writer in both directions so credentials and address
      // stay together even if the final sync state write fails.
      undo.push(() => writeCompatible(previous, loadSettings(prefs).compatible, write));
      writeCompatible(compatibleSetup(settings), previous, write);
      keys.push(...compatibleKeys);
    }
    stampRestored(prefs, keys.filter(key => SYNCABLE_KEYS.includes(key)), restoredAt);
    return keys.length;
  } catch (error) {
    let failed = false;
    for (const restore of undo.reverse()) {
      try { restore(); } catch { failed = true; }
    }
    if (failed) throw new BackupError('Could not restore the previous Provider settings after a write failed.');
    throw error;
  }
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
  const ordinary: string[] = [];
  const providers: FlatSettings = {};
  try {
    const entries = Object.entries(parsed.settings);
    // Switch observers run inside the pref write. A legacy backup can put the
    // inferred folder switch last, after the sync switches have fired (#448).
    const invalidSwitch = parsed.ignored.includes('webdav.enabled');
    if (invalidSwitch || entries.some(([key]) => key.startsWith('webdav.'))) {
      // A partial backup without a switch asks the pane to recheck the prior
      // choice. Capture it before closing the gate, without counting an extra key.
      // A damaged switch cannot authorize a check, even if the old folder was on.
      if (invalidSwitch) parsed.settings['webdav.enabled'] = false;
      else if ('webdav.enabled' in parsed.settings) applied++;
      else parsed.settings['webdav.enabled'] = prefs.get(WEBDAV_ENABLED_PREF) === true;
      ++webDAVRestoreRevision;
      prefs.set(WEBDAV_ENABLED_PREF, false);
    }
    for (const [key, value] of entries) {
      if (key === 'webdav.enabled') continue;
      if (providerSections.has(sectionOf(key))) {
        providers[key] = value;
        continue;
      }
      const full = PREF_PREFIX + key;
      let restored = value;
      const voice = isDocumentVoiceKey(key);
      if (voice || isDocumentReplacementsKey(key)) {
        const parse = voice ? parseDocumentVoice : parseDocumentReplacements;
        const record = parse(value, 'backup');
        if (!record) continue;
        // The sync compares these embedded times. Restoring an old backup is
        // a new edit even when this machine's clock trails the last known edit.
        const { ts, order } = documentEditTime(prefs, full, parse, restoredAt, record.ts);
        record.ts = ts;
        restored = localDocumentValue(JSON.stringify(record), ts, { order });
        pulses.add(voice ? 'documentVoiceChanged' : 'documentReplacementsChanged');
      }
      if (typeof restored === 'string' && isDocumentReplacementsKey(key)) writeDocumentPreference(prefs, full, restored);
      else prefs.set(full, restored);
      if (SYNCABLE_KEYS.includes(key)) ordinary.push(key);
      applied++;
    }
    // Wait for the whole backup so a valid key swap never loses a binding.
    if (ordinary.some(key => key.startsWith('shortcuts.'))) {
      for (const key of settleShortcutConflicts(prefs)) if (!ordinary.includes(key)) ordinary.push(key);
    }
  } finally {
    // Unchanged prefs send no observer notification. Stamp every successful
    // ordinary restore, including a partial restore if a later write fails.
    stampRestored(prefs, ordinary, restoredAt);
  }
  for (const key of pulses) {
    const pulse = PREF_PREFIX + key;
    prefs.set(pulse, String(Number(prefs.get(pulse) || 0) + 1));
  }
  return applied + restoreProviders(prefs, providers, restoredAt);
}
