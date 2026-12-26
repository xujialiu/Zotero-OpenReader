import { expect, it } from 'vitest';
import { createProvider } from '../../src/core/providers/factory';
import { DEFAULTS, type PrefsBackend } from '../../src/core/settings';
import { createDocumentVoices, parseVoice, readDefaultVoice, writeDefaultVoice } from '../../src/core/document-voices';
import { createBackup, serializeBackup, parseBackup, applyBackup } from '../../src/core/settings-backup';
import { mergeSharedSettings } from '../../src/core/settings-sync';

function prefs(): PrefsBackend {
  const map = new Map<string, unknown>();
  return { get: k => map.get(k), set: (k, v) => { map.set(k, v); }, keys: prefix => [...map.keys()].filter(k => k.startsWith(prefix)) };
}

async function voices(length: number, model = 'demo-tts') {
  const s = { ...DEFAULTS, compatible: { ...DEFAULTS.compatible, baseURL: 'https://fixture.invalid', voices: 'x'.repeat(length) } };
  return createProvider('compatible', s, { fetch: async () => Response.json({ data: [{ id: model }] }),
    getWebSocket: () => WebSocket, newRequestId: () => '' }).listVoices();
}

it.each([[2020, 'demo-tts'], [2021, 'demo-tts'], [2036, '模型/tts:free']] as const)('round trips a %i-character speaker on %s (#467)', async (length, model) => {
  const [v] = await voices(length, model);
  const choice = { id: 'compatible::' + v.id, lang: v.locale };
  const a = prefs(), b = prefs(), doc = 'user/ABCDEFGH';
  writeDefaultVoice(a, choice);
  const original = createDocumentVoices(a, () => 123).choose(doc, choice);
  const file = createBackup(a);
  expect(file.settings['documentVoices.' + doc]).toBeDefined();
  applyBackup(b, parseBackup(serializeBackup(file)), 234);
  expect(readDefaultVoice(b)).toEqual(choice);
  expect(createDocumentVoices(b).open(doc)).toEqual({ ...original, ts: 234 });
  const shared = mergeSharedSettings({ values: file.settings, stamps: {}, machine: 'A' }, []);
  const restored = mergeSharedSettings({ values: {}, stamps: {}, machine: 'B' }, shared.items);
  expect(restored.adopt.find(i => i.key === 'documentVoices.' + doc)?.value).toBe(JSON.stringify(original));
});

it('keeps the raw ID limit and admits only bounded canonical Model qualifiers (#467)', async () => {
  expect((await voices(2037)).length).toBe(0);
  expect((await voices(1, 'tts' + 'z'.repeat(2048))).length).toBe(0);
  const scope = 'compatible::@' + 'a'.repeat(24) + ':';
  for (const prefix of ['compatible::', scope + '@model/%xx/', scope + '@model//', 'azure::@model/tts/']) {
    expect(parseVoice({ id: prefix + 'v'.repeat(2037), lang: 'mul' })).toBeNull();
  }
});
