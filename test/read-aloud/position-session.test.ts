import { describe, expect, it, vi } from 'vitest';
import { createPositionSync, watchPositionChanges } from '../../src/read-aloud/position-sync';
import { createDocumentPositions } from '../../src/read-aloud/document-positions';
import { parsePositions, serializePositions } from '../../src/read-aloud/position-file';
import { entryOf, parseSharedPositions, serializeSharedPositions } from '../../src/read-aloud/xujialiu-positions-file';

const att = { lib: 1, key: 'BOOK0001' };
const id = 'sha256:' + 'a'.repeat(64);
const at = (n: number) => ({ value: 'epubcfi(/6/2!/4/' + (2 * n + 2) + '/1,:0,:3)' });
const entry = (n: number, ts: number) => ({ ...att, pos: at(n), ts });
const capture = (n: number) => ({ locator: 'epubcfi(/6/2!/4/' + (2 * n + 2) + ')', anchor: { exact: 'Line ' + n, prefix: '', suffix: '' } });
const peer = (n: number, time: number) => ({ id, ...capture(n), format: 'epub', publicationId: null, stamp: { at: time, device: 'peer' } });
const loaded = { ...att, documentId: id, identifiedAt: 10, publicationId: null };

async function fixture() {
  const documents = createDocumentPositions({ identify: async () => id, now: () => 1000, saveSharedPosition() {}, saveDocument() {}, device: () => 'desk', error: e => { throw e; } });
  await documents.name(1, att.key);
  const manager = { active: false, paused: true, activeSegment: null as { n: number } | null };
  let saved = at(1);
  const reader = { _readAloudManager: manager, _onReadAloudEngineStateChanged() {
    if (manager.activeSegment) saved = at(manager.activeSegment.n);
  } };
  const stops: unknown[] = [];
  const sync = createPositionSync({
    initial: [entry(1, 100)], readers: () => [reader], attachmentOf: () => att,
    managerOf: () => manager, savedPositionOf: () => saved, now: () => 1000,
    onPauseOrStop: () => { stops.push(sync.lookup(reader)); },
    save() {}, retryWrites() {}, error: e => { throw e; }, setTimeout() {}, clearTimeout() {},
    sharedCaptureOf: () => manager.activeSegment && capture(manager.activeSegment.n),
    sharedItemOf: () => documents.itemFor(1, att.key),
    recordedShared: (_, value, ts) => documents.recorded(1, att.key, value, ts),
  });
  const change = (n: number | null, paused = false, active = true) => {
    Object.assign(manager, { active, paused, activeSegment: n === null ? null : { n } });
    reader._onReadAloudEngineStateChanged();
  };
  return { sync, reader, stops, change, documents };
}

describe('sampling a Reading session', () => {
  it('keeps the incoming Position through a slow initial Segment and close (#345)', async () => {
    const h = await fixture();
    h.sync.adopt(entry(9, 900));
    h.change(null);
    h.sync.sample();
    h.change(null, true, false);
    h.sync.captureClose(h.reader);
    expect(h.sync.lookup(h.reader)).toEqual(at(9));
  });

  it('remembers an adoption before or during the paused pull, then consumes the Jump (#344)', async () => {
    const h = await fixture();
    h.change(1); h.sync.sample(); h.change(1, true); h.sync.sample();
    expect(h.sync.incoming(h.reader)).toBeNull();
    h.sync.adopt(entry(2, 2000));
    h.sync.sample();
    expect(h.sync.incoming(h.reader)?.pos).toEqual(at(2));
    h.change(2); h.sync.sample();
    expect(h.sync.incoming(h.reader)).toBeNull();
  });

  it.each(['quick pause', 'close', 'paused Skip'])('captures %s between sampler ticks (#346)', async mode => {
    const h = await fixture();
    const original = h.reader._onReadAloudEngineStateChanged;
    const detach = watchPositionChanges(h.reader, h.sync.sample, { error: e => { throw e; } });
    h.change(8);
    if (mode !== 'close') h.change(8, true);
    if (mode !== 'quick pause') {
      h.change(9, mode === 'paused Skip');
      h.change(null, true, false);
    }
    h.sync.sample();
    expect(h.stops).toEqual(mode === 'paused Skip' ? [at(8), at(9)] : [at(mode === 'close' ? 9 : 8)]);
    h.sync.adopt(entry(12, 9000));
    h.sync.captureClose(h.reader);
    expect(h.sync.lookup(h.reader)).toEqual(at(12));
    detach();
    expect(h.reader._onReadAloudEngineStateChanged).toBe(original);
  });

  it('updates a different shared Position on a deliberate return to the native sentence (#349)', async () => {
    const h = await fixture();
    h.documents.adopt(peer(2, 500));
    h.change(1); h.sync.sample();
    expect(h.documents.list()[0].anchor.exact).toBe('Line 1');
    h.sync.sample();
    expect(h.documents.list()[0].stamp.at).toBe(1000);
  });

  it('keeps both local stamps equal above a faster phone clock (#350)', async () => {
    const h = await fixture();
    h.documents.adopt(peer(2, 3000));
    h.change(3); h.sync.sample();
    expect(h.sync.list()[0].ts).toBe(3001);
    expect(h.documents.list()[0].stamp.at).toBe(3001);
    h.change(3, true);
    h.sync.sample();
    expect(h.sync.incoming(h.reader)).toBeNull();
  });
});

it('does not lose an offline shared Position while its identity is being checked (#348)', async () => {
  const positions = createDocumentPositions({ identify: async () => id, saveDocument() {}, saveSharedPosition() {}, device: () => 'desk', now: () => 1000, error: vi.fn() });
  positions.load({ documents: [loaded], positions: [peer(2, 500)] });
  const opening = positions.name(1, att.key, true);
  expect(positions.checking(1, att.key)).toBe(true);
  await opening;
  expect(positions.checking(1, att.key)).toBe(false);
  expect(positions.itemFor(1, att.key)).toEqual(peer(2, 500));
});

it('keeps an old edition’s desktop row retired across reopening and reloading (#347)', async () => {
  const b = 'sha256:' + 'b'.repeat(64);
  const saved = vi.fn();
  const make = () => createDocumentPositions({ identify: async () => b, nativeStamp: () => 100,
    saveDocument: saved, saveSharedPosition() {}, device: () => 'desk', now: () => 500, error: vi.fn() });
  let positions = make();
  positions.load({ documents: [loaded], positions: [peer(0, 100), { ...peer(2, 80), id: b }] });
  await positions.name(1, att.key, true);
  const items = positions.list();
  positions = make();
  positions.load({ documents: [saved.mock.calls[0][0]], positions: items });
  await positions.name(1, att.key, true);
  expect(positions.derived(1, att.key, capture(0), 100)).toBe(false);
  expect(positions.itemFor(1, att.key)?.anchor.exact).toBe('Line 2');
  expect(positions.derived(1, att.key, capture(3), 101)).toBe(true);
});

it('discards timestamps which cannot advance without corrupting a later export (#353)', () => {
  const text = serializePositions([entry(1, 222), entry(2, 12)]).replace('"ts":222','"ts":1e309');
  expect(parsePositions(text)).toEqual([entry(2, 12)]);
  expect(parsePositions(serializePositions([entry(1, 2 ** 53)]))).toEqual([]);
  const carried = parseSharedPositions(serializeSharedPositions([entryOf(peer(1, 2 ** 53))]));
  expect(carried.entries[0].usable).toBeNull();
  expect(carried.entries[0].at).toBe(-Infinity);
});

it('recognizes a transition from known idle to already paused between fallback samples (#346)', async () => {
  const h = await fixture();
  h.sync.sample();
  h.change(8, true);
  h.sync.sample();
  h.sync.captureClose(h.reader);
  expect(h.stops).toEqual([at(8)]);
  expect(h.sync.lookup(h.reader)).toEqual(at(8));
});

it('samples the final frozen sentence once when a Player closes before the fallback tick (#346)', async () => {
  const h = await fixture();
  h.change(8); h.sync.sample();
  h.change(9);
  h.change(null, true, false);
  h.sync.sample();
  expect(h.stops).toEqual([at(9)]);
  h.sync.adopt(entry(12, 9000));
  h.sync.captureClose(h.reader);
  expect(h.sync.lookup(h.reader)).toEqual(at(12));
});
