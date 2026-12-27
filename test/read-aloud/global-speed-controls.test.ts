import { it, expect } from 'vitest';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';
import { readGlobalSpeed, SPEED_PERCENT_PREF } from '../../src/read-aloud/read-aloud-memory';
import { PREF_PREFIX } from '../../src/core/settings';
import { READ_ALOUD_VOICES_PREF } from '../../src/core/read-aloud-speed';
import { createReadAloudShortcuts } from '../../src/ui/read-aloud-shortcuts';
import { writeDefaultVoice } from '../../src/core/document-voices';
import { loadZoteroReadAloud } from './engine/zotero';

const flag = PREF_PREFIX + 'readAloud.globalSpeed';
function setup(speed: number) {
  const listeners = new Map<string, () => void>();
  const values = new Map<string, unknown>([[READ_ALOUD_VOICES_PREF, JSON.stringify({ en: { speed } })], [SPEED_PERCENT_PREF, 150], [flag, true]]);
  const prefs = {
    get: (key: string) => values.get(key),
    set(key: string, value: unknown) {
      if (values.get(key) === value) return;
      values.set(key, value);
      listeners.get(key)?.();
    },
  };
  writeDefaultVoice(prefs, { id: 'system::sam', lang: 'en' });
  const readers = [1, 2].map(i => {
    const { ReadAloudManager } = loadZoteroReadAloud();
    const m = new ReadAloudManager({ onRequestSegments() {}, onStateChange() {} });
    m._allVoices = [{ id: 'system::sam', language: 'en-US', tier: 'system', segmentGranularity: 'sentence' }];
    m.setLanguage('en');
    return { key: 'user/FIXTURE' + i, _internalReader: { _syncPersistedVoicesToManager() {}, _readAloudManager: m } };
  });
  const sync = createReadAloudMemorySync({
    prefs, ownsCatalog: () => true, documentKey: (r: any) => r.key,
    registerObserver(k, cb) { listeners.set('extensions.zotero.' + k, cb); return k; },
    unregisterObserver: k => listeners.delete('extensions.zotero.' + k), readers: () => readers,
    globalSpeed: () => prefs.get(flag) === true, sameVoice: () => false, error(e) { throw e; },
  });
  const getManager = (r: any) => r._internalReader._readAloudManager;
  const keys = createReadAloudShortcuts({ prefs, getManager, rememberSpeed: sync.learnSpeed, getBindings: () => ({} as any) });
  for (const r of readers) {
    sync.attach(r);
    r._internalReader._syncPersistedVoicesToManager();
    getManager(r).activate();
    getManager(r).pause();
  }
  return { readers, keys, prefs, listeners, sync, speeds: () => [readGlobalSpeed(prefs), ...readers.map(r => getManager(r).speed)] };
}

it('spreads a step that already matches the native speed (#354)', () => {
  const t = setup(1.55);
  t.keys.adjust(t.readers[0], 'speedUp');
  expect(t.speeds()).toEqual([1.55, 1.55, 1.55]);
  t.sync.dispose();
});

it('applies the last chosen speed when enabling Global speed (#355)', () => {
  const t = setup(1.2);
  t.prefs.set(flag, false);
  t.keys.adjust(t.readers[1], 'speedDown');
  expect(t.speeds()).toEqual([1.45, 1.5, 1.45]);
  t.prefs.set(flag, true);
  expect(t.speeds()).toEqual([1.45, 1.45, 1.45]);
  t.sync.dispose();
  expect(t.listeners.size).toBe(0);
});

it('persists idle speed keys under the known document language instead of the Voice (#394)', () => {
  const t = setup(1.2);
  t.prefs.set(flag, false);
  const [reader] = t.readers;
  const manager = reader._internalReader._readAloudManager;
  manager.deactivate();
  manager._lang = 'mul';
  const deps = { prefs: t.prefs, getManager: () => manager, getBindings: () => ({} as any), documentLanguage: () => 'en' };
  createReadAloudShortcuts(deps).adjust(reader, 'speedUp');
  const saved = JSON.parse(String(t.prefs.get(READ_ALOUD_VOICES_PREF)));
  expect(saved.en.speed).toBe(1.55);
  expect(saved.mul).toBeUndefined();
  t.sync.dispose();
});

it.each(['paused', 'multilingual', 'unknown', 'global'])('writes the Player speed to the correct language while %s (#506)', async mode => {
  const t = setup(1.55);
  const [reader] = t.readers;
  const m = reader._internalReader._readAloudManager;
  try {
    if (mode !== 'global') t.prefs.set(flag, false);
    if (mode !== 'paused') m.deactivate();
    if (mode === 'multilingual') m._lang = 'mul';
    if (mode === 'unknown') m._lang = null;
    const controller = createPlayerController({
      prefs: t.prefs, rememberSpeed: t.sync.learnSpeed, labels: () => ({}), followMode: () => 'M',
      documentLanguage: () => mode === 'unknown' ? null : 'en',
      clone: (_, value) => value, start() { throw new Error('Unexpected Play'); }, close() {}, togglePaused() {},
      follow() {}, manual() {}, navigate() {}, anyReading: () => m.active, message: key => key,
    });
    const speed = mode === 'global' ? 1.55 : 1.75;
    await controller.command(reader, 'speed', speed);
    expect(controller.snapshot(reader)).toMatchObject({ speed, playing: false, active: mode === 'paused' });
    expect(JSON.parse(String(t.prefs.get(READ_ALOUD_VOICES_PREF)))).toEqual({ en: { speed: mode === 'unknown' ? 1.55 : speed } });
    expect(t.speeds()).toEqual([speed, speed, mode === 'global' ? speed : 1.5]);
  } finally { t.sync.dispose(); }
});
