import { expect, it } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { DEFAULTS, PREF_PREFIX } from '../../../src/core/settings';
import { runConnectionCheck, testConnection } from '../../../src/ui/prefs-pane';

function fixture(model: string) {
  const config = { ...DEFAULTS.compatible, baseURL: 'https://fixture.invalid', voices: 'eve', model };
  const prefs = { get: (key: string) => config[key.slice((PREF_PREFIX + 'compatible.').length) as keyof typeof config], set() {} };
  let calls = 0, status = 200, offered = 'demo-tts';
  const posts: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)).input);
      return new Response('clip', { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    if (!String(url).endsWith('/models')) throw Error('Unexpected request');
    if (++calls > 1) return new Response(null, { status: 429 });
    if (status !== 200) return new Response(null, { status });
    return Response.json({ data: [{ id: 'chat', output_modalities: ['text'] }, { id: offered }] });
  };
  const deps = { fetch, newRequestId: () => '', getWebSocket: () => WebSocket };
  return { posts, calls: () => calls, check: () => runConnectionCheck(prefs, 'compatible', deps),
    reset: (code: number) => { calls = 0; status = code; offered = 'new-tts'; },
    provider: () => createProvider('compatible', { ...DEFAULTS, compatible: config }, deps) };
}

it.each(['', '   ', 'All models'])('checks %j from one fresh Compatible Model list (#473)', async model => {
  const f = fixture(model);
  const first = await f.check();
  expect(f.calls()).toBe(1);
  expect(first).toMatchObject({ ok: true, models: ['chat', 'demo-tts'] });
  expect(first.message).toContain('1 voices');
  f.reset(200);
  expect(await f.check()).toMatchObject({ ok: true, models: ['chat', 'new-tts'] });
  expect(f.calls()).toBe(1);
  expect(f.posts).toEqual([]);
});

it.each([404, 503])('does not retry a missing or failed Model listing (HTTP %i, #473)', async status => {
  const f = fixture('');
  f.reset(status);
  expect((await f.check()).ok).toBe(false);
  expect(f.calls()).toBe(1);
  expect(f.posts).toHaveLength(0);
});

it('retains concrete probes and cancellation before expansion (#473)', async () => {
  const concrete = fixture('demo-tts');
  expect((await concrete.check()).ok).toBe(true);
  expect(concrete.posts).toEqual(['Hi']);
  const f = fixture('');
  const abort = new AbortController();
  const result = testConnection(f.provider(), { newAbortController: () => abort });
  abort.abort();
  expect((await result).ok).toBe(false);
  expect(f.calls()).toBe(1);
  expect(f.posts).toHaveLength(0);
});
