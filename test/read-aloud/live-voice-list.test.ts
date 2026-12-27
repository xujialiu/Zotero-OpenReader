import { describe, expect, it, vi } from 'vitest';
import { createLiveVoiceList } from '../../src/read-aloud/live-voice-list';

function fixture(overrides: Partial<Parameters<typeof createLiveVoiceList>[0]> = {}) {
  const playing = { id: 'azure::ava', tier: 'azure', segmentGranularity: 'sentence' };
  let listed: any[] = [{ ...playing }, { id: 'local::bella', tier: 'local', impl: { tier: 'local' } }];
  const requests: Array<() => void> = [];
  /** What each run of Zotero's loadVoices was asked: its remote list or not (reader.js:82310). */
  const remote: boolean[] = [];
  const resolveVoice = vi.fn();
  // Zotero's ReadAloudManager: both methods live on the class, none on the
  // instance (reader.js:82310)
  class ReadAloudManager {
    active = true; _voice = playing; selectedVoiceID = playing.id; _allVoices: Array<{ id: string; [key: string]: any }> = [playing];
    _controller = { position: 7 }; _options = {}; _devMode = false;
    _resolveVoice = resolveVoice; _stateChanged = vi.fn();
    deactivate() { this.active = false; }
    async loadVoices(loadRemote: boolean) {
      remote.push(loadRemote);
      await new Promise<void>(resolve => requests.push(resolve));
      this._allVoices = listed;
      this._resolveVoice(); this._stateChanged();
    }
  }
  const manager = new ReadAloudManager();
  const reader = { _internalReader: { _readAloudManager: manager, _state: { readAloudState: { popupOpen: true } } } };
  const error = vi.fn(), ended = vi.fn();
  const lists = createLiveVoiceList({ readers: () => [reader], stage: () => ({}),
    voiceTiers: () => (id: string) => id.startsWith('local::') ? 'kokoro' : id.startsWith('azure::') ? 'azure' : null,
    protectedVoices: () => [manager._voice.id, manager.selectedVoiceID], ownsInterface: () => true, error, ended, ...overrides });
  lists.attach(reader);
  return { manager, reader, lists, playing, resolveVoice, requests, remote, error, ended, setListed: (voices: any[]) => { listed = voices; } };
}

describe('live player voice choices', () => {
  it('updates choices without replacing the current audio or resolving a new voice', async () => {
    const f = fixture(), audio = f.manager._controller, catalog = f.manager._allVoices;
    const refreshed = f.lists.refresh();
    expect(f.manager._allVoices).toEqual([f.playing]);
    f.requests.shift()!(); await refreshed;
    expect(f.manager._allVoices.map(v => v.id)).toEqual(['azure::ava', 'local::bella']);
    expect(f.manager._allVoices[0]).toBe(f.playing);
    expect(f.manager._controller).toBe(audio);
    expect(f.manager._allVoices).toBe(catalog);
    expect(f.resolveVoice).not.toHaveBeenCalled();
    expect(f.lists.inspect(f.reader)?.applied).toBe(1);
  });
  // Zotero asks for its remote list only with an account signed in
  // (reader.js:84271), and the plugin's voices all come through it (#130)
  it('asks for the plugin’s list signed out too, when Zotero leaves its remote voices out', async () => {
    const f = fixture();
    const opened = f.manager.loadVoices(false);
    f.requests.shift()!(); await opened;
    expect(f.remote).toEqual([true]);
    expect(f.lists.inspect(f.reader)).toMatchObject({ asked: false, remote: true });
    // The same for a refresh after a settings change, from the reader's own flag
    const refreshed = f.lists.refresh();
    f.requests.shift()!(); await refreshed;
    expect(f.remote).toEqual([true, true]);
  });
  it('keeps Zotero’s flag on a reader whose voices do not come through the plugin', async () => {
    const f = fixture({ ownsInterface: () => false });
    const opened = f.manager.loadVoices(false);
    f.requests.shift()!(); await opened;
    const signedIn = f.manager.loadVoices(true);
    f.requests.shift()!(); await signedIn;
    expect(f.remote).toEqual([false, true]);
    expect(f.lists.inspect(f.reader)).toMatchObject({ asked: true, remote: true });
  });
  it('reads the engine’s name once per refresh, not once per voice (#125)', async () => {
    let walks = 0;
    let lookups = 0;
    const f = fixture({
      voiceTiers: () => {
        walks += 1;
        return (id: string) => {
          lookups += 1;
          return id.startsWith('local::') ? 'kokoro' : null;
        };
      },
    });
    // The module keeps this array and appends the retained voice to it, so
    // the expected count is held here rather than read back off the list.
    const discovered = 30;
    f.setListed(Array.from({ length: discovered }, (_, i) => ({ id: `local::v${i}`, tier: 'local', impl: { tier: 'local' } })));
    const job = f.lists.refresh(); f.requests.shift()!(); await job;
    expect(walks).toBe(1);
    expect(lookups).toBe(discovered);
  });
  it('ignores stale results and results delivered after the player closes or the plugin stops', async () => {
    for (const end of ['invalidate', 'close', 'dispose']) {
      const f = fixture(), previous = f.manager._allVoices;
      const job = f.lists.refresh();
      if (end === 'invalidate') f.lists.invalidate();
      if (end === 'close') { f.manager.active = false; f.reader._internalReader._state.readAloudState.popupOpen = false; }
      if (end === 'dispose') f.lists.dispose();
      f.requests.shift()!(); await job;
      expect(f.manager._allVoices).toBe(previous);
      expect(f.resolveVoice).not.toHaveBeenCalled();
    }
  });
  it('keeps a paused voice when discovery omits it, without choosing a fallback', async () => {
    const f = fixture();
    f.setListed([]);
    const job = f.lists.refresh(); f.requests.shift()!(); await job;
    expect(f.manager._allVoices).toEqual([f.playing]);
    expect(f.resolveVoice).not.toHaveBeenCalled();
    expect(f.lists.inspect(f.reader)?.retained).toBe(1);
  });
  it('notifies deferred settings after a session ends and restores hooks on disposal', async () => {
    const f = fixture();
    f.manager.deactivate(); await Promise.resolve();
    expect(f.ended).toHaveBeenCalledOnce();
    f.lists.dispose();
    f.manager.deactivate(); await Promise.resolve();
    expect(f.ended).toHaveBeenCalledOnce();
  });
  it('restores the native methods when the reader returns wrappers for the installed hooks', async () => {
    const f = fixture();
    f.lists.dispose();
    const nativeLoad = f.manager.loadVoices;
    const nativeDeactivate = f.manager.deactivate;
    const originals = new WeakMap<object, object>();
    const manager = new Proxy(f.manager, {
      set(target, name, value, receiver) {
        if (name !== 'loadVoices' && name !== 'deactivate') return Reflect.set(target, name, value, receiver);
        const wrapper = function (this: unknown, ...args: unknown[]) {
          return Reflect.apply(value, this, args);
        };
        originals.set(wrapper, value);
        return Reflect.set(target, name, wrapper, receiver);
      },
    });
    f.reader._internalReader._readAloudManager = manager;
    const lists = createLiveVoiceList({ readers: () => [f.reader], stage: () => ({}),
      voiceTiers: () => () => null, protectedVoices: () => [], ownsInterface: () => true, error: f.error,
      waiveXrays: value => typeof value === 'function' ? (originals.get(value) ?? value) as typeof value : value });
    expect(lists.attach(f.reader)).toBe(true);
    expect(Object.hasOwn(manager, 'loadVoices')).toBe(true);
    expect(Object.hasOwn(manager, 'deactivate')).toBe(true);

    lists.dispose();

    expect(Object.hasOwn(manager, 'loadVoices')).toBe(false);
    expect(Object.hasOwn(manager, 'deactivate')).toBe(false);
    expect(manager.loadVoices).toBe(nativeLoad);
    expect(manager.deactivate).toBe(nativeDeactivate);
    const reopening = manager.loadVoices(false);
    f.requests.shift()!();
    await reopening;
    expect(f.remote).toEqual([false]);
    expect(f.resolveVoice).toHaveBeenCalledOnce();
  });
  // A tab open across updates can carry an earlier instance's hook (#131):
  // taken for Zotero's own, it never fills the stage, and every shutdown
  // put it back for the next version to take again
  it('builds the list with Zotero’s own loadVoices when an earlier instance’s hook is left on the manager', async () => {
    const f = fixture();
    const native = Object.getPrototypeOf(f.manager).loadVoices;
    const leftover = f.manager.loadVoices;
    expect(leftover).not.toBe(native);
    const error = vi.fn();
    const lists = createLiveVoiceList({ readers: () => [f.reader], stage: () => ({}),
      voiceTiers: () => () => null, protectedVoices: () => [], ownsInterface: () => true, error });
    expect(lists.attach(f.reader)).toBe(true);
    const job = lists.refresh(); f.requests.shift()!(); await job;
    expect(error).not.toHaveBeenCalled();
    expect(lists.inspect(f.reader)?.applied).toBe(1);
    // Its shutdown leaves Zotero's own, not the leftover
    lists.dispose();
    expect(Object.hasOwn(f.manager, 'loadVoices')).toBe(false);
    expect(f.manager.loadVoices).toBe(native);
  });
  it('keeps the signed-out revision when the signed-in list arrives last (#523)', async () => {
    const f = fixture({ ownsInterface: () => false });
    f.manager.active = false;
    const old = f.manager.loadVoices(true);
    f.lists.invalidate();
    const current = f.lists.refresh();
    expect(f.remote).toEqual([true, false]);
    f.setListed([{ id: 'local::bella', tier: 'kokoro' }]);
    f.requests[1]();
    await current;
    f.setListed([{ id: 'premium', tier: 'premium' }]);
    f.requests[0]();
    await old;
    expect(f.manager._allVoices.map(voice => voice.id)).toEqual(['local::bella']);
    expect(f.resolveVoice).toHaveBeenCalledOnce();
    f.lists.dispose();
  });

  it('invalidates a closed player so reopening cannot start a removed provider from its old list', () => {
    const f = fixture();
    f.manager.active = false;
    f.reader._internalReader._state.readAloudState.popupOpen = false;
    f.lists.invalidate();
    expect(f.manager._allVoices).toEqual([]);
    expect(f.manager._voice).toBeNull();
  });
});

it('can retry listing only in the requesting reader (#315)', async () => {
  const other = fixture();
  const open: any[] = [other.reader];
  const f = fixture({ readers: () => open });
  open.push(f.reader);
  const job = f.lists.refresh(f.reader);
  const count = f.requests.length + other.requests.length;
  other.requests.forEach(resolve => resolve());
  f.requests.forEach(resolve => resolve());
  await job;
  expect(count).toBe(1);
  expect(f.lists.inspect(other.reader)).toBeNull();
});
