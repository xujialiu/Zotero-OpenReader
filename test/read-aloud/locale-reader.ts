import { expect, onTestFinished } from 'vitest';
import { createDocumentVoices } from '../../src/core/document-voices';
import { t } from '../../src/core/l10n';
import { PREF_PREFIX } from '../../src/core/settings';
import { createEngine } from '../../src/read-aloud/engine';
import { createLiveVoiceList } from '../../src/read-aloud/live-voice-list';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { catalogStatus, createReadingStart } from '../../src/read-aloud/reading-start';
import { providerTierLabel } from '../../src/read-aloud/voice-catalog';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';
import { VirtualClock } from '../core/engine/harness';
import { fakeAudio, loadZoteroReadAloud, readerWindow } from './engine/zotero';

/** Keep the same Player open across catalog changes and repeated Play commands. */
export function localeReader(lang: string, locales = ['en-US'], options: {
  azureFavorite?: boolean;
  failFirstZoteroList?: boolean;
  waitForZotero?: Promise<void>;
  timeoutMs?: number;
} = {}) {
  const clock = new VirtualClock();
  const key = 'user/LOCALE01';
  const values = new Map<string, unknown>();
  const prefs = { get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v); } };
  const records = createDocumentVoices(prefs);
  const saved = records.choose(key, { id: 'b', lang });
  const favorites = options.azureFavorite ? ['b', 'azure::ava'] : [];
  prefs.set(PREF_PREFIX + 'readAloud.favoritesOnly', !!options.azureFavorite);
  prefs.set(PREF_PREFIX + 'readAloud.favoriteVoices', JSON.stringify(favorites));
  let listings = 0, azureListings = 0;
  let azureOffline = !!options.azureFavorite;
  const speech: (string | undefined)[] = [];
  const remote = createRemoteInterface({
    catalogProviders: () => options.azureFavorite ? ['azure'] : [],
    getFavoriteVoices: () => favorites,
    listCatalog: async () => {
      if (!options.azureFavorite) return [];
      azureListings++;
      return azureOffline ? [{ provider: 'azure', voices: [], failure: { reason: 'unreachable', detail: 'offline' } }]
        : [{ provider: 'azure', voices: [{ id: 'ava', label: 'Ava', locale: 'en-US' }] }];
    },
    getProvider: () => { throw new Error('Unexpected plugin Voice'); }, cacheVersion: () => 'fixture',
    native: () => ({
      async getVoices() {
        listings++;
        if (options.failFirstZoteroList && listings === 1) return null;
        if (options.waitForZotero) await options.waitForZotero;
        return { voices: { standard: [{
          voices: { b: { label: 'B' } }, locales: Object.fromEntries(locales.map(locale => [locale, ['b']])),
          segmentGranularity: 'sentence',
        }] } };
      },
      async getAudio(_, voice) {
        speech.push(voice.locale);
        return { audio: fakeAudio(2) };
      },
      getCreditsRemaining: async () => ({}), resetCredits: async () => ({}),
    }),
  });
  const { ReadAloudManager } = loadZoteroReadAloud();
  const manager = new ReadAloudManager({
    remoteInterface: remote,
    onStateChange() { if (internal._state.readAloudState.popupOpen && manager.selectedVoiceID && !manager.active) manager.activate(); },
    onRequestSegments() {
      const sentences = options.azureFavorite ? ['One.', 'Two.', 'Three.'] : ['One sentence.'];
      manager.setSegments(sentences.map(text => ({ text })), 0, null);
    },
  });
  const internal = {
    _readAloudManager: manager, _state: { loggedIn: true, readAloudState: { popupOpen: true } },
    _syncPersistedVoicesToManager() {},
    startReadAloudAtPosition() { void manager.loadVoices(true); this._syncPersistedVoicesToManager(); },
  };
  const reader = { _internalReader: internal, _iframeWindow: readerWindow(clock) };
  const readers = () => [reader];
  const errors: unknown[] = [];
  const error = (e: unknown) => errors.push(e);
  const engine = createEngine({
    clock, error, exportFunction: fn => fn, waiveXrays: v => v, isDead: () => false, cloneInto: v => structuredClone(v),
    toLocal: v => new Float32Array(v), audioSource: () => remote, isPluginVoice: () => false,
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    volume: () => 100, notice() {},
  });
  const lists = createLiveVoiceList({
    readers, error, stage: () => ({}), voiceTiers: () => () => null, protectedVoices: () => [],
    ownsInterface: () => true, source: () => remote, engine: () => engine,
    savedVoice: r => memory.choice(r)?.id ?? null, catalogChanged: r => start.catalogChanged(r),
  });
  const start = createReadingStart({
    readers, clock, error, timeoutMs: options.timeoutMs, report() {}, ownsCatalog: () => true, choice: r => memory.choice(r), catalog: lists.catalog,
  });
  const memory = createReadAloudMemorySync({
    readers, prefs, error, ownsCatalog: () => true, documentKey: () => key, mayActivate: start.mayActivate,
    sameVoice: () => false, globalSpeed: () => false, registerObserver() {}, unregisterObserver() {},
  });
  const player = createPlayerController({
    prefs, labels: () => ({}), clone: (_, value) => value, message: name => name,
    start: () => internal.startReadAloudAtPosition(), togglePaused: () => manager.togglePaused(), close() {},
    hasSavedVoice: () => true,
    waitingForVoice: r => start.waiting(r),
    catalogStatus: (r, marked) => catalogStatus(lists.catalog(r), memory.choice(r), marked, start.error(r),
      problem => {
        if (problem.kind === 'unavailable') return t('ztts-document-voice-unavailable', { voice: 'B' });
        if (problem.kind === 'no-voice') return t('ztts-default-voice-required');
        const provider = problem.source === 'zotero' ? 'Zotero' : providerTierLabel(problem.source);
        return t('ztts-player-voice-list-' + problem.kind, { provider });
      }),
    retryCatalog: lists.refresh,
    rememberSpeed() {}, follow() {}, navigate() {}, followMode: () => 'M', manual() {}, anyReading: () => manager.active,
  });
  memory.attach(reader);
  engine.attach(reader);
  lists.attach(reader);
  start.attach(reader);
  onTestFinished(() => {
    internal._state.readAloudState.popupOpen = false;
    manager.deactivate();
    start.dispose();
    lists.dispose();
    memory.dispose();
    engine.dispose();
    expect(records.get(key)).toEqual(saved);
    expect(errors).toEqual([]);
  });
  return {
    speech, listings: () => listings, problem: () => start.error(reader), state: () => player.snapshot(reader),
    manager, clock, azureListings: () => azureListings, setAzureOffline: (value: boolean) => { azureOffline = value; },
    pending: () => start.pendingVoice(reader),
    command: (action: string, value?: string) => player.command(reader, action, value),
    async play() { await player.command(reader, 'play'); await clock.advance(1); },
    async refresh() { await lists.refresh(reader); await clock.advance(1); },
  };
}
