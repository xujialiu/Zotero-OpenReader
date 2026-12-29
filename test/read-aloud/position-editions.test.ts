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
  const a = { text: 'First.', path: '/6/2!/4/2', active: false };
  const b = { text: 'Second.', path: '/6/2!/4/4', active: false };
  const bindings: DocumentRow[] = [];
  const saved: SharedItem[] = [];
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
    managerOf: r => ({ active: r === a ? a.active : b.active, paused: false, activeSegment: {} }),
    savedPositionOf: r => ({ value: 'epubcfi(' + (r === a ? a : b).path + '/1,:0,:4)' }),
    sharedCaptureOf: r => {
      const { text, path } = r === a ? a : b;
      return { locator: 'epubcfi(' + path + ')', anchor: { exact: text, prefix: '', suffix: '' } };
    },
    sharedItemOf: () => documents.itemFor(1, key),
    checking: documents.checking, retiredThrough: documents.retiredThrough,
    isCurrentReader: documents.isCurrentReader,
    recordedShared: (_, value, ts, confirm) => documents.recorded(1, key, value, ts, confirm),
    now: () => 100, save() {}, retryWrites() {}, setTimeout() {}, clearTimeout() {}, error: e => { throw e; },
  });
  function read(reader: typeof a) {
    a.active = reader === a;
    b.active = reader === b;
    sync.sample();
  }
  const open = (reader: typeof a) => documents.name(1, key, true, reader);
  return { a, b, first, second, bindings, saved, documents, sync, read, open };
}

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
