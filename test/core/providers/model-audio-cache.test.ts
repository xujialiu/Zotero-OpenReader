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

function fixture(id: keyof typeof models, newAbortController?: () => AbortController | null) {
  const settings = structuredClone(DEFAULTS);
  settings.compatible.baseURL = 'https://one.invalid/v1/';
  Object.assign(settings[id], { enabled: true, apiKey: 'fixture', voices: id === 'fish' ? '' : 'Mia' });
  settings.fish.includeOfficial = false;
  settings.fish.includeOwn = true;
  const posts: string[] = [];
  let listed = models[id];
  let delay: Promise<void> | undefined;
  const listings: (AbortSignal | undefined)[] = [];
  let discovery: Promise<void | number> | undefined;
  let foreground: Promise<unknown> | undefined;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method !== 'POST') {
      const status = await discovery;
      if (status) return new Response(null, { status });
    }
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
  const reader = (version = 'v1', catalogTimeoutMs?: number) => createRemoteInterface({
    listCatalog: async () => [], cache: () => settings.cacheAudio ? cache : undefined, pendingAudio, catalogTimeoutMs,
    newAbortController,
    getProvider() {
      const provider = make();
      return {
        ...provider,
        async listVoices(options) {
          listings.push(options?.signal);
          if (foreground) await foreground;
          return provider.listVoices(options);
        },
      };
    },
    cacheVersion: provider => version + '|' + audioSetup(settings, provider),
    audioIdentity: (provider, voice) => version + '|' + identity(provider, voice),
  });
  return { make, reader, pick, settings, posts, identity, cache, listings,
    holdForeground: (gate: Promise<unknown>) => { foreground = gate; },
    holdDiscovery: (gate: Promise<void | number>) => { discovery = gate; },
    setModels: (next: string[]) => { listed = next; }, hold: (gate: Promise<void>) => { delay = gate; } };
}

for (const id of ['compatible', 'mimo', 'fish'] as const) {
  for (const aggregate of [false, true]) {
    const filter = aggregate ? ALL_MODELS : models[id][0];
    it.each(['pending', 'cached'])('shares ' + id + ' ' + filter + ' %s speech across discovery (#527)', async phase => {
      // A different factory session supplied the retained reader's exact choice.
      const saved = await fixture(id).pick(filter);
      const f = fixture(id);
      f.settings[id].model = filter;
      let release!: () => void;
      if (phase === 'pending') f.hold(new Promise<void>(resolve => { release = resolve; }));
      const first = f.reader().getAudio(sentence, saved);
      if (phase === 'pending') await vi.waitFor(() => expect(f.posts).toHaveLength(1));
      else await first;
      const listed = await f.pick(filter);
      expect(listed).toEqual(saved);
      const second = f.reader().getAudio(sentence, listed);
      release?.();
      const [a, b] = await Promise.all([first, second]);
      expect(a.audio).toBeTruthy();
      expect(b.audio).toBe(a.audio);
      expect(f.posts).toEqual([models[id][0]]);
    });
  }
}

function delayedList() {
  let release!: (status?: number) => void;
  const wait = new Promise<number | void>(resolve => { release = resolve; });
  return { wait, release };
}

it.each(['compatible', 'mimo', 'fish'] as const)('shares one cold %s listing and validates the saved pair for both readers (#527)', async id => {
  const saved = await fixture(id).pick(ALL_MODELS);
  const f = fixture(id), gate = delayedList();
  f.settings[id].model = ALL_MODELS;
  f.holdDiscovery(gate.wait);
  expect((await f.reader().getAudio(sentence, saved, { held: true })).error).toBe('not-held');
  expect(f.listings).toHaveLength(0);
  const a = f.reader().getAudio(sentence, saved);
  const b = f.reader().getAudio(sentence, saved);
  expect(f.posts).toEqual([]);
  gate.release();
  const [first, second] = await Promise.all([a, b]);
  expect(first.audio).toBeTruthy();
  expect(second.audio).toBe(first.audio);
  expect(f.posts).toEqual([models[id][0]]);
  expect(f.listings).toHaveLength(1);
});

it.each([429, 503])('releases failed cold discovery after HTTP %i so the next Play can retry (#527)', async status => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible'), gate = delayedList();
  f.holdDiscovery(gate.wait);
  const read = () => f.reader().getAudio(sentence, saved);
  const both = Promise.all([read(), read()]);
  gate.release(status);
  const error = status === 429 ? 'quota-exceeded' : 'unknown';
  expect((await both).map(answer => answer.error)).toEqual([error, error]);
  expect(f.posts).toEqual([]);
  f.holdDiscovery(Promise.resolve());
  expect((await read()).audio).toBeTruthy();
  expect(f.posts).toHaveLength(1);
  expect(f.listings).toHaveLength(2);
});

it.each(['first', 'second', 'both'])('cancels only the requested waits during cold discovery: %s (#527)', async stop => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible', () => new AbortController()), gate = delayedList();
  f.holdDiscovery(gate.wait);
  const a = new AbortController(), b = new AbortController();
  const read = (signal?: AbortSignal) => f.reader().getAudio(sentence, saved, { signal });
  const first = read(a.signal), second = read(b.signal);
  if (stop !== 'second') a.abort();
  if (stop !== 'first') b.abort();
  if (a.signal.aborted) expect((await first).error).toBe('network');
  if (b.signal.aborted) expect((await second).error).toBe('network');
  expect.soft(f.listings.map(s => s?.aborted)).toEqual([stop === 'both']);
  gate.release();
  const replies = await Promise.all([first, second]);
  expect(replies.map(r => !!r.audio)).toEqual([!a.signal.aborted, !b.signal.aborted]);
  expect(f.posts).toHaveLength(stop === 'both' ? 0 : 1);
  if (stop === 'both') {
    expect((await read()).audio).toBeTruthy();
    expect(f.listings).toHaveLength(2);
  }
});

it('lets a second reader finish cold discovery after the first times out (#527)', async () => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible'), gate = delayedList();
  f.holdDiscovery(gate.wait);
  const first = f.reader('v1', 10).getAudio(sentence, saved);
  const second = f.reader().getAudio(sentence, saved);
  expect((await first).error).toBe('network');
  gate.release();
  expect((await second).audio).toBeTruthy();
  expect(f.posts).toHaveLength(1);
  expect(f.listings).toHaveLength(1);
});

it('ignores a late list after the last wait expires without a chrome AbortController (#527)', async () => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible', () => null), gate = delayedList();
  f.holdDiscovery(gate.wait);
  expect((await f.reader('v1', 10).getAudio(sentence, saved)).error).toBe('network');
  gate.release();
  await new Promise<void>(resolve => setImmediate(resolve));
  f.setModels([models.compatible[1]]);
  expect((await f.reader().getAudio(sentence, saved)).audio).toBeNull();
  expect(f.listings).toHaveLength(2);
  expect(f.posts).toEqual([]);
});

it.each(['compatible', 'mimo', 'fish'] as const)('plays an already listed %s choice before a slower validation ends (#527)', async id => {
  const saved = await fixture(id).pick(ALL_MODELS);
  const f = fixture(id), gate = delayedList();
  f.settings[id].model = ALL_MODELS;
  f.settings.cacheAudio = false;
  // Fish shares its transport with the background list. Hold the foreground
  // caller alone so the other list can publish with every Provider.
  f.holdForeground(gate.wait);
  const submitted = vi.fn();
  const first = f.reader().getAudio(sentence, saved, { onRequest: submitted });
  await f.make().listVoices();
  const second = f.reader().getAudio(sentence, saved, { onRequest: submitted });
  await new Promise<void>(resolve => setImmediate(resolve));
  expect.soft(f.posts).toEqual([models[id][0]]);
  gate.release();
  const [a, b] = await Promise.all([first, second]);
  expect(b.audio).toBeTruthy();
  expect(a.audio).toBe(b.audio);
  expect(submitted).toHaveBeenCalledTimes(2);
  expect(f.posts).toHaveLength(1);
  // The overlapping answer does not turn caching back on for a replay.
  await f.reader().getAudio(sentence, saved);
  expect(f.posts).toHaveLength(2);
});

it.each(['cache hit', 'removed', 'canceled', 'discarded', 'forgotten', 'new version'])(
  'rechecks overlapping audio after cold discovery: %s (#527)', async mode => {
    const saved = await fixture('compatible').pick(ALL_MODELS);
    const f = fixture('compatible'), gate = delayedList();
    f.settings.cacheAudio = mode === 'cache hit';
    if (mode === 'cache hit') {
      const raw = await f.pick(models.compatible[0]);
      await f.reader().getAudio(sentence, raw);
      f.settings.compatible.model = ALL_MODELS;
    }
    f.holdDiscovery(gate.wait);
    let wanted = true;
    const a = f.reader().getAudio(sentence, saved, { shouldSubmit: () => wanted });
    f.holdDiscovery(Promise.resolve());
    await f.make().listVoices();
    const b = f.reader(mode === 'new version' ? 'v2' : 'v1').getAudio(sentence, saved, { withDiscard: true });
    let ready = false;
    void b.then(() => { ready = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect.soft(ready).toBe(true);
    expect.soft(f.posts).toHaveLength(1);
    if (mode === 'removed') {
      f.setModels([models.compatible[1]]);
      await f.make().listVoices();
    }
    if (mode === 'canceled') wanted = false;
    if (mode === 'discarded' && ready) (await b).discard!();
    if (mode === 'forgotten') await f.reader().forget(sentence, saved);
    gate.release();
    const [first, second] = await Promise.all([a, b]);
    expect(second.audio).toBeTruthy();
    if (mode === 'removed' || mode === 'canceled') expect(first.audio).toBeNull();
    else if (mode === 'cache hit') expect(first.audio).toBe(second.audio);
    else expect(first.audio).not.toBe(second.audio);
    expect(f.posts).toHaveLength(['discarded', 'forgotten', 'new version'].includes(mode) ? 2 : 1);
  },
);

it('keeps the exact overlapping speech across an unrelated version and preparation (#527)', async () => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible'), gate = delayedList();
  f.settings.cacheAudio = false;
  f.holdDiscovery(gate.wait);
  const first = f.reader().getAudio(sentence, saved);
  f.holdDiscovery(Promise.resolve());
  await f.make().listVoices();
  const current = await f.reader().getAudio(sentence, saved);
  const other = await f.reader('v2').getAudio(sentence, saved);
  const preparing = await f.reader().getAudio(sentence, saved, { signal: new AbortController().signal });
  expect(other.audio).not.toBe(current.audio);
  expect(preparing.audio).not.toBe(current.audio);
  gate.release();
  expect((await first).audio).toBe(current.audio);
  expect(f.posts).toHaveLength(3);
});

it.each([false, true])('checks remaining demand before joining a cold request, another reader waiting: %s (#527)', async live => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible', () => new AbortController()), gate = delayedList();
  f.holdDiscovery(gate.wait);
  let wanted = true;
  const first = f.reader().getAudio(sentence, saved, { shouldSubmit: () => wanted });
  const second = live ? f.reader().getAudio(sentence, saved) : undefined;
  wanted = false;
  f.holdDiscovery(Promise.resolve());
  const third = f.reader().getAudio(sentence, saved);
  expect(f.listings[0]?.aborted).toBe(!live);
  expect(f.listings).toHaveLength(live ? 1 : 2);
  gate.release();
  expect((await first).audio).toBeNull();
  const result = await third;
  expect(result.audio).toBeTruthy();
  if (second) expect((await second).audio).toBe(result.audio);
  expect(f.posts).toHaveLength(1);
});

it('keeps a published choice usable if the outstanding foreground list fails (#470, #527)', async () => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible'), gate = delayedList();
  f.holdDiscovery(gate.wait);
  const first = f.reader().getAudio(sentence, saved);
  f.holdDiscovery(Promise.resolve());
  await f.make().listVoices();
  const second = f.reader().getAudio(sentence, saved);
  gate.release(503);
  expect((await first).error).toBe('unknown');
  expect((await second).audio).toBeTruthy();
  expect(f.posts).toHaveLength(1);
});

it('keeps a newer removal when two cold readers finish an older listing (#527)', async () => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible'), gate = delayedList();
  f.holdDiscovery(gate.wait);
  const a = f.reader().getAudio(sentence, saved), b = f.reader().getAudio(sentence, saved);
  f.holdDiscovery(Promise.resolve());
  f.setModels([models.compatible[1]]);
  await f.make().listVoices();
  f.setModels(models.compatible);
  gate.release();
  expect((await Promise.all([a, b])).map(answer => answer.audio)).toEqual([null, null]);
  expect(f.posts).toEqual([]);
});

it.each(['account', 'headers', 'server', 'voices'])('discards a late cold listing after a change of %s (#527)', async change => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible'), gate = delayedList();
  f.holdDiscovery(gate.wait);
  const stale = f.reader().getAudio(sentence, saved);
  const current = fixture('compatible');
  for (const setup of [f.settings.compatible, current.settings.compatible]) {
    if (change === 'account') setup.apiKey = 'other-fixture';
    if (change === 'headers') setup.headers = 'X-Source: other';
    if (change === 'server') setup.baseURL = 'https://two.invalid';
    if (change === 'voices') setup.voices = 'Mia,Nova';
  }
  f.holdDiscovery(Promise.resolve());
  const selected = await current.pick(ALL_MODELS);
  expect((await f.reader().getAudio(sentence, selected)).audio).toBeTruthy();
  gate.release();
  expect((await stale).audio).toBeNull();
  expect(f.listings).toHaveLength(2);
  expect(f.posts).toHaveLength(1);
});

it('keeps a fresh account independent while the previous cold request waits for the cache (#527)', async () => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible'), gate = delayedList();
  f.cache.match = async () => { await gate.wait; return null; };
  const stale = f.reader().getAudio(sentence, saved);
  await new Promise<void>(resolve => setImmediate(resolve));
  f.settings.compatible.apiKey = 'other-fixture';
  const current = f.reader().getAudio(sentence, saved);
  await new Promise<void>(resolve => setImmediate(resolve));
  gate.release();
  expect((await stale).audio).toBeNull();
  expect((await current).audio).toBeTruthy();
  expect(f.listings).toHaveLength(2);
  expect(f.posts).toHaveLength(1);
});

it('checks a cold aggregate pair before reuse and never submits after Stop (#527)', async () => {
  const saved = await fixture('compatible').pick(ALL_MODELS);
  const f = fixture('compatible');
  const raw = await f.pick(models.compatible[0]);
  expect((await f.reader().getAudio(sentence, raw)).audio).toBeTruthy();
  f.settings.compatible.model = '';
  f.setModels([models.compatible[1]]);
  expect((await f.reader().getAudio(sentence, saved)).audio).toBeNull();
  expect(f.posts).toHaveLength(1);

  const fresh = fixture('compatible');
  let release!: () => void;
  fresh.holdDiscovery(new Promise<void>(resolve => { release = resolve; }));
  let wanted = true;
  const waiting = fresh.reader().getAudio(sentence, saved, { shouldSubmit: () => wanted });
  await new Promise<void>(resolve => setImmediate(resolve));
  wanted = false;
  release();
  expect((await waiting).audio).toBeNull();
  expect(fresh.posts).toEqual([]);
  expect((await fresh.reader().getAudio(sentence, saved)).audio).toBeTruthy();
  expect(fresh.posts).toHaveLength(1);
});

it.each(['removed', 'address'])('rechecks the target while a cached reply is pending: %s (#527)', async change => {
  const f = fixture('compatible');
  const saved = await f.pick(ALL_MODELS);
  await f.reader().getAudio(sentence, saved);
  const lookup = f.cache.match.bind(f.cache);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  f.cache.match = async key => { await wait; return lookup(key); };
  const reply = f.reader().getAudio(sentence, saved);
  if (change === 'removed') f.setModels([models.compatible[1]]);
  else f.settings.compatible.baseURL = 'https://two.invalid';
  await f.make().listVoices();
  release();
  expect((await reply).audio).toBeNull();
  expect(f.posts).toHaveLength(1);
});

it('keeps a literal and its namesake pair separate in the cold and populated caches (#468, #527)', async () => {
  const f = fixture('compatible'), [model] = models.compatible;
  const literal = '@model/' + encodeURIComponent(model) + '/Mia';
  f.settings.compatible.voices = 'Mia,' + literal;
  const raw = await f.pick(model);
  const scope = raw.id.slice(0, -'Mia'.length);
  const speaker = { ...raw, id: 'compatible::' + (await f.make().listVoices())[1].id };
  const read = async (id: string) => (await f.reader().getAudio(sentence, { id, locale: 'mul' })).audio;
  const literalAudio = await read(speaker.id);
  expect(literalAudio).toBeTruthy();
  expect(await read(scope + '@model//v/' + literal)).toBeNull();
  const pair = await f.pick(ALL_MODELS);
  expect(await read(speaker.id)).toBeNull();
  expect(await read(scope + literal)).toBeNull();
  expect(await read(scope + '@model//p/' + literal.slice('@model/'.length))).toBeNull();
  const pairAudio = await read(pair.id);
  expect(pairAudio).toBeTruthy();
  expect(pairAudio).not.toBe(literalAudio);
  // Back to a concrete Model with no current mapping, then back to All models.
  f.settings.compatible.model = model;
  expect(await read(pair.id)).toBeNull();
  expect(await read(speaker.id)).toBe(literalAudio);
  f.settings.compatible.model = '';
  expect(await read(speaker.id)).toBeNull();
  expect(await read(pair.id)).toBe(pairAudio);
  expect(f.posts).toEqual([model, model]);
});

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
