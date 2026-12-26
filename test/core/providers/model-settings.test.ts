import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, loadSettings, PREF_PREFIX } from '../../../src/core/settings';
import { createProvider } from '../../../src/core/providers/factory';
import { openRouterModels } from '../../../src/core/providers/openrouter';
import { runConnectionCheck } from '../../../src/ui/prefs-pane';

const ids = ['vendor/a', 'vendor/a:free', 'vendor/c', 'vendor/d'];
const speech = ids.map(id => ({ id, name: id, output_modalities: [{ type: 'speech', supported_parameters: {
  voice: { values: ['eve'] }, response_format: { values: ['mp3'] },
} }] }));
const deps = (fetch: typeof globalThis.fetch) => ({ fetch, newRequestId: () => '', getWebSocket: () => WebSocket });

describe('Model selection in Settings', () => {
  it('joins prices by the exact eligible Model ID and sorts confirmed free choices first', async () => {
    const prices = [{ id: ids[0], pricing: { prompt: '0', completion: '0.01' } },
      { id: ids[1], pricing: { prompt: '0', completion: '0' } },
      { id: ids[2], pricing: { prompt: '', completion: 0 } },
      { id: 'not/speech', pricing: { prompt: 0, completion: 0 } }];
    const fetch = vi.fn(async (url: RequestInfo | URL) => Response.json({ data: String(url).includes('?') ? prices : speech }));
    expect((await openRouterModels(fetch)).map(m => [m.id, m.cost])).toEqual([
      [ids[1], 'free'], [ids[0], 'paid'], [ids[2], 'unknown'], [ids[3], 'unknown'],
    ]);
  });
  it('retains the eligible choices when pricing is down', async () => {
    const fetch = vi.fn(async (url: RequestInfo | URL) => String(url).includes('?')
      ? new Response(null, {status: 503}) : Response.json({data: speech}));
    expect((await openRouterModels(fetch)).map(m => m.cost)).toEqual(ids.map(() => 'unknown'));
  });
  it('limits discovery and rejects a saved voice on a different Model before any speech request', async () => {
    const settings = loadSettings({get: k => k === PREF_PREFIX + 'openrouter.model' ? ids[1] : k.endsWith('.apiKey') ? 'fixture' : undefined, set: vi.fn()});
    const fetch = vi.fn(async () => Response.json({ data: speech }));
    const p = createProvider('openrouter', settings, deps(fetch));
    expect((await p.listVoices()).map(v => v.id)).toEqual([ids[1] + '#eve']);
    await expect(p.synthesize('Hi', {voice: ids[0] + '#eve', signal: new AbortController().signal})).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(['fish', 'openrouter', 'mimo'] as const)('%s authenticates without a voice listing or synthesis', async id => {
    const fetch = vi.fn(async () => Response.json(id === 'openrouter' ? {data:{label:'fixture'}} :
      id === 'mimo' ? {data:[{id:'mimo-v2.5-tts'}, {id:'mimo-v2.5'}, {id:'mimo-v2.5-tts-voiceclone'}]} : {items:[]}));
    const outcome = await runConnectionCheck({get: k => k.endsWith('.apiKey') ? 'fixture' : undefined, set: vi.fn()}, id, deps(fetch));
    expect(outcome.ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    if (id === 'mimo') expect(outcome.models).toEqual(['mimo-v2.5-tts']);
  });
  it.each([new Response(null, {status:404}), Response.json({unexpected:[]})])('requires a valid MiMo auth response', async response => {
    const fetch = vi.fn(async () => response);
    const p = createProvider('mimo', {...DEFAULTS, mimo:{...DEFAULTS.mimo, apiKey:'fixture'}}, deps(fetch));
    await expect(p.listModels!()).rejects.toThrow();
  });
});
