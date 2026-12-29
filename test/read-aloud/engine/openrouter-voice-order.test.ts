import { expect, it } from 'vitest';
import { createDocumentVoices, writeDefaultVoice } from '../../../src/core/document-voices';
import { DEFAULTS } from '../../../src/core/settings';
import { createEngine } from '../../../src/read-aloud/engine';
import { createVoicePick } from '../../../src/read-aloud/engine/voice-pick';
import { createReadAloudMemorySync } from '../../../src/read-aloud/memory-sync';
import { createReadAloudShortcuts } from '../../../src/ui/read-aloud-shortcuts';
import { VirtualClock } from '../../core/engine/harness';
import { fakeAudio, loadZoteroReadAloud, readerWindow } from './zotero';

const documentKey = 'user/ABCDEFGH';
const paid = 'openrouter::fish-audio/s3-pro';
const free = paid + ':free';
const catalog = [paid, free].flatMap(model => ['Amy', 'Anne', 'Bob'].map(name => ({
  id: model + '#' + name, label: (model === free ? 'S3 Pro (free)' : 'S3 Pro') + ' · ' + name,
  language: name === 'Anne' ? 'fr-FR' : 'en-US', tier: 'openrouter', segmentGranularity: 'sentence', sentenceDelay: 0,
})));
const freeAmy = free + '#Amy', freeBob = free + '#Bob';
const paidAmy = paid + '#Amy', paidBob = paid + '#Bob';

it.each([
  // Free Amy brings the entire free group to the front of the English list.
  [freeAmy, 1, freeBob, [freeAmy]], [freeBob, -1, freeAmy, [freeAmy]],
  [freeBob, 1, paidAmy, [freeAmy]], [paidAmy, -1, freeBob, [freeAmy]],
  [paidBob, 1, freeAmy, [freeAmy]], [freeAmy, -1, paidBob, [freeAmy]],
  [null, 1, freeAmy, [freeAmy]], [null, -1, paidBob, [freeAmy]],
  // A favorite in each group puts the paid group first by label.
  [paidBob, 1, paidAmy, [freeAmy, paidBob]],
] as const)('follows expanded OpenRouter groups from %s in direction %i to %s (#414)', async (from, direction, expected, favorites) => {
  const clock = new VirtualClock();
  const { ReadAloudManager } = loadZoteroReadAloud();
  const manager = new ReadAloudManager({ onStateChange() {}, onRequestSegments() {} });
  const reader = { _iframeWindow: readerWindow(clock), _internalReader: { _readAloudManager: manager, _syncPersistedVoicesToManager() {} } };
  const values = new Map<string, unknown>();
  const prefs = { get: (key: string) => values.get(key), set: (key: string, value: unknown) => { values.set(key, value); } };
  if (from) writeDefaultVoice(prefs, { id: from, lang: 'en' });
  const errors: unknown[] = [];
  const error = (e: unknown) => { errors.push(e); };
  const memory = createReadAloudMemorySync({
    prefs, documentKey: () => documentKey, ownsCatalog: () => true, readers: () => [reader],
    sameVoice: () => false, globalSpeed: () => false, registerObserver() {}, unregisterObserver() {}, error,
  });
  const requests: string[] = [];
  const engine = createEngine({
    clock, exportFunction: fn => fn, waiveXrays: value => value, isDead: () => false,
    cloneInto: value => value, toLocal: value => new Float32Array(value),
    audioSource: () => ({ async getAudio(_, voice: { id: string }, options) {
      if (options?.held) return { audio: null, error: 'not-held' };
      requests.push(voice.id);
      return { audio: fakeAudio(1) };
    } }),
    isPluginVoice: () => true, volume: () => 100, notice() {}, error,
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  const pick = createVoicePick({ engine, favorites: () => favorites, notice() {}, error });
  const keys = createReadAloudShortcuts({
    prefs, getManager: () => manager, getBindings: () => DEFAULTS.shortcuts,
    switchVoice: pick.step, hasVoiceDraft: r => !!pick.draft(r),
  });
  try {
    memory.attach(reader);
    manager._allVoices = engine.catalogVoices(reader, {
      offered: catalog, published: catalog, sources: { openrouter: 'ready' }, zotero: null, rejectedKeys: [],
    });
    pick.attach(reader);
    if (from) {
      manager._resolveVoice();
      manager.activate();
      manager.setSegments(['One.', 'Two.', 'Three.'].map(text => ({ text })), 0, null);
      await clock.advance(100);
      expect(manager.selectedVoiceID).toBe(from);
      requests.length = 0;
    } else pick.choose(reader, { tier: 'openrouter', locale: 'en-US' });

    expect(keys.handleKeyDown({
      key: direction === 1 ? '>' : '<', code: direction === 1 ? 'Period' : 'Comma',
      shiftKey: true, altKey: false, ctrlKey: false, metaKey: false, preventDefault() {}, stopPropagation() {},
    }, () => reader)).toBe(true);
    await clock.advance(1100);
    expect(errors).toEqual([]);
    expect([...new Set(requests)]).toEqual(from ? [expected] : []);
    expect(manager.selectedVoiceID).toBe(expected);
    expect(createDocumentVoices(prefs).get(documentKey)).toMatchObject({ voice: { id: expected, lang: 'en-US' }, manual: true });
  } finally {
    keys.dispose();
    pick.dispose();
    engine.dispose();
    memory.dispose();
  }
});
