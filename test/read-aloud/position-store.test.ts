import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  createPositionStore,
  RETRY_MS,
  SCHEMA_VERSION,
  type PositionDatabase,
  type PositionStoreDeps,
} from '../../src/read-aloud/position-store';
import type { PositionEntry } from '../../src/read-aloud/read-aloud-position';
import { createPositionSync } from '../../src/read-aloud/position-sync';
import { parsePositions, serializePositions } from '../../src/read-aloud/position-file';

// The tests run the store's real SQL against real SQLite — Node's built-in
// engine behind the same interface Zotero.DBConnection presents — so the
// schema, the REPLACE semantics and the user_version migration are what is
// verified, not a count of calls.

const PDF_POINT = { pageIndex: 7, rects: [[0.5, 0.5, 0.5, 0.5]] };
const CFI = { type: 'FragmentSelector', value: 'epubcfi(/6/34!/4/2/4/2/4/1,:0,:94)' };

const entry = (over: Partial<PositionEntry> = {}): PositionEntry => ({
  lib: 1,
  key: 'ABCD1234',
  pos: PDF_POINT,
  ts: 100,
  ...over,
});

/**
 * Zotero.DBConnection's face, over node:sqlite. Mimics the quirks that
 * matter: `valueQueryAsync` returns false (not null) when there is no row,
 * and `executeTransaction` takes an async closure over the same connection.
 */
function fakeDB(raw = new DatabaseSync(':memory:')) {
  let failing: string | null = null;
  let closed = false;
  // Test hook: resolves before COMMIT so a save can arrive mid-flight
  let holdTransaction: Promise<void> | null = null;
  const run = (sql: string, params: unknown[]): unknown[] | undefined => {
    if (closed) throw new Error('Database permanently closed');
    if (failing) throw new Error(failing);
    if (/^\s*(SELECT|PRAGMA\s+\w+\s*$)/i.test(sql)) {
      return raw.prepare(sql).all(...(params as never[])) as unknown[];
    }
    if (params.length) raw.prepare(sql).run(...(params as never[]));
    else raw.exec(sql);
    return undefined;
  };
  const db: PositionDatabase = {
    queryAsync: async (sql, params = []) => run(sql, params),
    valueQueryAsync: async (sql, params = []) => {
      const rows = run(sql, params) ?? [];
      const first = rows[0] as Record<string, unknown> | undefined;
      if (first === undefined) return false;
      return Object.values(first)[0];
    },
    executeTransaction: async <T>(fn: () => Promise<T>): Promise<T> => {
      if (closed) throw new Error('Database permanently closed');
      if (failing) throw new Error(failing);
      raw.exec('BEGIN');
      try {
        const result = await fn();
        if (holdTransaction) await holdTransaction;
        // Re-checked at commit so a failure can be injected into a
        // transaction that is already holding — the re-queue-order tests
        if (failing) throw new Error(failing);
        raw.exec('COMMIT');
        return result;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    closeDatabase: async (permanent) => {
      expect(permanent).toBe(true);
      closed = true;
    },
  };
  return {
    db,
    raw,
    rows: () => raw.prepare('SELECT libraryID, key, pos, ts FROM positions ORDER BY key').all() as { libraryID: number; key: string; pos: string; ts: number }[],
    deletions: () => raw.prepare('SELECT libraryID, key, ts FROM deletions ORDER BY key').all() as { libraryID: number; key: string; ts: number }[],
    userVersion: () => Number((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version),
    fail: (message: string | null) => void (failing = message),
    hold: (promise: Promise<void> | null) => void (holdTransaction = promise),
    isClosed: () => closed,
  };
}

function harness(over: Partial<PositionStoreDeps> = {}) {
  const fake = fakeDB();
  const errors: unknown[] = [];
  let clock = 0;
  const deps: PositionStoreDeps = {
    db: fake.db,
    itemExists: () => true,
    libraryExists: () => true,
    now: () => clock,
    error: (e) => void errors.push(e),
    ...over,
  };
  const store = createPositionStore(deps);
  return {
    store,
    fake,
    errors,
    tick: (ms: number) => void (clock += ms),
  };
}

/** Let the queued microtask flush settle without touching real timers. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createPositionStore', () => {
  it('keeps the last sound row through an invalid import and repeated saves (#490)', async () => {
    const h = harness();
    const reader = {};
    let pos = PDF_POINT;
    const sync = createPositionSync({
      initial: await h.store.open(), readers: () => [reader], attachmentOf: () => entry(),
      managerOf: () => ({ active: true, paused: false, activeSegment: {} }), savedPositionOf: () => pos,
      save: h.store.save, retryWrites: h.store.retry, now: () => 200,
      setTimeout() {}, clearTimeout() {}, error(e) { throw e; },
    });
    const original = entry({ ts: 1790000000000 });
    sync.adopt(original);
    const bad = entry({ pos: CFI, ts: Number.MAX_SAFE_INTEGER - 1 });
    for (const row of parsePositions(serializePositions([bad]))) sync.adopt(row);
    h.store.save(bad);
    await h.store.drain();
    expect(h.errors).toHaveLength(1);
    expect(h.fake.rows()[0].ts).toBe(original.ts);
    expect(sync.list()).toEqual([original]);
    for (let i = 1; i <= 3; i++) {
      pos = { ...PDF_POINT, pageIndex: i };
      sync.sample();
      await h.store.drain();
      const expected = [entry({ pos, ts: original.ts + i })];
      expect(parsePositions(serializePositions(sync.list()))).toEqual(expected);
      expect(await harness({ db: fakeDB(h.fake.raw).db }).store.open()).toEqual(expected);
    }
  });

  it('open() creates the schema and stamps user_version on a fresh database', async () => {
    const h = harness();
    await h.store.open();
    expect(h.fake.userVersion()).toBe(SCHEMA_VERSION);
    expect(h.fake.rows()).toEqual([]);
  });

  it('open() on an already-migrated database changes nothing', async () => {
    const first = harness();
    await first.store.open();
    first.fake.raw.prepare('REPLACE INTO positions (libraryID, key, pos, ts) VALUES (?, ?, ?, ?)').run(1, 'KEEP0000', JSON.stringify(CFI), 5);
    // The same file opened by a second store — an in-place plugin upgrade
    const again = fakeDB(first.fake.raw);
    const h = harness({ db: again.db });
    const loaded = await h.store.open();
    expect(again.userVersion()).toBe(SCHEMA_VERSION);
    expect(loaded).toEqual([{ lib: 1, key: 'KEEP0000', pos: CFI, ts: 5 }]);
  });

  it('open() sweeps rows for attachments and libraries that no longer exist', async () => {
    const first = harness();
    await first.store.open();
    const put = first.fake.raw.prepare('REPLACE INTO positions (libraryID, key, pos, ts) VALUES (?, ?, ?, ?)');
    put.run(1, 'ALIVE000', JSON.stringify(CFI), 1);
    put.run(1, 'GONE0000', JSON.stringify(CFI), 2);
    put.run(9, 'DEADLIB0', JSON.stringify(CFI), 3);
    const again = fakeDB(first.fake.raw);
    const h = harness({
      db: again.db,
      itemExists: (_lib, key) => key === 'ALIVE000',
      libraryExists: (lib) => lib === 1,
    });
    const loaded = await h.store.open();
    expect(loaded).toEqual([{ lib: 1, key: 'ALIVE000', pos: CFI, ts: 1 }]);
    expect(again.rows().map((r) => r.key)).toEqual(['ALIVE000']);
    expect(h.store.stats().swept).toBe(2);
  });

  it('a sweep check that throws keeps the row — never delete on an error', async () => {
    const first = harness();
    await first.store.open();
    first.store.save(entry());
    await first.store.drain();
    const h = harness({
      db: fakeDB(first.fake.raw).db,
      itemExists: () => { throw new Error('Items not loaded'); },
    });
    const loaded = await h.store.open();
    expect(loaded).toHaveLength(1);
    expect(h.errors.length).toBeGreaterThan(0);
  });

  it('a row whose pos does not parse is reported and skipped, not fatal', async () => {
    const first = harness();
    await first.store.open();
    const put = first.fake.raw.prepare('REPLACE INTO positions (libraryID, key, pos, ts) VALUES (?, ?, ?, ?)');
    put.run(1, 'BROKEN00', '{not json', 1);
    put.run(1, 'GOOD0000', JSON.stringify(CFI), 2);
    const again = fakeDB(first.fake.raw);
    const h = harness({ db: again.db });
    const loaded = await h.store.open();
    expect(loaded).toEqual([{ lib: 1, key: 'GOOD0000', pos: CFI, ts: 2 }]);
    expect(h.errors).toHaveLength(1);
  });

  it('save() writes one row through the queue', async () => {
    const h = harness();
    await h.store.open();
    h.store.save(entry({ pos: CFI }));
    await h.store.drain();
    expect(h.fake.rows()).toEqual([{ libraryID: 1, key: 'ABCD1234', pos: JSON.stringify(CFI), ts: 100 }]);
  });

  it('saves queued while a write is in flight coalesce into the next batch', async () => {
    const h = harness();
    await h.store.open();
    let release!: () => void;
    h.fake.hold(new Promise((resolve) => (release = resolve)));
    h.store.save(entry({ ts: 1 }));
    await settle();
    // First write is holding its transaction open; these arrive meanwhile
    h.store.save(entry({ ts: 2, pos: CFI }));
    h.store.save(entry({ key: 'OTHER000', ts: 3, pos: CFI }));
    h.fake.hold(null);
    release();
    await h.store.drain();
    expect(h.fake.rows()).toEqual([
      { libraryID: 1, key: 'ABCD1234', pos: JSON.stringify(CFI), ts: 2 },
      { libraryID: 1, key: 'OTHER000', pos: JSON.stringify(CFI), ts: 3 },
    ]);
  });

  it('remove() deletes the row, and the last op per attachment wins', async () => {
    const h = harness();
    await h.store.open();
    h.store.save(entry());
    await h.store.drain();
    h.store.save(entry({ key: 'STAYS000' }));
    h.store.remove(1, 'STAYS000');
    h.store.save(entry({ key: 'STAYS000', pos: CFI, ts: 9 }));
    h.store.remove(1, 'ABCD1234');
    await h.store.drain();
    expect(h.fake.rows()).toEqual([{ libraryID: 1, key: 'STAYS000', pos: JSON.stringify(CFI), ts: 9 }]);
  });

  it('a failed write keeps its entries queued and retries once per window', async () => {
    const h = harness();
    await h.store.open();
    h.fake.fail('database is locked');
    h.store.save(entry());
    await settle();
    expect(h.errors).toHaveLength(1);
    expect(h.store.stats().queued).toBe(1);
    // Nudges inside the window must not hammer the failing database
    h.store.retry();
    h.store.retry();
    await settle();
    expect(h.errors).toHaveLength(1);
    // The window passes, the disk recovers, the nudge lands the write
    h.tick(RETRY_MS);
    h.fake.fail(null);
    h.store.retry();
    await h.store.drain();
    expect(h.fake.rows().map((r) => r.key)).toEqual(['ABCD1234']);
    expect(h.store.stats().queued).toBe(0);
    expect(h.store.stats().lastError).toBeNull();
  });

  it('a save arriving after a failure does not bypass the retry window', async () => {
    const h = harness();
    await h.store.open();
    h.fake.fail('database is locked');
    h.store.save(entry({ ts: 1 }));
    await settle();
    expect(h.errors).toHaveLength(1);
    h.store.save(entry({ ts: 2 }));
    await settle();
    expect(h.errors).toHaveLength(1);
    expect(h.store.stats().queued).toBe(1);
  });

  it('a newer op is not clobbered when the failed batch is re-queued', async () => {
    const h = harness();
    await h.store.open();
    let release!: () => void;
    h.fake.hold(new Promise((resolve) => (release = resolve)));
    h.store.save(entry({ ts: 1 }));
    await settle();
    // While ts:1 is in flight the attachment is deleted; then the write fails
    h.store.remove(1, 'ABCD1234');
    h.fake.fail('database is locked');
    h.fake.hold(null);
    release();
    await settle();
    h.tick(RETRY_MS);
    h.fake.fail(null);
    h.store.retry();
    await h.store.drain();
    // The delete, being newer, must win over the re-queued save
    expect(h.fake.rows()).toEqual([]);
  });

  it('save() before open() waits for the database and lands after it', async () => {
    const h = harness();
    h.store.save(entry({ pos: CFI }));
    await settle();
    expect(h.errors).toEqual([]);
    await h.store.open();
    await h.store.drain();
    expect(h.fake.rows().map((r) => r.key)).toEqual(['ABCD1234']);
  });

  it('drain() makes one forced attempt on a failing database and gives up', async () => {
    const h = harness();
    await h.store.open();
    h.fake.fail('database is locked');
    h.store.save(entry());
    await settle();
    const before = h.errors.length;
    await h.store.drain();
    expect(h.errors.length).toBe(before + 1);
    expect(h.store.stats().queued).toBe(1);
  });

  it('drain() forces its attempt past the retry window', async () => {
    const h = harness();
    await h.store.open();
    h.fake.fail('database is locked');
    h.store.save(entry());
    await settle();
    h.fake.fail(null);
    // Still inside the window — a nudge would be gated, the final flush is not
    await h.store.drain();
    expect(h.fake.rows().map((r) => r.key)).toEqual(['ABCD1234']);
  });

  it('close() closes permanently and swallows anything arriving after', async () => {
    const h = harness();
    await h.store.open();
    h.store.save(entry());
    await h.store.drain();
    await h.store.close();
    expect(h.fake.isClosed()).toBe(true);
    // The tick that lost the race with shutdown: silent, by design
    h.store.save(entry({ ts: 2 }));
    h.store.remove(1, 'ABCD1234');
    h.store.retry();
    await expect(h.store.drain()).resolves.toBeUndefined();
    expect(h.errors).toEqual([]);
    expect(h.store.stats().state).toBe('closed');
  });

  it('open() failure leaves save() harmless and stats() honest', async () => {
    const h = harness();
    h.fake.fail('malformed database schema');
    await expect(h.store.open()).rejects.toThrow();
    h.fake.fail(null);
    h.store.save(entry());
    await settle();
    const stats = h.store.stats();
    expect(stats.state).toBe('failed');
    expect(stats.queued).toBe(1);
    await expect(h.store.drain()).resolves.toBeUndefined();
    await expect(h.store.close()).resolves.toBeUndefined();
  });

  it('stats() carries the counts the live verification reads', async () => {
    const h = harness();
    expect(h.store.stats().state).toBe('new');
    await h.store.open();
    const stats = h.store.stats();
    expect(stats).toMatchObject({
      state: 'open',
      schemaVersion: SCHEMA_VERSION,
      swept: 0,
      loaded: 0,
      queued: 0,
      writing: false,
      lastError: null,
    });
  });

  // #51: a permanent deletion leaves a tombstone, so the transport can take
  // the entry out of the shared file — and keep it out
  it('remove() with a deletion time records a tombstone in the same write, and deletedAt() answers at once', async () => {
    const h = harness();
    await h.store.open();
    h.store.save(entry({ ts: 100 }));
    await h.store.drain();
    h.store.remove(1, 'ABCD1234', 150);
    // Known before the write lands: the delete-triggered sync runs first
    expect(h.store.deletedAt(1, 'ABCD1234')).toBe(150);
    await h.store.drain();
    expect(h.fake.rows()).toEqual([]);
    expect(h.fake.deletions()).toEqual([{ libraryID: 1, key: 'ABCD1234', ts: 150 }]);
    expect(h.store.stats().deletions).toBe(1);
  });

  it('remove() without a deletion time records nothing', async () => {
    const h = harness();
    await h.store.open();
    h.store.save(entry());
    await h.store.drain();
    h.store.remove(1, 'ABCD1234');
    await h.store.drain();
    expect(h.fake.rows()).toEqual([]);
    expect(h.fake.deletions()).toEqual([]);
    expect(h.store.deletedAt(1, 'ABCD1234')).toBeNull();
    expect(h.store.stats().deletions).toBe(0);
  });

  it('a save behind a tombstoned remove does not swallow the tombstone', async () => {
    const h = harness();
    await h.store.open();
    h.store.remove(1, 'ABCD1234', 150);
    h.store.save(entry({ ts: 200 }));
    await h.store.drain();
    expect(h.fake.rows()).toEqual([{ libraryID: 1, key: 'ABCD1234', pos: JSON.stringify(PDF_POINT), ts: 200 }]);
    expect(h.fake.deletions()).toEqual([{ libraryID: 1, key: 'ABCD1234', ts: 150 }]);
  });

  it('open() loads the tombstones of earlier sessions', async () => {
    const first = harness();
    await first.store.open();
    first.store.remove(1, 'GONE0000', 77);
    await first.store.drain();
    const again = fakeDB(first.fake.raw);
    const h = harness({ db: again.db });
    await h.store.open();
    expect(h.store.deletedAt(1, 'GONE0000')).toBe(77);
    expect(h.store.deletedAt(1, 'OTHER000')).toBeNull();
    expect(h.store.stats().deletions).toBe(1);
  });

  it('open() migrates a schema-1 file: rows kept, the deletions table added', async () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec('CREATE TABLE positions (libraryID INTEGER NOT NULL, key TEXT NOT NULL, pos TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (libraryID, key))');
    raw.prepare('INSERT INTO positions (libraryID, key, pos, ts) VALUES (?, ?, ?, ?)').run(1, 'KEEP0000', JSON.stringify(CFI), 5);
    raw.exec('PRAGMA user_version = 1');
    const fake = fakeDB(raw);
    const h = harness({ db: fake.db });
    const loaded = await h.store.open();
    expect(fake.userVersion()).toBe(SCHEMA_VERSION);
    expect(loaded).toEqual([{ lib: 1, key: 'KEEP0000', pos: CFI, ts: 5 }]);
    expect(fake.deletions()).toEqual([]);
    expect(h.store.stats().deletions).toBe(0);
  });

  it('the sweep tombstones a row whose item is gone while its library remains, never one whose library is gone', async () => {
    const first = harness();
    await first.store.open();
    const put = first.fake.raw.prepare('REPLACE INTO positions (libraryID, key, pos, ts) VALUES (?, ?, ?, ?)');
    put.run(1, 'ALIVE000', JSON.stringify(CFI), 1);
    put.run(1, 'GONE0000', JSON.stringify(CFI), 2);
    // Stamped by a machine whose clock ran ahead of this one's
    put.run(1, 'FAST0000', JSON.stringify(CFI), 5000);
    put.run(9, 'DEADLIB0', JSON.stringify(CFI), 3);
    const again = fakeDB(first.fake.raw);
    const h = harness({
      db: again.db,
      itemExists: (_lib, key) => key === 'ALIVE000',
      libraryExists: (lib) => lib === 1,
    });
    h.tick(1000);
    await h.store.open();
    // Stamped at open or at the row's own time, whichever is later, so the
    // tombstone beats the file's copy of exactly this row
    expect(again.deletions()).toEqual([
      { libraryID: 1, key: 'FAST0000', ts: 5000 },
      { libraryID: 1, key: 'GONE0000', ts: 1000 },
    ]);
    expect(h.store.deletedAt(1, 'GONE0000')).toBe(1000);
    expect(h.store.deletedAt(9, 'DEADLIB0')).toBeNull();
    expect(h.store.stats()).toMatchObject({ swept: 3, deletions: 2 });
  });
});

describe('schema 3: the Document Ids and the shared Positions File items (docs/spec/SYNC-FORMAT.md)', () => {
  const ID = `sha256:${'b'.repeat(64)}`;
  const shared = {
    id: ID,
    format: 'epub',
    publicationId: null,
    locator: 'epubcfi(/6/34!/4/2/4/2/4)',
    anchor: { exact: '铁柱坐在村内的小路边，望着远处的群山。', prefix: '', suffix: '' },
    stamp: { at: 1758470000000, device: 'iPhone-3f9a2c1b' },
  };

  it('brings a schema-2 file up to date without touching its rows, and is idempotent', async () => {
    const h = harness();
    // A schema-2 file: the two old tables, a row, and user_version 2
    h.fake.raw.exec('CREATE TABLE positions (libraryID INTEGER NOT NULL, key TEXT NOT NULL, pos TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (libraryID, key))');
    h.fake.raw.exec('CREATE TABLE deletions (libraryID INTEGER NOT NULL, key TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (libraryID, key))');
    h.fake.raw.prepare('INSERT INTO positions VALUES (1, ?, ?, 7)').run('OLDROW01', JSON.stringify(PDF_POINT));
    h.fake.raw.exec('PRAGMA user_version = 2');
    const rows = await h.store.open();
    expect(rows).toEqual([entry({ key: 'OLDROW01', ts: 7 })]);
    expect(h.fake.userVersion()).toBe(SCHEMA_VERSION);
    expect(h.store.stats().schemaVersion).toBe(SCHEMA_VERSION);
    const tables = h.fake.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => (r as { name: string }).name);
    expect(tables).toEqual(['deletions', 'document_positions', 'documents', 'positions']);
    await h.store.close();
    // Opened again on the same file: nothing to migrate, nothing lost
    const again = harness({ db: fakeDB(h.fake.raw).db }).store;
    expect(await again.open()).toEqual([entry({ key: 'OLDROW01', ts: 7 })]);
    expect(h.fake.userVersion()).toBe(SCHEMA_VERSION);
  });

  it('starts empty, writes a document row and a shared item through the queue, and reads them back', async () => {
    const h = harness();
    await h.store.open();
    expect(await h.store.loadShared()).toEqual({ documents: [], positions: [] });
    h.store.saveDocument({ lib: 1, key: 'ABCD1234', documentId: ID, publicationId: null, identifiedAt: 5 });
    h.store.saveSharedPosition(shared);
    // Coalesced per key: the later item replaces the earlier one in the batch
    h.store.saveSharedPosition({ ...shared, stamp: { at: 1758470000001, device: 'Desktop' } });
    await h.store.drain();
    const loaded = await h.store.loadShared();
    expect(loaded.documents).toEqual([{ lib: 1, key: 'ABCD1234', documentId: ID, publicationId: null, identifiedAt: 5 }]);
    expect(loaded.positions).toEqual([{ ...shared, stamp: { at: 1758470000001, device: 'Desktop' } }]);
    expect(h.store.stats().queued).toBe(0);
  });

  it('replaces by key, so an attachment renamed to another book and a document read again each keep one row', async () => {
    const h = harness();
    await h.store.open();
    h.store.saveDocument({ lib: 1, key: 'ABCD1234', documentId: ID, publicationId: null, identifiedAt: 5 });
    await h.store.drain();
    h.store.saveDocument({ lib: 1, key: 'ABCD1234', documentId: `sha256:${'c'.repeat(64)}`, publicationId: null, identifiedAt: 6 });
    h.store.saveSharedPosition(shared);
    await h.store.drain();
    h.store.saveSharedPosition({ ...shared, anchor: { exact: 'later', prefix: '', suffix: '' }, stamp: { at: 9, device: 'x' } });
    await h.store.drain();
    const loaded = await h.store.loadShared();
    expect(loaded.documents).toHaveLength(1);
    expect(loaded.documents[0].documentId).toBe(`sha256:${'c'.repeat(64)}`);
    expect(loaded.positions).toHaveLength(1);
    expect(loaded.positions[0].anchor.exact).toBe('later');
  });

  it('drops a shared write that arrives after the close, like a position', async () => {
    const h = harness();
    await h.store.open();
    await h.store.close();
    h.store.saveSharedPosition(shared);
    h.store.saveDocument({ lib: 1, key: 'ABCD1234', documentId: ID, publicationId: null, identifiedAt: 5 });
    expect(h.store.stats().queued).toBe(0);
  });
});

it('preserves the old native row and binding if replacement is interrupted before commit (#487)', async () => {
  const h = harness();
  await h.store.open();
  const old = { lib: 1, key: 'ABCD1234', documentId: 'A', identifiedAt: 10, publicationId: null };
  h.store.saveDocument(old);
  h.store.save(entry(), true);
  await h.store.drain();
  let release!: () => void;
  h.fake.hold(new Promise<void>(resolve => { release = resolve; }));
  h.store.saveDocument({ ...old, documentId: 'B', previousDocumentId: 'A', retiredThrough: 100 });
  await settle();
  expect(h.fake.rows()).toEqual([]);
  h.fake.fail('interrupted before commit');
  release();
  await settle();
  const next = harness({ db: fakeDB(h.fake.raw).db }).store;
  expect(await next.open()).toEqual([{ ...entry(), incoming: true }]);
  expect((await next.loadShared()).documents).toEqual([old]);
});

it('retains the previous edition ID separately from the cutoff across restart (#487)', async () => {
  const h = harness();
  await h.store.open();
  const row = { lib: 1, key: 'ABCD1234', documentId: 'B', previousDocumentId: 'A', identifiedAt: 300, publicationId: null, retiredThrough: 100 };
  h.store.saveDocument(row);
  await h.store.drain();
  await h.store.close();
  const next = harness({ db: fakeDB(h.fake.raw).db }).store;
  await next.open();
  expect((await next.loadShared()).documents).toEqual([row]);
});

it('keeps the previous edition cutoff across a database restart (#347)', async () => {
  const h = harness();
  await h.store.open();
  h.store.save(entry());
  h.store.saveDocument({ lib: 1, key: 'ABCD1234', documentId: 'new', identifiedAt: 300, publicationId: null, retiredThrough: 100 });
  await h.store.drain();
  await h.store.close();
  const next = harness({ db: fakeDB(h.fake.raw).db }).store;
  expect(await next.open()).toEqual([]);
  expect((await next.loadShared()).documents[0].retiredThrough).toBe(100);
});

it('upgrades existing schema 3 document bindings without retiring their Positions (#347)', async () => {
  const h = harness();
  h.fake.raw.exec(`
    CREATE TABLE documents (libraryID INTEGER NOT NULL, key TEXT NOT NULL, documentId TEXT NOT NULL,
      publicationId TEXT, identifiedAt INTEGER NOT NULL, PRIMARY KEY (libraryID, key));
    INSERT INTO documents VALUES (1, 'ABCD1234', 'edition', NULL, 10);
    CREATE TABLE positions (libraryID INTEGER NOT NULL, key TEXT NOT NULL, pos TEXT NOT NULL,
      ts INTEGER NOT NULL, PRIMARY KEY (libraryID, key));
    INSERT INTO positions VALUES (1, 'ABCD1234', '{"value":"original"}', 12);
    PRAGMA user_version = 3;
  `);
  expect(await h.store.open()).toEqual([entry({ pos: { value: 'original' }, ts: 12 })]);
  expect(h.fake.userVersion()).toBe(SCHEMA_VERSION);
  expect((await h.store.loadShared()).documents).toEqual([
    { lib: 1, key: 'ABCD1234', documentId: 'edition', publicationId: null, identifiedAt: 10 },
  ]);
  await h.store.close();
});

it('upgrades schema 4 without guessing which rows came from another computer (#486)', async () => {
  const h = harness();
  h.fake.raw.exec(`
    CREATE TABLE positions (libraryID INTEGER NOT NULL, key TEXT NOT NULL, pos TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (libraryID, key));
    INSERT INTO positions VALUES (1, 'ABCD1234', '{"value":"original"}', 12);
    CREATE TABLE documents (libraryID INTEGER NOT NULL, key TEXT NOT NULL, documentId TEXT NOT NULL,
      publicationId TEXT, identifiedAt INTEGER NOT NULL, retiredThrough INTEGER, PRIMARY KEY (libraryID, key));
    INSERT INTO documents VALUES (1, 'ABCD1234', 'edition', NULL, 10, 7);
    CREATE TABLE deletions (libraryID INTEGER, key TEXT, ts INTEGER);
    CREATE TABLE document_positions (documentId TEXT, format TEXT, publicationId TEXT, locator TEXT,
      anchorExact TEXT, anchorPrefix TEXT, anchorSuffix TEXT, stampAt INTEGER, stampDevice TEXT);
    PRAGMA user_version = 4;
  `);
  expect(await h.store.open()).toEqual([entry({ pos: { value: 'original' }, ts: 12 })]);
  expect((await h.store.loadShared()).documents[0].retiredThrough).toBe(7);
  expect(h.fake.userVersion()).toBe(SCHEMA_VERSION);
});

it('does not transfer a pending Jump to a local replacement or deleted row (#486)', async () => {
  const h = harness();
  await h.store.open();
  h.store.save(entry(), true);
  h.store.save(entry({ key: 'DELETE01' }), true);
  h.store.save(entry({ ts: 101, pos: CFI }));
  h.store.remove(1, 'DELETE01');
  await h.store.drain();
  const next = harness({ db: fakeDB(h.fake.raw).db }).store;
  expect(await next.open()).toEqual([entry({ ts: 101, pos: CFI })]);
});

it('keeps an incoming row through shutdown, consumes it once and leaves the desktop file unchanged (#486)', async () => {
  const h = harness();
  let paused = true, saved = { ...CFI, value: 'earlier' };
  const reader = {};
  const make = async (store: typeof h.store) => createPositionSync({
    initial: await store.open(), readers: () => [reader], attachmentOf: () => entry(),
    managerOf: () => ({ active: true, paused, activeSegment: {} }), savedPositionOf: () => saved,
    save: store.save, retryWrites: store.retry, now: () => 1000,
    setTimeout() {}, clearTimeout() {}, error(e) { throw e; },
  });
  const remote = entry({ pos: CFI, ts: 200 });
  const first = await make(h.store);
  first.stop();
  first.adopt(remote);
  await h.store.drain();
  await h.store.close();
  const second = harness({ db: fakeDB(h.fake.raw).db }).store;
  const sync = await make(second);
  sync.sample();
  expect(sync.adopt(remote)).toBe(false);
  expect(sync.incoming(reader)).toEqual(remote);
  expect(sync.list()).toEqual([remote]);
  expect(serializePositions(sync.list())).toEqual(serializePositions([remote]));
  saved = CFI;
  paused = false;
  sync.sample();
  await second.drain();
  await second.close();
  saved = { ...CFI, value: 'earlier' };
  const third = await make(harness({ db: fakeDB(h.fake.raw).db }).store);
  expect(third.incoming(reader)).toBeNull();
  expect(third.list()).toEqual([remote]);
});
