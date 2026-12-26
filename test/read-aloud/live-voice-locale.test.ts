import { expect, it, onTestFinished } from 'vitest';
import { createDocumentVoices } from '../../src/core/document-voices';
import { createEngine } from '../../src/read-aloud/engine';
import { createLiveVoiceList } from '../../src/read-aloud/live-voice-list';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { createReadingStart } from '../../src/read-aloud/reading-start';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';
import { VirtualClock } from '../core/engine/harness';
import { fakeAudio, loadZoteroReadAloud, readerWindow } from './engine/zotero';

/** Keep the same Player open across catalog changes and repeated Play commands. */
function fixture(lang: string, locales = ['en-US']) {
  const clock = new VirtualClock();
  const key = 'user/LOCALE01';
  const values = new Map<string, unknown>();
  const prefs = { get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v); } };
  const records = createDocumentVoices(prefs);
  const saved = records.choose(key, { id: 'b', lang });
  let listings = 0;
  const speech: (string | undefined)[] = [];
  const remote = createRemoteInterface({
    listCatalog: async () => [], getProvider: () => { throw new Error('Unexpected plugin Voice'); }, cacheVersion: () => 'fixture',
    native: () => ({
      async getVoices() {
        listings++;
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
    onRequestSegments() { manager.setSegments([{ text: 'One sentence.' }], 0, null); },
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
    readers, clock, error, report() {}, ownsCatalog: () => true, choice: r => memory.choice(r), catalog: lists.catalog,
  });
  const memory = createReadAloudMemorySync({
    readers, prefs, error, ownsCatalog: () => true, documentKey: () => key, mayActivate: start.mayActivate,
    sameVoice: () => false, globalSpeed: () => false, registerObserver() {}, unregisterObserver() {},
  });
  const player = createPlayerController({
    prefs, labels: () => ({}), clone: (_, value) => value, message: name => name,
    start: () => internal.startReadAloudAtPosition(), togglePaused: () => manager.togglePaused(), close() {},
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
    async play() { await player.command(reader, 'play'); await clock.advance(1); },
    async refresh() { await lists.refresh(reader); await clock.advance(1); },
  };
}

it('lists again on Play when only another locale of the saved ID was offered (#457)', async () => {
  const locales = ['en-US'];
  const f = fixture('en-GB', locales);
  await f.play();
  expect(f.problem()).toEqual({ kind: 'unavailable', id: 'b' });
  expect(f.state()).toMatchObject({ opened: true, active: false, voice: '' });
  expect(f.listings()).toBe(1);
  expect(f.speech).toEqual([]);

  locales.push('en-GB');
  await f.play();
  expect(f.listings()).toBe(2);
  expect(f.problem()).toBeNull();
  expect(f.state()).toMatchObject({ playing: true, voice: 'b', locale: 'en-GB' });
  expect(f.speech).toEqual(['en-GB']);
});

it.each([['en', 'en-US'], ['en-GB', 'en-GB']])('reuses an already resolved %s choice without starting on refresh (#457)', async (saved, expected) => {
  const f = fixture(saved, ['en-US', 'en-GB']);
  await f.refresh();
  expect(f.state()).toMatchObject({ active: false, locale: expected, voice: 'b' });
  expect(f.speech).toEqual([]);
  await f.play();
  expect(f.listings()).toBe(1);
  expect(f.speech).toEqual([expected]);
});

it('joins a pending listing on Play before the manager has selected a Voice (#457)', async () => {
  const f = fixture('en-GB', ['en-US', 'en-GB']);
  const loading = f.refresh();
  expect(f.state().voice).toBe('');
  await f.play();
  await loading;
  expect(f.listings()).toBe(1);
  expect(f.speech).toEqual(['en-GB']);
});
