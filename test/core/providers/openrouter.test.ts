import { describe, expect, it, vi } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { openRouterModels } from '../../../src/core/providers/openrouter';
import { DEFAULTS } from '../../../src/core/settings';
import { testConnection } from '../../../src/ui/prefs-pane';

function model(id: string, voices: string[], formats: string[]) {
  return { id, output_modalities: [{ type: 'speech', supported_parameters: {
    voice: voices.length ? { type: 'enum', values: voices } : { type: 'unknown' },
    response_format: { type: 'enum', values: formats },
  } }] };
}
const data = [
  model('first/speech', ['eve', 'default'], ['pcm', 'mp3']),
  model('second/speech', ['eve'], ['wav']),
  model('future/unknown', [], ['mp3']),
  model('heygen/heygen-voice-1', ['nadine'], ['pcm']),
];
function fixture(models = data, key = 'test') {
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    switch (String(url)) {
      case 'https://openrouter.ai/api/v1/key': return Response.json({ data: { label: 'test' } });
      case 'https://openrouter.ai/api/v1/audio/speech/models': return Response.json({ data: models });
      case 'https://openrouter.ai/api/v1/audio/speech':
        return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'audio/' + JSON.parse(String(init?.body)).response_format } });
      default: throw Error('unexpected URL');
    }
  });
  const provider = () => createProvider('openrouter', { ...DEFAULTS, openrouter: { ...DEFAULTS.openrouter, enabled: true, apiKey: key } },
    { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' });
  return { fetch, provider };
}
const signal = new AbortController().signal;

describe('OpenRouter', () => {
  it.each(['menu first', 'menu late', 'listing late', 'listing aborted', 'newer failed'])('keeps the newest successful speech route: %s (#469)', async order => {
    const f = fixture(), id = 'demo/speech', old = model(id, ['old'], ['mp3']);
    const fresh = { id, endpoints: [
      { ...model(id, ['new'], ['wav']), provider_slug: 'demo/one' },
      { ...old, provider_slug: 'demo/two' },
    ] };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const delayed = order === 'newer failed' || order === 'listing aborted' ? fresh : old;
    f.fetch.mockImplementationOnce(async () => { await gate; return Response.json({ data: [delayed] }); });
    const earlier = order.startsWith('menu') ? openRouterModels(f.fetch) : f.provider().listVoices();
    if (order === 'menu first') { release(); await earlier; }
    if (order === 'newer failed') {
      f.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
      await expect(f.provider().listVoices()).rejects.toThrow();
    } else {
      f.fetch.mockResolvedValueOnce(Response.json({ data: [fresh] }));
      expect((await f.provider().listVoices()).some(v => v.id === id + '#new')).toBe(true);
    }
    release();
    await earlier;
    if (order === 'listing aborted') {
      const abort = new AbortController();
      f.fetch.mockResolvedValueOnce(Response.json({ data: [old] }));
      const obsolete = f.provider().listVoices({ signal: abort.signal });
      abort.abort();
      await expect(obsolete).rejects.toThrow();
    }
    await f.provider().synthesize('Current.', { voice: id + '#new', signal });
    const posted = f.fetch.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posted).toHaveLength(1);
    expect(JSON.parse(String(posted[0][1]?.body))).toMatchObject({
      model: id, voice: 'new', response_format: 'wav', provider: { only: ['demo/one'] },
    });
    f.fetch.mockResolvedValueOnce(Response.json({ data: [old] }));
    await f.provider().listVoices();
    await expect(f.provider().synthesize('Removed.', { voice: id + '#new', signal })).rejects.toThrow();
    expect(f.fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });
  it('checks the key and public catalog without requesting speech', async () => {
    const f = fixture();
    expect(await testConnection(f.provider())).toMatchObject({ ok: true });
    expect(f.fetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://openrouter.ai/api/v1/key', 'https://openrouter.ai/api/v1/audio/speech/models',
    ]);
    expect(f.fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer test' });
    expect(f.fetch.mock.calls[1][1]?.headers).not.toHaveProperty('Authorization');
  });
  it('preserves each Model and voice through a fresh provider, and chooses its format', async () => {
    const f = fixture();
    const voices = await f.provider().listVoices();
    expect(voices).toHaveLength(5);
    const eves = voices.filter(v => v.label.includes('eve'));
    expect(new Set(eves.map(v => v.id)).size).toBe(2);
    for (const voice of eves) await f.provider().synthesize('A question?', { voice: voice.id, signal });
    const posts = f.fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)));
    expect(posts).toEqual([
      { model: 'first/speech', voice: 'eve', input: 'A question?', response_format: 'mp3' },
      { model: 'second/speech', voice: 'eve', input: 'A question?', response_format: 'wav' },
    ]);
    expect(f.fetch).toHaveBeenCalledTimes(3);
  });
  it('wraps HeyGen PCM at its published sample rate', async () => {
    const f = fixture();
    const voice = (await f.provider().listVoices()).find(v => v.label.includes('nadine'))!;
    const { audio } = await f.provider().synthesize('Hi', { voice: voice.id, signal });
    expect(audio.type).toBe('audio/wav');
    expect(new DataView(await audio.arrayBuffer()).getUint32(24, true)).toBe(44100);
  });
  it('distinguishes a documented default from a named default and omits prompt-driven models', async () => {
    const f = fixture([
      model('fish-audio/s3-pro', ['default'], ['mp3']),
      model('qwen/qwen-audio-3.1-tts-next', [], ['mp3']),
      model('bytedance-seed/seed-audio-1-5', ['voice'], ['mp3']),
    ]);
    const voices = await f.provider().listVoices();
    expect(voices.map(v => v.id)).toEqual(['fish-audio/s3-pro#default', 'fish-audio/s3-pro#']);
    for (const voice of voices) await f.provider().synthesize('Hi', { signal, voice: voice.id });
    const payloads = f.fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)));
    expect(payloads[0].voice).toBe('default');
    expect(payloads[1]).not.toHaveProperty('voice');
  });
  it('selects a route where the voice and format occur together, even with an unknown Model summary', async () => {
    const name = 'third/speech';
    const endpoints = [
      { ...model(name, ['eve'], ['wav']), provider_slug: 'example/a' },
      { ...model(name, [], ['mp3']), provider_slug: 'example/b' },
    ];
    const record = { ...model(name, [], ['mp3', 'wav']), endpoints };
    const f = fixture([record]);
    const [voice] = await f.provider().listVoices();
    await f.provider().synthesize('Hello', { signal, voice: voice.id });
    const body = JSON.parse(String(f.fetch.mock.calls[1][1]?.body));
    expect(body).toMatchObject({ response_format: 'wav', provider: { only: ['example/a'] } });
  });
  it('rejects a removed choice and never substitutes another voice', async () => {
    const f = fixture();
    const [voice] = await f.provider().listVoices();
    f.fetch.mockResolvedValueOnce(Response.json({ data: [data[1]] }));
    await f.provider().listVoices({ refresh: true });
    await expect(f.provider().synthesize('Hi', { signal, voice: voice.id })).rejects.toThrow('no longer lists');
    expect(f.fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });
  it('reports bad keys and an unreadable catalog without enabling or spending', async () => {
    const missing = fixture(data, ' ');
    expect(await testConnection(missing.provider())).toMatchObject({ ok: false });
    expect(missing.fetch).not.toHaveBeenCalled();
    const f = fixture();
    f.fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await testConnection(f.provider())).toMatchObject({ ok: false });
    expect(f.fetch).toHaveBeenCalledTimes(1);
    const empty = fixture([]);
    expect(await testConnection(empty.provider())).toMatchObject({ ok: false });
  });
});
