import { pdfLocator, PDF_POSITION_FORMAT } from '../core/document-id/pdf';
import type { DocumentRow } from './position-store';
import { nextPositionTime, validPositionTime, type PositionEntry } from './read-aloud-position';
import type { SharedCapture } from './sdt-anchor';
import { locatorPath, type SharedItem } from './xujialiu-positions-file';

/**
 * This machine's side of the Positions File (docs/spec/SYNC-FORMAT.md,
 * section 6): which Document Id each EPUB or PDF attachment has, and the one shared
 * item held per document — written here when the sampler records a sentence
 * or a native row newer than the item is derived when its reader opens, or
 * adopted from the file when a phone read further.
 *
 * A document is named — its Document Id computed from its file (`identify`,
 * async, index.ts) and rechecked — when its reader opens (`name`, issue #129),
 * so that an item a phone wrote for a book never read on this machine has a
 * holder before the open's sync offers it; a resume asks `name` too, in case
 * the key lands before the id does. Before 1.14.2 only a sentence read here,
 * a native row derived after the upgrade, or the backfill named one, and a
 * book read on the phone alone was never adopted.
 *
 * The sampler (position-sync.ts) stays synchronous and knows nothing about
 * ids: it hands over `(lib, key, locator + anchor, ts)` and moves on. The
 * first sentence of an attachment this session may still arrive before its
 * id does; the latest capture per attachment waits for the id and is written
 * then, and every later capture of an attachment whose id is known is
 * written at once. An attachment `identify` could not name — an unsupported format, a
 * file that is not a ZIP, a missing file — is not asked about again this
 * session until its reader opens again.
 *
 * The store (position-store.ts) persists both maps; nothing here is awaited
 * by anything that speaks. The transport (xujialiu-positions-transport.ts)
 * reads `list()` and offers `adopt()`; the resume path (index.ts) asks
 * `itemFor()` whether a phone's place is newer than this machine's own row.
 *
 * The stamp rule is the spec's 6.6: `at = max(now, previous.at + 1)`, so a
 * machine with a slow clock still outranks the item it adopted the moment it
 * reads on. A derived row is not a new position (6.9): it keeps the row's own
 * time and is written only when that is newer than the item held at the
 * write, never above it. The caller checks before it awaits the document
 * analysis, and the open's sync may adopt a phone's newer item meanwhile
 * (issue #138), so `derived` checks again.
 */

export interface DocumentPositionsDeps {
  /** The Document Id of an attachment, from its file; null when it is unsupported or cannot be named. Reads the file, so it is async. */
  identify(lib: number, key: string): Promise<string | null>;
  nativeStamp?(lib: number, key: string): number | undefined;
  saveDocument(row: DocumentRow): void;
  saveSharedPosition(item: SharedItem): void;
  /** This machine's Device Name for the stamp: the machine id. */
  device(): string;
  now(): number;
  error(e: unknown): void;
}

export interface DocumentPositionsStats {
  documents: number;
  items: number;
  /** Attachments whose id is being computed, or waiting for it with a capture in hand. */
  identifying: number;
  /** Attachments `identify` could not name this session. */
  unnamed: number;
  /** Items this session took from the file. */
  adopted: number;
  lastError: string | null;
}

export interface DocumentPositions {
  /** Seed from the store, once, after it opened. */
  load(loaded: { documents: DocumentRow[]; positions: SharedItem[] }): void;
  /** Name an attachment now — its reader opened, or a resume is about to pull: recheck the file on open, sharing an in-flight identification with captures and resume. */
  name(lib: number, key: string, recheck?: boolean, reader?: object): Promise<string | null>;
  /** A previous reader may still be open on a different edition of this attachment. */
  isCurrentReader(reader: unknown, lib: number, key: string): boolean;
  /** A window still reading while a duplicate opens. Save only if both identify the same book. */
  deferCapture(reader: object, entry: PositionEntry, capture: SharedCapture | null, confirm: (stamp: number) => boolean): void;
  /** Sampling can also be waiting for an earlier reader's own file read. */
  checking(lib: number, key: string, reader?: unknown): boolean;
  retiredThrough(lib: number, key: string): number | undefined;
  incomingEdition(entry: PositionEntry): 'current' | 'retired' | 'unknown';
  /** The sampler recorded a new sentence: the shared half, stamped and written, once the attachment's id is known. */
  recorded(lib: number, key: string, capture: SharedCapture, at: number, confirm?: (stamp: number) => boolean): void;
  /** A native row's place, derived when its reader opened: written at the row's own time, only for a named attachment and only when newer than the item held now; true when written. */
  derived(lib: number, key: string, capture: SharedCapture, at: number): boolean;
  /** Every item this machine holds — the transport's `local()`. */
  list(): SharedItem[];
  /** One item from the file: taken when this machine holds its document and it is strictly newer than what is held. */
  adopt(item: SharedItem): boolean;
  /** The item held for an attachment's document, or null. */
  itemFor(lib: number, key: string): SharedItem | null;
  /** The Document Id known for an attachment, or null. */
  documentIdOf(lib: number, key: string): string | null;
  /** The upgrade's one-time pass: name every listed attachment that has no id yet (index.ts lists the EPUBs with a native row). */
  backfill(attachments: readonly { lib: number; key: string }[]): Promise<{ identified: number; unnamed: number }>;
  stats(): DocumentPositionsStats;
}

export function createDocumentPositions(deps: DocumentPositionsDeps): DocumentPositions {
  const byAttachment = new Map<string, DocumentRow>();
  const byId = new Map<string, SharedItem>();
  /** Which attachments hold each document: one book can be two attachments (spec's default; two rows adopt one item). */
  const holders = new Map<string, Set<string>>();
  // Keep the previous binding only for comparison after a failed recheck.
  const priorBindings = new Map<string, DocumentRow>();
  // Each new reader checks its own file. Keep only the check, never a
  // strong reference to the window. Duplicates may prove to be the same book.
  interface Check {
    key: string;
    previousStamp?: number;
    id?: string | null;
    resolved?: (id: string | null) => void;
  }
  const checks = new Map<string, Check>();
  const readers = new WeakMap<object, Check>();
  const identifying = new Map<string, Promise<string | null>>();
  const unnamed = new Set<string>();
  // Two attachments may turn out to be the same book. Order local
  // readings when observed, independently of file I/O and peer clocks.
  interface Reading {
    order: number;
    capture: SharedCapture | null;
    at: number;
    check?: Check;
    confirm?: (stamp: number) => boolean;
  }
  let order = 0;
  const lastReading = new Map<string, number>(); // by Document Id
  const waiting = new Map<string, Reading>(); // by attachment
  const continuing = new Map<string, Reading & { check: Check }>();
  let adopted = 0;
  let lastError: string | null = null;

  const keyOf = (lib: number, key: string) => lib + '/' + key;

  function report(e: unknown): void {
    lastError = String(e);
    try {
      deps.error(e);
    } catch {
      // Reporting must never be the thing that throws
    }
  }

  function remember(row: DocumentRow): void {
    const k = keyOf(row.lib, row.key);
    const before = byAttachment.get(k);
    if (before && before.documentId !== row.documentId) holders.get(before.documentId)?.delete(k);
    byAttachment.set(k, row);
    let set = holders.get(row.documentId);
    if (!set) {
      set = new Set();
      holders.set(row.documentId, set);
    }
    set.add(k);
  }

  function saveBinding(row: DocumentRow): void {
    remember(row);
    try {
      deps.saveDocument(row);
    } catch (e) {
      report(e);
    }
  }

  // The earlier window can close before either file read finishes. Commit
  // its copied sentence only once both checks identify the same book (#650).
  function confirmContinuation(k: string): void {
    const pending = continuing.get(k);
    if (!pending) return;
    const id = checks.get(k)?.id;
    if (id === undefined || (id && pending.check.id === undefined)) return;
    continuing.delete(k);
    if (id && pending.check.id === id) publish(id, pending);
  }

  /** Reuse only an identity checked in this session. A reader open requests a fresh check. */
  function ensureId(lib: number, key: string, recheck = false, reader?: object): Promise<string | null> {
    const k = keyOf(lib, key);
    const known = byAttachment.get(k) ?? priorBindings.get(k);
    const running = identifying.get(k);
    const prior = checks.get(k);
    // Rendering the same toolbar again cannot rebind a stale window.
    const opened = reader && readers.get(reader);
    if (opened?.key === k) return opened === prior && running ? running : Promise.resolve(opened.id ?? null);
    if (!recheck && running) return running;
    if (!recheck && prior?.id) return Promise.resolve(prior.id);
    if (!recheck && unnamed.has(k)) return Promise.resolve(null);
    // Until the new file has been identified, no capture or resume may use
    // the previous binding. Its shared item remains in byId for that edition.
    unnamed.delete(k);
    const previousStamp = running ? prior?.previousStamp : deps.nativeStamp?.(lib, key);
    const check: Check = { key: k, previousStamp };
    checks.set(k, check);
    if (reader) readers.set(reader, check);
    if (known) {
      priorBindings.set(k, known);
      byAttachment.delete(k);
      holders.get(known.documentId)?.delete(k);
    }
    const promise = (async () => {
      let id: string | null = null;
      try {
        id = await deps.identify(lib, key);
      } catch (e) {
        report(e);
      }
      check.id = id;
      if (checks.get(k) !== check) {
        confirmContinuation(k);
        check.resolved?.(id);
        delete check.resolved;
        return null;
      }
      const latest = waiting.get(k);
      waiting.delete(k);
      // A desktop row may already have been written during a superseded
      // check. It can seed this book only if both reads agree (#598).
      const earlier = latest?.check;
      const unverified = earlier && earlier.id !== id;
      if (id) {
        priorBindings.delete(k);
        const row: DocumentRow = known?.documentId === id ? known : { lib, key, documentId: id, publicationId: null, identifiedAt: deps.now() };
        if (known && known.documentId !== id) {
          row.previousDocumentId = known.documentId;
          // A capture made during the check belongs to the new book.
          // Remember only the old row, even after a restart or a new GET.
          const cutoff = Math.max(known.retiredThrough ?? -Infinity, previousStamp ?? -Infinity);
          if (Number.isFinite(cutoff)) row.retiredThrough = cutoff;
        }
        if (unverified && latest) {
          saveBinding({ ...row, retiredThrough: Math.max(row.retiredThrough ?? -Infinity, latest.at) });
          // A duplicate can finish first. Restore the row only on proof
          // of the same edition. publish also checks for intervening reads.
          if (earlier.id === undefined) {
            earlier.resolved = earlierId => {
              if (earlierId !== id || checks.get(k) !== check) return;
              saveBinding(row);
              publish(id, latest);
            };
          }
        } else if (row !== known) saveBinding(row);
        else remember(row);
      } else {
        unnamed.add(k);
      }
      confirmContinuation(k);
      if (id && latest && !unverified) publish(id, latest);
      return id;
    })().finally(() => {
      if (checks.get(k) === check) identifying.delete(k);
    });
    identifying.set(k, promise);
    return promise;
  }

  function publish(id: string, reading: Reading): void {
    if (reading.order <= (lastReading.get(id) ?? 0)) return;
    if (write(id, reading.capture, reading.at, reading.confirm)) lastReading.set(id, reading.order);
  }

  function write(id: string, capture: SharedCapture | null, at: number, confirm?: (stamp: number) => boolean): boolean {
    const held = byId.get(id);
    const stamp = nextPositionTime(at, held?.stamp.at);
    if (stamp === null) {
      report(new Error('zotero-tts: cannot advance shared Position timestamp'));
      return false;
    }
    // Only now do we know which edition's clock the waiting capture must
    // outrank. Check the exact native row before publishing either change.
    if (confirm && !confirm(stamp)) return false;
    if (!capture) return true; // The reader supplied only a desktop selector.
    const item: SharedItem = {
      id,
      format: capture.format ?? 'epub',
      publicationId: null,
      locator: capture.locator,
      anchor: capture.anchor,
      // The caller's `at` is when speech stopped there — now for the
      // sampler, the native row's own time for a derived row, which
      // `derived` has found newer — and never below the item it replaces
      // (spec 6.6)
      stamp: { at: stamp, device: deps.device() },
    };
    byId.set(id, item);
    try {
      deps.saveSharedPosition(item);
    } catch (e) {
      report(e);
    }
    return true;
  }

  return {
    load: (loaded) => {
      for (const row of loaded.documents) remember(row);
      for (const item of loaded.positions) byId.set(item.id, item);
    },
    name: ensureId,
    isCurrentReader: (reader, lib, key) => {
      const opened = reader && typeof reader === 'object' ? readers.get(reader) : undefined;
      if (!opened) return true;
      const k = keyOf(lib, key);
      const current = checks.get(k);
      // With no identified edition at all, keep sampling native-only
      // readers. An idle duplicate must not suppress the speaking one.
      if (opened.id === null && current?.id === null && !priorBindings.has(k)) return true;
      return current === opened || (!!opened.id && opened.id === current?.id);
    },
    deferCapture: (reader, entry, capture, confirm) => {
      const k = keyOf(entry.lib, entry.key);
      const source = readers.get(reader);
      if (source?.key !== k || (source.id !== undefined && !identifying.has(k))) return;
      continuing.set(k, { check: source, order: ++order, capture, at: entry.ts, confirm });
    },
    checking: (lib, key, reader) => {
      const k = keyOf(lib, key);
      const source = reader && typeof reader === 'object' ? readers.get(reader) : undefined;
      return identifying.has(k) || (source?.key === k && source.id === undefined);
    },
    retiredThrough: (lib, key) => {
      const k = keyOf(lib, key);
      return (byAttachment.get(k) ?? priorBindings.get(k))?.retiredThrough;
    },
    incomingEdition: ({ lib, key, pos, ts }) => {
      const k = keyOf(lib, key);
      const row = byAttachment.get(k) ?? priorBindings.get(k);
      // A schema 4/5 cutoff proves replacement even without an old ID.
      if (!row || (!row.previousDocumentId && row.retiredThrough === undefined)) return 'current';
      // A shared stamp can belong to a phone. Require the desktop CFI to
      // name the same block as the paired item and reject ties across editions.
      const previous = row.previousDocumentId ? byId.get(row.previousDocumentId) : undefined;
      const current = byId.get(row.documentId);
      const old = previous?.stamp.at === ts;
      const fresh = current?.stamp.at === ts;
      if (old === fresh) return 'unknown';
      const paired = old ? previous : current;
      if (paired?.format === PDF_POSITION_FORMAT) {
        // Only desktops publish a paired native point. A Block locator
        // from a phone cannot establish the edition of a desktop row.
        const loc = pdfLocator(paired.locator);
        if (!loc || loc.blockStart || loc.page !== (pos as { pageIndex?: unknown })?.pageIndex) return 'unknown';
        return old ? 'retired' : 'current';
      }
      const value = (pos as { value?: unknown })?.value;
      const path = typeof value === 'string' && locatorPath(value);
      const block = paired && locatorPath(paired.locator);
      if (!path || !block || !paired?.anchor.exact.trim() ||
        !(path === block || path.startsWith(block + '/') || path.startsWith(block + ','))) return 'unknown';
      return old ? 'retired' : 'current';
    },
    recorded: (lib, key, capture, at, confirm) => {
      const k = keyOf(lib, key);
      continuing.delete(k); // A newer reading in the current window wins.
      const known = byAttachment.get(k);
      if (known && checks.get(k)?.id === known.documentId) {
        publish(known.documentId, { order: ++order, capture, at });
        return;
      }
      if (unnamed.has(k)) return;
      void ensureId(lib, key);
      waiting.set(k, { order: ++order, capture, at, confirm, check: checks.get(k) });
    },
    derived: (lib, key, capture, at) => {
      const known = byAttachment.get(keyOf(lib, key));
      if (!known || at <= (known.retiredThrough ?? -Infinity)) return false;
      const held = byId.get(known.documentId);
      if (held && held.stamp.at >= at) return false;
      // The same selector may still resolve in the new edition. Derivation
      // must never transfer a paired quotation from the preceding edition.
      const previous = known.previousDocumentId && byId.get(known.previousDocumentId);
      if (previous && previous.stamp.at === at && previous.locator === capture.locator
        && previous.anchor.exact === capture.anchor.exact) return false;
      return write(known.documentId, capture, at);
    },
    list: () => [...byId.values()],
    adopt: (item) => {
      if (!validPositionTime(item.stamp.at)) return false;
      const set = holders.get(item.id);
      if (!set || set.size === 0) return false;
      const held = byId.get(item.id);
      if (held && held.stamp.at >= item.stamp.at) return false;
      byId.set(item.id, item);
      adopted++;
      try {
        deps.saveSharedPosition(item);
      } catch (e) {
        report(e);
      }
      return true;
    },
    itemFor: (lib, key) => {
      const row = byAttachment.get(keyOf(lib, key));
      return row ? (byId.get(row.documentId) ?? null) : null;
    },
    documentIdOf: (lib, key) => byAttachment.get(keyOf(lib, key))?.documentId ?? null,
    backfill: async (attachments) => {
      let identified = 0;
      let missed = 0;
      for (const { lib, key } of attachments) {
        if (byAttachment.has(keyOf(lib, key))) continue;
        // One at a time: a library of EPUBs read in parallel would hold
        // every file in memory at once
        const id = await ensureId(lib, key);
        if (id) identified++;
        else missed++;
      }
      return { identified, unnamed: missed };
    },
    stats: () => ({
      documents: byAttachment.size,
      items: byId.size,
      identifying: new Set([...identifying.keys(), ...waiting.keys()]).size,
      unnamed: unnamed.size,
      adopted,
      lastError,
    }),
  };
}
