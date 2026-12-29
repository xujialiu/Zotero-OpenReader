import { testConnection } from '../../../src/ui/prefs-pane';
import { expect, it, vi } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { withModelVoices } from '../../../src/core/providers/model-voices';
import { ALL_MODELS } from '../../../src/core/providers/model-list';
import { DEFAULTS } from '../../../src/core/settings';

function gate<T>() {
  let release!: (value: T) => void;
  const wait = new Promise<T>(resolve => { release = resolve; });
  return { wait, release };
}

it.each(['failure', 'abort', 'success', 'other server'])('shares the latest successful Compatible mapping after a later %s (#470)', async action => {
  const early = gate<Response>(), late = gate<Response>(), posts: string[] = [];
  const reply = (id: string) => Response.json({ data: [{ id }] });
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (!init?.method) return reply('old-tts');
    posts.push(JSON.parse(String(init.body)).model);
    return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  const make = (baseURL = 'https://one.invalid') => createProvider('compatible', {
    ...DEFAULTS, compatible: { ...DEFAULTS.compatible, baseURL, voices: 'eve' },
  }, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const [old] = await make().listVoices();
  fetch.mockReturnValueOnce(early.wait).mockReturnValueOnce(late.wait);
  const a = make().listVoices();
  const controller = new AbortController();
  const current = () => make(action === 'other server' ? 'https://two.invalid' : undefined);
  const b = current().listVoices({ signal: controller.signal });
  if (action === 'abort') controller.abort();
  late.release(action === 'failure' ? new Response(null, { status: 503 }) : reply('latest-tts'));
  const newer = await b.catch(() => []);
  early.release(reply('new-tts'));
  const [fresh] = await a;
  const laterWins = action === 'success' || action === 'other server';
  const read = (voice: string) => current().synthesize('Read this.', { voice, signal: new AbortController().signal });
  await read(laterWins ? newer[0].id : fresh.id);
  await expect(read(old.id)).rejects.toThrow();
  if (action === 'success') {
    expect(fresh).toEqual(newer[0]);
    await expect(read(fresh.id.replace('latest-tts', 'new-tts'))).rejects.toThrow();
  } else if (action === 'other server') await expect(read(fresh.id)).rejects.toThrow();
  expect(posts).toEqual([laterWins ? 'latest-tts' : 'new-tts']);
});

it.each(['fish', 'mimo'] as const)('a failed %s listing cannot suppress a concurrent new pair (#470)', async id => {
  const early = gate<string[]>(), modelList = vi.fn(async () => ['old']);
  const fetch = vi.fn(), posts: string[] = [];
  const make = () => withModelVoices({ model: ALL_MODELS }, model => ({
    id, capabilities: { wordTimestamps: false },
    listVoices: async () => [{ id: 'eve', label: 'Eve', locale: 'mul' }],
    synthesize: async () => { posts.push(model); return { audio: new Blob(['clip']) }; },
  }), fetch, modelList);
  await make().listVoices();
  modelList.mockReturnValueOnce(early.wait).mockRejectedValueOnce(Error('offline'));
  const active = make().listVoices();
  await expect(make().listVoices()).rejects.toThrow('offline');
  early.release(['new']);
  await make().synthesize('Read this.', { voice: (await active)[0].id, signal: new AbortController().signal });
  expect(posts).toEqual(['new']);
});

it.each(['fish', 'mimo'] as const)('returns only the current %s rows and notices after an older success (#546)', async id => {
  const early = gate<string[]>(), fetch = vi.fn(), posts: string[] = [];
  const make = (older = false) => withModelVoices({ model: ALL_MODELS }, model => ({
    id, capabilities: { wordTimestamps: false },
    listVoices: async () => [{ id: 'eve', label: 'Eve', locale: 'mul' }],
    voiceListNotices: () => older ? [] : [{ kind: 'stale' }],
    synthesize: async () => { posts.push(model); return { audio: new Blob(['clip']) }; },
  }), fetch, async () => older ? early.wait : ['current']);
  const first = make(true), pending = first.listVoices();
  const current = await make().listVoices();
  early.release(['retired']);
  const rows = await pending;
  expect(rows).toEqual(current);
  expect(first.voiceListNotices!()).toEqual([{ kind: 'stale' }]);
  await make().synthesize('Read this.', { voice: rows[0].id, signal: new AbortController().signal });
  expect(posts).toEqual(['current']);
});

it.each(['first', 'last'])('keeps Compatible checks separate when the check finishes %s (#552)', async order => {
  const check = gate<Response>(), player = gate<Response>(), posts: unknown[] = [];
  const reply = (id: string) => Response.json({ data: [{ id }] });
  let gets = 0;
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    if (init?.method !== 'POST') return [check.wait, player.wait, reply('replacement-tts')][gets++];
    posts.push(JSON.parse(String(init.body)));
    return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  const make = () => createProvider('compatible', {
    ...DEFAULTS, compatible: { ...DEFAULTS.compatible, baseURL: 'https://fixture.invalid', model: '', voices: 'eve' },
  }, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const checking = testConnection(make(), { probeSynthesis: true });
  const listing = make().listVoices();
  if (order === 'first') {
    check.release(reply('older-tts'));
    await checking;
  }
  player.release(reply('current-tts'));
  const [row] = await listing;
  if (order === 'last') check.release(reply('older-tts'));
  expect(await checking).toMatchObject({ ok: true, models: ['older-tts'] });
  expect(gets).toBe(2);
  expect(posts).toHaveLength(0);
  const read = () => make().synthesize('Read.', { voice: row.id, signal: new AbortController().signal });
  await read();
  await make().listVoices();
  await expect(read()).rejects.toMatchObject({ kind: 'unavailable-choice' });
  expect(posts).toEqual([expect.objectContaining({ model: 'current-tts', voice: 'eve' })]);
});
