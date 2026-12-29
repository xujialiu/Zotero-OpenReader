import { migrateMiMoChoices } from '../../src/core/mimo-migration';
import { expect, it } from 'vitest';
import { createDocumentVoices, readDefaultVoice } from '../../src/core/document-voices';
import { createProvider } from '../../src/core/providers/factory';
import { ALL_MODELS } from '../../src/core/providers/model-list';
import { DEFAULTS, PREF_PREFIX as P } from '../../src/core/settings';
import { applyBackup, BACKUP_FORMAT, createBackup, parseBackup, serializeBackup } from '../../src/core/settings-backup';
import { mergeSharedSettings } from '../../src/core/settings-sync';

const model = 'mimo-v2.5-tts', literal = '@model/' + model + '/Mia';
const raw = 'mimo::' + literal;
const favorite = 'readAloud.favoriteVoices', global = 'readAloud.defaultVoice';
const doc = 'user/ABCDEFGH', key = 'documentVoices.' + doc;
const choice = { id: raw, lang: 'mul' };
const original = {
  'mimo.model': model, 'mimo.voices': literal, [global]: JSON.stringify(choice),
  [favorite]: JSON.stringify(['system::Ava', raw]), [key]: JSON.stringify({ voice: choice, manual: true, ts: 12 }),
};

function preferences(data: Record<string, string> = {}) {
  const values = new Map<string, unknown>(Object.entries(data).map(([k, v]) => [P + k, v]));
  return {
    get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v); },
    keys: (prefix: string) => [...values.keys()].filter(k => k.startsWith(prefix)),
  };
}

async function checkChoice(prefs: ReturnType<typeof preferences>, available: boolean, ts: number) {
  const saved = createDocumentVoices(prefs).get(doc)!;
  expect(saved).toMatchObject({ manual: true, ts, voice: { lang: 'mul' } });
  expect(readDefaultVoice(prefs)).toEqual(saved.voice);
  expect(JSON.parse(String(prefs.get(P + favorite)))).toEqual(['system::Ava', saved.voice.id]);
  const posts: string[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ data: [{ id: model }] });
    posts.push(JSON.parse(String(init.body)).audio.voice);
    return Response.json({ choices: [{ message: { audio: { data: 'YQ==' } } }] });
  };
  const make = (model: string) => createProvider('mimo', { ...DEFAULTS,
    mimo: { ...DEFAULTS.mimo, model, voices: 'Mia', apiKey: 'fixture' },
  }, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const all = make(ALL_MODELS), rows = await all.listVoices();
  const voice = saved.voice.id.slice('mimo::'.length), signal = new AbortController().signal;
  expect(rows.some(v => v.id === voice)).toBe(available);
  if (available) await all.synthesize('Read.', { voice, signal });
  else await expect(all.synthesize('Read.', { voice, signal })).rejects.toMatchObject({ kind: 'unavailable-choice' });
  await expect(make(model).synthesize('Read.', { voice, signal })).rejects.toMatchObject({ kind: 'unavailable-choice' });
  expect(posts).toEqual(available ? ['Mia'] : []);
}

it.each([
  ['1.18.1', literal, false], ['1.17.9', 'Mia', false], ['1.17.10-beta5', 'Mia', true],
  ['1.18.1', 'Mia', true], [undefined, 'Mia', true],
] as const)('protects MiMo backup choices only with evidence (%s, %s, #649)', async (pluginVersion, voices, available) => {
  const backup = parseBackup(JSON.stringify({
    format: BACKUP_FORMAT, version: 1, pluginVersion, settings: { ...original, 'mimo.voices': voices },
  }));
  const prefs = preferences();
  applyBackup(prefs, backup, 100);
  await checkChoice(prefs, available, 100);
  const restored = parseBackup(serializeBackup(createBackup(prefs)));
  expect(restored.settings[key]).toBe(prefs.get(P + key));
});

it.each(['', 'scopedVoices.'])('keeps MiMo collision evidence from the sending settings (%s, #649)', async prefix => {
  const incoming = Object.entries(original).map(([key, value]) => ({
    key: key.startsWith('mimo.') ? key : prefix + key, value, ts: 12, by: 'A',
  }));
  const plan = mergeSharedSettings({ values: {}, stamps: {}, machine: 'B' }, incoming);
  const prefs = preferences(Object.fromEntries(plan.adopt.map(item => [item.key, String(item.value)])));
  await checkChoice(prefs, false, 12);
});

it('can finish an interrupted MiMo migration without changing a new choice or a document timestamp (#649)', async () => {
  const record = JSON.stringify({ voice: choice, manual: true, ts: 12, shared: 12 });
  const memory = 'readAloud.memory';
  const prefs = preferences({ ...original, [key]: record, [memory]: JSON.stringify({ speed: 1.2, voice: choice }) });
  expect(() => migrateMiMoChoices({ ...prefs, set(k, v) {
    if (k !== P + key) prefs.set(k, v);
  } })).toThrow();
  migrateMiMoChoices(prefs);
  const saved = readDefaultVoice(prefs);
  expect(JSON.parse(String(prefs.get(P + memory)))).toEqual({ speed: 1.2, voice: saved });
  expect(JSON.parse(String(prefs.get(P + key)))).toEqual({ voice: saved, manual: true, ts: 12, shared: 12 });
  prefs.set(P + 'mimo.voices', 'Mia');
  prefs.set(P + 'mimo.model', ALL_MODELS);
  migrateMiMoChoices(prefs);
  await checkChoice(prefs, false, 12);
  const documents = createDocumentVoices(prefs, () => 23);
  const newPick = documents.choose(doc, choice);
  prefs.set(P + 'mimo.voices', literal);
  migrateMiMoChoices(prefs);
  expect(documents.get(doc)).toEqual(newPick);
});

it('preserves explicit MiMo tags and unrelated records while guarding a full-length old name (#649)', () => {
  const long = raw.padEnd(2048, 'x');
  const marked = 'mimo::@model//p,' + literal;
  const names = [marked, 'mimo::@model//v,' + literal, 'mimo::Mia', 'system::Ava'];
  const unchanged = JSON.stringify({ id: marked, lang: 'mul' });
  const list = JSON.stringify([...names, long]);
  const prefs = preferences({ ...original, 'mimo.voices': literal + ',' + long.slice(6), [global]: unchanged, [favorite]: list });
  migrateMiMoChoices(prefs);
  expect(prefs.get(P + global)).toBe(unchanged);
  const guarded = String(prefs.get(P + favorite));
  expect(guarded.length).toBe(list.length);
  expect(JSON.parse(guarded).slice(0, -1)).toEqual(names);
  const id = JSON.parse(guarded).at(-1);
  expect(id).not.toBe(long);
  const documents = createDocumentVoices(prefs);
  expect(documents.choose(doc, { id, lang: 'mul' })).toEqual(documents.get(doc));
});
