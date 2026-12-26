import { describe, expect, it, vi } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { DEFAULTS } from '../../../src/core/settings';

const signal = new AbortController().signal;
const models = [{ id: 'demo-tts-a', pricing: { prompt:'0.02', completion:'0' } }, { id:'demo-tts-b', pricing:{prompt:'0',completion:'0'} }];
const fish = ['s3-pro', 's3-pro-free'].map((id, i) => ({
  id:'fish-audio/'+id, architecture:{modality:'text->speech'}, pricing:{prompt:i ? '0' : '0.001'},
}));
describe('All models routes the selected model and voice', () => {
  it.each(['mimo','compatible','fish'] as const)('%s keeps same-named speakers distinct and sends the selected Model', async id => {
    const posted: RequestInit[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?:RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({data:id === 'fish' ? fish : id === 'compatible' ? models : [{id:'mimo-v2.5-tts'},{id:'mimo-v3-tts'}]});
      if (String(input).includes('self=true')) return Response.json({items:[]});
      if (init?.method==='POST') {
        posted.push(init);
        if (id==='fish') return new Response('data: {"audio_base64":"YQ=="}\n\n');
        if (id==='mimo') return Response.json({choices:[{message:{audio:{data:'YQ=='}}}]});
        return new Response('audio',{headers:{'content-type':'audio/mpeg'}});
      }
      throw Error('Unexpected '+input);
    });
    const s={...DEFAULTS,[id]:{...DEFAULTS[id],model:'All models',apiKey:'fixture',baseURL:'https://example.invalid',voices:'Mia',includeOfficial:false,includeOwn:true}};
    const make=()=>createProvider(id,s,{fetch,getWebSocket:()=>WebSocket,newRequestId:()=>''});
    const voices=await make().listVoices();
    const target=id==='fish'?'s3-pro-free':id==='mimo'?'mimo-v3-tts':'demo-tts-b';
    expect(voices).toHaveLength(2);
    expect(voices[0].id).not.toBe(voices[1].id);
    const picked=voices.find(v=>v.label.startsWith(target+' · '))!;
    expect(picked).toBeDefined();
    await make().synthesize('Hello',{voice:picked.id,signal});
    expect(posted).toHaveLength(1);
    const body=JSON.parse(String(posted[0].body));
    if(id==='fish') expect(new Headers(posted[0].headers).get('model')).toBe(target);
    else expect(body.model).toBe(target);
    await expect(make().synthesize('Hello',{voice:'Mia',signal})).rejects.toThrow();
    expect(posted).toHaveLength(1);
  });
});

it('sorts free Compatible suggestions first and uses speech capabilities for All models', async () => {
  const { runConnectionCheck } = await import('../../../src/ui/prefs-pane');
  const { PREF_PREFIX } = await import('../../../src/core/settings');
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') throw Error('Unexpected speech charge');
    if (String(url).endsWith('/models')) return Response.json({data:[
      ...models, {id:'audio-chat',output_modalities:['text']},
      {id:'custom',output_modalities:['speech'], pricing:{prompt:'0',completion:'0'}},
    ]});
    return Response.json({voices:['eve']});
  });
  const settings={ 'compatible.model':'All models','compatible.baseURL':'https://example.invalid' } as Record<string,string>;
  const result=await runConnectionCheck({get:k=>settings[k.slice(PREF_PREFIX.length)],set:vi.fn()},'compatible',
    {fetch,getWebSocket:()=>WebSocket,newRequestId:()=>''});
  expect(result.ok).toBe(true);
  expect(result.models).toEqual(['custom','demo-tts-b','audio-chat','demo-tts-a']);
  expect(result.message).toContain('3 voices');
  expect(fetch.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
});

it.each(['', '   ', 'All models'])('treats Compatible Model %j as the same discovery and synthesis choice', async model => {
  const { runConnectionCheck } = await import('../../../src/ui/prefs-pane');
  const { PREF_PREFIX, audioSetup } = await import('../../../src/core/settings');
  const baseURL = 'https://example.invalid';
  const settings = { ...DEFAULTS, compatible: { ...DEFAULTS.compatible, baseURL, model } };
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });
    return String(url).endsWith('/models') ? Response.json({ data: models }) : Response.json({ voices: ['eve'] });
  });
  const deps = { fetch, getWebSocket: () => WebSocket, newRequestId: () => '' };
  const values = new Map([[PREF_PREFIX + 'compatible.baseURL', baseURL], [PREF_PREFIX + 'compatible.model', model]]);
  const check = await runConnectionCheck({ get: key => values.get(key), set: vi.fn() }, 'compatible', deps);
  expect(check.ok).toBe(true);
  expect(check.message).toContain('2 voices');
  expect(check.message).not.toContain('not in');
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  const provider = createProvider('compatible', settings, deps);
  const voices = await provider.listVoices();
  expect(voices.map(v => v.label).sort()).toEqual(['demo-tts-a · eve', 'demo-tts-b · eve']);
  const picked = voices.find(v => v.label === 'demo-tts-b · eve')!;
  await provider.synthesize('Hello', { voice: picked.id, signal });
  const posts = fetch.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(String(posts[0][1]?.body))).toMatchObject({ model: 'demo-tts-b', voice: 'eve' });
  expect(audioSetup(settings, 'compatible')).toBe(audioSetup({
    ...settings, compatible: { ...settings.compatible, model: 'All models' },
  }, 'compatible'));
});
