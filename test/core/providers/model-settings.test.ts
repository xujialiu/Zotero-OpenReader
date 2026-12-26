import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, loadSettings, PREF_PREFIX } from '../../../src/core/settings';
import { createProvider } from '../../../src/core/providers/factory';
import { modelOption } from '../../../src/ui/model-menu';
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
    expect((await openRouterModels(fetch)).map(m => [m.id, m.free])).toEqual([
      [ids[1], true], [ids[0], false], [ids[2], undefined], [ids[3], undefined],
    ]);
  });
  it('keeps the exact free variant identifiable when the pricing request fails (#413)', async () => {
    const models = [
      { ...speech[0], id: 'fish-audio/s3-pro', name: 'Fish Audio: S3 Pro' },
      { ...speech[1], id: 'fish-audio/s3-pro:free', name: 'Fish Audio: S3 Pro (free)' },
      { ...speech[2], id: 'demo/freestyle', name: 'A Freestyle Model' },
    ];
    const fetch = vi.fn(async (url: RequestInfo | URL) => String(url).includes('?')
      ? new Response(null, {status: 503}) : Response.json({data: models}));
    const choices = await openRouterModels(fetch);
    expect(choices.map(m => modelOption(m))).toEqual([
      {id: 'fish-audio/s3-pro:free', label: 'Fish Audio: S3 Pro (free)'},
      {id: 'demo/freestyle', label: 'A Freestyle Model'},
      {id: 'fish-audio/s3-pro', label: 'Fish Audio: S3 Pro'},
    ]);
  });
  it('uses explicit nonzero rates before falling back to an OpenRouter variant ID', async () => {
    const fetch = vi.fn(async (url: RequestInfo | URL) => Response.json({
      data: String(url).includes('?') ? [{ id: ids[1], pricing: { prompt: '0.01', completion: '0' } }] : speech,
    }));
    expect((await openRouterModels(fetch)).find(m => m.id === ids[1])?.free).toBe(false);
  });
  it('shows just the Model name when a provider gives no price', () => {
    expect(modelOption({ id: 'mimo-v2.5-tts' })).toEqual({ id: 'mimo-v2.5-tts', label: 'mimo-v2.5-tts' });
    expect(modelOption({ id: 'tts', name: 'Hosted Voice' }).label).toBe('Hosted Voice');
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
