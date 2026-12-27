import { DEFAULT_VOICE_KEY, DOCUMENT_VOICE_BRANCH, isDocumentVoiceKey } from './document-voices';
import { compatibleSpeakerId, compatibleVoicePrefix, OFFICIAL_ADDRESS, scopedVoice } from './providers/compatible-voice';
import { COMPATIBLE_MIGRATION, DEFAULTS, PREF_PREFIX as P, type PrefsBackend } from './settings';
import { compatibleKeys, section, writeCompatible, type CompatibleSetup } from './compatible-settings';
import { readSyncState, writeSyncState } from './settings-sync';
import type { FlatSettings, SettingValue } from './settings-values';

const oldDefaults = { enabled: false, apiKey: '', model: 'gpt-4o-mini-tts', voices: '' };
const old = 'openai-official.';
const favorites = 'readAloud.favoriteVoices';
const memory = 'readAloud.memory';
const oldKeys = Object.keys(oldDefaults).map(field => old + field);
export type MigrationReport = { official: boolean; conflict: boolean };

function select(source: Record<string, unknown>): MigrationReport {
  const a = section(source, old, oldDefaults);
  const b = section(source, 'compatible.', DEFAULTS.compatible);
  return {
    official: !b.enabled && (a.enabled || (!b.baseURL.trim() && !!a.apiKey.trim())),
    conflict: !!(a.apiKey.trim() && b.baseURL.trim()),
  };
}

function selectedSetup(source: Record<string, unknown>, report: MigrationReport): CompatibleSetup {
  if (!report.official) return section(source, 'compatible.', DEFAULTS.compatible);
  const a = section(source, old, oldDefaults);
  return { ...a, baseURL: OFFICIAL_ADDRESS, headers: '', officialKey: !!a.apiKey };
}

function convertChoices(source: Record<string, unknown>, report: MigrationReport, setup: CompatibleSetup,
  scoped = 'compatible.officialKey' in source): FlatSettings {
  const converted: FlatSettings = {};
  const prefix = compatibleVoicePrefix(setup.baseURL);
  const idFor = (id: unknown) => {
    if (typeof id !== 'string') return id;
    // Full backups have carried officialKey since server scoping (#306).
    // Before then, even a whole new tagged ID could be a raw speaker (#468).
    const scope = scopedVoice.exec(id);
    if (scope && (scoped || !scope[1] || scope[1] === ':')) return id;
    const match = /^(openai-official|compatible)::([\s\S]+)$/.exec(id);
    if (!match) return id;
    const keep = setup.baseURL.trim() && report.official === (match[1] === 'openai-official');
    return 'compatible::' + (keep ? compatibleSpeakerId(prefix, match[2]) : '@unavailable:' + match[2]);
  };
  for (const [key, raw] of Object.entries(source)) {
    if (typeof raw !== 'string' || !raw || !(key === favorites || key === DEFAULT_VOICE_KEY || key === memory || isDocumentVoiceKey(key))) continue;
    let parsed;
    try { parsed = JSON.parse(raw); } catch { continue; }
    if (key === favorites) {
      if (!Array.isArray(parsed)) continue;
      const ids = parsed.map(idFor);
      if (ids.some((id, i) => id !== parsed[i])) converted[key] = JSON.stringify(ids);
    } else {
      const voice = key === DEFAULT_VOICE_KEY ? parsed : parsed?.voice;
      if (voice?.id && voice.id !== idFor(voice.id)) {
        voice.id = idFor(voice.id);
        converted[key] = JSON.stringify(parsed);
      }
    }
  }
  return converted;
}

/** Convert before unknown-key filtering. Never borrow missing fields from the receiving computer. */
export function convertCompatibleBackup(source: FlatSettings) {
  const report = select(source);
  const setup = selectedSetup(source, report);
  const result = { ...source, ...convertChoices(source, report, setup) };
  if (oldKeys.some(key => key in source) || compatibleKeys.some(key => key in source)) {
    for (const key of oldKeys) delete result[key];
    for (const [field, value] of Object.entries(setup)) result['compatible.' + field] = value;
  }
  return { settings: result, report };
}

/**
 * ADR 0031. The checkpoint stores only the decision. The source remains
 * authoritative until every destination readback succeeds. The cleanup
 * phase can resume without consulting a partially cleared official account.
 */
export function migrateCompatible(prefs: PrefsBackend): MigrationReport | null {
  const state = prefs.get(COMPATIBLE_MIGRATION);
  if (state === 'done') return null;
  const held = (key: string) => prefs.has ? prefs.has(P + key) === true : prefs.get(P + key) !== undefined;
  const source: Record<string, unknown> = {};
  for (const key of [...oldKeys, ...compatibleKeys, DEFAULT_VOICE_KEY, favorites, memory]) {
    if (held(key)) source[key] = prefs.get(P + key);
  }
  for (const full of prefs.keys?.(P + DOCUMENT_VOICE_BRANCH) ?? []) {
    source[full.slice(P.length)] = prefs.get(full);
  }
  const sync = readSyncState(prefs);
  // The losing server's timestamps must not make the retained account
  // win a sync. Store the original time in the checkpoint for retries.
  const pending: MigrationReport & { stamp: number; cleanup?: boolean } = typeof state === 'string' && state
    ? JSON.parse(state)
    : { ...select(source), stamp: Math.max(1, ...oldKeys.map(key => sync.stamps[key] ?? 0)) };
  const report = { official: pending.official, conflict: pending.conflict };
  const write = (key: string, value: SettingValue) => {
    prefs.set(P + key, value);
    if (prefs.get(P + key) !== value) {
      throw Error('Could not verify migrated setting ' + key);
    }
  };
  if (!pending.cleanup) {
    const setup = selectedSetup(source, report);
    // A resumed transfer can already contain choices written by this step.
    const choices = convertChoices(source, report, setup, !!state);
    if (!state && !oldKeys.some(held) && !Object.keys(choices).length) {
      prefs.set(COMPATIBLE_MIGRATION, 'done');
      return null;
    }
    const saved = JSON.stringify(pending);
    prefs.set(COMPATIBLE_MIGRATION, saved);
    if (prefs.get(COMPATIBLE_MIGRATION) !== saved) throw Error('Cannot checkpoint the OpenAI migration.');
    if (report.official) writeCompatible(setup, section(source, 'compatible.', DEFAULTS.compatible), write);
    for (const [key, value] of Object.entries(choices)) write(key, value);
    if (report.official) {
      for (const key of compatibleKeys) sync.stamps[key] = pending.stamp;
      delete sync.held.compatible;
    }
    for (const key of oldKeys) delete sync.stamps[key];
    writeSyncState(prefs, sync);
    const cleanup = JSON.stringify({ ...pending, cleanup: true });
    prefs.set(COMPATIBLE_MIGRATION, cleanup);
    if (prefs.get(COMPATIBLE_MIGRATION) !== cleanup) throw Error('Cannot finish the OpenAI migration.');
  }
  for (const key of oldKeys) {
    if (!held(key)) continue;
    if (prefs.clear) {
      prefs.clear(P + key);
      if (prefs.has?.(P + key)) throw Error('Could not clear retired setting ' + key);
    } else prefs.set(P + key, oldDefaults[key.slice(old.length) as keyof typeof oldDefaults]);
  }
  prefs.set(COMPATIBLE_MIGRATION, 'done');
  return report;
}
