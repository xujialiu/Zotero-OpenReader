import { readDocumentPreference, writeDocumentPreference } from './document-preference';
import {
  parseDocumentReplacements,
  parseReplacements,
  serializeDocumentReplacements,
  serializeReplacements,
  type DocumentReplacements,
  type Replacement,
} from './replacements';
import { PREF_PREFIX, type PrefsBackend } from './settings';
import { exportDocument, localDocumentValue, readLocalDocument, documentEditTime } from './settings-values';

/**
 * Where the replacements live (issue #237). The global list is one setting,
 * `readAloud.replacements`, carried whole by the backup and the sync. Each
 * document's list is a record of its own under `documentReplacements.`,
 * keyed like the Document voice (`user/KEY`, `group-N/KEY`), with the time
 * it was set: the sync takes the newer record, an emptied list included.
 */

export const GLOBAL_REPLACEMENTS_KEY = 'readAloud.replacements';
export const DOCUMENT_REPLACEMENTS_BRANCH = 'documentReplacements.';
/** The pulse a document's save writes, as Zotero.Prefs.registerObserver wants it: records have dynamic keys. */
export const DOCUMENT_REPLACEMENTS_CHANGED = 'zotero-tts.documentReplacementsChanged';

export function readGlobalReplacements(prefs: PrefsBackend): Replacement[] {
  return parseReplacements(prefs.get(PREF_PREFIX + GLOBAL_REPLACEMENTS_KEY));
}

export function writeGlobalReplacements(prefs: PrefsBackend, rows: readonly Replacement[]): void {
  prefs.set(PREF_PREFIX + GLOBAL_REPLACEMENTS_KEY, serializeReplacements(rows));
}

export function isDocumentReplacementsKey(key: string): boolean {
  return /^documentReplacements\.(?:user|group-[1-9]\d*)\/[A-Z0-9]{8}$/.test(key);
}

/** Every document's record, keyed as the backup and the sync carry them. */
export function documentReplacementSettings(prefs: PrefsBackend, target: 'sync' | 'backup' = 'sync'): Record<string, string> {
  const values: Record<string, string> = {};
  for (const full of prefs.keys?.(PREF_PREFIX + DOCUMENT_REPLACEMENTS_BRANCH) ?? []) {
    const key = full.slice(PREF_PREFIX.length);
    if (!isDocumentReplacementsKey(key)) continue;
    const raw = readDocumentPreference(prefs, full);
    const record = readLocalDocument(prefs, full, parseDocumentReplacements, raw);
    if (record) values[key] = exportDocument(record, serializeDocumentReplacements, target, raw);
  }
  return values;
}

/** Positive means a wins: the newer record, then a fixed order of the content so two computers converge on a tie. */
export function compareDocumentReplacements(a: DocumentReplacements, b: DocumentReplacements): number {
  const left = serializeReplacements(a.rows), right = serializeReplacements(b.rows);
  return a.ts - b.ts || (left < right ? -1 : left > right ? 1 : 0);
}

export function createDocumentReplacements(prefs: PrefsBackend, now = Date.now) {
  function key(document: string): string {
    const name = DOCUMENT_REPLACEMENTS_BRANCH + document;
    if (!isDocumentReplacementsKey(name)) throw new Error('Invalid document identity');
    return PREF_PREFIX + name;
  }
  function get(document: string): DocumentReplacements | null {
    return readLocalDocument(prefs, key(document), parseDocumentReplacements);
  }
  return {
    get,
    rows(document: string | null): Replacement[] {
      return document ? get(document)?.rows ?? [] : [];
    },
    save(document: string, rows: readonly Replacement[]): DocumentReplacements {
      const { ts, order } = documentEditTime(prefs, key(document), parseDocumentReplacements, now());
      const record = { rows: [...rows], ts };
      writeDocumentPreference(prefs, key(document), localDocumentValue(serializeDocumentReplacements(record), ts, { order }));
      const pulse = PREF_PREFIX + 'documentReplacementsChanged';
      prefs.set(pulse, String(Number(prefs.get(pulse) || 0) + 1));
      return record;
    },
  };
}
