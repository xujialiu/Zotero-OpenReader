import { expect, it, vi } from 'vitest';
import { createMemoryCache } from '../../../src/core/memory-cache';
import { createProvider } from '../../../src/core/providers/factory';
import { ALL_MODELS } from '../../../src/core/providers/model-list';
import type { ProviderId } from '../../../src/core/providers/types';
import { audioIdentity, audioSetup, DEFAULTS } from '../../../src/core/settings';
import { createRemoteInterface, type PendingAudio } from '../../../src/read-aloud/remote-interface';
import { encodeVoiceId } from '../../../src/read-aloud/voice-catalog';
import { initVoiceBrowserRows, VOICE_BROWSER_IDS } from '../../../src/ui/voice-browser-rows';

const sentence = { text: 'The same speech request.' };
const models = {
  compatible: ['demo/one-tts:free', 'demo/two-tts'],
  mimo: ['mimo-v2.5-tts', 'mimo-v3-tts'],
  fish: ['s3-pro-free', 's3-pro'],
};

function fixture(id: keyof typeof models) {
  const settings = structuredClone(DEFAULTS);
  settings.compatible.baseURL = 'https://one.invalid/v1/';
  Object.assign(settings[id], { enabled: true, apiKey: 'fixture', voices: id === 'fish' ? '' : 'Mia' });
  settings.fish.includeOfficial = false;
  settings.fish.includeOwn = true;
  const posts: string[] = [];
  let listed = models[id];
  let delay: Promise<void> | undefined;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: listed.map(model => id === 'fish'
      ? { id: 'fish-audio/' + model, architecture: { modality: 'text->speech' } } : { id: model }) });
    if (String(url).includes('self=true')) return Response.json({ items: [] });
    if (init?.method !== 'POST') throw Error('Unexpected request');
    posts.push(JSON.parse(String(init.body)).model ?? new Headers(init.headers).get('model'));
    await delay;
    if (id === 'fish') return new Response('data: {"audio_base64":"YQ=="}\n\n');
    if (id === 'mimo') return Response.json({ choices: [{ message: { audio: { data: 'YQ==' } } }] });
    return new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });
  };
  const make = () => createProvider(id, settings, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const pick = async (filter: string, model = models[id][0]) => {
    settings[id].model = filter;
    const rows = await make().listVoices();
    const row = filter === ALL_MODELS || !filter.trim() ? rows.find(v => v.label.startsWith(model + ' · '))! : rows[0];
    return { id: encodeVoiceId(id, row.id), locale: row.locale };
  };
  const cache = createMemoryCache({ maxBytes: 1024 });
  const pendingAudio: PendingAudio = new Map();
  const identity = (provider: ProviderId, voice: string) => audioIdentity(settings, provider, voice, fetch);
  const reader = (version = 'v1') => createRemoteInterface({
    listCatalog: async () => [], getProvider: make, cache: () => cache, pendingAudio,
    cacheVersion: provider => version + '|' + audioSetup(settings, provider),
    audioIdentity: (provider, voice) => version + '|' + identity(provider, voice),
  });
  return { make, reader, pick, settings, posts, identity, cache,
    setModels: (next: string[]) => { listed = next; }, hold: (gate: Promise<void>) => { delay = gate; } };
}

it.each(['fish', 'mimo', 'compatible'] as const)('reuses %s audio across explicit picks in either Model mode (#429)', async id => {
  const f = fixture(id), [first, second] = models[id];
  const read = async (filter: string, model = first) => {
    const selected = await f.pick(filter, model);
    expect((await f.reader().getAudio(sentence, selected)).audio).toBeTruthy();
  };
  await read(first);
  await read(first);
  await read(ALL_MODELS);
  await read(ALL_MODELS, second);
  await read(second);
  await read(first);
  expect(f.posts).toEqual([first, second]);
});

it('shares pending and held speech only for the current listed pair, including after a blank Model pick (#429)', async () => {
  const f = fixture('compatible'), [first, second] = models.compatible;
  let release!: () => void;
  f.hold(new Promise<void>(resolve => { release = resolve; }));
  const raw = await f.pick(first);
  const request = f.reader().getAudio(sentence, raw);
  await vi.waitFor(() => expect(f.posts).toEqual([first]));
  const scoped = await f.pick('');
  const other = f.reader().getAudio(sentence, scoped);
  const held = f.reader().getAudio(sentence, scoped, { held: true });
  release();
  const results = await Promise.all([request, other, held]);
  expect(f.posts).toEqual([first]);
  expect(results[1].audio).toBe(results[0].audio);
  expect(results[2].audio).toBe(results[0].audio);
  expect((await f.reader().getAudio(sentence, raw)).audio).toBeNull();
  f.setModels([second]);
  await f.pick(ALL_MODELS, second);
  expect((await f.reader().getAudio(sentence, scoped)).audio).toBeNull();
  await f.pick(second);
  expect((await f.reader().getAudio(sentence, scoped)).audio).toBeNull();
  expect(f.posts).toEqual([first]);
});

it('keeps server, version and text distinct and forgets a bad clip under either spelling (#429)', async () => {
  const f = fixture('compatible'), first = models.compatible[0];
  const raw = await f.pick(first);
  await f.reader().getAudio(sentence, raw);
  const scoped = await f.pick('   ');
  await f.reader().forget(sentence, scoped);
  await f.reader().getAudio(sentence, await f.pick(first));
  expect(f.posts).toHaveLength(2);
  f.settings.compatible.baseURL = 'https://one.invalid';
  await f.reader().getAudio(sentence, await f.pick(ALL_MODELS));
  expect(f.posts).toHaveLength(2);
  f.settings.compatible.baseURL = 'https://two.invalid';
  const here = await f.pick(ALL_MODELS);
  expect((await f.reader().getAudio(sentence, scoped)).audio).toBeNull();
  await f.reader().getAudio(sentence, here);
  await f.reader('v2').getAudio(sentence, here);
  await f.reader().getAudio({ text: 'A different sentence.' }, here);
  f.cache.clear();
  await f.reader().getAudio(sentence, here);
  expect(f.posts).toHaveLength(6);
});

it('preserves Fish language cues when the speaker moves between Model modes (#429)', async () => {
  const f = fixture('fish');
  const raw = await f.pick(models.fish[0]);
  const text = { text: '100 exp' };
  await f.reader().getAudio(text, { ...raw, locale: 'en-US' });
  const scoped = await f.pick(ALL_MODELS);
  await f.reader().getAudio(text, { ...scoped, locale: 'en-US' });
  await f.reader().getAudio(text, { ...scoped, locale: 'en-GB' });
  expect(f.posts).toHaveLength(2);
});

class Control {
  children: Control[] = [];
  click?: () => void;
  addEventListener(type: string, fn: () => void) { if (type === 'click') this.click = fn; }
  setAttribute() {}
  appendChild(child: Control) { this.children.push(child); }
  replaceChildren(...children: Control[]) { this.children = children; }
}

it('replays a Compatible sample after an explicit pick of the same pair in All models (#429)', async () => {
  const f = fixture('compatible'), [first, second] = models.compatible;
  const column = new Control();
  const play = vi.fn(async (_audio: Blob, _rate: number, done: (error: Error | null) => void) => done(null));
  const rows = initVoiceBrowserRows({
    getElementById: id => id === VOICE_BROWSER_IDS.voices ? column : null,
    createElementNS: () => new Control(),
  }, {
    prefs: { get: () => undefined, set() {} },
    listCatalog: async () => [{ provider: 'compatible', voices: await f.make().listVoices() }],
    sampleSetup: id => audioSetup(f.settings, id),
    audioIdentity: f.identity,
    synthesizeSample: async (_id, voice, text, shouldSubmit) => (await f.make().synthesize(text, { voice, shouldSubmit, signal: new AbortController().signal })).audio,
    player: { play, setRate() {}, stop() {} },
  });
  for (const filter of [first, '', second, ALL_MODELS]) {
    f.settings.compatible.model = filter;
    await rows.load();
    column.children[0].children[0].click!();
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  rows.dispose();
  expect(play).toHaveBeenCalledTimes(4);
  expect(f.posts).toEqual([first, second]);
});
