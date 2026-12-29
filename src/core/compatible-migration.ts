import { DEFAULT_VOICE_KEY, DOCUMENT_VOICE_BRANCH, isDocumentVoiceKey } from './document-voices';
import { sha256Hex } from './document-id/sha256';
import { compatibleSpeakerId, compatibleVoicePrefix, OFFICIAL_ADDRESS, scopedVoice } from './providers/compatible-voice';
import { validVoiceId } from './providers/model-voices';
import { COMPATIBLE_MIGRATION, DEFAULTS, PREF_PREFIX as P, type PrefsBackend } from './settings';
import { compatibleKeys, section, writeCompatible, type CompatibleSetup } from './compatible-settings';
import { readSyncState, resolveSwitchTime, writeSyncState } from './settings-sync';
import { coerceSetting, type FlatSettings, type SettingValue } from './settings-values';

const oldDefaults = { enabled: false, apiKey: '', model: 'gpt-4o-mini-tts', voices: '' };
const old = 'openai-official.';
const favorites = 'readAloud.favoriteVoices';
const memory = 'readAloud.memory';
const oldKeys = Object.keys(oldDefaults).map(field => old + field);
export type MigrationReport = { official: boolean; conflict: boolean };
type TagStatus = 'raw' | 'scoped';
type TaggedRows = Partial<Record<string, TagStatus>>;
type Evidence = TagStatus | 'legacy-tags' | undefined;
type Checkpoint = MigrationReport & {
  stamp: number; undatedSwitch?: boolean; cleanup?: boolean; prefix?: string; tags?: TaggedRows;
  format?: TagStatus; globals?: TaggedRows; prepared?: boolean;
  batch?: { tags?: TaggedRows };
};

// Document rows carry their own temporary proof. Keep only the three
// fixed preferences in the checkpoint, even for a very large library.
const BATCH_SIZE = 64;
const legacyProgress = COMPATIBLE_MIGRATION + '.progress';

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

function looksScoped(id: unknown): boolean {
  return typeof id === 'string' && scopedVoice.test(id);
}

// Full backups have carried officialKey since #306. A registered default
// is excluded by held(). Conflicting generations cannot prove a choice.
function choiceFormat(source: Record<string, unknown>, prefix: string): TagStatus | undefined {
  if (!('compatible.officialKey' in source)) return prefix ? 'raw' : undefined;
  if (typeof source['compatible.officialKey'] !== 'boolean' || oldKeys.some(key => key in source)) return undefined;
  return 'scoped';
}

// A changed manual choice can have the same ID as an old raw name.
function fingerprint(key: string, value: string): string {
  return sha256Hex(new TextEncoder().encode(JSON.stringify([key, value])));
}

// The two services being migrated cannot be picked while the transfer
// is pending. Other hearts remain editable. Check only the affected set
// before and after the atomic list write, keeping the user's current order.
function evidenceValue(key: string, raw: string, ids: unknown[]): string {
  if (key !== favorites) return raw;
  const affected = ids.filter(id => typeof id === 'string' && /^(compatible|openai-official)::/.test(id));
  return JSON.stringify([...new Set(affected)].sort());
}

function readChoice(key: string, raw: unknown) {
  if (typeof raw !== 'string' || !raw || !(key === favorites || key === DEFAULT_VOICE_KEY || key === memory || isDocumentVoiceKey(key))) return;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return; }
  const voice = key === DEFAULT_VOICE_KEY ? parsed : parsed?.voice;
  const ids: unknown[] = key === favorites ? parsed : [voice?.id];
  if (Array.isArray(ids)) return { raw, parsed, voice, ids };
}

function priorEvidence(tags: TaggedRows | undefined, hash: string): Evidence {
  if (!tags) return;
  const previous = tags[hash];
  return tags['v2:' + hash] ?? (previous === 'scoped' ? 'legacy-tags' : previous);
}

// The marker and the exact local record are one preference write. A new
// pick replaces both. The public Document voice parser omits this field.
function marked(key: string, row: Record<string, unknown>, status: TagStatus): string {
  const digest = fingerprint(key, JSON.stringify([status, row]));
  return JSON.stringify({ ...row, compatibleTransfer: { status, digest } });
}

function takeDocumentEvidence(key: string, row: Record<string, unknown>): TagStatus | undefined {
  const marker = row.compatibleTransfer as { status?: unknown; digest?: unknown } | undefined;
  delete row.compatibleTransfer;
  if (marker && (marker.status === 'raw' || marker.status === 'scoped')
    && marker.digest === fingerprint(key, JSON.stringify([marker.status, row]))) return marker.status;
}

function convertChoices(source: Record<string, unknown>, report: MigrationReport, prefix: string,
  format: TagStatus | undefined, proof?: { previous?: TaggedRows; next: TaggedRows } | 'documents'): FlatSettings {
  const converted: Record<string, string> = {};
  const idFor = (id: unknown, status: Evidence) => {
    if (typeof id !== 'string') return id;
    const scope = scopedVoice.exec(id);
    const match = /^(openai-official|compatible)::([\s\S]+)$/.exec(id);
    if (!match) return id;
    if (scope && status !== 'raw') {
      if (status === 'scoped' || !scope[1]) return id;
      // The previous writer verified only ! and ~, even in an array that
      // also held colon IDs. An unproven ID must not authorize a namesake.
      if (status === 'legacy-tags' && (scope[1] === '!' || scope[1] === '~')) return id;
      const unavailable = 'compatible::@unavailable:' + match[2];
      // A complete ID beyond the old speaker budget could never be raw.
      return validVoiceId(unavailable) ? unavailable : id;
    }
    const keep = prefix && report.official === (match[1] === 'openai-official');
    return 'compatible::' + (keep ? compatibleSpeakerId(prefix, match[2]) : '@unavailable:' + match[2]);
  };
  for (const [key, value] of Object.entries(source)) {
    const choice = readChoice(key, value);
    if (!choice) continue;
    const { raw, parsed, voice, ids } = choice;
    let status: Evidence = format;
    if (proof === 'documents') {
      status = takeDocumentEvidence(key, parsed);
    } else if (proof && ids.some(looksScoped)) {
      const selected = evidenceValue(key, raw, ids);
      const before = fingerprint(key, selected);
      // Older checkpoints covered the entire serialized list.
      status = priorEvidence(proof.previous, before)
        ?? (proof.previous && selected !== raw ? priorEvidence(proof.previous, fingerprint(key, raw)) : undefined)
        ?? format;
      if (status === 'legacy-tags') proof.next[before] = 'scoped';
      else if (status) proof.next['v2:' + before] = status;
    }
    const next = ids.map(id => idFor(id, status));
    if (next.every((id, i) => id === ids[i])) continue;
    if (key !== favorites) voice.id = next[0];
    if (proof === 'documents') {
      converted[key] = marked(key, parsed, 'scoped');
    } else {
      converted[key] = JSON.stringify(key === favorites ? next : parsed);
      if (proof && next.some(looksScoped)) {
        proof.next['v2:' + fingerprint(key, evidenceValue(key, converted[key], next))] = 'scoped';
      }
    }
  }
  return converted;
}

/** Convert before unknown-key filtering. Never borrow missing fields from the receiving computer. */
export function convertCompatibleBackup(source: FlatSettings) {
  // section() fills in missing fields for older files. Reject a damaged
  // account before that can turn an invalid value into a deliberate clear.
  const invalid = (prefix: string, defaults: FlatSettings) => Object.entries(defaults).some(([field, fallback]) =>
    prefix + field in source && coerceSetting(source[prefix + field], fallback) === undefined);
  if (invalid('compatible.', DEFAULTS.compatible) || invalid(old, oldDefaults)) {
    const report = { official: false, conflict: false };
    // No server was selected. Preserve proven scoped voices but never
    // attach a legacy name to a guessed destination (#468).
    const settings = { ...source, ...convertChoices(source, report, '', choiceFormat(source, '')) };
    const ignored = Object.keys(source).filter(key => compatibleKeys.includes(key) || oldKeys.includes(key));
    for (const key of ignored) delete settings[key];
    return { settings, report, ignored };
  }
  const report = select(source);
  const setup = selectedSetup(source, report);
  const prefix = voicePrefix(setup);
  const result = { ...source, ...convertChoices(source, report, prefix, choiceFormat(source, prefix)) };
  if (oldKeys.some(key => key in source) || compatibleKeys.some(key => key in source)) {
    for (const key of oldKeys) delete result[key];
    for (const [field, value] of Object.entries(setup)) result['compatible.' + field] = value;
  }
  return { settings: result, report, ignored: [] };
}

// Mark original names that already resemble a scoped ID before converting
// anything. Once prepared, a scoped spelling without its own evidence is
// ambiguous. Replacing a row or changing speed cannot affect its neighbors.
function prepareDocuments(source: Record<string, unknown>, keys: string[], pending: Checkpoint, previous: TaggedRows | undefined,
  write: (key: string, value: string) => void): void {
  for (const key of keys) {
    const choice = readChoice(key, source[key]);
    if (!choice || !looksScoped(choice.voice?.id)) continue;
    const { raw, parsed, voice } = choice;
    if (takeDocumentEvidence(key, parsed)) continue;
    const status = (previous && priorEvidence(previous, fingerprint(key, raw))) ?? pending.format;
    if (!status || (status === 'legacy-tags' && scopedVoice.exec(voice.id)?.[1] === ':')) continue;
    const value = marked(key, parsed, status === 'raw' ? 'raw' : 'scoped');
    write(key, value);
    source[key] = value;
  }
}

/** ADR 0031. Keep the decision through retries. Cleanup needs no choice evidence. */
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
  let pending: Checkpoint = typeof state === 'string' && state
    ? JSON.parse(state)
    : { ...select(source), stamp: Math.max(1, ...oldKeys.map(key => sync.stamps[key] ?? 0)) };
  // An earlier build may already have written evidence for the whole
  // library. Leave that marker read-only until its last batch is verified.
  const previous = pending.tags ?? pending.batch?.tags;
  delete pending.tags;
  const progress = previous ? legacyProgress : COMPATIBLE_MIGRATION;
  const saved = previous && prefs.get(progress);
  if (typeof saved === 'string' && saved) pending = JSON.parse(saved);
  // A prior batch may already have converted some names. Its original
  // format proves nothing about a row without an individual fingerprint.
  if (pending.batch) {
    delete pending.batch;
    delete pending.format;
  }
  const report = { official: pending.official, conflict: pending.conflict };
  const write = (key: string, value: SettingValue) => {
    prefs.set(P + key, value);
    if (prefs.get(P + key) !== value) {
      throw Error('Could not verify migrated setting ' + key);
    }
  };
  const save = (key: string, value: string) => {
    prefs.set(key, value);
    if (prefs.get(key) !== value) throw Error('Cannot checkpoint the OpenAI migration.');
  };
  if (!pending.cleanup) {
    const setup = selectedSetup(source, report);
    // A retry after the sync state write may no longer have the original
    // switch. Only the retained setup's clock can guard its Disable.
    if (report.official) pending.undatedSwitch ??= !!sync.undatedDisables?.includes('openai-official');
    // A change of address before retry must not move unwritten choices.
    pending.prefix ??= voicePrefix(setup);
    if (!state) pending.format = choiceFormat(source, pending.prefix);
    const globals = { [DEFAULT_VOICE_KEY]: source[DEFAULT_VOICE_KEY], [favorites]: source[favorites], [memory]: source[memory] };
    const tags: TaggedRows = {};
    const changes = convertChoices(globals, report, pending.prefix, pending.globals ? undefined : pending.format,
      { previous: pending.globals ?? previous, next: tags });
    const keys = Object.keys(source).filter(key => isDocumentVoiceKey(key)
      && /^(compatible|openai-official)::/.test(readChoice(key, source[key])?.voice?.id ?? '')).sort();
    if (!state && !oldKeys.some(held) && !keys.length && !Object.keys(changes).length) {
      prefs.set(COMPATIBLE_MIGRATION, 'done');
      return null;
    }
    pending.globals = tags;
    save(progress, JSON.stringify(pending));
    if (!pending.prepared) {
      prepareDocuments(source, keys, pending, previous, write);
      pending.prepared = true;
      save(progress, JSON.stringify(pending));
    }
    if (report.official) writeCompatible(setup, section(source, 'compatible.', DEFAULTS.compatible), write);
    for (const [key, value] of Object.entries(changes)) write(key, value);
    for (let i = 0; i < keys.length; i += BATCH_SIZE) {
      const batch = Object.fromEntries(keys.slice(i, i + BATCH_SIZE).map(key => [key, source[key]]));
      const converted = convertChoices(batch, report, pending.prefix, undefined, 'documents');
      for (const [key, value] of Object.entries(converted)) {
        write(key, value);
        source[key] = value;
      }
    }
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
    save(COMPATIBLE_MIGRATION, cleanup);
  }
  for (const [key, value] of Object.entries(source)) {
    if (!isDocumentVoiceKey(key) || typeof value !== 'string' || !value.includes('"compatibleTransfer"')) continue;
    const choice = readChoice(key, value);
    if (choice && takeDocumentEvidence(key, choice.parsed)) write(key, JSON.stringify(choice.parsed));
  }
  if (prefs.get(legacyProgress)) {
    if (prefs.clear) prefs.clear(legacyProgress);
    else prefs.set(legacyProgress, '');
    if (prefs.get(legacyProgress)) throw Error('Could not clear the Compatible migration progress.');
  }
  for (const key of oldKeys) {
    if (!held(key)) continue;
    if (prefs.clear) {
      prefs.clear(P + key);
      if (prefs.has?.(P + key)) throw Error('Could not clear retired setting ' + key);
    } else prefs.set(P + key, oldDefaults[key.slice(old.length) as keyof typeof oldDefaults]);
  }
  save(COMPATIBLE_MIGRATION, 'done');
  return report;
}
