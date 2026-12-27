import { DEFAULT_VOICE_KEY, DOCUMENT_VOICE_BRANCH, isDocumentVoiceKey } from './document-voices';
import { sha256Hex } from './document-id/sha256';
import { compatibleSpeakerId, compatibleVoicePrefix, OFFICIAL_ADDRESS, scopedVoice } from './providers/compatible-voice';
import { validVoiceId } from './providers/model-voices';
import { COMPATIBLE_MIGRATION, DEFAULTS, PREF_PREFIX as P, type PrefsBackend } from './settings';
import { compatibleKeys, section, writeCompatible, type CompatibleSetup } from './compatible-settings';
import { readSyncState, resolveSwitchTime, writeSyncState } from './settings-sync';
import type { FlatSettings, SettingValue } from './settings-values';

const oldDefaults = { enabled: false, apiKey: '', model: 'gpt-4o-mini-tts', voices: '' };
const old = 'openai-official.';
const favorites = 'readAloud.favoriteVoices';
const memory = 'readAloud.memory';
const oldKeys = Object.keys(oldDefaults).map(field => old + field);
export type MigrationReport = { official: boolean; conflict: boolean };
type TagStatus = 'raw' | 'scoped';
type TaggedRows = Partial<Record<string, TagStatus>>;
type Checkpoint = MigrationReport & { stamp: number; undatedSwitch?: boolean; cleanup?: boolean; prefix?: string; tags?: TaggedRows };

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

function voicePrefix(setup: CompatibleSetup): string {
  return setup.baseURL.trim() ? compatibleVoicePrefix(setup.baseURL) : '';
}

function tagged(id: unknown): boolean {
  const tag = typeof id === 'string' && scopedVoice.exec(id)?.[1];
  return tag === '!' || tag === '~';
}

// A preference is written as a unit, including the whole favorites array.
// Identical bytes in another row may still mean a different speaker (#468).
function fingerprint(key: string, value: string): string {
  return sha256Hex(new TextEncoder().encode(JSON.stringify([key, value])));
}

function convertChoices(source: Record<string, unknown>, report: MigrationReport, prefix: string,
  migration?: { fresh: boolean; tags: TaggedRows }): FlatSettings {
  const converted: Record<string, string> = {};
  const idFor = (id: unknown, status: TagStatus | undefined) => {
    if (typeof id !== 'string') return id;
    const scope = scopedVoice.exec(id);
    if (scope && (status === 'scoped' || !scope[1] || scope[1] === ':')) return id;
    const match = /^(openai-official|compatible)::([\s\S]+)$/.exec(id);
    if (!match) return id;
    if (scope && !status) {
      // Older checkpoints cannot distinguish a raw name from a completed
      // write. Only a name too long to have been raw proves it was scoped.
      const unavailable = 'compatible::@unavailable:' + match[2];
      return validVoiceId(unavailable) ? unavailable : id;
    }
    const keep = prefix && report.official === (match[1] === 'openai-official');
    return 'compatible::' + (keep ? compatibleSpeakerId(prefix, match[2]) : '@unavailable:' + match[2]);
  };
  for (const [key, raw] of Object.entries(source)) {
    if (typeof raw !== 'string' || !raw || !(key === favorites || key === DEFAULT_VOICE_KEY || key === memory || isDocumentVoiceKey(key))) continue;
    let parsed;
    try { parsed = JSON.parse(raw); } catch { continue; }
    const voice = key === DEFAULT_VOICE_KEY ? parsed : parsed?.voice;
    const ids: unknown[] = key === favorites ? parsed : [voice?.id];
    if (!Array.isArray(ids)) continue;
    // Full backups have carried officialKey since server scoping (#306).
    let status: TagStatus | undefined = 'compatible.officialKey' in source ? 'scoped' : 'raw';
    if (migration && ids.some(tagged)) {
      const before = fingerprint(key, raw);
      if (migration.fresh) migration.tags[before] = 'raw';
      status = migration.tags[before];
    }
    const next = ids.map(id => idFor(id, status));
    if (next.every((id, i) => id === ids[i])) continue;
    if (key !== favorites) voice.id = next[0];
    converted[key] = JSON.stringify(key === favorites ? next : parsed);
    if (migration && next.some(tagged)) migration.tags[fingerprint(key, converted[key])] = 'scoped';
  }
  return converted;
}

/** Convert before unknown-key filtering. Never borrow missing fields from the receiving computer. */
export function convertCompatibleBackup(source: FlatSettings) {
  const report = select(source);
  const setup = selectedSetup(source, report);
  const result = { ...source, ...convertChoices(source, report, voicePrefix(setup)) };
  if (oldKeys.some(key => key in source) || compatibleKeys.some(key => key in source)) {
    for (const key of oldKeys) delete result[key];
    for (const [field, value] of Object.entries(setup)) result['compatible.' + field] = value;
  }
  return { settings: result, report };
}

/**
 * ADR 0031. Checkpoint the decision and fingerprints of ambiguous choices
 * before writing any of them. Cleanup needs only the original decision.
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
  const pending: Checkpoint = typeof state === 'string' && state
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
    // A retry after the sync state write may no longer have the original
    // switch. Only the retained setup's clock can guard its Disable.
    if (report.official) pending.undatedSwitch ??= !!sync.undatedDisables?.includes('openai-official');
    // A change of address before retry must not move unwritten choices.
    pending.prefix ??= voicePrefix(setup);
    pending.tags ??= {};
    const choices = convertChoices(source, report, pending.prefix, { fresh: !state, tags: pending.tags });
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
      resolveSwitchTime(sync, 'compatible');
      if (pending.undatedSwitch) (sync.undatedDisables ??= []).push('compatible');
      for (const key of compatibleKeys) {
        sync.stamps[key] = pending.stamp;
        if (sync.observed) delete sync.observed[key];
      }
      delete sync.held.compatible;
    }
    resolveSwitchTime(sync, 'openai-official');
    for (const key of oldKeys) {
      delete sync.stamps[key];
      if (sync.observed) delete sync.observed[key];
    }
    writeSyncState(prefs, sync);
    const cleanup = JSON.stringify({ ...report, stamp: pending.stamp, cleanup: true });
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
