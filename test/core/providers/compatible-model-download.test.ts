import { expect, it } from 'vitest';
import { PREF_PREFIX } from '../../../src/core/settings';
import { runConnectionCheck } from '../../../src/ui/prefs-pane';

it.each(['demo-tts', 'All models', ''])('distinguishes a lost Model download from optional discovery for %j (#623)', async model => {
  const values = new Map([
    [PREF_PREFIX + 'compatible.baseURL', 'https://tts.invalid'],
    [PREF_PREFIX + 'compatible.voices', 'eve'],
    [PREF_PREFIX + 'compatible.model', model],
  ]);
  const prefs = { get: (key: string) => values.get(key), set() {} };
  const check = async (models: () => Response) => {
    const requests: string[] = [];
    const result = await runConnectionCheck(prefs, 'compatible', {
      getWebSocket: () => WebSocket, newRequestId: () => '',
      fetch: async (url, init) => {
        if (init?.method === 'POST') {
          requests.push(JSON.parse(String(init.body)).input);
          return new Response(new Blob(['audio']));
        }
        requests.push(new URL(String(url)).pathname);
        return models();
      },
    });
    return { ...result, requests };
  };
  const failed = { ok: false, message: expect.stringMatching(/^Cannot connect/), requests: ['/v1/models'] };
  expect(await check(() => { throw new TypeError('offline'); })).toMatchObject(failed);
  expect(await check(() => new Response(new ReadableStream({
    start(c) { c.error(new TypeError('lost')); },
  })))).toMatchObject(failed);

  const concrete = model === 'demo-tts';
  const requests = concrete ? ['/v1/models', 'Hi'] : ['/v1/models'];
  for (const reply of [() => new Response('Unsupported'), () => new Response(null, { status: 404 }), () => new Response(null, { status: 405 })]) {
    expect(await check(reply)).toMatchObject({ ok: concrete, requests });
  }
  expect(await check(() => Response.json({ data: [{ id: 'demo-tts' }] }))).toMatchObject({ ok: true, requests });
});
