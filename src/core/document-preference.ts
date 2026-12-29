import { sha256Hex } from './document-id/sha256';

// Gecko limits each string preference to 1 MiB (#14). A valid list can
// occupy all of it before adding local clock or upload information.
export const PREF_BYTES = 1_048_576;
type Reader = { get(key: string): unknown };
type Store = Reader & { set(key: string, value: string): void };

function metadataKey(key: string): string {
  return key.replace('documentReplacements.', 'webdav.replacementClock.');
}

function fingerprint(value: string): string {
  return sha256Hex(new TextEncoder().encode(value)).slice(0, 24);
}

// Skip the additional lookup for small records. Even three UTF-8 bytes
// per UTF-16 unit plus all the metadata fit below a quarter million units.
function mayOverflow(key: string, value: unknown): value is string {
  return typeof value === 'string' && value.length * 4 >= PREF_BYTES && key.includes('documentReplacements.');
}

export function readDocumentPreference(prefs: Reader, key: string): unknown {
  const value = prefs.get(key);
  if (!mayOverflow(key, value)) return value;
  const saved = prefs.get(metadataKey(key));
  if (typeof saved !== 'string' || !saved) return value;
  try {
    const { digest, observed, shared, attempt, order } = JSON.parse(saved);
    if (digest === fingerprint(value)) return JSON.stringify({ ...JSON.parse(value), observed, shared, attempt, order });
  } catch { /* Ignore stale or unreadable local metadata. */ }
  return value;
}

export function writeDocumentPreference(prefs: Store, key: string, value: string): void {
  if (!mayOverflow(key, value) || new TextEncoder().encode(value).length <= PREF_BYTES) {
    prefs.set(key, value);
    if (key.includes('documentReplacements.')) {
      const side = metadataKey(key);
      if (prefs.get(side) && prefs.get(key) === value) prefs.set(side, '');
    }
    return;
  }
  // Only spill metadata, never the text. Bind it to the exact stored bytes
  // so an interrupted change cannot transfer a receipt to another list.
  const { observed, shared, attempt, order, ...record } = JSON.parse(value);
  const content = JSON.stringify(record);
  const side = metadataKey(key);
  const prior = prefs.get(side);
  const meta = JSON.stringify({ digest: fingerprint(content), observed, shared, attempt, order });
  prefs.set(side, meta);
  if (prefs.get(side) !== meta) throw Error('Could not save the replacement list history.');
  try {
    if (prefs.get(key) !== content) prefs.set(key, content);
    if (prefs.get(key) !== content) throw Error('Could not save the replacement list.');
  } catch (error) {
    prefs.set(side, typeof prior === 'string' ? prior : '');
    throw error;
  }
}
