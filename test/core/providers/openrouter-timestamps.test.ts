import { expect, it, vi } from 'vitest';
import { createOpenRouterProvider } from '../../../src/core/providers/openrouter';

const model = 'demo/speech';
const signal = new AbortController().signal;
const voice = model + '#eve';
function speech(formats = ['mp3'], voices = ['eve'], granularities: unknown = ['word']) {
  return { type: 'speech', supported_parameters: {
    voice: { values: voices }, response_format: { values: formats },
    timestamp_granularities: { values: granularities },
  } };
}
function endpoint(provider_slug: string, ...output_modalities: ReturnType<typeof speech>[]) {
  return { provider_slug, output_modalities };
}
function fixture(models: unknown[] = [{ id: model, output_modalities: [speech()] }]) {
  const posts: unknown[] = [];
  const reply = vi.fn(() => new Response('raw', { headers: { 'content-type': 'audio/mpeg' } }));
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/audio/speech/models')) return Response.json({ data: models });
    if (String(url).endsWith('/audio/speech') && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return reply();
    }
    throw Error('Unexpected request');
  };
  const provider = (config: Partial<Parameters<typeof createOpenRouterProvider>[0]> = {}) =>
    createOpenRouterProvider({ apiKey: 'test', ...config }, { fetch });
  return { provider, posts, reply, fetch };
}

it('prefers playable word timing for this voice and limits routing even when raw audio comes back', async () => {
  const f = fixture([{ id: model, endpoints: [
    endpoint('plain', speech(['mp3', 'wav'], ['eve'], ['sentence'])),
    endpoint('other', speech(['mp3'], ['zoe'])),
    endpoint('unknown-rate', speech(['pcm'])),
    endpoint('first', speech(['wav', 'flac'])),
    endpoint('second', speech(['wav'], ['eve'], ['sentence', 'word'])),
  ] }]);
  const result = await f.provider().synthesize('Read.', { voice, signal });
  expect(f.posts).toEqual([{
    model, input: 'Read.', voice: 'eve', response_format: 'wav',
    timestamp_granularities: ['word'], provider: { only: ['first', 'second'] },
  }]);
  expect(await result.audio.text()).toBe('raw');
  expect(result.timestamps).toBeUndefined();
});

it('counts endpoints once and keeps format and timing on the same speech output', async () => {
  const f = fixture([{ id: model, endpoints: [
    endpoint('one', speech(['mp3'], ['eve'], []), speech(['opus']), speech(['opus'], ['eve', 'zoe'])),
    endpoint('two', speech(['opus'], ['eve'], ['sentence'])),
  ] }]);
  await f.provider().synthesize('Read.', { voice, signal });
  expect(f.posts).toEqual([{
    model, input: 'Read.', voice: 'eve', response_format: 'opus',
    timestamp_granularities: ['word'], provider: { only: ['one'] },
  }]);
});

const audio = 'AQID/w==';
const words = [
  { text: 'Read', start: 0.12, end: 0.35 },
  { text: 'this', start: 0.48, end: 0.73 },
];
it('returns the audio and real English word offsets from a single speech response', async () => {
  const f = fixture();
  f.reply.mockReturnValueOnce(Response.json({ audio, media_type: 'audio/mpeg', words }));
  const result = await f.provider({ model }).synthesize(' Read, this!', { voice, signal });
  expect(f.posts).toEqual([{
    model, voice: 'eve', input: ' Read, this!', response_format: 'mp3', timestamp_granularities: ['word'],
  }]);
  expect(result.audio.type).toBe('audio/mpeg');
  expect(new Uint8Array(await result.audio.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 255]));
  expect(result.timestamps).toEqual([
    { start: 0.12, end: 0.35, charStart: 1, charEnd: 5 },
    { start: 0.48, end: 0.73, charStart: 7, charEnd: 11 },
  ]);
});

it.each([
  ['missing', undefined], ['empty', []], ['not a list', {}], ['invalid row', [words[0], null]],
  ['empty text', [words[0], { ...words[1], text: '  ' }]],
  ['missing end', [words[0], { text: 'this', start: 0.48 }]],
  ['string start', [{ ...words[0], start: '0.12' }, words[1]]],
  ['negative', [{ ...words[0], start: -1 }, words[1]]],
  ['reversed interval', [words[0], { ...words[1], end: 0.1 }]],
  ['backwards', [words[0], { ...words[1], start: 0.02 }]],
  ['unrelated text', [{ text: 'elsewhere', start: 0.1, end: 0.4 }]],
  ['all zero', words.map(({ text }) => ({ text, start: 0, end: 0 }))],
] as const)('keeps the audio without timing or another request for %s', async (_, timing) => {
  const f = fixture();
  f.reply.mockReturnValueOnce(Response.json({ audio, media_type: 'audio/mpeg', words: timing }));
  const result = await f.provider().synthesize('Read this.', { voice, signal });
  expect(result.timestamps).toBeUndefined();
  expect(new Uint8Array(await result.audio.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 255]));
  expect(f.posts).toHaveLength(1);
});

it('keeps the real interval for a number spoken in words and ignores an extra word', async () => {
  const f = fixture();
  f.reply.mockReturnValueOnce(Response.json({ audio, media_type: 'audio/mpeg', words: [
    { text: 'Pay', start: 0, end: 0.1 },
    { text: 'five', start: 0.14, end: 0.32 },
    { text: 'dollars', start: 0.33, end: 0.75 },
    { text: 'extra', start: 0.8, end: 0.9 },
  ] }));
  const result = await f.provider().synthesize('Pay 5 dollars.', { voice, signal });
  expect(result.timestamps).toEqual([
    { start: 0, end: 0.1, charStart: 0, charEnd: 3 },
    { start: 0.14, end: 0.32, charStart: 4, charEnd: 5 },
    { start: 0.33, end: 0.75, charStart: 6, charEnd: 13 },
  ]);
  expect(f.posts).toHaveLength(1);
});

it.each([
  ['malformed JSON', '{"audio":"private content"'],
  ['error object', JSON.stringify({ error: { message: 'private content' } })],
  ['bad base64', JSON.stringify({ audio: 'private content!' })],
  ['missing audio', JSON.stringify({ words })],
  ['wrong audio type', JSON.stringify({ audio: 1234 })],
  ['empty audio', JSON.stringify({ audio: ' ' })],
  ['non-audio media', JSON.stringify({ audio, media_type: 'text/private' })],
])('rejects %s without disclosing the response or repeating speech', async (_, body) => {
  const f = fixture();
  f.reply.mockReturnValueOnce(new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8' } }));
  await expect(f.provider().synthesize('private content', { voice, signal })).rejects.toMatchObject({
    kind: 'decode-failed', retriable: false, message: expect.not.stringContaining('private'),
  });
  expect(f.posts).toHaveLength(1);
});

it('advertises timing support but follows the latest voice catalog across Provider instances', async () => {
  const models = [{ id: model, output_modalities: [speech()] }];
  const f = fixture(models);
  const p = f.provider();
  expect(p.capabilities.wordTimestamps).toBe(true);
  await p.listVoices();
  await p.synthesize('Read.', { voice, signal });
  models[0].output_modalities = [speech(['mp3'], ['eve'], ['sentence'])];
  await f.provider().listVoices({ refresh: true });
  await p.synthesize('Read.', { voice, signal });
  models[0].output_modalities = [speech(['wav'])];
  await f.provider().listVoices({ refresh: true });
  await p.synthesize('Read.', { voice, signal });
  const base = { model, input: 'Read.', voice: 'eve', response_format: 'mp3' };
  expect(f.posts).toEqual([
    { ...base, timestamp_granularities: ['word'] },
    base,
    { ...base, response_format: 'wav', timestamp_granularities: ['word'] },
  ]);
});

const fish = 'fish-audio/s3-pro:free';
const reference = '1'.repeat(32);
it.each([fish, ''])('uses only the Fish reference route and preserves zero-duration Chinese characters (Model "%s")', async filter => {
  const f = fixture([{ id: fish, endpoints: [
    endpoint('heygen', speech(['mp3'], [])),
    endpoint('fish-audio/plain', speech(['mp3'], [], [])),
    endpoint('fish-audio/timed', speech(['wav'], [])),
  ] }]);
  const p = f.provider({ model: filter, includeManual: true, voices: reference });
  const id = fish + '#' + reference;
  expect((await p.listVoices()).map(row => row.id)).toEqual(filter ? [id] : [fish + '#', id]);
  f.reply.mockReturnValueOnce(Response.json({ audio, media_type: 'audio/wav', words: [
    { text: '你', start: 0, end: 0 },
    { text: '好', start: 0.2, end: 0.49 },
  ] }));
  const result = await p.synthesize('你好。', { voice: id, signal });
  expect(result.audio.type).toBe('audio/wav');
  expect(result.timestamps).toEqual([
    { start: 0, end: 0, charStart: 0, charEnd: 1 },
    { start: 0.2, end: 0.49, charStart: 1, charEnd: 2 },
  ]);
  expect(f.posts).toEqual([{
    model: fish, voice: reference, input: '你好。', response_format: 'wav',
    timestamp_granularities: ['word'], provider: { only: ['fish-audio/timed'] },
  }]);
});

it('keeps All models default timing separate from a plain Fish reference and a published voice', async () => {
  const f = fixture([{ id: fish, output_modalities: [speech()], endpoints: [
    endpoint('heygen', speech(['mp3'], [])),
    endpoint('fish-audio', speech(['wav'], ['eve'], ['sentence'])),
  ] }]);
  const p = f.provider({ includeManual: true, voices: reference });
  for (const speaker of ['', reference, 'eve']) await p.synthesize('Hi', { voice: fish + '#' + speaker, signal });
  const base = { model: fish, input: 'Hi' };
  expect(f.posts).toEqual([
    { ...base, response_format: 'mp3', timestamp_granularities: ['word'], provider: { only: ['heygen'] } },
    { ...base, voice: reference, response_format: 'wav', provider: { only: ['fish-audio'] } },
    { ...base, voice: 'eve', response_format: 'wav', provider: { only: ['fish-audio'] } },
  ]);
});

it('keeps ordinary speech when no playable word route can be isolated', async () => {
  const f = fixture([{ id: model, output_modalities: [speech()], endpoints: [
    endpoint('shared', speech(['mp3'])),
    endpoint('shared', speech(['mp3'], ['eve'], ['sentence'])),
    endpoint('other', speech(['mp3'], ['eve'], 'word'), speech(['pcm'])),
    { output_modalities: [speech(['mp3'], ['eve'], []), speech(['wav'])] },
  ] }]);
  const result = await f.provider().synthesize('Read.', { voice, signal });
  expect(f.posts).toEqual([{ model, voice: 'eve', input: 'Read.', response_format: 'mp3' }]);
  expect(result.timestamps).toBeUndefined();
});

it('wraps timed PCM once at the documented rate and rejects incomplete samples', async () => {
  const id = 'heygen/heygen-voice-1';
  const f = fixture([{ id, output_modalities: [speech(['pcm'])] }]);
  const p = f.provider();
  const opts = { voice: id + '#eve', signal };
  f.reply.mockReturnValueOnce(Response.json({ audio, media_type: 'audio/pcm', words }));
  const result = await p.synthesize('Read this.', opts);
  const data = await result.audio.arrayBuffer();
  expect(result.audio.type).toBe('audio/wav');
  expect(new DataView(data).getUint32(24, true)).toBe(44100);
  expect(new Uint8Array(data, 44)).toEqual(new Uint8Array([1, 2, 3, 255]));
  expect(result.timestamps).toHaveLength(2);
  f.reply.mockReturnValueOnce(Response.json({ audio: 'AQID', media_type: 'audio/pcm', words }));
  await expect(p.synthesize('Read this.', opts)).rejects.toMatchObject({ kind: 'decode-failed' });
  expect(f.posts).toHaveLength(2);
});

it('honors cancellation and withdrawn demand before submitting timed speech', async () => {
  const f = fixture();
  const p = f.provider();
  await p.listVoices();
  const abort = new AbortController();
  abort.abort();
  await expect(p.synthesize('Read.', { voice, signal: abort.signal })).rejects.toThrow('cancelled');
  await expect(p.synthesize('Read.', { voice, signal, shouldSubmit: () => false })).rejects.toThrow('cancelled');
  expect(f.posts).toHaveLength(0);
});

it('never resubmits without timing when the speech request fails', async () => {
  const f = fixture();
  f.reply.mockReturnValueOnce(Response.json({ error: 'private content' }, { status: 402 }));
  await expect(f.provider().synthesize('Read.', { voice, signal })).rejects.toMatchObject({
    kind: 'quota', message: 'OpenRouter returned HTTP 402',
  });
  expect(f.posts).toHaveLength(1);
});

it('rechecks word timing after the Fish speaker lookup even when the format stays the same', async () => {
  const models = [{ id: fish, output_modalities: [speech(['mp3'], [], [])] }];
  const f = fixture(models);
  const p = createOpenRouterProvider({ apiKey: 'test', model: fish, includeOfficial: true }, {
    fetch: f.fetch,
    libraries: [{ async listVoices() {
      models[0].output_modalities = [speech(['mp3'], [])];
      await f.provider().listVoices({ refresh: true });
      return [{ id: 'en/' + reference, label: 'Narrator', locale: 'en' }];
    } }],
  });
  await p.synthesize('Read.', { voice: fish + '#' + reference, signal });
  expect(f.posts).toEqual([{
    model: fish, voice: reference, input: 'Read.', response_format: 'mp3', timestamp_granularities: ['word'],
  }]);
});
