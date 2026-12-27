import { expect, it, vi } from 'vitest';
import { createReadingImpact } from '../../src/read-aloud/settings-impact';
import { createProvider } from '../../src/core/providers/factory';
import { openRouterPublicReference } from '../../src/core/providers/openrouter';
import { DEFAULTS, PREF_PREFIX } from '../../src/core/settings';
import { flattenSettings } from '../../src/core/settings-backup';
import { initProviderRows } from '../../src/ui/provider-rows';

const model = 'fish-audio/s3-pro:free';
const own = 'a'.repeat(32), common = 'b'.repeat(32), manual = 'c'.repeat(32);
const id = (speaker: string) => 'openrouter::' + model + '#' + speaker;

it('guards the personal Fish source in All models for a paused reader and a Handoff (#466)', async () => {
  const settings = structuredClone(DEFAULTS);
  settings.fish.apiKey = 'fixture';
  Object.assign(settings.openrouter, { enabled: true, apiKey: 'router', includeOwn: true, includeManual: true, voices: manual });
  const entry = (_id: string) => ({ _id, type: 'tts', state: 'trained', title: 'Voice', languages: ['en'] });
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url).includes('self=true')) return Response.json({ items: [own, common, manual].map(entry) });
    if (String(url).includes('author_id=')) return Response.json({ items: [entry(common)] });
    if (String(url).endsWith('/model/' + manual)) return Response.json(entry(manual));
    if (init?.method === 'POST') return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
    return Response.json({ data: [{ id: model, output_modalities: [{ type: 'speech',
      supported_parameters: { response_format: { values: ['mp3'] } } }] }] });
  };
  const make = () => createProvider('openrouter', settings, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  expect(await make().listVoices()).toHaveLength(4);
  const readers = [id(own), id(common), id(''), id(manual), 'openrouter::demo/voice#eve', 'azure::ava'].map((selectedVoiceID, i) =>
    ({ title: 'Tab ' + i, _internalReader: { _readAloudManager: { active: true, paused: true, selectedVoiceID } } }));
  const impact = createReadingImpact({ readers: () => readers, values: () => flattenSettings(settings),
    title: r => r.title, pending: r => r === readers[5] ? [id(own)] : [],
    publicReference: (ref: string) => openRouterPublicReference(fetch, ref) });
  expect(impact.affectedTabs({ 'fish.apiKey': '', 'shortcuts.speedUp': 'Ctrl+K' })).toEqual(['Tab 0', 'Tab 5']);
  expect(impact.affectedTabs({ 'fish.apiKey': 'fixture' })).toEqual([]);
  expect(impact.affectedTabs({ 'fish.model': 'new' })).toEqual([]);
  settings.openrouter.model = model;
  expect(impact.affectedTabs({ 'fish.apiKey': '' })).toEqual([]);
  expect(impact.affectedTabs({ 'openrouter.includeOwn': false })).toEqual([]);
  settings.openrouter.model = '';

  let input!: () => Promise<void>;
  const box = { value: '', addEventListener: (event: string, fn: typeof input) => { if (event === 'input') input = fn; } };
  const ask = vi.fn(async () => false);
  const rows = initProviderRows({ getElementById: name => name === 'ztts-fish-api-key' ? box : null }, {
    prefs: { get: key => flattenSettings(settings)[key.slice(PREF_PREFIX.length)],
      set: (key, value) => { if (key === PREF_PREFIX + 'fish.apiKey') settings.fish.apiKey = String(value); } },
    affectedPlayers: changes => impact.affectedSessions(changes).map(s => ({ title: s.title,
      close: () => { readers.find(r => r.title === s.title)!._internalReader._readAloudManager.active = false; } })),
    askToClose: ask, warn() {}, readingTabs: () => [], onVoicesChanged() {}, check: async () => ({ ok: true, message: '' }),
    loadModels: async () => [], loadFishModels: async () => ({ ok: false, reason: 'unused' }),
  });
  expect(box.value).toBe('fixture');
  box.value = '';
  await input();
  expect(box.value).toBe('fixture');
  expect(settings.fish.apiKey).toBe('fixture');
  expect((await make().synthesize('Next sentence.', { voice: model + '#' + own, signal: new AbortController().signal })).audio.size).toBe(5);
  ask.mockResolvedValue(true);
  box.value = '';
  await input();
  expect(settings.fish.apiKey).toBe('');
  expect(readers.filter(r => !r._internalReader._readAloudManager.active).map(r => r.title)).toEqual(['Tab 0', 'Tab 5']);
  rows.dispose();
});
