import { createPlayerVoiceList } from '../../src/read-aloud/player-voice-list';
import { describe, expect, it } from 'vitest';
import { createVoicePick } from '../../src/read-aloud/engine/voice-pick';
import { createEngine } from '../../src/read-aloud/engine';
import { createLiveVoiceList } from '../../src/read-aloud/live-voice-list';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';
import { collectCatalog, type CatalogEntry } from '../../src/read-aloud/catalog';
import { SynthesisError } from '../../src/core/providers/errors';
import { createDocumentVoices, readDefaultVoice, writeDefaultVoice } from '../../src/core/document-voices';
import { createProvider } from '../../src/core/providers/factory';
import { compatibleVoicePrefix } from '../../src/core/providers/compatible-voice';
import { DEFAULTS, PREF_PREFIX } from '../../src/core/settings';
import { createReadAloudShortcuts } from '../../src/ui/read-aloud-shortcuts';
import { READ_ALOUD_VOICES_PREF } from '../../src/core/read-aloud-speed';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';
import { catalogStatus, createReadingStart, type StartProblem } from '../../src/read-aloud/reading-start';
import type { VoiceChoice } from '../../src/read-aloud/read-aloud-memory';
import type { VoiceCatalogSnapshot } from '../../src/read-aloud/voice-catalog';
import { VirtualClock } from '../core/engine/harness';
import { fakeAudio, FakeAudioContext, loadZoteroReadAloud, readerWindow } from './engine/zotero';

const system: CatalogEntry = { provider: 'system', voices: [{ id: 'sam', label: 'Sam', locale: 'en-US' }] };
const azure: CatalogEntry = { provider: 'azure', voices: [{ id: 'ava', label: 'Ava', locale: 'en-US' }] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function world(timeoutMs?: number) {
  const clock = new VirtualClock();
  const bindings = new Map<unknown, { choice(): VoiceChoice | null; catalog(): VoiceCatalogSnapshot | null; report(p: StartProblem): void }>();
  const start = createReadingStart({
    clock, timeoutMs, ownsCatalog: reader => bindings.has(reader), readers: () => [...bindings.keys()],
    choice: reader => bindings.get(reader)?.choice() ?? null, catalog: reader => bindings.get(reader)?.catalog() ?? null,
    report: (reader, problem) => bindings.get(reader)?.report(problem),
    error: error => { throw error; },
  });
  return { clock, bindings, start };
}

function fixture(options: { primary?: CatalogEntry; slowAzure?: boolean; favorites?: string[]; keepNativeVoice?: boolean; saved?: string; savedLang?: string; expireAfter?: number } = {}, setup = world(options.expireAfter)) {
  const primary = options.primary ?? system;
  const { clock, bindings, start } = setup;
  const win = readerWindow(clock);
  const { ReadAloudManager } = loadZoteroReadAloud();
  const pendingZotero = deferred<unknown>();
  const pendingAzure = deferred<CatalogEntry>();
  let azureReply = pendingAzure.promise;
  const requests: string[] = [];
  const requestedLocales: string[] = [];
  const positions: number[] = [];
  const problems: StartProblem[] = [];
  const errors: unknown[] = [];
  let selection: number | null = null;
  const nativeVoice = 'zotero-b';
  const values = new Map<string, unknown>([[READ_ALOUD_VOICES_PREF, JSON.stringify({ en: { voice: nativeVoice, speed: 1.2, tierVoices: { standard: nativeVoice } } })]]);
  const prefs = { get: (key: string) => values.get(key), set: (key: string, value: unknown) => { values.set(key, value); } };
  if (options.favorites) {
    prefs.set(PREF_PREFIX + 'readAloud.favoritesOnly', true);
    prefs.set(PREF_PREFIX + 'readAloud.favoriteVoices', JSON.stringify(options.favorites));
  }
  const nativePrefs = () => JSON.parse(String(prefs.get(READ_ALOUD_VOICES_PREF)));
  const nativeList = { voices: { standard: [{ voices: { 'zotero-a': { label: 'Zotero A' }, [nativeVoice]: { label: 'Zotero B' } },
    locales: { en: ['zotero-a', nativeVoice] }, segmentGranularity: 'sentence' }] } };
  const remote = createRemoteInterface({
    listCatalog(onListed) {
      return collectCatalog(options.slowAzure ? [primary.provider, 'azure'] : [primary.provider], id => ({
        id, capabilities: { wordTimestamps: false },
        async listVoices() {
          const entry = id === primary.provider ? primary : await azureReply;
          if (entry.failure) throw new SynthesisError(entry.failure.reason === 'key' ? 'auth' : 'network', entry.failure.detail);
          return entry.voices;
        },
        async synthesize() { throw new Error('This fixture supplies audio at the reader boundary'); },
      }), undefined, { onListed });
    },
    catalogProviders: () => options.slowAzure ? [primary.provider, 'azure'] : [primary.provider],
    getFavoriteVoices: () => options.favorites ?? null,
    getProvider: () => { throw new Error('This fixture supplies audio at the reader boundary'); },
    cacheVersion: () => 'fixture',
    native: () => ({
      getVoices: () => pendingZotero.promise,
      getAudio: async () => null,
      getCreditsRemaining: async () => ({}),
      resetCredits: async () => ({}),
    }),
  });
  const manager = new ReadAloudManager({
    remoteInterface: remote,
    onStateChange: () => {
      if (options.keepNativeVoice && internal._state.readAloudState.popupOpen && manager.selectedVoiceID && !manager.active) manager.activate();
    }, onSetVoice: ({ lang, region, voice, speed, tier }: Record<string, string>) => {
      const existing = nativePrefs();
      prefs.set(READ_ALOUD_VOICES_PREF, JSON.stringify({ ...existing, [lang]: { region, voice, speed,
        tierVoices: { ...existing[lang]?.tierVoices, [tier]: voice } } }));
    },
    onRequestSegments: () => {
      const position = internal._captureReadAloudStart() ?? 0;
      positions.push(position);
      manager.setSegments(['One.', 'Two.', 'Three.'].map(text => ({ text, anchor: 'paragraphStart' })), position, null);
    },
  });
  const internal = { _readAloudManager: manager, _state: { readAloudState: { popupOpen: true } },
    _syncPersistedVoicesToManager() { manager.applyPersistedVoices(nativePrefs()[manager.lang] ?? {}); },
    _captureReadAloudStart: () => selection ?? manager.consumeTargetPosition(),
    startReadAloudAtPosition(position: number | null = null) {
      manager.setTargetPosition(position ?? selection);
      this._state.readAloudState.popupOpen = true;
      void manager.loadVoices(true);
      this._syncPersistedVoicesToManager();
    },
    toggleReadAloudPopup(open?: boolean) {
      const next = open ?? !this._state.readAloudState.popupOpen;
      if (!next) manager.deactivate();
      this._state.readAloudState.popupOpen = next;
    },
  };
  const reader = { _iframeWindow: win, _internalReader: internal };
  manager.setLanguage('en');
  const deps = {
    exportFunction: <T>(fn: T) => fn,
    waiveXrays: <T>(value: T) => value,
    cloneInto: <T>(value: T) => structuredClone(value),
    isDead: () => false,
    error: (error: unknown) => errors.push(error),
  };
  const engine = createEngine({
    ...deps, clock, toLocal: value => new Float32Array(value),
    audioSource: () => ({ getAudio: async (_, voice: { id: string; locale: string }) => {
      requests.push(voice.id);
      requestedLocales.push(voice.locale);
      return { audio: fakeAudio(2) };
    } }),
    isPluginVoice: id => id.includes('::'),
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    volume: () => 100, notice: () => {},
  });
  engine.attach(reader);
  const memoryDeps = {
    prefs, ownsCatalog: () => true, documentKey: () => 'user/FIXTURE1',
    mayActivate: start.mayActivate,
    sameVoice: () => false, globalSpeed: () => false,
    registerObserver: () => null, unregisterObserver: () => {}, readers: () => [reader],
    error: deps.error,
  };
  const memory = options.keepNativeVoice ? createReadAloudMemorySync(memoryDeps) : null;
  if (memory) {
    writeDefaultVoice(prefs, { id: options.saved ?? 'system::sam', lang: options.savedLang ?? 'en' });
    memory.attach(reader);
    internal._syncPersistedVoicesToManager();
  }
  const discovery = {
    ...deps, readers: () => [reader], stage: () => ({}),
    voiceTiers: () => (id: string) => id.split('::')[0],
    protectedVoices: () => manager.selectedVoiceID ? [manager.selectedVoiceID] : [],
    ownsInterface: () => true,
    source: () => remote,
    engine: () => engine,
    savedVoice: (r: unknown) => memory?.choice(r)?.id ?? null,
    catalogChanged: start.catalogChanged,
  };
  const lists = createLiveVoiceList(discovery);
  lists.attach(reader);
  if (memory) bindings.set(reader, { choice: () => memory.choice(reader), catalog: () => lists.catalog(reader),
    report: problem => problems.push(problem) });
  start.attach(reader);
  const picker = createVoicePick({ engine, notice() {}, error: deps.error });
  const player = createPlayerController({
    choose: picker.choose, draft: picker.draft, needsVoice: picker.needsVoice,
    beforeVoiceChoice: reader => { start.cancel(reader); start.clearError(reader); },
    prefs, labels: () => ({ system: 'System', azure: 'Azure' }),
    clone: (_, value) => value,
    start: () => options.keepNativeVoice ? internal.startReadAloudAtPosition() : manager.activate(),
    close: () => internal.toggleReadAloudPopup(false),
    catalogStatus: (r, favorites) => catalogStatus(lists.catalog(r), memory?.choice(r) ?? null, favorites, start.error(r),
      problem => problem.kind === 'unreachable' && problem.source === 'azure' ? 'Cannot reach Azure' : problem.kind),
    retryCatalog: lists.refresh,
    restoredPair: r => lists.catalog(r)?.restoredPair,
    documentLanguage: memory?.documentLanguage,
    togglePaused: () => manager.togglePaused(), rememberSpeed: speed => memory?.learnSpeed(speed), follow: () => {},
    navigate: () => {}, followMode: () => 'M', manual: () => {}, anyReading: () => manager.active,
    message: key => key,
  });
  const opening = manager.loadVoices(true);
  return {
    reader, manager, memory, lists, prefs, nativePrefs, engine, player: () => player.snapshot(reader), clock, requests, errors, positions, problems,
    picker, requestedLocales, record: () => createDocumentVoices(prefs).get('user/FIXTURE1'),
    pendingVoice: () => start.pendingVoice(reader),
    selectPosition(p: number) { selection = p; },
    command: (action: 'open' | 'provider' | 'locale' | 'voice' | 'favorite' | 'retry' | 'speed', value?: string | number) => player.command(reader, action, value),
    refreshAzure(reply: CatalogEntry | Promise<CatalogEntry>) {
      azureReply = Promise.resolve(reply);
      lists.invalidate();
      return lists.refresh(reader);
    },
    async stop() { await player.command(reader, 'close'); },
    async play(voice?: string) {
      if (voice) await player.command(reader, 'voice', voice);
      await player.command(reader, 'play');
      await clock.advance(1);
    },
    async close() {
      pendingZotero.resolve(nativeList);
      pendingAzure.resolve(azure);
      await opening;
      await clock.advance(0);
      picker.dispose();
      lists.prepareHandBack();
      lists.dispose();
      start.detach(reader);
      bindings.delete(reader);
      memory?.dispose();
      engine.dispose();
    },
    async zoteroChoice() {
      await this.close();
      manager.deactivate();
      manager._options.remoteInterface = { getVoices: async () => nativeList };
      await manager.loadVoices(true);
      internal._syncPersistedVoicesToManager();
      return manager.selectedVoiceID;
    },
    pendingAzure, pendingZotero,
    zoteroReplies(credits: number) {
      pendingZotero.resolve({ standardCreditsRemaining: credits, voices: { standard: [{
        ...nativeList.voices.standard[0], creditsPerMinute: 2, cacheVersion: 'fixture-zotero',
      }] } });
    },
  };
}

it.each([true, false])('requires a fresh Compatible pick when a literal name resembles a pair (favorites %s, #468)', async only => {
  const settings = structuredClone(DEFAULTS);
  Object.assign(settings.compatible, { model: 'main-tts', baseURL: 'https://fixture.invalid', voices: 'amy,@model/other-tts/amy' });
  const fetch = async () => Response.json({ data: [{ id: 'other-tts' }] });
  const list = () => createProvider('compatible', settings, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' }).listVoices();
  const primary: CatalogEntry = { provider: 'compatible', voices: await list() };
  const saved = 'compatible::' + primary.voices[1].id;
  const f = fixture({ primary, keepNativeVoice: true, saved, favorites: only ? [saved] : undefined });
  try {
    f.pendingZotero.resolve({ voices: {} });
    await f.clock.advance(1);
    await f.play();
    expect(f.requests[0]).toBe(saved);
    await f.stop();
    f.requests.length = 0;
    settings.compatible.model = '';
    primary.voices = await list();
    f.lists.invalidate();
    await f.play();
    expect(f.requests).toEqual([]);
    expect(f.memory?.choice(f.reader)?.id).toBe(saved);
    await f.stop();
    settings.compatible.model = 'main-tts';
    primary.voices = await list();
    f.lists.invalidate();
    await f.play();
    expect(f.requests[0]).toBe(saved);
  } finally { await f.close(); }
});

for (const only of [true, false]) {
  it.each([
    ['main-tts', '@model//v/@model/other-tts/amy'],
    ['main-tts', '@model//v/@model//v/@model/other-tts/amy'],
    ['', '@model//p/other-tts/amy'],
    ['', '@model/other-tts/amy'],
  ])('does not turn a legacy speaker %s / %s into a new pick (favorites ' + only + ', #468)', async (model, name) => {
    const baseURL = 'https://fixture.invalid';
    const names = ['amy', '@model/other-tts/amy', '@model//p/other-tts/amy',
      '@model//v/@model/other-tts/amy', '@model//v/@model//v/@model/other-tts/amy'];
    const settings = structuredClone(DEFAULTS);
    Object.assign(settings.compatible, { model, baseURL, voices: names.join(',') });
    const fetch = async () => Response.json({ data: [{ id: 'other-tts' }] });
    const voices = await createProvider('compatible', settings, { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' }).listVoices();
    // Construct the stored IDs exactly as an older client did, outside the new codec.
    const saved = 'compatible::' + compatibleVoicePrefix(baseURL) + name;
    const f = fixture({ primary: { provider: 'compatible', voices }, keepNativeVoice: true,
      saved, savedLang: 'mul', favorites: only ? [saved] : undefined });
    try {
      f.pendingZotero.resolve({ voices: {} });
      await f.clock.advance(1);
      const original = f.record();
      await f.play();
      expect(f.requests).toEqual([]);
      expect(f.player()).toMatchObject({ active: false, voice: '' });
      expect(f.record()).toEqual(original);
      expect(f.memory?.choice(f.reader)?.id).toBe(saved);
      await f.command('provider', 'compatible');
      await f.command('locale', 'mul');
      const choice = 'compatible::' + voices[0].id;
      expect(f.player().voices.some(v => v.value === choice)).toBe(true);
      await f.command('voice', choice);
      expect(f.requests).toEqual([]);
      await f.play();
      expect([...new Set(f.requests)]).toEqual([choice]);
      await f.stop();
      f.requests.length = 0;
      await f.play();
      expect([...new Set(f.requests)]).toEqual([choice]);
    } finally { await f.close(); }
  });
}

it.each([2025, 2026])('reopens the chosen Compatible speaker with %i characters in All models (#467)', async length => {
  const provider = createProvider('compatible', { ...DEFAULTS, compatible: { ...DEFAULTS.compatible,
    baseURL: 'https://fixture.invalid', voices: 'x'.repeat(length) } }, {
    fetch: async () => Response.json({ data: [{ id: 'tts' }] }), getWebSocket: () => WebSocket, newRequestId: () => '',
  });
  const primary: CatalogEntry = { provider: 'compatible', voices: await provider.listVoices() };
  const f = fixture({ primary, keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' });
  try {
    f.pendingAzure.resolve(azure);
    f.pendingZotero.resolve({ voices: {} });
    await f.clock.advance(1);
    await f.play();
    await f.command('provider', 'compatible');
    await f.command('locale', 'mul');
    const picked = f.player().voices[0].value;
    await f.command('voice', picked);
    expect(f.player().voice).toBe(picked);
    const record = f.record();
    await f.stop();
    f.requests.length = 0;
    await f.play();
    expect(f.requests[0] === picked).toBe(true);
    expect(record).toMatchObject({ manual: true, voice: { id: picked } });
    expect(f.record()).toEqual(record);
  } finally { await f.close(); }
});

describe('using voices while other Providers are still loading (#261)', () => {
  it('starts a ready System voice from the Player before the Zotero list arrives', async () => {
    FakeAudioContext.made = [];
    const f = fixture();
    try {
      await f.clock.advance(0);
      expect(f.player().voices.map(v => v.value)).toContain('system::sam');
      await f.play('system::sam');
      expect(f.requests[0]).toBe('system::sam');
      expect(FakeAudioContext.made.flatMap(c => c.sources)).toHaveLength(1);
      f.pendingZotero.resolve({ voices: {} });
      await f.clock.advance(1);
      expect(f.player().voice).toBe('system::sam');
      expect(FakeAudioContext.made.flatMap(c => c.sources)).toHaveLength(1);
      expect(f.errors).toEqual([]);
    } finally { await f.close(); }
  });

  it('leaves the native Read Aloud voice alone when the Player restores and picks its own voice', async () => {
    const f = fixture({ keepNativeVoice: true });
    try {
      await f.clock.advance(0);
      await f.play('system::sam');
      expect(await f.zoteroChoice()).toBe('zotero-b');
    } finally { await f.close(); }
  });

  it('does not start a saved voice merely because a catalog update offered it', async () => {
    const f = fixture({ keepNativeVoice: true });
    try {
      await f.clock.advance(0);
      expect(f.player().voices.map(v => v.value)).toContain('system::sam');
      expect(f.requests).toEqual([]);
    } finally { await f.close(); }
  });

  it.each([true, false])('only starts the later native target during a Position pull, slow Voice %s (#485)', async slowAzure => {
    const setup = world();
    const f = fixture({ keepNativeVoice: true, slowAzure, saved: slowAzure ? 'azure::ava' : 'system::sam' }, setup);
    try {
      await f.clock.advance(0);
      setup.start.prepare(f.reader);
      const token = setup.start.token(f.reader);
      const ir = f.reader._internalReader;
      ir.startReadAloudAtPosition(1);
      await f.clock.advance(1);
      if (setup.start.current(f.reader, token)) setup.start.continueAt(f.reader, () => ir.startReadAloudAtPosition(2));
      f.pendingAzure.resolve(azure);
      await f.clock.advance(1);
      expect(f.positions).toEqual([1]);
      expect(setup.start.current(f.reader, token)).toBe(false);
      expect(f.errors).toEqual([]);
    } finally { await f.close(); }
  });

  it('honors one Play at the position chosen before waiting for the exact saved voice', async () => {
    const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' });
    try {
      await f.clock.advance(0);
      f.selectPosition(1);
      await f.play();
      expect(f.requests).toEqual([]);
      expect(f.pendingVoice()).toBe('azure::ava');
      f.selectPosition(2);
      f.pendingAzure.resolve(azure);
      await f.clock.advance(1);
      expect(f.pendingVoice()).toBeNull();
      expect(f.positions).toEqual([1]);
      expect(f.requests[0]).toBe('azure::ava');
      expect(f.requests).not.toContain('system::sam');
      expect(f.problems).toEqual([]);
    } finally { await f.close(); }
  });

  it.each([0, 4])('honors Zotero credits when admitting a saved Zotero voice: %s', async credits => {
    const f = fixture({ keepNativeVoice: true, saved: 'zotero-b' });
    try {
      await f.play();
      expect(f.requests).toEqual([]);
      f.zoteroReplies(credits);
      await f.clock.advance(1);
      expect(f.player().voices.find(voice => voice.value === 'zotero-b')?.low).toBe(true);
      expect(f.requests[0]).toBe(credits ? 'zotero-b' : undefined);
    } finally { await f.close(); }
  });

  it('abandons an idle Provider pick on close and starts the saved voice on explicit reopen', async () => {
    const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' });
    try {
      await f.clock.advance(0);
      await f.command('open');
      expect(f.pendingVoice()).toBe('azure::ava');
      await f.command('provider', 'system');
      expect(f.player()).toMatchObject({ active: false, chooseVoice: true });
      await f.stop();
      f.pendingAzure.resolve(azure);
      await f.clock.advance(1);
      expect(f.requests).toEqual([]);
      await f.command('open');
      await f.clock.advance(1);
      expect(f.player().chooseVoice).toBe(false);
      expect(f.requests[0]).toBe('azure::ava');
      expect(f.errors).toEqual([]);
    } finally { await f.close(); }
  });

  it.each(['timeout', 'stop'] as const)('does not start a late voice after %s', async how => {
    const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava', expireAfter: 20 });
    try {
      await f.play();
      if (how === 'stop') await f.stop();
      else await f.clock.advance(20);
      f.pendingAzure.resolve(azure);
      await f.clock.advance(1);
      expect(f.requests).toEqual([]);
      expect(f.problems).toEqual(how === 'timeout' ? [{ kind: 'timeout', source: 'azure' }] : []);
      expect(f.player().error).toBe(how === 'timeout' ? 'timeout' : null);
    } finally { await f.close(); }
  });

  it.each([false, true])('only another Play supersedes a wait, not opening the other Player: %s', async otherPlays => {
    const setup = world();
    const a = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' }, setup);
    const b = fixture({ keepNativeVoice: true }, setup);
    try {
      await a.play();
      // Discovering and viewing the other Player requests no audio and does not cancel A.
      expect(b.player().playing).toBe(false);
      expect(a.problems).toEqual([]);
      if (otherPlays) await b.play();
      a.pendingAzure.resolve(azure);
      await setup.clock.advance(1);
      expect(b.player().playing).toBe(otherPlays);
      expect(a.requests[0]).toBe(otherPlays ? undefined : 'azure::ava');
    } finally { await Promise.all([a.close(), b.close()]); }
  });

  it('immediately pauses the old reading on a new Play, and does not resume it when the new listing fails', async () => {
    const setup = world();
    const a = fixture({ keepNativeVoice: true }, setup);
    const b = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' }, setup);
    try {
      await setup.clock.advance(0);
      await a.play();
      expect(a.player().playing).toBe(true);
      await b.play();
      expect(a.player()).toMatchObject({ active: true, playing: false });
      b.pendingAzure.resolve({ provider: 'azure', voices: [], failure: { reason: 'unreachable', detail: 'Connection refused' } });
      await setup.clock.advance(1);
      expect(b.problems).toEqual([{ kind: 'unreachable', source: 'azure' }]);
      expect(b.requests).toEqual([]);
      expect(a.player().playing).toBe(false);
    } finally { await Promise.all([a.close(), b.close()]); }
  });

  it.each([true, false])('keeps only favorites during the wait; a failed listing is not a confirmed empty list: %s', async failed => {
    const f = fixture({ slowAzure: true, favorites: ['azure::ava'] });
    try {
      await f.clock.advance(0);
      expect(f.player().providers).toEqual([]);
      f.pendingAzure.resolve({ provider: 'azure', voices: [], ...(failed ? { failure: { reason: 'unreachable', detail: 'Connection refused' } } : {}) });
      await f.clock.advance(0);
      expect(f.player().providers.map(v => v.value)).toEqual(failed ? [] : ['system']);
      expect(f.player().error).toBe(failed ? 'Cannot reach Azure' : null);
      expect(f.requests).toEqual([]);
    } finally { await f.close(); }
  });
});

describe('catalog recovery after a failed Play (#458)', () => {
  const offline: CatalogEntry = { provider: 'azure', voices: [], failure: { reason: 'unreachable', detail: 'offline' } };

  it.each(['unreachable', 'key'] as const)('clears a recovered %s error without replaying Play or a stale Retry', async reason => {
    const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' });
    try {
      await f.play();
      const failure: CatalogEntry = { ...offline, failure: { reason, detail: 'listing failed' } };
      f.pendingAzure.resolve(failure);
      await f.clock.advance(1);
      const message = reason === 'key' ? 'key' : 'Cannot reach Azure';
      expect(f.player().error).toBe(message);
      f.pendingZotero.resolve({ voices: {} });
      await f.clock.advance(1);
      expect(f.player().error).toBe(message);
      await f.refreshAzure(failure);
      expect(f.player().error).toBe(message);

      const recovered = deferred<CatalogEntry>();
      const refreshing = f.refreshAzure(recovered.promise);
      await f.clock.advance(1);
      expect(f.player().error).toBe(message);
      recovered.resolve(azure);
      await refreshing;
      await f.clock.advance(1);
      expect.soft(f.player()).toMatchObject({ active: false, voice: 'azure::ava', error: null });
      expect(f.pendingVoice()).toBeNull();
      await f.command('retry');
      await f.clock.advance(1);
      expect(f.requests).toEqual([]);
      expect(f.player().active).toBe(false);
      await f.play();
      expect(f.requests[0]).toBe('azure::ava');
    } finally { await f.close(); }
  });

  it('keeps a missing saved Voice blocked when the Provider returns without it', async () => {
    const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' });
    try {
      await f.play();
      f.pendingZotero.resolve({ voices: {} });
      f.pendingAzure.resolve(offline);
      await f.clock.advance(1);
      await f.refreshAzure({ provider: 'azure', voices: [] });
      expect(f.player()).toMatchObject({ active: false, voice: '' });
      expect(f.player().error).not.toBeNull();
      expect(f.requests).toEqual([]);
    } finally { await f.close(); }
  });

  it('waits for the failed favorite listing to recover before clearing the error', async () => {
    const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'system::sam', favorites: ['azure::missing'] });
    try {
      await f.play();
      f.pendingZotero.resolve({ voices: {} });
      f.pendingAzure.resolve(offline);
      await f.clock.advance(1);
      expect(f.player().error).toBe('Cannot reach Azure');
      await f.refreshAzure({ provider: 'azure', voices: [] });
      expect(f.player()).toMatchObject({ active: false, voice: 'system::sam', error: null });
      expect(f.requests).toEqual([]);
    } finally { await f.close(); }
  });
});

it.each([false, true])('waits for the favorites decision before giving up on a published saved Voice, failure=%s (#371)', async failed => {
  const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'system::sam', favorites: ['azure::missing'] });
  try {
    await f.command('open');
    await f.clock.advance(1);
    expect(f.pendingVoice()).toBe('system::sam');
    expect(f.requests).toEqual([]);
    f.pendingAzure.resolve({ provider: 'azure', voices: [], ...(failed ? { failure: { reason: 'unreachable', detail: 'offline' } } : {}) });
    await f.clock.advance(1);
    expect(f.pendingVoice()).toBeNull();
    expect(f.requests[0]).toBe(failed ? undefined : 'system::sam');
    expect(f.problems).toEqual(failed ? [{ kind: 'unreachable', source: 'azure' }] : []);
  } finally { await f.close(); }
});

it.each(['before', 'during', 'after', 'shortcut', 'close'])('keeps a draft until a Voice can be selected during initial Segmentation (#456), %s', async timing => {
  const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' });
  try {
    const deliver = f.manager._options.onRequestSegments;
    f.manager._options.onRequestSegments = () => {};
    f.pendingAzure.resolve(azure);
    await f.play();
    expect(f.player()).toMatchObject({ active: true, voice: 'azure::ava' });
    const saved = f.record();
    if (timing === 'before') deliver();
    await f.command('provider', 'system');
    const draft = { provider: 'system', locale: 'en-US', voice: '', chooseVoice: true, playing: false };
    expect(f.player()).toMatchObject(draft);
    const chooseSam = () => timing === 'shortcut' ? f.picker.step(f.reader, 1) : f.command('voice', 'system::sam');
    if (timing === 'during') deliver();
    if (timing !== 'before' && timing !== 'during') {
      await chooseSam();
      expect(f.picker.inspect(f.reader)?.notice).toBe('unavailable');
      expect(f.player()).toMatchObject(draft);
      expect(f.record()).toEqual(saved);
      if (timing === 'close') {
        await f.stop();
        expect(f.player().chooseVoice).toBe(false);
        expect(f.record()).toEqual(saved);
        expect(f.requests).toEqual([]);
        return;
      }
      deliver();
      await f.play();
      f.manager.play();
      await f.clock.advance(1);
      expect(f.player()).toMatchObject(draft);
      expect(f.requests).toEqual([]);
    }
    f.requests.length = 0;
    await chooseSam();
    await f.clock.advance(1);
    expect(f.player()).toMatchObject({ voice: 'system::sam', playing: false, chooseVoice: false });
    expect(f.record()).toMatchObject({ voice: { id: 'system::sam' }, manual: true });
    expect(f.requests).toEqual([]);
    await f.play();
    expect([...new Set(f.requests)]).toEqual(['system::sam']);
    expect(f.errors).toEqual([]);
  } finally { await f.close(); }
});

describe('a saved Zotero Voice whose explicit Language is missing (#457)', () => {
  function standard(locales: Record<string, string[]>) {
    return { voices: { standard: [{ voices: { b: { label: 'B' } }, locales, segmentGranularity: 'sentence' }] } };
  }

  it('requires the manager to select the saved locale before consuming a pending Play', async () => {
    const setup = world();
    const f = fixture({ keepNativeVoice: true, saved: 'b', savedLang: 'en-GB' }, setup);
    try {
      f.pendingZotero.resolve(standard({ 'en-US': ['b'], 'en-GB': ['b'] }));
      await f.clock.advance(1);
      const choice = f.memory!.choice(f.reader);
      f.reader._internalReader.startReadAloudAtPosition();
      const uk = f.manager._voice;
      f.manager._voice = f.manager.allVoices.find((v: { id: string; language: string }) => v.language === 'en-US' && v.id === 'b');
      expect(f.manager._voice.id).toBe(uk.id);
      expect(setup.start.mayActivate(f.reader, choice)).toBe(false);
      f.manager._voice = uk;
      expect(setup.start.mayActivate(f.reader, choice)).toBe(true);
    } finally { await f.close(); }
  });

  it.each(['restore', 'choose US'])('keeps the UK choice unavailable until the reader can %s', async action => {
    const f = fixture({ keepNativeVoice: true });
    const locales: Record<string, string[]> = { 'en-US': ['b'], 'en-GB': ['b'] };
    try {
      f.pendingZotero.resolve(standard(locales));
      await f.play();
      await f.command('provider', 'standard');
      await f.command('locale', 'en-GB');
      await f.command('voice', 'b');
      const saved = f.record();
      expect(saved).toMatchObject({ voice: { id: 'b', lang: 'en-GB' }, manual: true });
      await f.stop();
      f.requests.length = f.requestedLocales.length = 0;
      delete locales['en-GB'];
      await f.play();
      expect(f.requests).toEqual([]);
      expect(f.player()).toMatchObject({ active: false, voice: '' });
      expect(f.problems).toEqual([{ kind: 'unavailable', id: 'b' }]);
      expect(f.pendingVoice()).toBeNull();
      expect(f.record()).toEqual(saved);

      if (action === 'restore') {
        locales['en-GB'] = ['b'];
        await f.lists.refresh(f.reader);
        await f.clock.advance(1);
        expect(f.player()).toMatchObject({ active: false, voice: 'b', locale: 'en-GB' });
        expect(f.requests).toEqual([]);
        expect(f.record()).toEqual(saved);
      } else {
        await f.command('provider', 'standard');
        await f.command('locale', 'en-US');
        await f.command('voice', 'b');
        expect(f.requests).toEqual([]);
      }
      await f.play();
      expect([...new Set(f.requests)]).toEqual(['b']);
      expect([...new Set(f.requestedLocales)]).toEqual([action === 'restore' ? 'en-GB' : 'en-US']);
      expect(f.errors).toEqual([]);
    } finally { await f.close(); }
  });

  it('resolves a legacy base language to the matching region even when another language is first', async () => {
    const f = fixture({ keepNativeVoice: true, saved: 'b', savedLang: 'en' });
    try {
      f.pendingZotero.resolve(standard({ 'fr-FR': ['b'], 'en-US': ['b'] }));
      await f.play();
      expect([...new Set(f.requestedLocales)]).toEqual(['en-US']);
      expect(f.record()?.voice).toEqual({ id: 'b', lang: 'en' });
    } finally { await f.close(); }
  });

  it.each([true, false])('waits for the favorites decision only for the published locale, UK present = %s', async present => {
    const f = fixture({ keepNativeVoice: true, saved: 'b', savedLang: 'en-GB', slowAzure: true, favorites: ['azure::missing'] });
    try {
      await f.play();
      f.pendingZotero.resolve(standard(present ? { 'en-US': ['b'], 'en-GB': ['b'] } : { 'en-US': ['b'] }));
      await f.clock.advance(1);
      expect(f.pendingVoice()).toBe(present ? 'b' : null);
      expect(f.requests).toEqual([]);
      f.pendingAzure.resolve({ provider: 'azure', voices: [] });
      await f.clock.advance(1);
      expect([...new Set(f.requestedLocales)]).toEqual(present ? ['en-GB'] : []);
      expect(f.problems).toEqual(present ? [] : [{ kind: 'unavailable', id: 'b' }]);
    } finally { await f.close(); }
  });
});

it('keeps the selected Language for a shared Zotero voice ID through refresh and reopen (#395)', async () => {
  const f = fixture({ keepNativeVoice: true });
  const list = createPlayerVoiceList({ error: e => { throw e; } });
  list.attach(f.reader);
  try {
    f.pendingZotero.resolve({ voices: { standard: [{
      voices: { a: { label: 'A' }, b: { label: 'B' }, c: { label: 'C' } },
      locales: { 'en-US': ['a', 'b'], 'en-GB': ['b', 'c'] }, segmentGranularity: 'sentence',
    }] } });
    await f.clock.advance(1);
    await f.play();
    await f.command('provider', 'standard');
    await f.command('locale', 'en-GB');
    await f.command('voice', 'b');
    const check = () => {
      expect(f.manager._voice.language).toBe('en-GB');
      expect(f.player().locale).toBe('en-GB');
      expect(f.player().voices.map(v => v.value)).toEqual(['b', 'c']);
      expect(f.memory?.choice(f.reader)).toEqual({ id: 'b', lang: 'en-GB' });
    };
    check();
    await f.lists.refresh();
    check();
    await f.stop();
    await f.play();
    check();
    await f.command('locale', 'en-US');
    await f.command('voice', 'b');
    expect(f.player().locale).toBe('en-US');
    expect(f.player().voices.map(v => v.value)).toEqual(['a', 'b']);
    expect(f.memory?.choice(f.reader)).toEqual({ id: 'b', lang: 'en-US' });
    expect(f.errors).toEqual([]);
  } finally {
    list.dispose();
    await f.close();
  }
});

it.each([['slider', 1.25], ['preset', 1.5], ['Faster', 1.25]] as const)(
  'uses the speed selected by %s before the first Azure Segment (#506)', async (input, speed) => {
    const f = fixture({ keepNativeVoice: true, slowAzure: true, saved: 'azure::ava' });
    try {
      const native = { ...f.nativePrefs(), de: { speed: 1.75 } };
      f.prefs.set(READ_ALOUD_VOICES_PREF, JSON.stringify(native));
      await f.play();
      expect(f.pendingVoice()).toBe('azure::ava');
      expect(f.player()).toMatchObject({ speed: 1.2, active: false });
      if (input === 'Faster') {
        const keys = createReadAloudShortcuts({
          prefs: f.prefs, getBindings: () => DEFAULTS.shortcuts, getManager: () => f.manager,
          documentLanguage: f.memory!.documentLanguage, rememberSpeed: f.memory!.learnSpeed,
        });
        keys.adjust(f.reader, 'speedUp');
      } else await f.command('speed', speed);
      expect(f.player()).toMatchObject({ speed, active: false });
      expect(f.requests).toEqual([]);
      expect(f.positions).toEqual([]);
      f.pendingAzure.resolve(azure);
      await f.clock.advance(10);
      expect(f.player()).toMatchObject({ speed, playing: true, locale: 'en-US', voice: 'azure::ava' });
      expect(f.engine.session(f.reader)?.speed).toBe(speed);
      expect(f.nativePrefs()).toEqual({ ...native, en: { ...native.en, speed } });
      expect(f.requests).toEqual(['azure::ava', 'azure::ava', 'azure::ava']);
      expect(f.errors).toEqual([]);
    } finally { await f.close(); }
  });

for (const provider of ['compatible', 'mimo'] as const) {
  it.each([false, true])('reopens a tagged ' + provider + ' pair after removing the other speaker (Only favorites %s, #602)', async only => {
    const model = provider === 'mimo' ? 'mimo-v2.5-tts' : 'demo-tts';
    const list = (voices: string) => createProvider(provider, { ...DEFAULTS,
      [provider]: { ...DEFAULTS[provider], apiKey: 'fixture', model: 'All models', baseURL: 'https://fixture.invalid', voices },
    }, { fetch: async () => Response.json({ data: [{ id: model }] }), getWebSocket: () => WebSocket, newRequestId: () => '' }).listVoices();
    const [pair] = await list('eve,@model/' + model + '/eve');
    const primary = { provider, voices: await list('eve,amy') };
    const saved = provider + '::' + pair.id;
    const f = fixture({ primary, saved, savedLang: 'mul', keepNativeVoice: true, favorites: only ? [saved] : undefined });
    try {
      f.pendingZotero.resolve({ voices: {} });
      await f.clock.advance(1);
      const original = f.record();
      await f.play();
      expect(f.requests).toEqual([saved, saved, saved]);
      expect(f.player().voices.map(v => v.label)).toEqual(only ? [model + ' · eve'] : [model + ' · amy', model + ' · eve']);
      if (only) expect(f.player().favorites).toContain(f.player().voice);
      expect(f.record()).toEqual(original);
      expect(f.problems).toEqual([]);
      await f.stop();
      f.requests.length = 0;
      primary.voices = await list('amy');
      f.lists.invalidate();
      await f.play();
      expect(f.requests).toEqual([]);
      expect(f.record()).toEqual(original);
    } finally { await f.close(); }
  });
}

for (const provider of ['compatible', 'mimo'] as const) {
  it.each(['open', 'active', 'duplicate'])('edits a Settings favorite on a restored ' + provider + ' pair (%s, #654)', async mode => {
    const model = provider === 'mimo' ? 'mimo-v2.5-tts' : 'demo-tts';
    const list = (voices: string) => createProvider(provider, { ...DEFAULTS,
      [provider]: { ...DEFAULTS[provider], apiKey: 'fixture', model: 'All models', baseURL: 'https://fixture.invalid', voices },
    }, { fetch: async () => Response.json({ data: [{ id: model }] }), getWebSocket: () => WebSocket, newRequestId: () => '' }).listVoices();
    const collision = await list('eve,@model/' + model + '/eve');
    const primary = { provider, voices: await list('eve,amy') };
    const saved = provider + '::' + collision[0].id;
    const ordinary = provider + '::' + primary.voices[0].id;
    const key = PREF_PREFIX + 'readAloud.favoriteVoices';
    const f = fixture({ primary, saved, savedLang: 'mul', keepNativeVoice: true, favorites: mode === 'open' ? undefined : [ordinary] });
    try {
      f.pendingZotero.resolve({ voices: {} });
      await f.clock.advance(1);
      const original = f.record();
      const stored = () => JSON.parse(String(f.prefs.get(key)));
      const favorites = ['system::Ava', ordinary, ...(mode === 'duplicate' ? [saved] : [])];
      f.prefs.set(key, JSON.stringify(favorites));
      if (mode === 'active') await f.play();
      expect(f.player().voice).toBe(saved);
      expect.soft(f.player().favorites).toContain(saved);
      expect(stored()).toEqual(favorites);
      if (mode === 'active') f.prefs.set(PREF_PREFIX + 'readAloud.favoritesOnly', false);
      if (mode === 'duplicate') writeDefaultVoice(f.prefs, { id: ordinary, lang: 'mul' });
      await f.command('favorite', saved);
      expect.soft(stored()).toEqual(['system::Ava']);
      if (mode === 'duplicate') expect.soft(readDefaultVoice(f.prefs)).toBeNull();
      await f.command('favorite', saved);
      expect.soft(stored()).toHaveLength(2);
      expect.soft(f.player().favorites).toContain(saved);
      expect(f.record()).toEqual(original);

      // A newly returned literal makes the ordinary ID ambiguous again.
      f.prefs.set(key, JSON.stringify([ordinary]));
      primary.voices = collision;
      await f.lists.refresh(f.reader);
      expect(f.player().favorites).not.toContain(saved);
      await f.command('favorite', saved);
      expect(stored()).toEqual([ordinary, saved]);
    } finally { await f.close(); }
  });
}
