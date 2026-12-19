import { expect, it } from 'vitest';
import { writeDefaultVoice } from '../../src/core/document-voices';
import { READ_ALOUD_VOICES_PREF } from '../../src/core/read-aloud-speed';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';
import { loadZoteroReadAloud, NativeController } from './engine/zotero';

function setup(id: string, lang: string) {
  const { ReadAloudManager } = loadZoteroReadAloud();
  const targets: string[] = [];
  const manager = new ReadAloudManager({
    onRequestSegments: () => targets.push(manager.selectedVoiceID), onStateChange() {},
  });
  manager.setLanguage('en');
  const internal = { _readAloudManager: manager, _syncPersistedVoicesToManager() {} };
  const reader = { _internalReader: internal };
  const values = new Map<string, unknown>([[READ_ALOUD_VOICES_PREF, JSON.stringify({ en: { speed: 1.2 }, mul: { speed: 1.7 } })]]);
  const prefs = { get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v); } };
  writeDefaultVoice(prefs, { id, lang });
  let delivered = false;
  let play = false;
  const sync = createReadAloudMemorySync({
    prefs, documentKey: () => 'user/ABCDEFGH', ownsCatalog: () => delivered, mayActivate: () => play,
    sameVoice: () => false, globalSpeed: () => false,
    registerObserver() {}, unregisterObserver() {}, readers: () => [reader], error(e) { throw e; },
  });
  return {
    manager, sync, reader, targets,
    speeds: () => JSON.parse(String(values.get(READ_ALOUD_VOICES_PREF))),
    deliver() {
      delivered = true;
      manager._allVoices = [{ id, language: lang, tier: id.split('::')[0], segmentGranularity: 'sentence' }];
      if (!manager.active) manager._resolveVoice();
    },
    start() { play = true; manager.play(); },
  };
}

it('reads and writes the speed of the document through Voice changes (#394)', () => {
  const t = setup('fishspeech::sam', 'mul');
  t.sync.attach(t.reader);
  t.deliver();
  t.start();
  expect(t.manager.speed).toBe(1.2);
  t.manager.setSpeed(1.5, true);
  expect(t.speeds()).toEqual({ en: { speed: 1.5 }, mul: { speed: 1.7 } });
  t.manager._lang = 'fr';
  t.manager.setSpeed(1.6, true);
  expect(t.speeds()).toEqual({ en: { speed: 1.6 }, mul: { speed: 1.7 } });
  t.sync.dispose();
});

it('releases an obsolete controller and admits the migrated Voice only on Play (#389)', () => {
  const id = 'compatible::@0123456789abcdef01234567:alloy';
  const t = setup(id, 'mul');
  const m = t.manager;
  const old = { id: 'compatible::alloy', language: 'mul', tier: 'compatible' };
  m._voice = old;
  m._allVoices = [old];
  m._voiceID = old.id;
  m._selectedTier = old.tier;
  m._controller = new NativeController(old);
  m._active = m._paused = true;
  t.sync.attach(t.reader);
  // Engine adoption runs before redelivery to readers that survived an update.
  m.setSegments([{ text: 'Still here.' }], 0, null);
  t.deliver();
  m.activate();
  expect(t.targets).toEqual([]);
  expect(m.active).toBe(false);
  t.start();
  expect(t.targets).toEqual([id]);
  t.sync.dispose();
});
