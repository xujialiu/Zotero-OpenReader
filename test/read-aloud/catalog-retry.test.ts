import { expect, it, onTestFinished } from 'vitest';
import { writeDefaultVoice } from '../../src/core/document-voices';
import type { ProviderId, TTSProvider } from '../../src/core/providers/types';
import { DEFAULTS, loadSettings, PREF_PREFIX } from '../../src/core/settings';
import { createReadingImpact } from '../../src/read-aloud/settings-impact';
import { flattenSettings } from '../../src/core/settings-backup';
import { collectCatalog } from '../../src/read-aloud/catalog';
import { createEngine } from '../../src/read-aloud/engine';
import { createVoicePick } from '../../src/read-aloud/engine/voice-pick';
import { createLiveVoiceList } from '../../src/read-aloud/live-voice-list';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { catalogStatus, createReadingStart } from '../../src/read-aloud/reading-start';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';
import { createReadAloudShortcuts } from '../../src/ui/read-aloud-shortcuts';
import { VirtualClock } from '../core/engine/harness';
import { loadZoteroReadAloud, readerWindow } from './engine/zotero';

const azure = 'azure::ava';
const router = 'openrouter::fish-audio/s3-pro#';

/** Only favorites, with a failed Azure listing and a ready OpenRouter Model. */
function fixture(saved: string, { failFirstSpeech = false, failListing = true } = {}) {
  const clock = new VirtualClock();
  const favorites = [azure, router];
  const values = new Map<string, unknown>([
    [PREF_PREFIX + 'readAloud.favoritesOnly', true],
    [PREF_PREFIX + 'readAloud.favoriteVoices', JSON.stringify(favorites)],
  ]);
  const prefs = { get: (key: string) => values.get(key), set: (key: string, value: unknown) => values.set(key, value) };
  writeDefaultVoice(prefs, { id: saved, lang: saved === azure ? 'en' : 'mul' });
  let listings = 0;
  const speech: string[] = [];
  const provider = (id: ProviderId): TTSProvider => ({
    id, capabilities: { wordTimestamps: false },
    async listVoices() {
      if (id === 'openrouter') return [{ id: 'fish-audio/s3-pro#', label: 'S3 Pro · Default', locale: 'mul' }];
      if (++listings === 1 && failListing) throw new Error('Azure offline');
      return [{ id: 'ava', label: 'Ava', locale: 'en-US' }];
    },
    async synthesize(_, { voice }) {
      speech.push(id + '::' + voice);
      if (failFirstSpeech && speech.length === 1) throw new Error('Speech offline');
      return { audio: new Blob([new Float64Array([2])]) };
    },
  });
  const providers = ['openrouter', 'azure'] as const;
  const remote = createRemoteInterface({
    listCatalog: onListed => collectCatalog(providers, provider, undefined, { onListed }),
    catalogProviders: () => providers, getFavoriteVoices: () => favorites, getProvider: provider, cacheVersion: () => 'fixture',
  });
  const { ReadAloudManager } = loadZoteroReadAloud();
  const manager = new ReadAloudManager({
    remoteInterface: remote,
    onStateChange() {
      if (internal._state.readAloudState.popupOpen && manager.selectedVoiceID && !manager.active) manager.activate();
    },
    onRequestSegments: () => manager.setSegments(['One.', 'Two.', 'Three.'].map(text => ({ text })), 0, null),
  });
  const internal = {
    _readAloudManager: manager, _state: { loggedIn: false, readAloudState: { popupOpen: true } },
    _syncPersistedVoicesToManager() { manager.applyPersistedVoices({}); },
    startReadAloudAtPosition() { void manager.loadVoices(false); this._syncPersistedVoicesToManager(); },
  };
  const reader = { _internalReader: internal, _iframeWindow: readerWindow(clock) };
  const readers = () => [reader];
  const errors: unknown[] = [];
  const error = (e: unknown) => errors.push(e);
  manager.setLanguage('en');
  const engine = createEngine({
    clock, error, exportFunction: fn => fn, waiveXrays: v => v, isDead: () => false, cloneInto: v => structuredClone(v),
    toLocal: v => new Float32Array(v), audioSource: () => remote, isPluginVoice: id => id.includes('::'),
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    volume: () => 100, notice() {},
  });
  const lists = createLiveVoiceList({
    readers, error, stage: () => ({}), voiceTiers: () => () => null, protectedVoices: () => [],
    ownsInterface: () => true, source: () => remote, engine: () => engine,
    savedVoice: r => memory.choice(r)?.id ?? null, catalogChanged: r => start.catalogChanged(r),
  });
  const pick = createVoicePick({
    engine, error, notice() {}, catalogLoading: r => Object.values(lists.catalog(r)?.sources ?? {}).includes('loading'),
  });
  const start = createReadingStart({
    readers, clock, error, report() {}, ownsCatalog: () => true, needsVoice: pick.needsVoice,
    choice: r => memory.choice(r), catalog: lists.catalog,
  });
  const memory = createReadAloudMemorySync({
    readers, prefs, error, ownsCatalog: () => true, documentKey: () => 'user/RETRY001', mayActivate: start.mayActivate,
    sameVoice: () => false, globalSpeed: () => false, registerObserver() {}, unregisterObserver() {},
  });
  engine.attach(reader);
  memory.attach(reader);
  lists.attach(reader);
  start.attach(reader);
  pick.attach(reader);
  onTestFinished(() => {
    internal._state.readAloudState.popupOpen = false;
    manager.deactivate();
    pick.dispose();
    start.dispose();
    lists.dispose();
    memory.dispose();
    engine.dispose();
    expect(errors).toEqual(failFirstSpeech ? [expect.objectContaining({ name: 'ClipError', stage: 'fetch' })] : []);
  });
  const shortcuts = createReadAloudShortcuts({
    prefs, getBindings: () => DEFAULTS.shortcuts, getManager: () => manager, canReadAloud: () => true,
    needsVoice: pick.needsVoice, prepareStart: start.prepare, startReadAloud: () => internal.startReadAloudAtPosition(),
  });
  const guard = createReadingImpact({
    readers, values: () => flattenSettings(loadSettings(prefs)), pending: () => [], listings: lists.catalog, title: () => 'Paper',
  });
  const player = createPlayerController({
    affectedTabs: guard.affectedTabs,
    prefs, labels: () => ({}), clone: (_, value) => value, message: key => key,
    start: shortcuts.smartPlay, togglePaused: () => manager.togglePaused(), close() {},
    choose: pick.choose, draft: pick.draft, needsVoice: pick.needsVoice,
    beforeVoiceChoice(r) { start.cancel(r); start.clearError(r); },
    catalogStatus: (r, marked) => catalogStatus(lists.catalog(r), memory.choice(r), marked, start.error(r),
      problem => problem.kind === 'unreachable' && problem.source === 'azure' ? 'Cannot reach Azure' : problem.kind),
    retryCatalog: lists.refresh,
    rememberSpeed() {}, follow() {}, navigate() {}, followMode: () => 'M', manual() {}, anyReading: () => manager.active,
  });
  return {
    speech, listings: () => listings, snapshot: () => player.snapshot(reader), saved: () => memory.choice(reader)?.id,
    loadVoices: () => manager.loadVoices(false),
    async command(action: string, value?: string) {
      await player.command(reader, action, value);
      await clock.advance(1);
    },
  };
}

it.each(['voice', 'draft'])('retries a failed favorite without starting Reading after a new %s (#415)', async choice => {
  const f = fixture(azure);
  await f.command('play');
  expect(f.snapshot()).toMatchObject({ active: false, error: 'Cannot reach Azure' });
  await f.command('provider', 'openrouter');
  await f.command('locale', 'mul');
  if (choice === 'voice') await f.command('voice', router);
  const selected = {
    active: false, provider: 'openrouter', locale: 'mul', voice: choice === 'voice' ? router : '', chooseVoice: choice === 'draft',
  };
  expect(f.snapshot()).toMatchObject({ ...selected, error: 'Cannot reach Azure' });
  expect(f.listings()).toBe(1);
  expect(f.speech).toEqual([]);

  await f.command('retry', f.snapshot().retry);

  expect(f.speech).toEqual([]);
  expect(f.listings()).toBe(2);
  expect(f.snapshot()).toMatchObject({ ...selected, error: null });
  expect(f.saved()).toBe(choice === 'voice' ? router : azure);
});

it.each(['idle', 'paused'])('keeps the selected voice %s when retrying another favorite (#415, #315)', async state => {
  const f = fixture(router);
  if (state === 'paused') {
    await f.command('play');
    expect(f.speech[0]).toBe(router);
    await f.command('play');
  } else await f.loadVoices();
  const selected = { active: state === 'paused', playing: false, voice: router };
  expect(f.snapshot()).toMatchObject({ ...selected, error: 'Cannot reach Azure' });
  const before = f.speech.length;

  await f.command('retry', f.snapshot().retry);

  expect(f.speech).toHaveLength(before);
  expect(f.listings()).toBe(2);
  expect(f.snapshot()).toMatchObject({ ...selected, error: null });
});

it('still retries a failed Play with the same Document voice (#415)', async () => {
  const f = fixture(azure);
  await f.command('play');
  expect(f.snapshot()).toMatchObject({ active: false, error: 'Cannot reach Azure' });
  expect(f.speech).toEqual([]);

  await f.command('retry', 'catalog');
  expect(f.speech).toEqual([]);
  expect(f.listings()).toBe(1);
  expect(f.snapshot().retry).toBe('start');
  await f.command('retry', f.snapshot().retry);

  expect(f.listings()).toBe(2);
  expect(f.speech[0]).toBe(azure);
  expect(f.snapshot()).toMatchObject({ playing: true, voice: azure, error: null });
});

it('retries failed speech before an unrelated catalog error (#415, #315)', async () => {
  const f = fixture(router, { failFirstSpeech: true });
  await f.command('play');
  expect(f.snapshot()).toMatchObject({ active: true, playing: false, error: 'ztts-player-playback-error' });
  const before = f.speech.length;

  await f.command('retry', f.snapshot().retry);

  expect(f.speech[before]).toBe(router);
  expect(f.listings()).toBe(1);
  expect(f.snapshot()).toMatchObject({ playing: true, voice: router, error: 'Cannot reach Azure' });
});

it('rejects a stale listing Retry when speech has failed beneath a blocked favorite edit (#504)', async () => {
  const f = fixture(azure, { failFirstSpeech: true, failListing: false });
  await f.command('play');
  expect(f.speech).toEqual([azure]);
  await expect(f.command('favorite', azure)).rejects.toThrow('ztts-player-favorite-guard');
  await f.command('retry', 'catalog');
  expect(f.speech).toEqual([azure]);
  expect(f.listings()).toBe(1);
  expect(f.snapshot()).toMatchObject({
    active: true, playing: false, voice: azure, locale: 'en-US', favorites: [azure, router],
    error: 'ztts-player-playback-error', retry: 'playback',
  });
  await f.command('retry', 'playback');
  expect(f.speech).toEqual([azure, azure, azure, azure]);
  expect(f.listings()).toBe(1);
  expect(f.snapshot()).toMatchObject({ playing: true, voice: azure, error: null });
});
