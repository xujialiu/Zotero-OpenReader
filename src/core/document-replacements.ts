import { PREF_BYTES, readDocumentPreference, writeDocumentPreference } from './document-preference';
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

export class ReplacementListTooLarge extends Error {}

interface ReplacementEdits {
  global?: readonly Replacement[];
  document?: { id: string; rows: readonly Replacement[] };
}

export function createDocumentReplacements(prefs: PrefsBackend, now = Date.now, log?: (error: unknown) => void) {
  function key(document: string): string {
    const name = DOCUMENT_REPLACEMENTS_BRANCH + document;
    if (!isDocumentReplacementsKey(name)) throw new Error('Invalid document identity');
    return PREF_PREFIX + name;
  }
  function get(document: string): DocumentReplacements | null {
    return readLocalDocument(prefs, key(document), parseDocumentReplacements);
  }
  // A scope move is one edit. Zotero calls observers synchronously inside
  // set(), including on rollback. Only publish the completed edit (#547).
  let pending: Set<() => void> | null = null;
  function observe(name: string, handler: () => void): () => void {
    if (name !== DOCUMENT_REPLACEMENTS_CHANGED && name !== 'zotero-tts.' + GLOBAL_REPLACEMENTS_KEY) return handler;
    return () => {
      if (pending) pending.add(handler);
      else handler();
    };
  }

  function saveLists({ document, global }: ReplacementEdits): DocumentReplacements | undefined {
    // Prepare the actual values, including the clock side preference for a
    // full-size document. Even a timestamp repair must stay in the draft.
    const writes = new Map<string, string>();
    const draft = {
      get: (name: string) => writes.get(name) ?? prefs.get(name),
      set: (name: string, value: string) => {
        if (new TextEncoder().encode(value).length > PREF_BYTES) throw new ReplacementListTooLarge('Replacement list too large');
        writes.set(name, value);
      },
    };
    let record: DocumentReplacements | undefined;
    if (document) {
      const name = key(document.id);
      const { ts, order } = documentEditTime(draft, name, parseDocumentReplacements, now());
      record = { rows: [...document.rows], ts };
      writeDocumentPreference(draft, name, localDocumentValue(serializeDocumentReplacements(record), ts, { order }));
      const pulse = PREF_PREFIX + 'documentReplacementsChanged';
      draft.set(pulse, String(Number(prefs.get(pulse) || 0) + 1));
    }
    if (global) draft.set(PREF_PREFIX + GLOBAL_REPLACEMENTS_KEY, serializeReplacements(global));

    const undo: (() => void)[] = [];
    const notifications = new Set<() => void>();
    pending = notifications;
    try {
      for (const [name, value] of writes) {
        const before = prefs.get(name);
        if (before === value) continue;
        const clear = before === undefined || prefs.has?.(name) === false;
        undo.push(() => {
          if (prefs.get(name) === before) return;
          if (clear && prefs.clear) prefs.clear(name);
          else prefs.set(name, before);
          if (prefs.get(name) !== before) throw Error('Could not restore the previous replacements.');
        });
        prefs.set(name, value);
        if (prefs.get(name) !== value) throw Error('Could not save replacements.');
      }
    } catch (error) {
      for (const restore of undo.reverse()) {
        try { restore(); } catch (failure) { log?.(failure); }
      }
      throw error;
    } finally {
      pending = null;
    }
    for (const notify of notifications) {
      try { notify(); } catch (error) { log?.(error); }
    }
    return record;
  }
  return {
    get,
    observe,
    saveLists,
    rows(document: string | null): Replacement[] {
      return document ? get(document)?.rows ?? [] : [];
    },
    save(document: string, rows: readonly Replacement[]): DocumentReplacements {
      return saveLists({ document: { id: document, rows } })!;
    },
  };
}
