import { describe, expect, it, vi } from 'vitest';
import { createEpubUpgrade } from '../../src/read-aloud/epub-upgrade';
import { createEpubDocuments } from '../../src/read-aloud/epub-document';
import { createReadingStart } from '../../src/read-aloud/reading-start';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { flush } from '../core/engine/harness';

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

function setup(ownPlay?: (list: unknown) => void, type = 'epub') {
  const row = (text: string) => ({ text, sourcePosition: { value: text } });
  const old = ['Top', 'Intro', 'List', 'End'].map(row);
  const fresh = ['Top', 'New', 'Intro', 'Term', 'Definition', 'End'].map(row);
  const corrected = { ok: true as const, bytes: Uint8Array.of(2).buffer, packVersion: 1, schemaMajorVersion: 1 };
  const refresh = vi.fn(async (): Promise<typeof corrected | null> => corrected);
  const failed = vi.fn(), error = vi.fn(), speech = vi.fn();
  const prep = createSegmentPreparation({ error });
  const ready = gate();
  let selected: any;
  const clearSelection = vi.fn(() => { selected = null; });

  class Manager {
    _active = true;
    _paused = true;
    _segments: any = old;
    _activeSegment: any = old[1];
    _forwardStopIndex: number | null = null;
    targetPosition: unknown;
    get active() { return this._active; }
    get paused() { return this._paused; }
    get activeSegment() { return this._activeSegment; }
    get segments() { return this._segments; }
    get lang() { return 'en'; }
    get segmentGranularity() { return 'sentence'; }
    consumeTargetPosition() {}
    clearSegments() { this._segments = null; }
    deactivate() { this._active = false; this.clearSegments(); }
    pause() { this._paused = true; }
    play() { this._paused = false; speech(this.activeSegment.text); }
    jumpTo(position: any) { this.repositionTo(this.segments.findIndex((s: any) => s.text === position.value)); }
    repositionTo(index: number) { this._activeSegment = this.segments[index]; this.play(); }
    setSegments(list: any, start: number, end: number | null) {
      this._segments = list;
      this._activeSegment = list[start];
      this._forwardStopIndex = end;
    }
  }
  const manager = new Manager();
  if (ownPlay) {
    const play = manager.play;
    Object.defineProperty(manager, 'play', {
      configurable: true, writable: true,
      value(this: Manager) { ownPlay(this.segments); return play.call(this); },
    });
  }
  const previousPlay = Object.getOwnPropertyDescriptor(manager, 'play');
  const previous = { mapper: {}, structure: { content: old } };
  class Reader {
    _type = type;
    _data = {};
    _sdt: any = previous;
    _sdtPromise: any = Promise.resolve(previous);
    _sdtReaderPromise = Promise.resolve({ getMetadata: async () => ({}) });
    _readAloudSegments = { segments: old };
    _readAloudManager = manager;
    _lastView = { getSelectionPosition: () => selected, clearSelection };
    startReadAloudAtPosition() { this._readAloudManager.play(); }
    getSDTReader() { return this._sdtReaderPromise ??= Promise.resolve((this as any)._getSDTPack()); }
    async _loadSDT() {
      if (this._sdt) return this._sdt;
      return this._sdtPromise ??= this.getSDTReader().then(() => this._sdt = { mapper: {}, structure: { content: fresh } });
    }
    async _requestReadAloudSegments() {
      await ready.promise;
      const list = (await this._loadSDT()).structure.content;
      this._readAloudSegments = { segments: list };
      this._readAloudManager.setSegments(list, 0, null);
    }
    toggleReadAloudPopup(open: boolean) { if (!open) this._readAloudManager.deactivate(); }
    _findReadAloudStartIndex(list: any[], selector: any) {
      const i = list.findIndex(s => s.text === selector.value);
      return i < 0 ? null : i;
    }
  }

  const ir = new Reader();
  const tab = { _internalReader: ir, _iframeWindow: { Promise }, itemID: 1 };
  const mark = vi.fn(prep.markEpubTarget);
  const upgrade = createEpubUpgrade({
    refresh, error, failed, mark, attach: prep.attach, detach: prep.detach,
    exportFunction: fn => fn, waive: v => v, isDead: () => false, clone: value => structuredClone(value),
  });
  upgrade.attach(tab);
  prep.attach(tab);
  function stop() { prep.dispose(); upgrade.dispose(); }
  return { ir, manager, tab, old, fresh, previous, previousPlay, refresh, speech, ready, error, failed, mark, upgrade, stop,
    select: (index: number) => { selected = fresh[index].sourcePosition; }, clearSelection };
}

describe('EPUB in-place update (#695)', () => {
  it.each(['Jump', 'index', 'selection'])('drops the old exclusive end for a newer %s beyond it', async kind => {
    const t = setup();
    t.manager._forwardStopIndex = 3;
    t.manager.play();
    await flush();
    if (kind === 'Jump') t.manager.jumpTo(t.fresh[5].sourcePosition);
    if (kind === 'index') t.manager.repositionTo(3);
    if (kind === 'selection') t.select(5);
    t.ready.release();
    await flush();
    expect(t.speech.mock.calls).toEqual([['End']]);
    expect(t.manager._forwardStopIndex).toBeNull();
    expect(t.failed).not.toHaveBeenCalled();
    t.stop();
  });

  it.each(['selection', 'Jump', 'index'])('gives a later %s priority over the previous sentence', async kind => {
    const t = setup();
    t.manager.play();
    await flush();
    expect(t.speech).not.toHaveBeenCalled();
    if (kind === 'selection') t.select(4);
    if (kind === 'Jump') t.manager.jumpTo(t.fresh[4].sourcePosition);
    if (kind === 'index') t.manager.repositionTo(3);
    t.ready.release();
    await flush();
    expect(t.speech.mock.calls).toEqual([[kind === 'index' ? 'End' : 'Definition']]);
    if (kind === 'selection') expect(t.clearSelection).toHaveBeenCalledOnce();
    expect(t.manager.segments).toBe(t.fresh);
    expect(t.error).not.toHaveBeenCalled();
    t.stop();
  });

  it.each(['Stop', 'pause', 'close', 'shutdown', 'reload'])('cannot publish after %s during Segmentation', async kind => {
    const t = setup();
    t.manager.play();
    await flush();
    if (kind === 'Stop') t.manager.deactivate();
    if (kind === 'pause') t.manager.pause();
    if (kind === 'close') t.upgrade.detach(t.tab);
    if (kind === 'shutdown') t.stop();
    if (kind === 'reload') t.ir._data = {};
    t.ready.release();
    await flush();
    expect(t.speech).not.toHaveBeenCalled();
    expect(t.ir._sdt).toBe(t.previous);
    expect(t.failed).not.toHaveBeenCalled();
    t.stop();
  });

  it('does not let an old load overwrite new analysis or restart playback twice', async () => {
    const t = setup(), old = gate();
    t.ir._sdtPromise = old.promise.then(() => t.ir._sdt = t.previous);
    t.manager._forwardStopIndex = 3;
    t.manager.play();
    t.manager.play();
    t.ready.release();
    await flush();
    expect(t.speech).not.toHaveBeenCalled();
    old.release();
    await flush();
    expect(t.refresh).toHaveBeenCalledOnce();
    expect(t.speech.mock.calls).toEqual([['Intro']]);
    expect(t.manager._forwardStopIndex).toBe(5);
    expect(t.mark.mock.calls.map(([, selector, text]) => [selector, text])).toEqual([
      [t.old[1].sourcePosition, 'Intro'], [t.old[3].sourcePosition, 'End'],
    ]);
    t.stop();
  });

  it.each(['start', 'end', 'worker'])('keeps the session paused when the %s is unsafe', async kind => {
    const t = setup();
    if (kind === 'start') t.manager._activeSegment = t.old[2];
    if (kind === 'end') t.manager._forwardStopIndex = 2;
    if (kind === 'worker') t.refresh.mockRejectedValueOnce(Error('busy'));
    t.manager.play();
    t.ready.release();
    await flush();
    expect(t.speech).not.toHaveBeenCalled();
    expect(t.ir._sdt).toBe(t.previous);
    expect(t.manager.segments).toBe(t.old);
    expect(t.failed).toHaveBeenCalledOnce();
    expect(t.manager.paused).toBe(true);
    t.stop();
  });

  it('ignores an old unconsumed target on the adopted session', async () => {
    const t = setup();
    t.manager.targetPosition = t.old[0].sourcePosition;
    t.manager.play();
    t.ready.release();
    await flush();
    expect(t.speech.mock.calls).toEqual([['Intro']]);
    t.stop();
  });

  it('rolls back a rejected list without unpausing the old one', async () => {
    const t = setup();
    vi.spyOn(t.manager, 'setSegments').mockImplementationOnce(() => { throw Error('busy'); });
    t.manager.play();
    t.ready.release();
    await flush();
    expect(t.manager.segments).toBe(t.old);
    expect(t.ir._sdt).toBe(t.previous);
    expect(t.failed).toHaveBeenCalledOnce();
    expect(t.speech).not.toHaveBeenCalled();
    t.stop();
  });

  it('releases both idle loads on shutdown even when the refresh is still pending', async () => {
    const t = setup(), held = gate();
    t.manager.clearSegments();
    t.refresh.mockImplementationOnce(async () => { await held.promise; return null; });
    const loads = [t.ir._loadSDT(), t.ir._loadSDT()];
    await flush();
    t.stop();
    expect(await Promise.all(loads)).toEqual([null, null]);
    expect(t.refresh).toHaveBeenCalledOnce();
    held.release();
    await flush();
    expect(t.failed).not.toHaveBeenCalled();
    expect(t.ir._sdt).toBe(t.previous);
  });

  it('leaves an idle reader able to start again after a failed refresh', async () => {
    const t = setup();
    t.manager.clearSegments();
    t.refresh.mockRejectedValueOnce(Error('busy'));
    expect(await t.ir._loadSDT()).toBeNull();
    expect(t.manager.active).toBe(false);
    expect(t.failed).toHaveBeenCalledOnce();
    expect((await t.ir._loadSDT()).structure.content).toBe(t.fresh);
    t.stop();
  });

  it.each(['unchanged', 'replaced'])('calls an extension Play once on the new list and respects its %s method at shutdown', async mode => {
    const extension = vi.fn();
    const t = setup(extension);
    const later = vi.fn();
    t.manager.play();
    await flush();
    expect(extension).not.toHaveBeenCalled();
    t.ready.release();
    await flush();
    expect(extension).toHaveBeenCalledOnce();
    expect(extension.mock.calls[0][0]).toBe(t.fresh);
    if (mode === 'replaced') t.manager.play = later;
    t.stop();
    if (mode === 'replaced') expect(t.manager.play).toBe(later);
    else expect(Object.getOwnPropertyDescriptor(t.manager, 'play')).toEqual(t.previousPlay);
  });

  it.each(['close', 'shutdown', 'later extension'])('unwinds nested Play hooks on %s while a refresh is pending', async mode => {
    const extension = vi.fn(), later = vi.fn();
    const t = setup(extension);
    const start = createReadingStart({
      ownsCatalog: () => true, readers: () => [t.tab], choice: () => null, catalog: () => null,
      report() {}, error: t.error,
    });
    expect(start.attach(t.tab)).toBe(true);
    t.manager.play();
    await flush();
    expect(t.refresh).toHaveBeenCalledOnce();
    if (mode === 'later extension') t.manager.play = later;
    // Both paths cancel first. Only shutdown restores the inner hook
    // after Reading start has finished removing the outer one.
    if (mode === 'shutdown') t.upgrade.cancelPending();
    else t.upgrade.detach(t.tab);
    start.dispose();
    if (mode === 'shutdown') t.stop();
    t.ready.release();
    await flush();
    expect(t.manager.play).toBe(mode === 'later extension' ? later : t.previousPlay?.value);
    expect(extension).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
    expect(t.manager.paused).toBe(true);
    expect(t.ir._sdt).toBe(t.previous);
    expect(t.error).not.toHaveBeenCalled();
    t.stop();
  });

  it('leaves a later prototype replacement installed', () => {
    const t = setup();
    const later = vi.fn();
    Object.getPrototypeOf(t.manager).play = later;
    t.stop();
    expect(t.manager.play).toBe(later);
  });

  it.each(['pdf', 'snapshot'])('leaves an existing %s Play method untouched', type => {
    const extension = vi.fn();
    const t = setup(extension, type);
    expect(t.manager.play).toBe(t.previousPlay?.value);
    t.manager.play();
    expect(extension).toHaveBeenCalledExactlyOnceWith(t.old);
    expect(t.refresh).not.toHaveBeenCalled();
    t.stop();
  });

  it('replays an unchanged tab’s original command and leaves its list alone', async () => {
    const t = setup();
    t.refresh.mockResolvedValue(null);
    t.manager.repositionTo(3);
    await flush();
    expect(t.speech.mock.calls).toEqual([['End']]);
    expect(t.manager.segments).toBe(t.old);
    expect(t.ir._sdt).toBe(t.previous);
    t.stop();
  });

  it('does not let an already corrected tab suppress repair of a sibling', async () => {
    const pack = (count: number) => ({ ok: true as const, bytes: Uint8Array.of(count).buffer, packVersion: 1, schemaMajorVersion: 1 });
    const meta = (characterCount: number) => ({ processor: { type: 'epub', version: 2 }, source: { hash: 'a' }, characterCount });
    const extract = vi.fn(async () => pack(20));
    const worker = {
      onmessage: null as ((event: MessageEvent) => void) | null, onerror: null, terminate() {},
      postMessage() { worker.onmessage?.({ data: { bytes: Uint8Array.of(2) } } as MessageEvent); },
    };
    const docs = createEpubDocuments({
      metadata: async p => meta(new Uint8Array(p.bytes)[0]), extract, error: vi.fn(),
      read: async () => ({ bytes: new Uint8Array(), hash: 'a' }),
      createWorker: () => worker,
    });
    expect(await docs.refresh(1, meta(20))).toBeNull();
    expect(await docs.prepare(1, pack(10))).toEqual(pack(20));
    expect(extract).toHaveBeenCalledOnce();
    docs.dispose();
  });
});
