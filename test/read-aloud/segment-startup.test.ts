import { describe, it, expect, vi } from 'vitest';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';

class ReaderPromise<T> extends Promise<T> {}

function setup(type = 'pdf', count = 600) {
  const blocks = Array.from({ length: count }, (_, i) => ({
    type: i === 2 || i === count - 1 ? 'table' : 'paragraph',
    content: [{ text: 'A private sentence.' }],
  }));
  const sdt = { structure: { content: blocks }, mapper: {
    textNodeSpansToSourcePosition: vi.fn((spans: any) => ({ index: spans[0].blockRef[0] })),
  } };
  const selection = { current: null as any };
  const starts: any[] = [];
  const trace: string[] = [];
  let skipTables = false, notes = false, dead = false;
  const geometry: number[] = [];
  const consume = vi.fn();
  const native = vi.fn();
  const spans = vi.fn((segment: any) => [{ blockRef: [segment.index], block: blocks[segment.index] }]);
  const build = vi.fn(async (input: any): Promise<any> => {
    trace.push('build');
    expect(input.internal).toBe(ir);
    expect(input.original).toBe(original);
    expect(input.context.waive(ir)).toBe(ir);
    return {
      segments: blocks.map((_, index) => ({
        index, text: 'A private sentence.', anchor: index === 2 ? 'paragraphStart' : null,
        position: { start: [index, 0], end: [index, 1] },
      })),
      getSegmentTextSpans: spans,
      getParagraphTextSpans: spans,
    };
  });
  const indices = new Map<any[], any[]>();
  const lazy = {
    dispose: vi.fn(),
    prepare: vi.fn(async ({ collection, sdt: loaded, internal }: any) => {
      expect(loaded).toBe(ir._sdt);
      expect(internal).toBe(ir);
      expect(ir._readAloudSegments).not.toBe(collection);
      trace.push('positions');
      indices.set(collection.segments, [...collection.segments]);
      for (const segment of collection.segments) Object.defineProperty(segment, 'sourcePosition', {
        get() { geometry.push(segment.index); return { index: segment.index }; },
      });
      return true;
    }),
    index: vi.fn(async (list: any[]) => { indices.set(list, [...list]); }),
  };
  class Manager {
    active = true;
    segmentGranularity = 'sentence';
    lang = 'en';
    selectedVoiceID = 'first';
    segments: any = null;
    targetPosition: any = { index: 5 };
    setTargetPosition(target: unknown) { this.targetPosition = target; }
    deactivate() { this.active = false; this.segments = null; }
    setSegments(list: any, start: number) {
      expect(ir._readAloudSegments.segments).toBe(list);
      expect(indices.get(list) ?? list).toEqual(list);
      this.segments = list;
      starts.push(start);
      trace.push('publish');
    }
    clearSegments() { this.segments = null; }
  }
  const manager = new Manager();
  class Reader {
    _type = type;
    _readAloudManager = manager;
    _sdt = sdt;
    _readAloudSegments: any;
    _loadSDT = vi.fn(async () => this._sdt);
    _requestReadAloudSegments(): Promise<void> { native(); return Promise.resolve(); }
    _materializeSourcePositions() { throw Error('Unbounded materialization'); }
    _captureReadAloudStart() {
      trace.push('capture');
      if (selection.current) {
        const value = selection.current;
        selection.current = null;
        return value;
      }
      consume();
      const value = manager.targetPosition;
      manager.targetPosition = null;
      return value;
    }
    _findReadAloudStartIndex(list: any[], point: { index: number }) {
      expect(indices.get(list) ?? list).toEqual(list);
      return list.findIndex(segment => segment.index === point.index);
    }
    _findFirstVisibleSegmentIndex() { return 4; }
    toggleReadAloudPopup(open: boolean) { if (!open) manager.deactivate(); }
  }
  const ir = new Reader();
  const original = Reader.prototype._requestReadAloudSegments;
  const reader = { _internalReader: ir, _iframeWindow: { Promise: ReaderPromise } };
  const error = vi.fn(), failed = vi.fn();
  const patch = createSegmentPreparation({
    error, failed, isDead: () => dead, buildBatchedSegments: build, lazy,
    readerPromise: (_reader: any, executor: any) => new ReaderPromise(executor),
    skipEpubTables: () => skipTables, skipPdfTables: () => skipTables, skipPdfFigures: () => skipTables,
    pdfChoices: () => ({ markers: notes, notes }),
  });
  patch.attach(reader);
  function restart(index = 5) {
    manager.deactivate();
    manager.active = true;
    manager.targetPosition = { index };
    return ir._requestReadAloudSegments();
  }
  return {
    reader, ir, manager, native, consume, patch, error, failed, lazy, trace, spans, starts, selection, geometry, sdt, build,
    start: () => ir._requestReadAloudSegments(), restart,
    inspect: () => patch.inspect(reader), skip: () => { skipTables = true; },
    notes: () => { notes = true; }, die: () => { dead = true; },
  };
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { release, promise };
}

describe('Reading startup on a long document', () => {
  it('coalesces on one reader promise, captures once after preparation and prioritizes the newest position', async () => {
    const f = setup();
    const { promise, release } = gate();
    const build = f.build.getMockImplementation()!;
    f.build.mockImplementationOnce(async input => { await promise; return build(input); });
    const waiting = f.start();
    expect(waiting).toBeInstanceOf(ReaderPromise);
    expect(f.start()).toBe(waiting);
    f.manager.targetPosition = { index: 509 };
    expect(f.consume).not.toHaveBeenCalled();
    release();
    await waiting;
    expect(f.native).not.toHaveBeenCalled();
    expect(f.ir._loadSDT).toHaveBeenCalledOnce();
    expect(f.trace).toEqual(['build', 'positions', 'capture', 'publish']);
    expect(f.starts).toEqual([509]);
    expect(f.geometry).toEqual([509]);
    expect(f.inspect()).toMatchObject({ path: 'batched', positions: 'lazy', pending: false, coalesced: 1, batches: expect.any(Number) });
    expect(JSON.stringify(f.inspect())).not.toContain('private');
  });

  it.each(['pdf', 'epub'])('indexes compacted %s lists and the source lookup list before a shifted start and Jump', async type => {
    const f = setup(type);
    f.skip();
    f.manager.targetPosition = { index: 2 };
    await f.start();
    const kept = f.manager.segments;
    expect(f.starts).toEqual([2]);
    expect(kept[2]).toMatchObject({ index: 3, anchor: 'paragraphStart' });
    expect(f.lazy.index).toHaveBeenCalledWith(kept, expect.anything());
    expect(f.ir._findReadAloudStartIndex(kept, { index: 12 })).toBe(11);
    expect(f.geometry[0]).toBe(3);
    await f.restart(17);
    expect(f.starts).toEqual([2, 16]);
    expect(f.manager.segments).toBe(kept);
    expect(f.build).toHaveBeenCalledOnce();
    expect(f.spans).toHaveBeenCalledTimes(600);
    expect(f.lazy.prepare).toHaveBeenCalledOnce();
    expect(f.inspect()).toMatchObject({ path: 'cache', reused: 1 });
    await f.restart(599);
    expect(f.manager.active).toBe(false);
    expect(f.starts).toEqual([2, 16]);
  });

  it('keeps a selection and visible fallback independent of a cached start', async () => {
    const f = setup();
    f.skip();
    f.selection.current = { index: 22 };
    await f.start();
    expect(f.consume).not.toHaveBeenCalled();
    f.manager.deactivate();
    f.manager.active = true;
    f.manager.targetPosition = null;
    await f.start();
    expect(f.starts).toEqual([21, 3]);
  });

  it('invalidates incompatible settings, language, granularity, source and mapper and clears old PDF evidence', async () => {
    const f = setup();
    await f.start();
    f.skip(); await f.restart();
    f.notes(); await f.restart();
    f.manager.segments[1].openReaderFootnotes = { notes: [0] };
    await f.restart();
    expect(f.manager.segments[1].openReaderFootnotes).toBeUndefined();
    f.manager.lang = 'fr'; await f.restart();
    f.manager.segmentGranularity = 'paragraph'; await f.restart();
    f.ir._sdt = { ...f.sdt }; await f.restart();
    f.ir._sdt.mapper = { ...f.sdt.mapper }; await f.restart();
    f.ir._sdt.structure.content = [...f.sdt.structure.content]; await f.restart();
    expect(f.build).toHaveBeenCalledTimes(8);
    expect(f.build).toHaveBeenLastCalledWith(expect.objectContaining({ granularity: 'paragraph', lang: 'fr' }));
    expect(f.error).not.toHaveBeenCalled();
  });

  it.each(['stop', 'detach', 'dead', 'dispose', 'reload'])('cancels before publication on %s', async how => {
    const f = setup();
    const entered = gate(), wait = gate();
    f.lazy.prepare.mockImplementationOnce(async () => { entered.release(); await wait.promise; return true; });
    const pending = f.start();
    await Promise.race([entered.promise, pending]);
    if (how === 'stop') f.manager.deactivate();
    if (how === 'detach') f.patch.detach(f.reader);
    if (how === 'dispose') f.patch.dispose();
    if (how === 'dead') f.die();
    if (how === 'reload') f.ir._sdt = { ...f.sdt };
    wait.release(); await pending;
    expect(f.starts).toEqual([]);
    expect(f.consume).not.toHaveBeenCalled();
    expect(f.ir._readAloudSegments).toBeUndefined();
    expect(f.native).not.toHaveBeenCalled();
    expect(f.error).not.toHaveBeenCalled();
    if (how !== 'reload') expect(f.failed).not.toHaveBeenCalled();
    if (how === 'dispose') expect(f.lazy.dispose).toHaveBeenCalledOnce();
    if (how === 'stop') {
      expect(f.inspect()?.cancelled).toBe(1);
      f.manager.active = true;
      await f.start();
      expect(f.starts).toEqual([4]);
    }
  });

  it('does not publish an old job after a Stop and immediate reopen', async () => {
    const f = setup();
    const wait = gate(), entered = gate();
    f.lazy.prepare.mockImplementationOnce(async () => { entered.release(); await wait.promise; return true; });
    const pending = f.start();
    await Promise.race([entered.promise, pending]);
    const next = f.restart(51);
    wait.release();
    await Promise.all([pending, next]);
    expect(f.starts).toEqual([51]);
    expect(f.consume).toHaveBeenCalledOnce();
  });

  it('retries a queued changed voice and granularity without consuming a second target', async () => {
    const f = setup();
    const wait = gate(), entered = gate();
    f.lazy.prepare.mockImplementationOnce(async () => { entered.release(); await wait.promise; return true; });
    const pending = f.start();
    await Promise.race([entered.promise, pending]);
    f.manager.segmentGranularity = 'paragraph';
    f.manager.selectedVoiceID = 'second';
    const next = f.start();
    wait.release();
    await Promise.all([pending, next]);
    expect(f.starts).toEqual([5]);
    expect(f.consume).toHaveBeenCalledOnce();
    expect(f.build).toHaveBeenLastCalledWith(expect.objectContaining({ granularity: 'paragraph' }));
  });

  it('lets a timer stop an enabled filter while the list is still private', async () => {
    const f = setup('pdf', 12_500);
    f.skip();
    let stopped = false;
    f.spans.mockImplementationOnce(() => {
      setTimeout(() => { stopped = true; f.manager.deactivate(); }, 0);
      return [];
    });
    await f.start();
    expect(stopped).toBe(true);
    expect(f.inspect()!.yields).toBeGreaterThan(0);
    expect(f.starts).toEqual([]);
    expect(f.spans.mock.calls.length).toBeLessThan(12_500);
    expect(f.ir._readAloudSegments).toBeUndefined();
  });

  it('uses bounded eager positions if lazy preparation is unsupported without repeating Segmentation', async () => {
    const f = setup();
    f.lazy.prepare.mockResolvedValueOnce(false);
    await f.start();
    expect(f.native).not.toHaveBeenCalled();
    expect(f.starts).toEqual([5]);
    expect(f.manager.segments[5].sourcePosition.index).toBe(5);
    expect(f.inspect()).toMatchObject({ positions: 'eager', fallback: 'lazy-positions-unsupported' });
  });

  it('delegates an unsupported collection once with an observable reason', async () => {
    const f = setup();
    f.build.mockResolvedValueOnce(null);
    await f.start();
    expect(f.native).toHaveBeenCalledOnce();
    expect(f.build).toHaveBeenCalledOnce();
    expect(f.inspect()).toMatchObject({ path: 'native', fallback: 'segmentation-unsupported' });
  });
});

describe('startup lifetime and capability guards', () => {
  it('releases a pending reader promise immediately at shutdown, even during Document analysis', async () => {
    const f = setup();
    const wait = gate();
    f.ir._loadSDT.mockImplementationOnce(async () => { await wait.promise; return f.sdt; });
    const pending = f.start();
    f.patch.dispose();
    const settled = await Promise.race([pending.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 0))]);
    wait.release();
    expect(settled).toBe(true);
    expect(f.manager.active).toBe(false);
    expect(f.manager.targetPosition).toBeNull();
    expect(f.inspect()).toMatchObject({ pending: false, cached: false, cancelled: 1 });
    expect(f.build).not.toHaveBeenCalled();
  });

  it('does not expose or cache a list after a filter error', async () => {
    const f = setup();
    f.skip();
    f.spans.mockImplementationOnce(() => { throw Error('Source unavailable'); });
    await f.start();
    expect(f.error).toHaveBeenCalledOnce();
    expect(f.starts).toEqual([]);
    expect(f.consume).not.toHaveBeenCalled();
    expect(f.inspect()).toMatchObject({ cached: false, fallback: 'preparation-failed' });
    expect(f.failed).toHaveBeenCalledOnce();
    expect(f.manager.active).toBe(false);
    await f.restart();
    expect(f.starts).toEqual([4]);
  });

  it.each(['batch', 'positions', 'index', 'getter', 'reported mapper error'])('closes a failed %s start and allows a fresh Play', async stage => {
    const f = setup();
    const failure = Error('Document unavailable');
    if (stage === 'batch') f.build.mockRejectedValueOnce(failure);
    if (stage === 'positions') f.lazy.prepare.mockRejectedValueOnce(failure);
    if (stage === 'index') { f.skip(); f.lazy.index.mockRejectedValueOnce(failure); }
    if (stage === 'getter' || stage === 'reported mapper error') f.lazy.prepare.mockImplementationOnce(async ({ collection, error }) => {
      Object.defineProperty(collection.segments[5], 'sourcePosition', { get() {
        if (stage === 'getter') throw failure;
        error(failure);
        return null;
      } });
      return true;
    });
    await f.start();
    expect(f.manager.active).toBe(false);
    expect(f.manager.targetPosition).toBeNull();
    expect(f.ir._readAloudSegments).toBeUndefined();
    expect(f.starts).toEqual([]);
    expect(f.failed).toHaveBeenCalledWith(f.reader);
    expect(f.error).toHaveBeenCalledWith(failure);
    expect(f.inspect()).toMatchObject({ pending: false, cached: false });
    await f.restart(23);
    expect(f.starts).toEqual([stage === 'index' ? 22 : 23]);
  });

  it.each(['voice', 'settings'])('closes an invalidated start on a %s change with no new Play', async change => {
    const f = setup();
    const wait = gate(), entered = gate();
    f.lazy.prepare.mockImplementationOnce(async () => { entered.release(); await wait.promise; return true; });
    const pending = f.start();
    await entered.promise;
    if (change === 'voice') f.manager.selectedVoiceID = 'changed';
    else f.skip();
    wait.release();
    await pending;
    expect(f.manager.active).toBe(false);
    expect(f.starts).toEqual([]);
    expect(f.consume).not.toHaveBeenCalled();
    expect(f.failed).toHaveBeenCalledOnce();
    expect(f.inspect()?.cancelled).toBe(1);
  });

  it('keeps a short book native and leaves language detection to the host', async () => {
    const small = setup('pdf', 10);
    Object.assign(small.sdt.structure.content[0], {
      type: 'table', content: [{ type: 'tablecell', content: [{ text: 'One cell' }] }],
    });
    await small.start();
    expect(small.native).toHaveBeenCalledOnce();
    expect(small.inspect()?.fallback).toEqual('small-document');
    const unresolved = setup();
    unresolved.manager.lang = '';
    await unresolved.start();
    expect(unresolved.native).toHaveBeenCalledOnce();
    expect(unresolved.inspect()?.fallback).toEqual('unresolved-language');
  });

  it('supports a dense book with only a few top-level blocks', async () => {
    const f = setup('epub', 64);
    for (const block of f.sdt.structure.content) block.content[0].text = 'Dense text. '.repeat(200);
    await f.start();
    expect(f.build).toHaveBeenCalledOnce();
    expect(f.native).not.toHaveBeenCalled();
  });

  it('checks each PDF source only once when both tables and figures are present', async () => {
    const f = setup();
    f.skip();
    Object.assign(f.sdt.structure, { catalog: { pages: [{ viewRect: [0, 0, 600, 800] }] } });
    Object.assign(f.sdt.structure.content[4], {
      type: 'image', flowClass: 'auxiliary', anchor: { pageRects: [[0, 20, 40, 220, 140]] },
    });
    await f.start();
    expect(f.starts).toEqual([3]);
    expect(f.inspect()).toMatchObject({ pdfTables: { skipped: 2 }, figures: { skipped: 1 } });
    expect(f.spans).toHaveBeenCalledTimes(600);
  });

  it('reuses the prepared list with a different Voice of the same granularity', async () => {
    const f = setup();
    await f.start();
    f.manager.selectedVoiceID = 'second';
    await f.restart(40);
    expect(f.starts).toEqual([5, 40]);
    expect(f.build).toHaveBeenCalledOnce();
    expect(f.inspect()?.reused).toBe(1);
    f.patch.dispose();
    expect(f.inspect()?.cached).toBe(false);
  });
});

describe('Segment preparation shutdown', () => {
  it.each([true, false])('forwards application quit %s and restores immediately for synchronous cleanup', appShutdown => {
    const f = setup();
    const patched = f.ir._requestReadAloudSegments;
    expect(f.patch.dispose(appShutdown)).toBeUndefined();
    expect(f.lazy.dispose).toHaveBeenCalledWith(appShutdown);
    expect(f.ir._requestReadAloudSegments).not.toBe(patched);
  });

  it('quiesces requests before waiting for the successor to receive a paused list', async () => {
    const f = setup();
    const wait = gate();
    f.lazy.dispose.mockReturnValue(wait.promise);
    f.patch.cancelPending();
    await f.start();
    expect(f.build).not.toHaveBeenCalled();
    const retiring = f.patch.dispose();
    expect(retiring).toBeInstanceOf(Promise);
    expect(f.lazy.dispose).toHaveBeenCalledWith(false);
    expect(f.patch.dispose()).toBe(retiring);
    await f.start();
    expect(f.native).not.toHaveBeenCalled();
    expect(f.starts).toEqual([]);
    wait.release();
    await retiring;
    expect(f.patch.patchCounts().total).toBe(0);
    expect(f.lazy.dispose).toHaveBeenCalledOnce();
  });

  it('restores every startup hook even when asynchronous position cleanup fails', async () => {
    const f = setup();
    f.lazy.dispose.mockImplementation(() => Promise.reject(Error('View unavailable')));
    const retired = f.patch.dispose(false);
    await expect(retired).rejects.toThrow('View unavailable');
    expect(f.patch.patchCounts().total).toBe(0);
  });

  it('releases a pending tab even if uninit already cleared its internal reader', async () => {
    const f = setup();
    const wait = gate();
    f.ir._loadSDT.mockImplementationOnce(async () => { await wait.promise; return f.sdt; });
    const pending = f.start();
    Object.assign(f.reader, { _internalReader: null });
    f.patch.detach(f.reader);
    const settled = await Promise.race([pending.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 0))]);
    wait.release();
    expect(settled).toBe(true);
    expect(f.starts).toEqual([]);
    expect(f.failed).not.toHaveBeenCalled();
  });

  it('drops an orphaned request without closing the replacement manager', async () => {
    const f = setup();
    const wait = gate();
    f.ir._loadSDT.mockImplementationOnce(async () => { await wait.promise; return f.sdt; });
    const pending = f.start();
    const replacement = { ...f.manager, deactivate: vi.fn() };
    Object.assign(f.ir, { _readAloudManager: replacement });
    f.patch.cancelPending();
    wait.release();
    await pending;
    expect(f.build).not.toHaveBeenCalled();
    expect(replacement.deactivate).not.toHaveBeenCalled();
    expect(f.failed).not.toHaveBeenCalled();
    expect(f.inspect()).toMatchObject({ cancelled: 1, pending: false });
  });
});
