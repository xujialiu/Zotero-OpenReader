import { expect, it } from 'vitest';
import { createDocumentVoices, readDefaultVoice } from '../../src/core/document-voices';
import type { PrefsBackend } from '../../src/core/settings';
import { createReadAloudMemorySync } from '../../src/read-aloud/memory-sync';
import { browserVoices, defaultVoiceRows, initVoiceBrowserRows, VOICE_BROWSER_IDS } from '../../src/ui/voice-browser-rows';
import { loadZoteroReadAloud } from './engine/zotero';
import { localeReader } from './locale-reader';

const key = 'user/VOICE001';

async function pickDocumentVoice(prefs: PrefsBackend) {
  const { ReadAloudManager } = loadZoteroReadAloud();
  const standard = [{ voices: { b: { label: 'B' } }, locales: { 'en-GB': ['b'] }, segmentGranularity: 'sentence' }];
  const manager = new ReadAloudManager({
    remoteInterface: { getVoices: async () => ({ voices: { standard } }) },
    onStateChange() {},
  });
  manager.setLanguage('en');
  await manager.loadVoices(true);
  const reader = { _internalReader: { _readAloudManager: manager, _syncPersistedVoicesToManager() {} } };
  const memory = createReadAloudMemorySync({
    prefs, documentKey: () => key, ownsCatalog: () => true, readers: () => [reader],
    sameVoice: () => false, globalSpeed: () => false,
    registerObserver() {}, unregisterObserver() {}, error(e) { throw e; },
  });
  memory.attach(reader);
  manager.selectVoice('b');
  memory.dispose();
}

class Control {
  textContent = '';
  children: Control[] = [];
  click?: () => void;
  addEventListener(event: string, fn: () => void) { if (event === 'click') this.click = fn; }
  setAttribute() {}
  appendChild(child: Control) { this.children.push(child); }
  replaceChildren(...children: Control[]) { this.children = children; }
}

async function pickDefaultVoice(prefs: PrefsBackend) {
  const column = new Control();
  const browser = initVoiceBrowserRows({
    getElementById: id => id === VOICE_BROWSER_IDS.voices ? column : null,
    createElementNS: () => new Control(),
  }, {
    prefs, listCatalog: async () => [],
    listZoteroVoices: async () => [{ id: 'b', label: 'B', locale: 'en-GB', tier: 'standard' }],
    synthesizeSample: async () => { throw new Error('Unexpected sample'); },
    player: { async play() {}, setRate() {}, stop() {} },
  });
  await browser.load();
  column.children[0].children.find(button => button.textContent === 'B')!.click!();
  browser.dispose();
}

it.each(['Document voice', 'Global default voice'])('keeps a single-Language %s through catalog changes (#608)', async scope => {
  const values = new Map<string, unknown>();
  const prefs: PrefsBackend = { get: name => values.get(name), set: (name, value) => { values.set(name, value); } };
  const manual = scope === 'Document voice';
  if (manual) await pickDocumentVoice(prefs);
  else await pickDefaultVoice(prefs);

  const saved = createDocumentVoices(prefs).open(key)!;
  expect(saved).toMatchObject({ manual, voice: { id: 'b', lang: 'en-GB' } });
  expect(readDefaultVoice(prefs)).toEqual(manual ? null : saved.voice);

  const added = localeReader(saved.voice.lang, ['en-US', 'en-GB']);
  await added.play();
  expect(added.speech).toEqual(['en-GB']);

  const replaced = localeReader(saved.voice.lang, ['en-US']);
  await replaced.play();
  expect(replaced.problem()).toEqual({ kind: 'unavailable', id: 'b' });
  expect(replaced.speech).toEqual([]);
});

it('limits the Multilingual fallback to unqualified defaults (#608)', () => {
  const id = 'en-US-AvaMultilingualNeural';
  const rows = browserVoices([{ provider: 'azure', voices: [{ id, label: 'Ava', locale: 'mul' }] }]);
  const encoded = 'azure::' + id;
  expect(defaultVoiceRows(rows, { id: encoded, lang: 'en-GB' })).toEqual([]);
  expect(defaultVoiceRows(rows, { id: encoded, lang: 'en' })).toEqual(rows);
  expect(defaultVoiceRows(rows, { id: encoded, lang: 'mul' })).toEqual(rows);
});
