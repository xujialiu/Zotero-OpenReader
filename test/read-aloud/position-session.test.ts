import { describe, expect, it, vi } from 'vitest';
import { createPositionSync, watchPositionChanges } from '../../src/read-aloud/position-sync';
import { createSelectionStart } from '../../src/read-aloud/selection-start';
import { resumeTarget } from '../../src/read-aloud/read-aloud-position';
import { createDocumentPositions } from '../../src/read-aloud/document-positions';
import type { DocumentRow } from '../../src/read-aloud/position-store';
import { parsePositions, serializePositions } from '../../src/read-aloud/position-file';
import { entryOf, parseSharedPositions, serializeSharedPositions } from '../../src/read-aloud/xujialiu-positions-file';

const att = { lib: 1, key: 'BOOK0001' };
const id = 'sha256:' + 'a'.repeat(64);
const at = (n: number) => ({ value: 'epubcfi(/6/2!/4/' + (2 * n + 2) + '/1,:0,:3)' });
const entry = (n: number, ts: number) => ({ ...att, pos: at(n), ts });
const capture = (n: number) => ({ locator: 'epubcfi(/6/2!/4/' + (2 * n + 2) + ')', anchor: { exact: 'Line ' + n, prefix: '', suffix: '' } });
const peer = (n: number, time: number) => ({ id, ...capture(n), format: 'epub', publicationId: null, stamp: { at: time, device: 'peer' } });
const loaded = { ...att, documentId: id, identifiedAt: 10, publicationId: null };

async function fixture(initial: (ReturnType<typeof entry> & { incoming?: boolean })[] = [entry(1, 100)]) {
  const documents = createDocumentPositions({ identify: async () => id, now: () => 1000, saveSharedPosition() {}, saveDocument() {}, device: () => 'desk', error: e => { throw e; } });
  await documents.name(1, att.key);
  const manager = { active: false, paused: true, activeSegment: null as { n: number } | null };
  let saved = at(1);
  const reader = { _readAloudManager: manager, _onReadAloudEngineStateChanged() {
    if (manager.activeSegment) saved = at(manager.activeSegment.n);
  } };
  const stops: unknown[] = [];
  const sync = createPositionSync({
    initial, readers: () => [reader], attachmentOf: () => att,
    managerOf: () => manager, savedPositionOf: r => r === reader ? saved : at(1), now: () => 1000,
    onPauseOrStop: () => { stops.push(sync.lookup(reader)); },
    save() {}, retryWrites() {}, error: e => { throw e; }, setTimeout() {}, clearTimeout() {},
    sharedCaptureOf: () => manager.activeSegment && capture(manager.activeSegment.n),
    sharedItemOf: () => documents.itemFor(1, att.key),
    checking: documents.checking,
    recordedShared: (_, value, ts, confirm) => documents.recorded(1, att.key, value, ts, confirm),
  });
  const change = (n: number | null, paused = false, active = true) => {
    Object.assign(manager, { active, paused, activeSegment: n === null ? null : { n } });
    reader._onReadAloudEngineStateChanged();
  };
  return { sync, reader, stops, change, documents };
}

describe('sampling a Reading session', () => {
  it.each([true, false])('remembers an explicit return during identity verification: pending %s (#488)', async pending => {
    const h = await fixture();
    h.documents.adopt(peer(8, 300));
    const opening = h.documents.name(1, att.key, true);
    if (!pending) await opening;
    h.change(1); h.sync.sample();
    h.change(1, true); h.sync.sample();
    await opening;
    await h.documents.name(1, att.key, true);
    expect(h.documents.itemFor(1, att.key)).toMatchObject({ anchor: capture(1).anchor, stamp: { at: 1000 } });
    expect(h.sync.entryOf(1, att.key)).toEqual(entry(1, 1000));
  });

  it.each([true, false])('preserves the paused offset after a fast peer, identity pending %s (#488)', async pending => {
    const h = await fixture();
    h.documents.adopt(peer(8, 5000));
    const opening = h.documents.name(1, att.key, true);
    if (!pending) await opening;
    h.change(2); h.sync.sample();
    h.change(2, true); h.sync.sample();
    await opening;
    expect(h.sync.entryOf(1, att.key)).toEqual(entry(2, 5001));
    expect(h.documents.itemFor(1, att.key)).toMatchObject({ anchor: capture(2).anchor, stamp: { at: 5001 } });
    expect(h.sync.incoming(h.reader)).toBeNull();
  });

  it('publishes only the last still-current capture after identification (#488)', async () => {
    const h = await fixture();
    const opening = h.documents.name(1, att.key, true);
    h.change(2); h.sync.sample();
    h.change(3); h.sync.sample();
    h.change(3, true); h.sync.sample();
    await opening;
    expect(h.documents.itemFor(1, att.key)?.anchor).toEqual(capture(3).anchor);
    const recheck = h.documents.name(1, att.key, true);
    h.change(4); h.sync.sample();
    h.sync.adopt(entry(7, 6000));
    await recheck;
    expect(h.sync.entryOf(1, att.key)).toEqual(entry(7, 6000));
    expect(h.documents.itemFor(1, att.key)?.anchor).toEqual(capture(3).anchor);
  });

  it.each([true, false])('only jumps to an unconsumed incoming desktop row after reload: %s (#486)', async incoming => {
    const remote = entry(8, 200);
    const h = await fixture([{ ...remote, incoming }]);
    h.documents.adopt(peer(8, 200));
    h.change(1, true);
    h.sync.sample();
    expect(h.sync.adopt(remote)).toBe(false);
    expect(h.sync.incoming(h.reader)).toEqual(incoming ? remote : null);
    h.change(3); // An explicit new selection supersedes either row.
    h.sync.sample();
    expect(h.sync.incoming(h.reader)).toBeNull();
    expect(h.sync.lookup(h.reader)).toEqual(at(3));
    expect(h.documents.list()[0].anchor).toEqual(capture(3).anchor);
  });

  it('does not replay a consumed incoming Position in a paused duplicate (#486)', async () => {
    const h = await fixture();
    h.change(1, true); h.sync.sample();
    h.sync.adopt(entry(8, 200));
    const duplicate = {};
    expect(h.sync.incoming(duplicate)?.ts).toBe(200);
    h.change(8); h.sync.sample();
    expect(h.sync.incoming(duplicate)).toBeNull();
  });

  it.each([true, false])('saves a paused Skip as the first published Segment, prior row %s (#484)', async held => {
    const h = await fixture(held ? [entry(1, 100)] : []);
    const detach = watchPositionChanges(h.reader, h.sync.sample, { error: e => { throw e; } });
    h.change(null);
    h.change(null, true);
    h.change(2, true);
    h.sync.sample();
    h.change(null, true, false);
    h.sync.captureClose(h.reader);
    detach();
    expect(h.stops).toEqual([held ? at(1) : null, at(2)]);
    expect(h.sync.lookup(h.reader)).toEqual(at(2));
    expect(h.documents.list()[0]).toMatchObject({ anchor: capture(2).anchor, stamp: { at: 1000 } });
  });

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

describe('a Segment without a source position (#628)', () => {
  const range = (start: number) => ({ type: 'TextPositionSelector', start, end: start + 15 });
  const held = { ...att, pos: range(92), ts: 100 };
  function snapshot(saved: unknown) {
    const manager = { active: true, paused: false, activeSegment: { sourcePosition: null } as { sourcePosition: unknown } | null };
    const reader = {
      _readAloudManager: manager,
      _onReadAloudEngineStateChanged() {
        // Zotero keeps the previous savedPosition for image text without an anchor.
        if (manager.activeSegment?.sourcePosition) saved = manager.activeSegment.sourcePosition;
      },
    };
    const save = vi.fn();
    const sync = createPositionSync({
      initial: [held], readers: () => [reader], attachmentOf: () => att, managerOf: () => manager,
      savedPositionOf: () => saved, now: () => 200, save, retryWrites() {}, setTimeout() {}, clearTimeout() {},
      error: e => { throw e; },
    });
    watchPositionChanges(reader, sync.sample, { error: e => { throw e; } });
    reader._onReadAloudEngineStateChanged();
    return { reader, manager, save, sync };
  }

  it.each([range(4), false])('keeps the stored Position through close when Zotero retains %j', saved => {
    const { reader, manager, save, sync } = snapshot(saved);
    sync.sample();
    Object.assign(manager, { active: false, paused: true, activeSegment: null });
    reader._onReadAloudEngineStateChanged();
    sync.captureClose(reader);
    expect(sync.list()).toEqual([held]);
    expect(save).not.toHaveBeenCalled();
  });

  it('records the next mapped paused Skip once', () => {
    const { reader, manager, save, sync } = snapshot(range(4));
    manager.paused = true;
    manager.activeSegment = { sourcePosition: range(20) };
    reader._onReadAloudEngineStateChanged();
    sync.captureClose(reader);
    expect(sync.lookup(reader)).toEqual(range(20));
    expect(save).toHaveBeenCalledOnce();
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

it.each([false, true])('withholds the desktop resume target while identification is pending, incoming: %s (#584)', async incoming => {
  const row = entry(8, 200);
  const h = await fixture([{ ...row, incoming }]);
  const opening = h.documents.name(1, att.key, true);
  // A bounded resume can return before the identity promise does.
  expect(h.sync.entryOf(1, att.key)).toBeNull();
  expect(h.sync.incoming(h.reader)).toBeNull();
  expect(h.sync.lookup(h.reader)).toBeNull();
  expect(h.sync.list()).toEqual([row]);
  await opening;
  expect(h.sync.entryOf(1, att.key)).toEqual(row);
  expect(h.sync.incoming(h.reader)).toEqual(incoming ? row : null);
});

it.each(['before', 'during', 'after'])('keeps B when A arrives %s the identity check (#487)', async timing => {
  const b = 'sha256:' + 'b'.repeat(64);
  const earlier = peer(8, 200);
  const newerEdition = { ...peer(4, 150), id: b };
  const oldRow = entry(8, 200);
  let binding: DocumentRow = loaded;
  let sync: ReturnType<typeof createPositionSync>;
  const positions = createDocumentPositions({ identify: async () => b, nativeStamp: () => sync.entryOf(1, att.key)?.ts,
    saveDocument: row => { binding = row; }, saveSharedPosition() {}, device: () => 'here', now: () => 500, error: vi.fn() });
  positions.load({ documents: [loaded], positions: [earlier, newerEdition] });
  const reader = {};
  let active = false;
  sync = createPositionSync({ initial: [entry(1, 100)], save() {}, retryWrites() {}, now: () => 500,
    readers: () => [reader], attachmentOf: () => att, managerOf: () => ({ active, paused: false, activeSegment: {} }),
    savedPositionOf: () => at(5), sharedCaptureOf: () => capture(5), sharedItemOf: () => positions.itemFor(1, att.key),
    checking: positions.checking,
    recordedShared: (_, value, ts, confirm) => positions.recorded(1, att.key, value, ts, confirm),
    retiredThrough: positions.retiredThrough, incomingEdition: positions.incomingEdition,
    error: vi.fn(), setTimeout() {}, clearTimeout() {} });
  if (timing === 'before') sync.adopt(oldRow);
  const checking = positions.name(1, att.key, true);
  if (timing === 'during') sync.adopt(oldRow);
  expect(sync.entryOf(1, att.key)).toBeNull(); // No old CFI on timeout (#584).
  await checking;
  if (timing === 'after') sync.adopt(oldRow);
  expect(sync.lookup(reader)).toBeNull();
  expect(positions.itemFor(1, att.key)).toEqual(newerEdition);
  await positions.name(1, att.key, true);
  sync.adopt(oldRow);
  expect(sync.incoming(reader)).toBeNull();
  expect(positions.derived(1, att.key, capture(8), 200)).toBe(false);
  expect(positions.itemFor(1, att.key)).toEqual(newerEdition);
  expect(binding).toMatchObject({ documentId: b, previousDocumentId: id });
  const recheck = positions.name(1, att.key, true);
  active = true;
  sync.sample();
  await recheck;
  expect(sync.lookup(reader)).toEqual(at(5));
  expect(positions.itemFor(1, att.key)?.anchor.exact).toBe('Line 5');
});

it('holds an unpaired row across restart until the current edition confirms it (#487)', async () => {
  const b = 'sha256:' + 'b'.repeat(64);
  const row = { ...loaded, previousDocumentId: id, documentId: b, retiredThrough: 100 };
  const documents = createDocumentPositions({ identify: async () => b, saveDocument() {}, saveSharedPosition() {},
    device: () => 'desk', now: () => 500, error: vi.fn() });
  documents.load({ documents: [row], positions: [peer(7, 900), { ...peer(4, 150), id: b }] });
  const pending = entry(5, 250);
  const session = createPositionSync({ initial: [{ ...pending, incoming: true }], readers: () => [], save() {},
    attachmentOf: () => att, managerOf: () => null, savedPositionOf: () => at(1), retryWrites() {}, now: () => 500,
    retiredThrough: documents.retiredThrough, incomingEdition: documents.incomingEdition,
    setTimeout() {}, clearTimeout() {}, error: vi.fn() });
  expect(session.list()).toEqual([pending]);
  expect(session.entryOf(1, att.key)).toBeNull();
  expect(documents.itemFor(1, att.key)?.stamp.at).toBe(150);
  // The unrelated phone item at 900 must not retire a genuine B capture at 250.
  documents.adopt({ ...peer(5, 250), id: b });
  expect(session.entryOf(1, att.key)).toEqual(pending);
  expect(session.incoming({})).toEqual(pending);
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

it('rejects the last safe predecessor on import and still advances both copies (#490)', async () => {
  const h = await fixture();
  const bad = entry(9, Number.MAX_SAFE_INTEGER - 1);
  expect(parsePositions(serializePositions([bad]))).toEqual([]);
  expect(h.sync.adopt(bad)).toBe(false);
  expect(h.documents.adopt(peer(9, bad.ts))).toBe(false);
  expect(h.sync.lookup(h.reader)).toEqual(at(1));
  const fast = 1790000000000;
  h.documents.adopt(peer(8, fast));
  for (let i = 1; i <= 3; i++) {
    h.change(i + 1); h.sync.sample();
    expect(parsePositions(serializePositions(h.sync.list()))).toEqual([entry(i + 1, fast + i)]);
    expect(h.documents.list()[0].stamp.at).toBe(fast + i);
  }
});

it('retains the last usable row when no representable later date exists (#490)', async () => {
  const maxDate = 8640000000000000;
  const h = await fixture([entry(1, maxDate - 2)]);
  for (let i = 2; i <= 4; i++) { h.change(i); h.sync.sample(); }
  expect(parsePositions(serializePositions(h.sync.list()))).toEqual([entry(3, maxDate)]);
  expect(h.documents.list()[0]).toMatchObject({ anchor: capture(3).anchor, stamp: { at: maxDate } });
  h.documents.recorded(1, att.key, capture(4), 2000);
  expect(h.documents.itemFor(1, att.key)?.anchor).toEqual(capture(3).anchor);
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

describe('PDF Position round trip (#431)', () => {
  // Adjacent Segments share an SDT boundary. The first line of the second
  // contains two words and continues on a separate line.
  function open(gap: number, lastWidth = 5) {
    const at = (n: number) => [1, 0, n];
    const edges = [10, 15, 20, 25, 25 + gap, 30 + gap, 35 + gap, 35 + gap + lastWidth];
    const source = { pageIndex: 1, rects: [[10, 70, edges[7], 80], [10, 50, 48, 60]] };
    const active = { text: 'You go. More', position: { start: at(8), end: at(20) }, sourcePosition: source };
    const list = [
      { text: 'Earlier.', position: { start: at(0), end: at(8) }, sourcePosition: { pageIndex: 1, rects: [[0, 70, 10, 80]] } },
      active,
    ];
    const mapper = {
      sourceToSDTPosition(p: typeof source) {
        const [left, bottom, right, top] = p.rects[0];
        const hits = edges.slice(0, 7).flatMap((x, i) =>
          i !== 3 && x < right && edges[i + 1] > left && bottom < 80 && top > 70 ? [8 + i] : []);
        return hits.length ? { start: at(hits[0]), end: at(hits[hits.length - 1] + 1) } : null;
      },
      textNodeSpansToSourcePosition: ([i]: number[]) => ({ pageIndex: 1, rects: [[edges[i], 70, edges[i + 1], 80]] }),
    };
    class Internal {
      _type = 'pdf';
      _sdt = { mapper };
      _readAloudManager = { active: true, paused: false, activeSegment: active };
      _readAloudSegments = { getWordTextSpans: (_seg: unknown, i: number) => [i] };
      _findReadAloudStartIndex(segments: typeof list, target: typeof source) {
        const p = mapper.sourceToSDTPosition(target);
        return p ? segments.findIndex(s => s.position.end[2] >= p.start[2]) : null;
      }
    }
    const ir = new Internal();
    const reader = { _internalReader: ir };
    const patch = createSelectionStart({ error: e => { throw e; } });
    patch.attach(reader);
    const save = vi.fn();
    const sync = createPositionSync({
      initial: [], readers: () => [reader], attachmentOf: () => att, save,
      managerOf: () => ir._readAloudManager, savedPositionOf: () => source,
      pdfCaptureOf: r => patch.pdfCapture(r),
      now: () => 1000, retryWrites() {}, setTimeout() {}, clearTimeout() {}, error: e => { throw e; },
    });
    return { patch, ir, list, source, sync, save, reader, mapper };
  }

  it.each([[4, 5], [0, 5], [4, 10]])('resumes the same Segment after saving (gap %i, last width %i)', (gap, last) => {
    const first = open(gap, last);
    first.sync.sample();
    first.sync.sample();
    first.ir._readAloudManager.paused = true;
    first.sync.sample();
    first.ir._readAloudManager.paused = false;
    first.sync.sample();
    first.sync.captureClose(first.reader);
    expect(first.save).toHaveBeenCalledOnce();
    const [entry] = parsePositions(serializePositions(first.sync.list()));
    const next = open(gap, last);
    const target = resumeTarget(entry.pos) as typeof next.source;
    expect(next.mapper.sourceToSDTPosition(target)).not.toBeNull();
    expect(next.ir._findReadAloudStartIndex(next.list, target)).toBe(1);
    expect(next.sync.adopt(entry)).toBe(true);
    expect(next.sync.incoming(next.reader)).toBeNull();
  });

  it('discards a glyph that maps into the preceding sentence', () => {
    const { mapper, sync, ir, list, reader } = open(4);
    const original = mapper.sourceToSDTPosition;
    mapper.sourceToSDTPosition = p => p.rects[0][0] === 12.5 ? list[0].position : original(p);
    sync.sample();
    const point = sync.lookup(reader) as typeof list[1]['sourcePosition'];
    expect(ir._findReadAloudStartIndex(list, point)).toBe(1);
  });

  it.each([4, 0])('recovers only the stored point in a gap of width %i', gap => {
    const { patch, ir, list, source } = open(gap);
    const target = resumeTarget(source) as typeof source;
    expect(ir._findReadAloudStartIndex(list, target)).toBeNull();
    patch.markStoredTarget(target);
    expect(ir._findReadAloudStartIndex(list, target)).toBe(1);
    expect(ir._findReadAloudStartIndex(list, structuredClone(target))).toBeNull();
  });

  it('refuses a legacy point when the nearby glyph range spans both sentences', () => {
    const { patch, ir, list, source, mapper } = open(4);
    const target = resumeTarget(source) as typeof source;
    patch.markStoredTarget(target);
    mapper.sourceToSDTPosition = p => p.rects[0][0] === p.rects[0][2] ? null
      : { start: list[0].position.start, end: list[1].position.end };
    expect(ir._findReadAloudStartIndex(list, target)).toBeNull();
  });

  it('keeps the native miss for a column gap or two possible sentences', () => {
    for (const gap of [60, 4]) {
      const { patch, ir, list, source } = open(gap);
      if (gap === 4) list.push({ ...list[1] });
      const target = resumeTarget(source) as typeof source;
      patch.markStoredTarget(target);
      expect(ir._findReadAloudStartIndex(list, target)).toBeNull();
    }
  });
});
