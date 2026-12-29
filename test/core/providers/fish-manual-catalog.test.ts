import { expect, it } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { audioIdentity, DEFAULTS } from '../../../src/core/settings';
import { collectCatalog } from '../../../src/read-aloud/catalog';
import { createRemoteInterface } from '../../../src/read-aloud/remote-interface';
import type { VoiceCatalogSnapshot } from '../../../src/read-aloud/voice-catalog';

const ref = 'a'.repeat(32), other = 'b'.repeat(32), model = 'fish-audio/s3-pro';
const manual = { includeOfficial: false, includeOwn: false, includeManual: true, voices: ref };
const metadata = (id: string, title = 'Recovered') => Response.json({ _id: id, title, languages: ['en'] });
const routes = () => Response.json({ data: [{ id: model, output_modalities: [{
  type: 'speech', supported_parameters: { response_format: { values: ['mp3'] } },
}] }] });

function providers(fetch: typeof globalThis.fetch) {
  const deps = { fetch, newRequestId: () => '', getWebSocket: () => WebSocket };
  const settings = { ...DEFAULTS,
    fish: { ...DEFAULTS.fish, ...manual, apiKey: 'fixture' },
    openrouter: { ...DEFAULTS.openrouter, ...manual, apiKey: 'router', model },
  };
  return {
    fish: (changes = {}) => createProvider('fish', { ...settings, fish: { ...settings.fish, ...changes } }, deps),
    router: (changes = {}) => createProvider('openrouter', { ...settings, openrouter: { ...settings.openrouter, ...changes } }, deps),
  };
}

it('keeps Only favorites strict when another Player reuses a failed manual refresh (#563)', async () => {
  let lookups = 0;
  const { fish } = providers(async url => {
    if (String(url).includes('self=true')) return Response.json({ items: [] });
    if (++lookups <= 2) return new Response(null, { status: lookups === 1 ? 404 : 503 });
    return metadata(ref);
  });
  const discover = async () => {
    let result!: VoiceCatalogSnapshot;
    const player = createRemoteInterface({
      cacheVersion: () => 'v', getProvider: () => fish(), catalogProviders: () => ['fish', 'system'],
      getFavoriteVoices: () => ['fish::en/' + ref],
      listCatalog: async () => [...await collectCatalog(['fish'], () => fish()),
        { provider: 'system', voices: [{ id: 'Ava', label: 'Ava', locale: 'en-US' }] }],
    });
    await player.discoverVoices(snapshot => { result = snapshot; });
    return result;
  };
  expect((await fish().listVoices())[0].label).toContain('not found');
  await fish().checkConnection!();
  for (let i = 0; i < 2; i++) {
    expect(await discover()).toMatchObject({ sources: { fish: 'failed' }, offered: [] });
    expect(lookups).toBe(2);
  }
  await fish().checkConnection!();
  expect(await discover()).toMatchObject({ sources: { fish: 'ready' }, offered: [{ id: 'fish::en/' + ref }] });
  expect(lookups).toBe(3);
});

it.each(['fish', 'router'] as const)('retains %s stale metadata only for the failed account and reference (#563)', async source => {
  let lookups = 0;
  const p = providers(async url => {
    if (String(url).endsWith('/models')) return routes();
    if (String(url).endsWith(other)) return metadata(other);
    if (++lookups === 2) return new Response(null, { status: 503 });
    return metadata(ref, lookups === 1 ? 'Saved' : 'Recovered');
  });
  const make = p[source];
  const initial = await make().listVoices();
  expect(await make().listVoices({ refresh: true })).toEqual(initial);
  const next = make();
  expect(await next.listVoices()).toEqual(initial);
  expect(next.voiceListNotices!()).toMatchObject([{ kind: 'stale' }]);
  expect(lookups).toBe(2);
  for (const isolated of [make({ voices: other }), make({ includeManual: false }), p.fish({ apiKey: 'different' })]) {
    await isolated.listVoices();
    expect(isolated.voiceListNotices!()).toEqual([]);
  }
  await make().listVoices({ refresh: true });
  const recovered = make();
  expect((await recovered.listVoices())[0].label).toBe('Recovered');
  expect(recovered.voiceListNotices!()).toEqual([]);
});

it('keeps an authentication failure visible on later manual cache hits (#563)', async () => {
  let lookups = 0;
  const { fish } = providers(async () => ++lookups === 2 ? new Response(null, { status: 401 }) : metadata(ref));
  await fish().listVoices();
  await expect(fish().listVoices({ refresh: true })).rejects.toMatchObject({ kind: 'auth' });
  await expect(fish().listVoices()).rejects.toMatchObject({ kind: 'auth' });
  expect(lookups).toBe(2);
  expect(await fish().listVoices({ refresh: true })).toMatchObject([{ label: 'Recovered' }]);
});

it.each(['OpenRouter first', 'Fish Audio first', 'specific Model'])('refreshes each enabled Fish source once with %s (#571)', async order => {
  let personal = 0, official = 0, lookups = 0;
  const p = providers(async input => {
    const url = String(input);
    if (url.endsWith('/models')) return routes();
    if (url.endsWith('self=true&page_size=1')) return Response.json({ items: [] });
    if (url.includes('self=true')) {
      personal++;
      return Response.json({ items: [] });
    }
    if (url.includes('author_id=')) {
      const title = ++official === 1 ? 'Old official' : 'New official';
      return Response.json({ items: [{ _id: other, title, languages: ['en'] }] });
    }
    if (url.endsWith('/model/' + ref)) return ++lookups === 1 ? new Response(null, { status: 404 }) : metadata(ref);
    throw Error('Unexpected request');
  });
  const direct = () => p.fish({ includeOfficial: true, includeOwn: true });
  const router = () => p.router({ model: order === 'specific Model' ? model : '', includeOwn: true, includeManual: false });
  expect((await direct().listVoices()).map(v => v.label)).toContain(ref + ' (not found)');
  await direct().checkConnection!();
  if (order !== 'Fish Audio first') await router().listVoices();
  if (order === 'specific Model') expect(personal).toBe(1);
  const current = await direct().listVoices();
  if (order === 'Fish Audio first') await router().listVoices();
  expect(current.map(v => v.label)).toEqual(['New official', 'Recovered', 'Default']);
  expect(await direct().listVoices()).toEqual(current);
  expect({ personal, official, lookups }).toEqual({ personal: 2, official: 2, lookups: 2 });
});

it.each(['fish', 'router'] as const)('never grants %s a second speaker from a manual metadata response (#578)', async source => {
  const posts: string[] = [];
  let returned = other;
  const p = providers(async (input, init) => {
    if (String(input).endsWith('/models')) return routes();
    if (String(input).endsWith('/model/' + ref)) return metadata(returned, returned === other ? 'Wrong' : 'Correct');
    if (init?.method !== 'POST') throw Error('Unexpected request');
    const body = JSON.parse(String(init.body));
    posts.push(body.voice ?? body.reference_id);
    return source === 'fish' ? new Response('data: {"audio_base64":"YQ=="}\n\n')
      : new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  const make = p[source], first = make(), prefix = source === 'fish' ? 'en/' : model + '#';
  const speak = (id: string) => make().synthesize('Read.', { voice: prefix + id, signal: new AbortController().signal });
  const rows = await first.listVoices();
  expect.soft(rows.map(v => v.id)).toEqual(source === 'fish' ? [] : [prefix + ref]);
  expect.soft(first.voiceListNotices!()).toMatchObject([{ kind: 'stale' }]);
  await expect.soft(speak(other)).rejects.toMatchObject({ kind: 'unavailable-choice' });
  expect.soft(posts).toEqual([]);

  returned = ref;
  const recovered = make();
  const correct = [{ id: prefix + ref, label: 'Correct', locale: 'en' }];
  expect(await recovered.listVoices({ refresh: true })).toEqual(correct);
  expect(recovered.voiceListNotices!()).toEqual([]);
  returned = other;
  const retry = make();
  expect(await retry.listVoices({ refresh: true })).toEqual(correct);
  expect(retry.voiceListNotices!()).toMatchObject([{ kind: 'stale' }]);
  await speak(ref);
  expect(posts).toEqual([ref]);
});

it.each(['OpenRouter first', 'Fish Audio first', 'still available'])('rechecks a personal library used only by OpenRouter (%s, #631)', async order => {
  let personal = 0;
  const posts: string[] = [];
  const p = providers(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/models')) return routes();
    if (url.endsWith('self=true&page_size=1') || url.includes('author_id=')) return Response.json({ items: [] });
    if (url.includes('self=true')) {
      const present = ++personal === 1 || order === 'still available';
      return Response.json({ items: present ? [{ _id: ref, title: 'Personal', languages: ['en'] }] : [] });
    }
    if (init?.method !== 'POST') throw Error('Unexpected request');
    posts.push(JSON.parse(String(init.body)).voice);
    return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  const direct = () => p.fish({ includeOfficial: true, includeManual: false, includeOwn: false });
  const router = () => p.router({ model: '', includeOwn: true, includeManual: false });
  const voice = model + '#' + ref;
  const listed = async () => (await router().listVoices()).some(v => v.id === voice);
  expect(await listed()).toBe(true);
  await direct().checkConnection!();
  await p.router({ model: '', includeOwn: false, includeManual: false }).listVoices();
  if (order === 'Fish Audio first') await direct().listVoices();
  expect(personal).toBe(1);
  const available = order === 'still available';
  expect.soft(await listed()).toBe(available);
  const reading = router().synthesize('Another sentence.', { voice, signal: new AbortController().signal });
  if (available) await reading;
  else await expect.soft(reading).rejects.toMatchObject({ kind: 'unavailable-choice' });
  expect.soft(posts).toEqual(available ? [ref] : []);
  expect(personal).toBe(2);
});

it.each(['official', 'personal'] as const)('requires independent %s evidence for a different manual reply (#637)', async source => {
  let manualGets = 0;
  const posts: string[] = [];
  const p = providers(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/model/' + ref)) {
      manualGets++;
      return metadata(other, 'Wrong');
    }
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)).reference_id);
      return new Response('data: {"audio_base64":"YQ=="}\n\n');
    }
    const known = new Headers(init?.headers).get('Authorization') === 'Bearer current';
    return Response.json({ items: known ? [{ _id: other, title: 'Known', languages: ['en'] }] : [] });
  });
  const make = (apiKey: string) => p.fish({ apiKey, includeOfficial: source === 'official', includeOwn: source === 'personal' });
  const read = (key: string) => make(key).synthesize('Read.', { voice: 'en/' + other, signal: new AbortController().signal });
  const known = make('current');
  expect(await known.listVoices()).toContainEqual({ id: 'en/' + other, label: 'Known', locale: 'en' });
  await read('current');
  const unlisted = make('another');
  expect((await unlisted.listVoices()).some(v => v.id.endsWith(other))).toBe(false);
  expect(unlisted.voiceListNotices!()).toMatchObject([{ kind: 'stale' }]);
  await expect.soft(read('another')).rejects.toMatchObject({ kind: 'unavailable-choice' });
  expect(posts).toEqual([other]);
  expect(manualGets).toBe(2);
});

it.each(['removed', 'official', 'stopped', 'manual'])('checks a retained Fish reference before fresh discovery finishes (%s, #637)', async mode => {
  const settings = { ...DEFAULTS, fish: { ...DEFAULTS.fish, ...manual, apiKey: 'fixture', includeOfficial: true,
    voices: mode === 'manual' ? ref + ',' + other : ref } };
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const posts: string[] = [];
  let lists = 0, wanted = true;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('author_id=')) {
      lists++;
      await waiting;
      const items = mode === 'official' || mode === 'stopped' ? [{ _id: other, title: 'Known', languages: ['en'] }] : [];
      return Response.json({ items });
    }
    if (url.endsWith('/model/' + ref) || url.endsWith('/model/' + other)) return metadata(other);
    if (init?.method !== 'POST') throw Error('Unexpected request');
    posts.push(JSON.parse(String(init.body)).reference_id);
    return new Response('data: {"audio_base64":"YQ=="}\n\n');
  };
  const make = () => createProvider('fish', settings, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const reader = createRemoteInterface({
    getProvider: make, listCatalog: async () => [], cacheVersion: () => 'v',
    audioIdentity: (id, voice) => audioIdentity(settings, id, voice, fetch),
  });
  const listing = make().listVoices();
  const reading = reader.getAudio({ text: 'Resume before discovery finishes.' }, { id: 'fish::en/' + other },
    { shouldSubmit: () => wanted });
  await new Promise(resolve => setImmediate(resolve));
  expect.soft(posts).toEqual(mode === 'manual' ? [other] : []);
  if (mode === 'stopped') wanted = false;
  release();
  const [result] = await Promise.all([reading, listing]);
  const allowed = mode === 'official' || mode === 'manual';
  expect(!!result.audio).toBe(allowed);
  expect(posts).toEqual(allowed ? [other] : []);
  expect(lists).toBe(1);
});

it('keeps an independently known Fish speaker usable without retrying another failed source for every Segment (#637)', async () => {
  let personal = 0;
  const posts: string[] = [];
  const p = providers(async (input, init) => {
    if (String(input).includes('author_id=')) return Response.json({ items: [{ _id: other, languages: ['en'] }] });
    if (String(input).includes('self=true')) {
      personal++;
      throw Error('offline');
    }
    if (String(input).endsWith('/model/' + ref)) return metadata(other);
    posts.push(JSON.parse(String(init?.body)).reference_id);
    return new Response('data: {"audio_base64":"YQ=="}\n\n');
  });
  const make = () => p.fish({ includeOfficial: true, includeOwn: true });
  const [known] = await make().listVoices();
  for (const text of ['Read this.', 'And this.']) await make().synthesize(text, {
    voice: known.id, signal: new AbortController().signal,
  });
  expect(posts).toEqual([other, other]);
  expect(personal).toBe(1);
});
