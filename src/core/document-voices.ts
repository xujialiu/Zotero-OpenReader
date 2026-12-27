import { validVoiceId } from './providers/model-voices';
import { PREF_PREFIX, type PrefsBackend } from './settings';
import { exportDocument, localDocumentValue, readLocalDocument, documentEditTime, documentTime, type DocumentTimeSource } from './settings-values';

export interface VoiceChoice { id: string; lang: string }
export interface DocumentVoice { voice: VoiceChoice; manual: boolean; ts: number }
export const DEFAULT_VOICE_KEY = 'readAloud.defaultVoice';
export const DOCUMENT_VOICE_BRANCH = 'documentVoices.';
export const DOCUMENT_VOICE_CHANGED = 'zotero-tts.documentVoiceChanged';

export function parseVoice(value: unknown): VoiceChoice | null {
  if (!value || typeof value !== 'object') return null;
  const { id, lang } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !validVoiceId(id)) return null;
  return typeof lang === 'string' && /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(lang)
    ? { id, lang } : null;
}

function json(value: unknown): unknown {
  try { return typeof value === 'string' ? JSON.parse(value) : null; } catch { return null; }
}

export function readDefaultVoice(prefs: PrefsBackend): VoiceChoice | null {
  return parseVoice(json(prefs.get(PREF_PREFIX + DEFAULT_VOICE_KEY)));
}

export function writeDefaultVoice(prefs: PrefsBackend, voice: VoiceChoice | null): void {
  if (voice && !parseVoice(voice)) throw new Error('Invalid default voice');
  prefs.set(PREF_PREFIX + DEFAULT_VOICE_KEY, voice ? JSON.stringify(voice) : '');
}

export function isDocumentVoiceKey(key: string): boolean {
  return /^documentVoices\.(?:user|group-[1-9]\d*)\/[A-Z0-9]{8}$/.test(key);
}

export function parseDocumentVoice(value: unknown, source: DocumentTimeSource = 'incoming'): DocumentVoice | null {
  const raw = json(value);
  if (!raw || typeof raw !== 'object') return null;
  const { voice, manual } = raw as Record<string, unknown>;
  const ts = documentTime(raw as Record<string, unknown>, source);
  const choice = parseVoice(voice);
  return choice && typeof manual === 'boolean' && ts !== null
    ? { voice: choice, manual, ts } : null;
}

/** Positive means a wins. Manual intent outranks initialization; ties converge. */
export function compareDocumentVoices(a: DocumentVoice, b: DocumentVoice): number {
  const left = JSON.stringify(a.voice), right = JSON.stringify(b.voice);
  return Number(a.manual) - Number(b.manual) || a.ts - b.ts || (left < right ? -1 : left > right ? 1 : 0);
}

export function documentVoiceSettings(prefs: PrefsBackend, target: 'sync' | 'backup' = 'sync'): Record<string, string> {
  const values: Record<string, string> = {};
  for (const full of prefs.keys?.(PREF_PREFIX + DOCUMENT_VOICE_BRANCH) ?? []) {
    const key = full.slice(PREF_PREFIX.length);
    if (!isDocumentVoiceKey(key)) continue;
    const raw = prefs.get(full);
    const record = readLocalDocument(prefs, full, parseDocumentVoice, raw);
    if (record) values[key] = exportDocument(record, JSON.stringify, target, raw);
  }
  return values;
}

export function createDocumentVoices(prefs: PrefsBackend, now = Date.now) {
  function key(document: string): string {
    const name = DOCUMENT_VOICE_BRANCH + document;
    if (!isDocumentVoiceKey(name)) throw new Error('Invalid document voice identity');
    return PREF_PREFIX + name;
  }
  function get(document: string): DocumentVoice | null { return readLocalDocument(prefs, key(document), parseDocumentVoice); }
  function save(document: string, voice: VoiceChoice, manual: boolean): DocumentVoice {
    if (!parseVoice(voice)) throw new Error('Invalid document voice');
    const { ts, order } = documentEditTime(prefs, key(document), parseDocumentVoice, now());
    const record = { voice, manual, ts };
    prefs.set(key(document), localDocumentValue(JSON.stringify(record), ts, { order }));
    // Dynamic keys cannot be registered in advance. One pulse drives debounce,
    // while the record's timestamp (not the pulse) carries the choice's age.
    const pulse = PREF_PREFIX + 'documentVoiceChanged';
    prefs.set(pulse, String(Number(prefs.get(pulse) || 0) + 1));
    return record;
  }
  return {
    get,
    open(document: string): DocumentVoice | null {
      const existing = get(document);
      if (existing) return existing;
      const voice = readDefaultVoice(prefs);
      return voice ? save(document, voice, false) : null;
    },
    choose(document: string, voice: VoiceChoice): DocumentVoice { return save(document, voice, true); },
  };
}
