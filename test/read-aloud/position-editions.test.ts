import { describe, expect, it } from 'vitest';
import { createDocumentPositions } from '../../src/read-aloud/document-positions';
import { createPositionSync, type PositionSync } from '../../src/read-aloud/position-sync';
import type { DocumentRow } from '../../src/read-aloud/position-store';
import type { SharedItem } from '../../src/read-aloud/xujialiu-positions-file';

const key = 'BOOK0001';
const editionA = 'sha256:' + 'a'.repeat(64);
const editionB = 'sha256:' + 'b'.repeat(64);

function pendingId() {
  let finish!: (id: string | null) => void;
  const result = new Promise<string | null>(resolve => { finish = resolve; });
  return { result, finish };
}

function fixture() {
  const first = pendingId();
  const second = pendingId();
  const checks = [first, second];
  const a = { text: 'First.', path: '/6/2!/4/2', active: false, paused: false, activeSegment: {} };
  const b = { text: 'Second.', path: '/6/2!/4/4', active: false, paused: false, activeSegment: {} };
  const bindings: DocumentRow[] = [];
  const saved: SharedItem[] = [];
  const native: { pos: unknown; ts: number }[] = [];
  let sync: PositionSync;
  const documents = createDocumentPositions({
    identify: () => checks.shift()!.result,
    nativeStamp: (lib, k) => sync.entryOf(lib, k)?.ts,
    device: () => 'desktop', now: () => 100,
    saveDocument: row => bindings.push(row), saveSharedPosition: item => saved.push(item),
    error: e => { throw e; },
  });
  sync = createPositionSync({
    initial: [], readers: () => [a, b], attachmentOf: () => ({ lib: 1, key }),
    managerOf: r => r === a ? a : b,
    savedPositionOf: r => ({ value: 'epubcfi(' + (r === a ? a : b).path + '/1,:0,:4)' }),
    sharedCaptureOf: r => {
      const { text, path } = r === a ? a : b;
      if (!text) return null;
      return { locator: 'epubcfi(' + path + ')', anchor: { exact: text, prefix: '', suffix: '' } };
    },
    sharedItemOf: () => documents.itemFor(1, key),
    checking: documents.checking, retiredThrough: documents.retiredThrough,
    isCurrentReader: documents.isCurrentReader,
    deferCapture: documents.deferCapture,
    recordedShared: (_, value, ts, confirm) => documents.recorded(1, key, value, ts, confirm),
    now: () => 100, save: entry => native.push(entry), retryWrites() {}, setTimeout() {}, clearTimeout() {}, error: e => { throw e; },
  });
  function read(reader: typeof a) {
    a.active = reader === a;
    b.active = reader === b;
    sync.sample();
  }
  const open = (reader: typeof a) => documents.name(1, key, true, reader);
  return { a, b, first, second, bindings, saved, native, documents, sync, read, open };
}

describe('paused Skip while a duplicate EPUB opens (#659)', () => {
  async function pauseOnSecond(positions: SharedItem[] = []) {
    const h = fixture();
    h.documents.load({ documents: [], positions });
    h.first.finish(editionA);
    await h.open(h.a);
    h.read(h.a);
    const opening = h.open(h.b);
    Object.assign(h.a, { text: 'Second.', path: '/6/2!/4/4' });
    h.sync.sample();
    h.a.paused = true;
    h.sync.sample();
    return { ...h, opening };
  }

  it.each(['before', 'after'])('keeps the backward Skip when closing %s identification', async close => {
    const h = await pauseOnSecond();
    Object.assign(h.a, { text: 'First.', path: '/6/2!/4/2' });
    h.sync.sample();
    if (close === 'before') h.sync.captureClose(h.a);
    expect(h.native).toHaveLength(1);
    h.second.finish(editionA);
    await h.opening;
    h.sync.sample();
    if (close === 'after') h.sync.captureClose(h.a);
    const first = { value: 'epubcfi(/6/2!/4/2/1,:0,:4)' };
    expect(h.sync.lookup(h.b)).toEqual(first);
    expect(h.native.at(-1)).toMatchObject({ pos: first, ts: 101 });
    expect(h.documents.itemFor(1, key)).toMatchObject({ anchor: { exact: 'First.' }, stamp: { at: 101 } });
    expect(h.saved.map(item => item.anchor.exact)).toEqual(['First.', 'First.']);
  });

  it('keeps the second sentence when the paused reader does not move', async () => {
    const h = await pauseOnSecond();
    h.sync.sample();
    h.sync.captureClose(h.a);
    h.second.finish(editionA);
    await h.opening;
    expect(h.sync.lookup(h.b)).toEqual({ value: 'epubcfi(/6/2!/4/4/1,:0,:4)' });
    expect(h.documents.itemFor(1, key)?.anchor.exact).toBe('Second.');
  });

  it('keeps a replacement edition’s own Position after the earlier reader skips back', async () => {
    const replacement: SharedItem = {
      id: editionB, format: 'epub', publicationId: null, locator: 'epubcfi(/6/2!/4/6)',
      anchor: { exact: 'Other third.', prefix: '', suffix: '' }, stamp: { at: 80, device: 'peer' },
    };
    const h = await pauseOnSecond([replacement]);
    Object.assign(h.a, { text: 'First.', path: '/6/2!/4/2' });
    h.sync.sample();
    h.sync.captureClose(h.a);
    h.second.finish(editionB);
    await h.opening;
    expect(h.sync.lookup(h.b)).toBeNull();
    expect(h.documents.itemFor(1, key)).toEqual(replacement);
    expect(h.documents.list()).toEqual([replacement, h.saved[0]]);
    expect(h.native).toHaveLength(1);
  });
});

describe('the first reader continues during a duplicate EPUB open (#650)', () => {
  const last = { value: 'epubcfi(/6/2!/4/8/1,:0,:4)' };

  async function duringOpen(prior: boolean, tick: boolean) {
    const h = fixture();
    h.first.finish(editionA);
    await h.open(h.a);
    if (prior) h.read(h.a);
    const opening = h.open(h.b);
    Object.assign(h.a, { active: true, path: '/6/2!/4/8', text: 'Last sentence heard.' });
    if (tick) h.sync.sample();
    h.sync.captureClose(h.a);
    // A closed window's reader state no longer describes the last sentence.
    Object.assign(h.a, { path: '/6/2!/4/10', text: 'Teardown.' });
    return { ...h, opening };
  }

  it.each([true, false])('recovers the final sentence with prior Position %s', async prior => {
    for (const tick of [false, true]) {
      const h = await duringOpen(prior, tick);
      expect(h.sync.lookup(h.b)).toBeNull();
      expect(h.native).toHaveLength(prior ? 1 : 0);
      h.second.finish(editionA);
      await h.opening;
      expect(h.sync.lookup(h.b)).toEqual(last);
      expect(h.native.at(-1)).toMatchObject({ pos: last, ts: prior ? 101 : 100 });
      expect(h.documents.itemFor(1, key)).toMatchObject({
        anchor: { exact: 'Last sentence heard.' }, stamp: { at: prior ? 101 : 100 },
      });
      expect(h.saved).toHaveLength(prior ? 2 : 1);
    }
  });

  it.each([editionB, null])('never publishes an earlier capture on a different or failed check: %s', async id => {
    const h = await duringOpen(true, true);
    h.second.finish(id);
    await h.opening;
    expect(h.saved.map(item => item.anchor.exact)).toEqual(['First.']);
    expect(h.native).toHaveLength(1);
    expect(h.documents.itemFor(1, key)).toBeNull();
  });

  it('preserves a later reading in the new window', async () => {
    const h = await duringOpen(true, true);
    h.read(h.b);
    h.second.finish(editionA);
    await h.opening;
    expect(h.sync.lookup(h.b)).toEqual({ value: 'epubcfi(/6/2!/4/4/1,:0,:4)' });
    expect(h.saved.map(item => item.anchor.exact)).toEqual(['First.', 'Second.']);
  });

  it('does not overwrite a later adoption while the duplicate is being identified', async () => {
    const h = await duringOpen(true, false);
    const incoming = { lib: 1, key, pos: { value: 'epubcfi(/6/2!/4/10/1,:0,:4)' }, ts: 500 };
    expect(h.sync.adopt(incoming)).toBe(true);
    h.second.finish(editionA);
    await h.opening;
    expect(h.sync.lookup(h.b)).toEqual(incoming.pos);
    expect(h.saved.map(item => item.anchor.exact)).toEqual(['First.']);
  });

  it('retains a desktop selector even when the final Segment has no shared quotation', async () => {
    const h = fixture();
    h.first.finish(editionA);
    await h.open(h.a);
    const second = h.open(h.b);
    Object.assign(h.a, { active: true, path: '/6/2!/4/8', text: '' });
    h.sync.captureClose(h.a);
    h.second.finish(editionA);
    await second;
    expect(h.sync.lookup(h.b)).toEqual(last);
    expect(h.saved).toHaveLength(0);
  });

  it.each(['delete', 'stop'])('does not publish a delayed sentence after %s', async action => {
    const h = fixture();
    h.sync.start();
    h.first.finish(editionA);
    await h.open(h.a);
    const second = h.open(h.b);
    h.read(h.a);
    h.sync.captureClose(h.a);
    if (action === 'delete') h.sync.remove(1, key);
    else h.sync.stop();
    h.second.finish(editionA);
    await second;
    expect(h.native).toHaveLength(0);
    expect(h.saved).toHaveLength(0);
  });

  it.each([true, false])('keeps the final sentence even when both checks are pending, first completes first: %s', async firstDone => {
    const h = fixture();
    const first = h.open(h.a);
    const second = h.open(h.b);
    h.read(h.a);
    h.sync.captureClose(h.a);
    if (firstDone) {
      h.first.finish(editionA);
      await first;
    }
    h.second.finish(editionA);
    await second;
    if (!firstDone) {
      expect(h.native).toHaveLength(0);
      h.first.finish(editionA);
      await first;
    }
    expect(h.sync.lookup(h.b)).toEqual({ value: 'epubcfi(/6/2!/4/2/1,:0,:4)' });
    expect(h.saved.map(item => item.anchor.exact)).toEqual(['First.']);
  });

  it.each([editionA, editionB])('checks a final sentence after the second window already identified %s', async id => {
    const h = fixture();
    const first = h.open(h.a);
    h.read(h.a);
    h.second.finish(id);
    await h.open(h.b);
    Object.assign(h.a, { path: '/6/2!/4/8', text: 'Last.' });
    h.sync.sample();
    h.sync.captureClose(h.a);
    expect(h.sync.lookup(h.b)).toBeNull();
    h.first.finish(editionA);
    await first;
    if (id === editionA) {
      expect(h.sync.lookup(h.b)).toEqual(last);
      expect(h.native.at(-1)?.pos).toEqual(last);
      expect(h.saved.map(item => item.anchor.exact)).toEqual(['Last.']);
    } else {
      expect(h.sync.lookup(h.b)).toBeNull();
      expect(h.saved).toHaveLength(0);
    }
  });

  it('retains only the last sentence and advances both stamps above a faster peer', async () => {
    const h = fixture();
    h.first.finish(editionA);
    await h.open(h.a);
    h.read(h.a);
    h.documents.adopt({ ...h.saved[0], stamp: { at: 9000, device: 'phone' } });
    const second = h.open(h.b);
    Object.assign(h.a, { path: '/6/2!/4/6', text: 'Middle.' });
    h.sync.sample();
    Object.assign(h.a, { path: '/6/2!/4/8', text: 'Last.' });
    h.sync.captureClose(h.a);
    h.second.finish(editionA);
    await second;
    expect(h.sync.entryOf(1, key)).toMatchObject({ pos: last, ts: 9001 });
    expect(h.documents.itemFor(1, key)).toMatchObject({ anchor: { exact: 'Last.' }, stamp: { at: 9001 } });
    expect(h.saved.map(item => item.anchor.exact)).not.toContain('Middle.');
  });
});

describe('overlapping EPUB readers of one attachment (#598)', () => {
  it.each([true, false])('associates the new capture with its own file read, old check finishes first: %s', async oldFirst => {
    const h = fixture();
    const old = h.open(h.a);
    h.sync.captureClose(h.a);
    const current = h.open(h.b);
    h.read(h.b);
    if (oldFirst) {
      h.first.finish(editionA);
      await old;
      expect(h.documents.checking(1, key)).toBe(true);
      expect(h.saved).toEqual([]);
    }
    h.second.finish(editionB);
    await Promise.resolve();
    if (!oldFirst) h.first.finish(editionA);
    await Promise.all([old, current]);
    expect(h.bindings.map(row => row.documentId)).toEqual([editionB]);
    expect(h.saved.map(item => [item.id, item.anchor.exact])).toEqual([[editionB, h.b.text]]);
    expect(h.documents.itemFor(1, key)?.id).toBe(editionB);
  });

  it('does not derive the replacement from a capture made before the first file was identified', async () => {
    const h = fixture();
    const old = h.open(h.a);
    h.read(h.a);
    h.sync.captureClose(h.a);
    expect(h.sync.list()).toHaveLength(1);
    const current = h.open(h.b);
    h.first.finish(editionA);
    h.second.finish(editionB);
    await Promise.all([old, current]);
    expect(h.sync.entryOf(1, key)).toBeNull();
    expect(h.documents.itemFor(1, key)).toBeNull();
    h.read(h.b);
    expect(h.documents.itemFor(1, key)).toMatchObject({ id: editionB, anchor: { exact: h.b.text } });
  });

  it.each([false, true])('preserves an earlier capture once both reads agree, another reading in between: %s', async readAgain => {
    const h = fixture();
    const old = h.open(h.a);
    h.read(h.a);
    h.sync.captureClose(h.a);
    const current = h.open(h.b);
    h.second.finish(editionA);
    await current;
    expect(h.sync.entryOf(1, key)).toBeNull();
    if (readAgain) h.read(h.b);
    h.first.finish(editionA);
    await old;
    expect(h.documents.itemFor(1, key)?.anchor.exact).toBe(readAgain ? h.b.text : h.a.text);
    expect(h.sync.lookup(h.b)).toEqual({ value: 'epubcfi(' + (readAgain ? h.b : h.a).path + '/1,:0,:4)' });
  });

  it('keeps the replacement Position when the earlier reader plays and closes', async () => {
    const h = fixture();
    h.first.finish(editionA);
    await h.open(h.a);
    h.read(h.a);
    h.second.finish(editionB);
    await h.open(h.b);
    h.read(h.b);
    const replacement = h.sync.lookup(h.b);
    await h.open(h.a); // a second toolbar event for the stale reader
    h.read(h.a);
    h.sync.captureClose(h.a);
    expect(h.sync.lookup(h.b)).toEqual(replacement);
    expect(h.saved.map(item => [item.id, item.anchor.exact])).toEqual([[editionA, h.a.text], [editionB, h.b.text]]);
    expect(h.sync.lookup(h.a)).toBeNull();
  });

  it('still records either duplicate after both readers identify the same edition', async () => {
    const h = fixture();
    h.first.finish(editionA);
    await h.open(h.a);
    h.second.finish(editionA);
    await h.open(h.b);
    h.read(h.b);
    h.read(h.a);
    expect(h.saved.map(item => [item.id, item.anchor.exact])).toEqual([[editionA, h.b.text], [editionA, h.a.text]]);
  });
});
