import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS } from '../../../src/core/settings';
import { createProvider } from '../../../src/core/providers/factory';
import { createSpeechifyProvider, SerialQueue } from '../../../src/core/providers/speechify';
import { collectCatalog } from '../../../src/read-aloud/catalog';
import { createRemoteInterface } from '../../../src/read-aloud/remote-interface';
import { testConnection } from '../../../src/ui/prefs-pane';

const deps = (fetch: typeof globalThis.fetch) => ({ fetch, newRequestId: () => '', getWebSocket: () => WebSocket });

it.each(['fishspeech', 'local'] as const)('reports short and long %s rate limits without another request (#311)', async id => {
  const fetch = vi.fn(async () => new Response(null, { status: 429 }));
  const provider = createProvider(id, DEFAULTS, deps(fetch));
  const iface = createRemoteInterface({ getProvider: () => provider, listCatalog: async () => [], cacheVersion: () => '1' });
  for (const text of ['Hello!', 'Longer sentence.']) {
    expect(await iface.getAudio({ text }, { id: id + '::sam' })).toMatchObject({ audio: null, error: 'quota-exceeded' });
  }
  expect(fetch).toHaveBeenCalledTimes(2);
});

const compatible = { ...DEFAULTS, compatible: { ...DEFAULTS.compatible, baseURL: 'https://example.invalid', model: 'tts-1' } };
it.each(['tts-1', 'All models'])('reports a Compatible payment refusal for every Segment on %s (#472)', async model => {
  let status = 402, body = '';
  const posts: string[] = [];
  const settings = { ...DEFAULTS, compatible: { ...compatible.compatible, model, voices: 'eve' } };
  const provider = createProvider('compatible', settings, deps(async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'tts-1' }] });
    posts.push(JSON.parse(String(init?.body)).input);
    return new Response(body, { status });
  }));
  const [voice] = await provider.listVoices();
  const onSilence = vi.fn();
  const remote = createRemoteInterface({ getProvider: () => provider, listCatalog: async () => [], cacheVersion: () => 'v' });
  const read = (text: string) => remote.getAudio({ text }, { id: 'compatible::' + voice.id }, { onSilence });
  for (body of ['', JSON.stringify({ error: { code: 'insufficient_quota' } })]) {
    for (const text of ['Hello!', 'Longer sentence.']) {
      expect(await read(text)).toMatchObject({ audio: null, error: 'quota-exceeded' });
    }
  }
  expect(posts).toEqual(['Hello!', 'Longer sentence.', 'Hello!', 'Longer sentence.']);
  if (model === 'tts-1') await expect(provider.checkSynthesis!(voice.id)).rejects.toMatchObject({ kind: 'quota' });
  else expect(provider.checkSynthesis).toBeUndefined();
  for (status of [401, 403]) expect((await read('Hello!')).audio).toBeNull();
  expect(onSilence).not.toHaveBeenCalled();
  status = 500;
  body = 'input too short';
  expect((await read('Hi!')).audio?.type).toBe('audio/wav');
  expect(onSilence).toHaveBeenCalledOnce();
});

it.each([204, 200, 201])('requires a nonempty speech probe with HTTP %s (#312)', async status => {
  const provider = createProvider('compatible', compatible, deps(async url => String(url).endsWith('speech')
    ? new Response(status === 201 ? new Blob(['audio']) : null, { status })
    : new Response(null, { status: 404 })));
  expect((await testConnection(provider, { probeSynthesis: true })).ok).toBe(status === 201);
});

it('keeps a lost response body distinct from a complete unsupported list (#372)', async () => {
  const provider = createProvider('compatible', compatible, deps(async () => new Response(
    new ReadableStream({ start(c) { c.error(new TypeError('connection lost')); } }),
  )));
  const [entry] = await collectCatalog(['compatible'], () => provider);
  expect(entry.failure?.reason).toBe('unreachable');
  expect(entry.voices).toEqual([]);
});

describe('connection check deadlines', () => {
  const controller = () => new AbortController();
  it.each(['GET', 'POST'])('releases the Speechify queue after a stalled %s (#316)', async held => {
    const queue = new SerialQueue();
    let stalled: AbortSignal | undefined;
    const provider = () => createSpeechifyProvider({ apiKey: 'fixture' }, {
      queue, fetch: async (_, init) => {
        if (!stalled && (init?.method ?? 'GET') === held) {
          stalled = init?.signal ?? undefined;
          return new Promise((_, reject) => stalled?.addEventListener('abort', () => reject(new Error('aborted'))));
        }
        return Response.json({ voices: [{ id: 'sam', locale: 'en-US' }] });
      },
    });
    const options = { timeoutMs: 25, probeSynthesis: true, newAbortController: controller };
    expect((await testConnection(provider(), options)).ok).toBe(false);
    expect(stalled?.aborted).toBe(true);
    const [result] = await collectCatalog(['speechify'], provider, undefined, { timeoutMs: 100 });
    expect(result.voices).toHaveLength(1);
  });

  it.each(['fish', 'speechify'] as const)('stops %s probes during Retry-After (#368)', async id => {
    vi.useFakeTimers();
    try {
      let posts = 0;
      const provider = createProvider(id, {
        ...DEFAULTS, fish: { ...DEFAULTS.fish, apiKey: 'fixture', includeOfficial: false }, speechify: { ...DEFAULTS.speechify, apiKey: 'fixture' },
      }, deps(async (_, init) => {
        if (init?.method !== 'POST') return Response.json(id === 'fish' ? { items: [] } : { voices: [{ id: 'sam', locale: 'en-US' }] });
        posts++;
        await new Promise(resolve => setTimeout(resolve, 400));
        return new Response('', { status: 429, headers: { 'Retry-After': '5' } });
      }));
      const options = { synthesisVoice: id === 'fish' ? 'mul/default' : 'en-US/sam', newAbortController: controller };
      const check = testConnection(provider, options);
      await vi.advanceTimersByTimeAsync(17_000);
      expect((await check).ok).toBe(false);
      expect(posts).toBe(3);
    } finally { vi.useRealTimers(); }
  });
});

it('releases an aborted queue slot even for a transport that never settles (#316)', async () => {
  const queue = new SerialQueue();
  let calls = 0;
  const provider = createSpeechifyProvider({ apiKey: 'fixture' }, {
    queue, fetch: async () => ++calls === 1 ? new Promise<Response>(() => {}) : Response.json({ voices: [{ id: 'sam' }] }),
  });
  expect((await testConnection(provider, { timeoutMs: 10 })).ok).toBe(false);
  const [entry] = await collectCatalog(['speechify'], () => provider, undefined, { timeoutMs: 100 });
  expect(entry.voices).toHaveLength(1);
});

it.each([
  ['local', 'af_bella'], ['speechify', 'en-US/sam'], ['mimo', 'Mia'], ['cloudflare', '@cf/myshell-ai/melotts/en'],
] as const)('preserves a %s network failure after the speech headers (#511)', async (id, speaker) => {
  const settings = structuredClone(DEFAULTS);
  settings.mimo.apiKey = settings.speechify.apiKey = settings.cloudflare.apiToken = 'fixture';
  settings.cloudflare.accountId = 'account';
  const fetch = vi.fn(async (): Promise<Response> => { throw new TypeError('connection lost'); });
  const provider = createProvider(id, settings, deps(fetch));
  const onSilence = vi.fn();
  const remote = createRemoteInterface({ getProvider: () => provider, listCatalog: async () => [], cacheVersion: () => '1' });
  const read = (text: string) => remote.getAudio({ text }, { id: id + '::' + speaker }, { onSilence });
  for (const text of ['Hello!', 'Longer sentence.']) {
    expect(await read(text)).toMatchObject({ audio: null, error: 'network' });
    fetch.mockImplementationOnce(async () => new Response(new ReadableStream({
      start(c) { c.error(new TypeError('connection lost')); },
    }), { headers: { 'Content-Type': 'application/json' } }));
    expect(await read(text)).toMatchObject({ audio: null, error: 'network' });
  }
  expect(onSilence).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(4);

  fetch.mockResolvedValueOnce(new Response('{'));
  await expect(provider.synthesize('Hi', { voice: speaker, signal: new AbortController().signal }))
    .rejects.toMatchObject({ kind: id === 'local' ? 'decode-failed' : 'unknown', message: /JSON/ });
  fetch.mockImplementation(async () => new Response('input too short', { status: 400 }));
  expect((await read('Hi')).audio?.type).toBe('audio/wav');
  expect(onSilence).toHaveBeenCalledOnce();
});

it.each(['fish', 'mimo', 'speechify'] as const)('surfaces a %s refusal of a listed voice at both lengths (#512)', async id => {
  const settings = structuredClone(DEFAULTS);
  settings.mimo.apiKey = settings.fish.apiKey = settings.speechify.apiKey = 'fixture';
  settings.mimo.voices = 'alloy,Mia';
  const bad = '1'.repeat(32), good = '2'.repeat(32);
  Object.assign(settings.fish, { includeOfficial: false, includeOwn: false, includeManual: true, voices: bad + ',' + good });
  const speakers: string[] = [];
  const provider = createProvider(id, settings, deps(async (url, init) => {
    if (init?.method !== 'POST') {
      if (id === 'speechify') return Response.json({ voices: ['gone', 'sam'].map(id => ({ id, locale: 'en-US' })) });
      return String(url).endsWith(bad) ? new Response(null, { status: 404 }) : Response.json({ _id: good, languages: ['en'] });
    }
    const body = JSON.parse(String(init.body));
    const selected = body.reference_id ?? body.audio?.voice ?? body.voice_id;
    speakers.push(selected);
    if (id === 'fish') return selected === bad ? Response.json({ message: 'Reference not found' }, { status: 400 })
      : new Response('data: {"audio_base64":"YQ=="}\n\n');
    if (id === 'mimo') return selected === 'alloy'
      ? Response.json({ error: { message: 'Param Incorrect', param: 'Unknown voice: alloy. Available voices: [Mia]' } }, { status: 400 })
      : Response.json({ choices: [{ message: { audio: { data: 'YQ==' } } }] });
    return selected === 'gone' ? Response.json({ error: { code: 'voice_not_found' } }, { status: 404 })
      : Response.json({ audio_data: 'YQ==', audio_format: 'mp3' });
  }));
  const [unavailable, available] = await provider.listVoices();
  const onSilence = vi.fn();
  const remote = createRemoteInterface({ getProvider: () => provider, listCatalog: async () => [], cacheVersion: () => 'v' });
  const read = (text: string, speaker: string) => remote.getAudio({ text }, { id: id + '::' + speaker }, { onSilence });
  for (const text of ['Hello!', 'A longer sentence.']) {
    expect(await read(text, unavailable.id)).toMatchObject({ audio: null, error: 'unknown' });
  }
  expect((await read('Hello!', available.id)).audio?.size).toBe(1);
  expect(onSilence).not.toHaveBeenCalled();
  const first = { fish: bad, mimo: 'alloy', speechify: 'gone' }[id];
  expect(speakers).toEqual([first, first, { fish: good, mimo: 'Mia', speechify: 'sam' }[id]]);
});

for (const id of ['azure', 'cloudflare'] as const) {
  const settings = structuredClone(DEFAULTS);
  settings.azure.apiKey = settings.cloudflare.apiToken = 'fixture';
  settings.cloudflare.accountId = 'account';
  const list = () => id === 'azure' ? Response.json([{ ShortName: 'en-US-AvaNeural', Locale: 'en-US' }])
    : Response.json({ result: [{ name: '@cf/deepgram/aura-1' }] });
  it.each([
    [204, null, 'audio/mpeg', false], [200, null, 'audio/mpeg', false], [200, 'login', 'text/html; charset=utf-8', false],
    [200, '{}', 'application/json', false], [401, null, '', false], [200, 'clip', 'audio/mpeg', true],
    [200, 'clip', '', true], [200, 'clip', 'application/octet-stream', true],
  ] as const)(id + ' requires a nonempty speech probe (%i, %s, %s, #513)', async (status, data, type, ok) => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => init?.method !== 'POST' ? list() :
      new Response(data && new TextEncoder().encode(data), { status, headers: type ? { 'Content-Type': type } : {} }));
    const result = await testConnection(createProvider(id, settings, deps(fetch)), { probeSynthesis: true });
    expect(result.ok).toBe(ok);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it(id + ' keeps the deadline through the probe body (#513)', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | null | undefined;
      const provider = createProvider(id, settings, deps(async (_, init) => {
        if (init?.method !== 'POST') return list();
        signal = init.signal;
        return new Response(new ReadableStream({ start(c) {
          signal?.addEventListener('abort', () => c.error(new TypeError('aborted')));
        } }));
      }));
      const pending = testConnection(provider, { probeSynthesis: true, timeoutMs: 100 });
      await vi.advanceTimersByTimeAsync(110);
      expect((await pending).ok).toBe(false);
      expect(signal?.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
}
