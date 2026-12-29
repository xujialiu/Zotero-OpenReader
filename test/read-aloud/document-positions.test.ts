import { describe, expect, it } from 'vitest';
import { createDocumentPositions, type DocumentPositionsDeps } from '../../src/read-aloud/document-positions';
import type { DocumentRow } from '../../src/read-aloud/position-store';
import { entryOf, serializeSharedPositions, type SharedItem } from '../../src/read-aloud/xujialiu-positions-file';
import { createSharedTransport } from '../../src/read-aloud/xujialiu-positions-transport';

const ID = `sha256:${'b'.repeat(64)}`;
const OTHER = `sha256:${'c'.repeat(64)}`;
const capture = (exact = '望着远处的群山。') => ({ locator: 'epubcfi(/6/10!/4/2/4)', anchor: { exact, prefix: '', suffix: '' } });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function harness(over: Partial<DocumentPositionsDeps> = {}) {
  const documents: DocumentRow[] = [];
  const items: SharedItem[] = [];
  const errors: unknown[] = [];
  const asked: string[] = [];
  let clock = 1000;
  /** What identify answers per `lib/key`; a missing entry answers null. */
  const ids = new Map<string, string | Error>([['1/EPUB0001', ID]]);
  const deps: DocumentPositionsDeps = {
    identify: async (lib, key) => {
      asked.push(lib + '/' + key);
      const answer = ids.get(lib + '/' + key);
      if (answer instanceof Error) throw answer;
      return answer ?? null;
    },
    saveDocument: (row) => void documents.push(row),
    saveSharedPosition: (item) => void items.push(item),
    device: () => 'Desk',
    now: () => clock,
    error: (e) => void errors.push(e),
    ...over,
  };
  const positions = createDocumentPositions(deps);
  return { positions, documents, items, errors, asked, ids, tick: (ms: number) => void (clock += ms) };
}

describe('createDocumentPositions', () => {
  it.each([false, true])('keeps the latest reading across two copies when the second also waits: %s (#573)', async delayed => {
    let release!: (id: string) => void;
    const first = new Promise<string>(resolve => { release = resolve; });
    const h = harness({ identify: async (_, key) => key === 'COPY0001' ? first : ID });
    const b = h.positions.name(1, 'COPY0002', true);
    if (!delayed) await b;
    const a = h.positions.name(1, 'COPY0001', true);
    const confirmations: number[] = [];
    h.positions.recorded(1, 'COPY0001', capture('Line 1'), 100, stamp => {
      confirmations.push(stamp);
      return true;
    });
    h.positions.recorded(1, 'COPY0002', capture('Line 8'), 200);
    await b;
    release(ID);
    await a;
    expect(h.positions.itemFor(1, 'COPY0001')).toMatchObject({ anchor: { exact: 'Line 8' }, stamp: { at: 200 } });
    expect(h.items).toHaveLength(1);
    expect(confirmations).toEqual([]);
    // A real later return still advances above a faster clock.
    h.positions.recorded(1, 'COPY0001', capture('Line 1'), 110);
    expect(h.positions.itemFor(1, 'COPY0002')).toMatchObject({ anchor: { exact: 'Line 1' }, stamp: { at: 201 } });
  });

  it('keeps a delayed capture for a different book (#573)', async () => {
    const h = harness();
    h.ids.set('1/SECOND02', OTHER);
    await h.positions.name(1, 'SECOND02');
    const opening = h.positions.name(1, 'EPUB0001', true);
    h.positions.recorded(1, 'EPUB0001', capture('First book'), 100);
    h.positions.recorded(1, 'SECOND02', capture('Second book'), 200);
    await opening;
    expect(h.positions.itemFor(1, 'EPUB0001')?.anchor.exact).toBe('First book');
    expect(h.positions.itemFor(1, 'SECOND02')?.anchor.exact).toBe('Second book');
  });

  it('keeps an unpaired desktop row unclassified when schema 4 only recorded the cutoff (#487)', () => {
    const h = harness();
    const row = { lib: 1, key: 'EPUB0001', documentId: ID, publicationId: null, identifiedAt: 30, retiredThrough: 100 };
    const remote = { lib: 1, key: row.key, ts: 200, pos: { type: 'FragmentSelector', value: 'epubcfi(/6/10!/4/2/4/1,:0,:10)' } };
    h.positions.load({ documents: [row], positions: [] });
    expect(h.positions.incomingEdition(remote)).toBe('unknown');
    h.positions.adopt({ ...capture('Current.'), id: ID, format: 'epub', publicationId: null, stamp: { at: 200, device: 'Desk' } });
    expect(h.positions.incomingEdition(remote)).toBe('current');
  });

  it('does not confirm or publish an unidentified capture on a later open (#488)', async () => {
    const h = harness();
    await h.positions.name(1, 'EPUB0001');
    h.positions.recorded(1, 'EPUB0001', capture('original'), 10);
    h.ids.delete('1/EPUB0001');
    const opening = h.positions.name(1, 'EPUB0001', true);
    let confirmed = false;
    h.positions.recorded(1, 'EPUB0001', capture('unidentified'), 50, () => (confirmed = true));
    await opening;
    h.ids.set('1/EPUB0001', ID);
    await h.positions.name(1, 'EPUB0001', true);
    expect(confirmed).toBe(false);
    expect(h.positions.itemFor(1, 'EPUB0001')?.anchor.exact).toBe('original');
  });
  it('confirms a waiting capture against the verified edition and its clock (#488)', async () => {
    const h = harness();
    await h.positions.name(1, 'EPUB0001');
    h.positions.recorded(1, 'EPUB0001', capture('old edition'), 9000);
    h.ids.set('1/EPUB0001', OTHER);
    h.positions.load({ documents: [], positions: [{ ...capture('different edition'), id: OTHER,
      format: 'epub', publicationId: null, stamp: { at: 5000, device: 'peer' } }] });
    const opening = h.positions.name(1, 'EPUB0001', true);
    const stamps: number[] = [];
    h.positions.recorded(1, 'EPUB0001', capture('new reading'), 1000, stamp => {
      stamps.push(stamp);
      return true;
    });
    await opening;
    expect(stamps).toEqual([5001]);
    expect(h.positions.itemFor(1, 'EPUB0001')?.stamp.at).toBe(5001);
    expect(h.positions.list().find(x => x.id === ID)?.anchor.exact).toBe('old edition');
  });

  it('separates old, current and unpaired desktop Positions after a replacement (#487)', async () => {
    const h = harness();
    const original = { ...capture('Old words.'), id: OTHER, format: 'epub', publicationId: null, stamp: { at: 200, device: 'A' } };
    const current = { ...original, id: ID, ...capture('New words.'), stamp: { at: 150, device: 'B' } };
    h.positions.load({ documents: [{ lib: 1, key: 'EPUB0001', documentId: OTHER, publicationId: null, identifiedAt: 0 }],
      positions: [original, current] });
    await h.positions.name(1, 'EPUB0001', true);
    const row = (ts: number, block = 4) => ({ lib: 1, key: 'EPUB0001', ts,
      pos: { type: 'FragmentSelector', value: `epubcfi(/6/10!/4/2/${block}/1,:0,:10)` } });
    expect(h.positions.incomingEdition(row(200))).toBe('retired');
    expect(h.positions.incomingEdition(row(150))).toBe('current');
    expect(h.positions.incomingEdition(row(175))).toBe('unknown');
    expect(h.positions.incomingEdition(row(200, 40))).toBe('unknown');
    expect(h.positions.derived(1, 'EPUB0001', capture('Old words.'), 200)).toBe(false);
    expect(h.positions.itemFor(1, 'EPUB0001')).toEqual(current);
    h.positions.adopt({ ...current, stamp: { at: 200, device: 'B' } });
    expect(h.positions.incomingEdition(row(200))).toBe('unknown');
    h.positions.recorded(1, 'EPUB0001', capture('Local B'), 201);
    expect(h.positions.itemFor(1, 'EPUB0001')?.anchor.exact).toBe('Local B');
  });

  it('names the attachment once, then writes the latest capture stamped by the spec rule', async () => {
    const h = harness();
    h.positions.recorded(1, 'EPUB0001', capture('first'), 1005);
    h.positions.recorded(1, 'EPUB0001', capture('second'), 1006);
    expect(h.positions.stats().identifying).toBe(1);
    await settle();
    expect(h.asked).toEqual(['1/EPUB0001']);
    expect(h.documents).toEqual([{ lib: 1, key: 'EPUB0001', documentId: ID, publicationId: null, identifiedAt: 1000 }]);
    // Only the latest capture, at its own time
    expect(h.items.map((i) => i.anchor.exact)).toEqual(['second']);
    expect(h.items[0]).toMatchObject({ id: ID, format: 'epub', publicationId: null, locator: 'epubcfi(/6/10!/4/2/4)', stamp: { at: 1006, device: 'Desk' } });
    // Known now: the next sentence is written at once, and never below the item it replaces
    h.positions.recorded(1, 'EPUB0001', capture('third'), 1006);
    expect(h.items[1].stamp.at).toBe(1007);
    expect(h.positions.list()).toHaveLength(1);
    expect(h.positions.itemFor(1, 'EPUB0001')?.anchor.exact).toBe('third');
  });

  it('gives up on an attachment it cannot name, once, and reports a failing identify', async () => {
    const h = harness();
    h.ids.set('1/PDF00001', new Error('not a zip'));
    h.positions.recorded(1, 'PDF00001', capture(), 5);
    h.positions.recorded(1, 'NOTEPUB1', capture(), 5);
    await settle();
    h.positions.recorded(1, 'PDF00001', capture(), 6);
    h.positions.recorded(1, 'NOTEPUB1', capture(), 6);
    await settle();
    expect(h.asked).toEqual(['1/PDF00001', '1/NOTEPUB1']);
    expect(h.items).toEqual([]);
    expect(h.errors.map(String)).toEqual(['Error: not a zip']);
    expect(h.positions.stats()).toMatchObject({ unnamed: 2, identifying: 0, documents: 0 });
  });

  it('adopts an item only for a document this machine holds and only when strictly newer', async () => {
    const h = harness();
    h.positions.load({ documents: [{ lib: 1, key: 'EPUB0001', documentId: ID, publicationId: null, identifiedAt: 1 }], positions: [] });
    const phone = (at: number, id = ID): SharedItem => ({ ...capture('phone'), id, format: 'epub', publicationId: null, stamp: { at, device: 'iPhone-1' } });
    expect(h.positions.adopt(phone(50, OTHER))).toBe(false);
    expect(h.positions.adopt(phone(50))).toBe(true);
    expect(h.positions.adopt(phone(50))).toBe(false);
    expect(h.positions.adopt(phone(49))).toBe(false);
    expect(h.positions.adopt(phone(51))).toBe(true);
    expect(h.items.map((i) => i.stamp.at)).toEqual([50, 51]);
    expect(h.positions.itemFor(1, 'EPUB0001')?.stamp).toEqual({ at: 51, device: 'iPhone-1' });
    expect(h.positions.stats().adopted).toBe(2);
    await h.positions.name(1, 'EPUB0001');
    // Reading on here again outranks the adopted item at once
    h.positions.recorded(1, 'EPUB0001', capture('desk'), 30);
    expect(h.positions.itemFor(1, 'EPUB0001')).toMatchObject({ anchor: { exact: 'desk' }, stamp: { at: 52, device: 'Desk' } });
  });

  it('names an attachment on request, once, and adopts for it from then on', async () => {
    const h = harness();
    const phone: SharedItem = { ...capture('phone'), id: ID, format: 'epub', publicationId: null, stamp: { at: 50, device: 'iPhone-1' } };
    // Not named yet: the phone's item has no holder and is refused
    expect(h.positions.adopt(phone)).toBe(false);
    expect(h.positions.itemFor(1, 'EPUB0001')).toBeNull();
    const first = h.positions.name(1, 'EPUB0001');
    const second = h.positions.name(1, 'EPUB0001');
    expect(h.positions.stats().identifying).toBe(1);
    await expect(first).resolves.toBe(ID);
    await expect(second).resolves.toBe(ID);
    expect(h.asked).toEqual(['1/EPUB0001']);
    expect(h.documents).toEqual([{ lib: 1, key: 'EPUB0001', documentId: ID, publicationId: null, identifiedAt: 1000 }]);
    expect(h.positions.documentIdOf(1, 'EPUB0001')).toBe(ID);
    // Named: the same item is taken, and the resume path sees it
    expect(h.positions.adopt(phone)).toBe(true);
    expect(h.positions.itemFor(1, 'EPUB0001')).toEqual(phone);
    // Asked again: the known id, no second read of the file
    await expect(h.positions.name(1, 'EPUB0001')).resolves.toBe(ID);
    expect(h.asked).toEqual(['1/EPUB0001']);
    // An attachment that cannot be named answers null, once, and stays unnamed this session
    await expect(h.positions.name(1, 'PDF00001')).resolves.toBeNull();
    await expect(h.positions.name(1, 'PDF00001')).resolves.toBeNull();
    expect(h.asked).toEqual(['1/EPUB0001', '1/PDF00001']);
    expect(h.positions.stats()).toMatchObject({ documents: 1, unnamed: 1, identifying: 0, adopted: 1 });
  });

  it('keeps both editions when recording overlaps identification after a restart', async () => {
    const old = harness();
    await old.positions.name(1, 'EPUB0001');
    old.positions.recorded(1, 'EPUB0001', capture('old edition'), 10);
    const fresh = harness();
    fresh.ids.set('1/EPUB0001', OTHER);
    fresh.positions.load({ documents: old.documents, positions: old.positions.list() });
    const opening = fresh.positions.name(1, 'EPUB0001');
    fresh.positions.recorded(1, 'EPUB0001', capture('new edition'), 20);
    await opening;
    await settle();
    expect(fresh.positions.list().map(item => [item.id, item.anchor.exact])).toEqual([
      [ID, 'old edition'], [OTHER, 'new edition'],
    ]);
    expect(fresh.positions.itemFor(1, 'EPUB0001')?.id).toBe(OTHER);
  });

  it('holds captures through a new open and retries a missing replacement on its next open', async () => {
    const h = harness();
    await h.positions.name(1, 'EPUB0001');
    h.positions.recorded(1, 'EPUB0001', capture('original'), 10);
    h.ids.delete('1/EPUB0001');
    const opening = h.positions.name(1, 'EPUB0001', true);
    expect(h.positions.itemFor(1, 'EPUB0001')).toBeNull();
    h.positions.recorded(1, 'EPUB0001', capture('unidentified'), 20);
    await expect(opening).resolves.toBeNull();
    expect(h.positions.list().map(item => item.anchor.exact)).toEqual(['original']);
    h.ids.set('1/EPUB0001', OTHER);
    await expect(h.positions.name(1, 'EPUB0001', true)).resolves.toBe(OTHER);
    h.positions.recorded(1, 'EPUB0001', capture('replacement'), 30);
    expect(h.positions.list().map(item => item.anchor.exact)).toEqual(['original', 'replacement']);
  });

  it('backfills the attachments it is given, skipping the ones already named', async () => {
    const h = harness();
    h.ids.set('1/EPUB0002', OTHER);
    h.positions.load({ documents: [{ lib: 1, key: 'EPUB0001', documentId: ID, publicationId: null, identifiedAt: 1 }], positions: [] });
    const result = await h.positions.backfill([
      { lib: 1, key: 'EPUB0001' },
      { lib: 1, key: 'EPUB0002' },
      { lib: 1, key: 'GONE0001' },
    ]);
    expect(result).toEqual({ identified: 1, unnamed: 1 });
    expect(h.asked).toEqual(['1/EPUB0002', '1/GONE0001']);
    expect(h.positions.documentIdOf(1, 'EPUB0002')).toBe(OTHER);
    expect(h.positions.stats()).toMatchObject({ documents: 2, unnamed: 1 });
  });

  it('derives a native row at the row’s own time, and never over an item as new or newer (spec 6.9, issue #138)', () => {
    const h = harness();
    h.positions.load({ documents: [{ lib: 1, key: 'EPUB0001', documentId: ID, publicationId: null, identifiedAt: 1 }], positions: [] });
    // Nothing held: the row's place, at the row's time
    expect(h.positions.derived(1, 'EPUB0001', capture('row'), 30)).toBe(true);
    expect(h.positions.itemFor(1, 'EPUB0001')).toMatchObject({ anchor: { exact: 'row' }, stamp: { at: 30, device: 'Desk' } });
    // An older item held: replaced, at the later row's time
    expect(h.positions.derived(1, 'EPUB0001', capture('later row'), 40)).toBe(true);
    expect(h.positions.itemFor(1, 'EPUB0001')?.stamp.at).toBe(40);
    // A phone's newer item held: left alone, not outranked at 5001
    const phone: SharedItem = { ...capture('phone'), id: ID, format: 'epub', publicationId: null, stamp: { at: 5000, device: 'iPhone-1' } };
    expect(h.positions.adopt(phone)).toBe(true);
    expect(h.positions.derived(1, 'EPUB0001', capture('row'), 1000)).toBe(false);
    // One as new: left alone too
    expect(h.positions.derived(1, 'EPUB0001', capture('row'), 5000)).toBe(false);
    expect(h.positions.itemFor(1, 'EPUB0001')).toEqual(phone);
    expect(h.items.map((i) => i.anchor.exact)).toEqual(['row', 'later row', 'phone']);
    // An attachment not named: nothing written, and nothing asked of its file
    expect(h.positions.derived(1, 'NOTNAMED', capture(), 1000)).toBe(false);
    expect(h.asked).toEqual([]);
    expect(h.positions.list()).toHaveLength(1);
  });

  it('keeps the phone’s item that the open’s sync adopted while the document analysis loaded (issue #138)', async () => {
    const h = harness();
    // Named at the open, nothing held: the native row came from another computer
    h.positions.load({ documents: [{ lib: 1, key: 'EPUB0001', documentId: ID, publicationId: null, identifiedAt: 1 }], positions: [] });
    const phone: SharedItem = { ...capture('where the phone stopped'), id: ID, format: 'epub', publicationId: null, stamp: { at: 5000, device: 'iPhone-1' } };
    let server = serializeSharedPositions([entryOf(phone)]);
    let uploads = 0;
    const transport = createSharedTransport({
      enabled: () => true,
      client: () => ({
        hasMigrated: () => true,
        markMigrated: () => {},
        download: async () => server,
        upload: async (_name, text) => {
          uploads++;
          server = text;
        },
      }),
      local: () => h.positions.list(),
      adopt: (item) => h.positions.adopt(item),
      now: () => 9999,
      error: (e) => void h.errors.push(e),
      debug: () => {},
    });
    // index.ts nameThenSyncOnOpen: the sync poked, the derivation beside it,
    // whose early check passes with nothing held
    transport.poke('reader-open');
    expect(h.positions.itemFor(1, 'EPUB0001')).toBeNull();
    // The sync completes while the derivation awaits the document analysis
    await transport.flush('meanwhile');
    expect(h.positions.itemFor(1, 'EPUB0001')).toEqual(phone);
    // Then the row's older place, at the row's time: refused
    expect(h.positions.derived(1, 'EPUB0001', capture('Monday on the desktop'), 1000)).toBe(false);
    expect(h.positions.itemFor(1, 'EPUB0001')).toEqual(phone);
    const before = server;
    await transport.flush('next');
    expect(server).toBe(before);
    expect(uploads).toBe(0);
    expect(h.errors).toEqual([]);
  });

  it('lets two attachments of one book share the item', async () => {
    const h = harness();
    h.positions.load({
      documents: [
        { lib: 1, key: 'COPY0001', documentId: ID, publicationId: null, identifiedAt: 1 },
        { lib: 1, key: 'COPY0002', documentId: ID, publicationId: null, identifiedAt: 1 },
      ],
      positions: [{ ...capture('held'), id: ID, format: 'epub', publicationId: null, stamp: { at: 10, device: 'Desk' } }],
    });
    expect(h.positions.itemFor(1, 'COPY0002')?.anchor.exact).toBe('held');
    h.ids.set('1/COPY0002', ID);
    await h.positions.name(1, 'COPY0002');
    h.positions.recorded(1, 'COPY0002', capture('read on the second copy'), 11);
    expect(h.positions.itemFor(1, 'COPY0001')?.anchor.exact).toBe('read on the second copy');
  });
});
