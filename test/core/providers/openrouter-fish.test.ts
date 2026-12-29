import { expect, it, vi } from 'vitest';
import { createProvider } from '../../../src/core/providers/factory';
import { DEFAULTS } from '../../../src/core/settings';

const officialID = '1'.repeat(32), manualID = '2'.repeat(32), ownID = '3'.repeat(32);
const model = 'fish-audio/s3-pro:free', other = 'vendor/tts';
const signal = new AbortController().signal;
const fishVoice = (id: string, title: string) => ({ _id: id, title, languages: ['zh'], state: 'trained', type: 'tts' });
const speech = (id: string, voices: string[]) => ({ id, name: id, output_modalities: [{type:'speech', supported_parameters:{
  voice:{values:voices}, response_format:{values:['mp3']},
}}] });

function fixture() {
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.includes('author_id=')) return Response.json({ items:[fishVoice(officialID, 'Official narrator')] });
    if (path.includes('self=true')) return Response.json({items:[fishVoice(ownID, 'My narrator')]});
    if (path.endsWith('/model/' + manualID)) return Response.json(fishVoice(manualID, 'Saved narrator'));
    if (path.endsWith('/audio/speech/models')) return Response.json({data:[speech(model, []),speech(other,['eve'])]});
    if (path.endsWith('/audio/speech') && init?.method === 'POST') return new Response('audio', {headers:{'Content-Type':'audio/mpeg'}});
    throw new Error('Unexpected request: ' + path);
  });
  function provider(filter: string, changes = {}, fishKey = '') {
    return createProvider('openrouter', { ...DEFAULTS, fish: {...DEFAULTS.fish, apiKey:fishKey},
      openrouter:{ ...DEFAULTS.openrouter, model:filter, apiKey:'router-only', ...changes } },
    {fetch, getWebSocket:()=>WebSocket, newRequestId:()=>''});
  }
  return { fetch, provider };
}
it('offers official Fish voices with only an OpenRouter key and sends the exact speaker on synthesis', async () => {
  const f = fixture(), p = f.provider(model);
  expect(await p.listVoices()).toEqual([
    {id:model+'#'+officialID, label:'Official narrator', locale:'zh'},
  ]);
  await f.provider(model).synthesize('Read this.', {voice:model+'#'+officialID,signal});
  for (const [url, init] of f.fetch.mock.calls) {
    if (String(url).startsWith('https://api.fish.audio/')) expect(init?.headers).not.toHaveProperty('Authorization');
  }
  const post = f.fetch.mock.calls.find(([, init])=>init?.method==='POST')!;
  expect(post[1]?.headers).toMatchObject({Authorization:'Bearer router-only'});
  expect(JSON.parse(String(post[1]?.body))).toMatchObject({model, voice:officialID});
});
it('retains manual IDs across filters and source switches without offering them on a different model', async () => {
  const f=fixture(), config={includeOfficial:false, includeManual:true, voices:'https://fish.audio/app/m/'+manualID+', '+manualID};
  const rows=await f.provider(model,config).listVoices();
  expect(rows.filter(v=>v.id.endsWith(manualID))).toEqual([{id:model+'#'+manualID,label:'Saved narrator',locale:'zh'}]);
  expect(await f.provider(other,config).listVoices()).toEqual([{id:other+'#eve',label:'eve',locale:'mul'}]);
  expect((await f.provider('',config).listVoices()).find(v=>v.id.endsWith(manualID))?.label).toBe(model+' · Saved narrator');
  await expect(f.provider(model,{...config,includeManual:false}).synthesize('Hi',{voice:model+'#'+manualID,signal})).rejects.toThrow();
  expect(f.fetch.mock.calls.some(([,i])=>i?.method==='POST')).toBe(false);
});
it.each([
  { includeOfficial: false, includeManual: false, expected: [] },
  { includeOfficial: true, includeManual: false, expected: [officialID] },
  { includeOfficial: false, includeManual: true, expected: [manualID] },
  { includeOfficial: true, includeManual: true, expected: [officialID, manualID] },
])('limits a Fish Model to enabled sources (Official $includeOfficial, Manual $includeManual) even after an upgrade (#532)', async ({
  includeOfficial, includeManual, expected,
}) => {
  const f = fixture();
  const config = { includeOfficial, includeManual, includeOwn: true, voices: 'https://fish.audio/m/' + manualID };
  // A published speaker must not bypass the source switches, including during synthesis.
  f.fetch.mockResolvedValueOnce(Response.json({ data: [speech(model, ['published', manualID])] }));
  const make = () => f.provider(model, config, 'fish-only');
  expect((await make().listVoices()).map(row => row.id)).toEqual(expected.map(id => model + '#' + id));
  for (const id of ['', 'published', ownID, officialID, manualID]) {
    const result = make().synthesize('Hi', { voice: model + '#' + id, signal });
    if (expected.includes(id)) await result;
    else await expect(result).rejects.toMatchObject({ kind: 'unavailable-choice' });
  }
  const calls = f.fetch.mock.calls;
  expect(calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)).voice)).toEqual(expected);
  expect(calls.some(([url]) => String(url).includes('self=true'))).toBe(false);
  for (const [url, init] of calls) if (String(url).startsWith('https://api.fish.audio/')) {
    expect(init?.credentials).toBe('omit');
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
  }
});

it('keeps personal discovery in All models and never forwards the Fish key to OpenRouter', async () => {
  const f=fixture(), config={includeOwn:true,includeOfficial:false};
  expect((await f.provider('',config).listVoices()).some(v=>v.id.endsWith(ownID))).toBe(false);
  const p=f.provider('',config,'fish-only');
  expect((await p.listVoices()).find(v=>v.id.endsWith(ownID))?.label).toBe(model+' · My narrator');
  const own=f.fetch.mock.calls.find(([url])=>String(url).includes('self=true'))!;
  expect(own[1]?.headers).toMatchObject({Authorization:'Bearer fish-only'});
  await p.synthesize('Hello',{voice:model+'#'+ownID,signal});
  const specific = f.provider(model, config, 'fish-only');
  for (const id of [ownID, '']) {
    await expect(specific.synthesize('Hi', { voice: model + '#' + id, signal })).rejects.toMatchObject({ kind: 'unavailable-choice' });
  }
  expect(await specific.listVoices()).toEqual([]);
  expect((await p.listVoices()).map(v => v.id)).toEqual([model + '#', model + '#' + ownID, other + '#eve']);
  expect(f.fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  for(const [url,init] of f.fetch.mock.calls) if(String(url).startsWith('https://openrouter.ai/')) {
    expect(JSON.stringify(init?.headers)).not.toContain('fish-only');
  }
});

it('routes an added voice only to Fish even when another endpoint accepts the default voice', async () => {
  const f = fixture();
  const fish = speech(model, []);
  const ep = (provider_slug:string, format:string) => ({provider_slug, output_modalities:[{type:'speech',
    supported_parameters:{voice:{values:[]}, response_format:{values:[format]}}}]});
  f.fetch.mockResolvedValueOnce(Response.json({data:[{...fish, endpoints:[ep('heygen','mp3'), ep('fish-audio','wav')]}]}));
  const p = f.provider(model);
  const rows = await p.listVoices();
  const id = rows.find(v => v.label === 'Official narrator')!.id;
  await p.synthesize('Hi', {voice:id, signal});
  const request = f.fetch.mock.calls.find(([,init]) => init?.method === 'POST')!;
  expect(JSON.parse(String(request[1]?.body))).toMatchObject({model, voice:officialID, response_format:'wav', provider:{only:['fish-audio']}});
});

it('refreshes only configured public manual metadata on a verified key (#463)', async () => {
  const f = fixture();
  const config = { includeManual: true, includeOfficial: false, voices: manualID };
  const make = () => f.provider(model, config);
  let lookup = 0;
  f.fetch.mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith('/key')) return Response.json({ data: { label: 'fixture' } });
    if (url.endsWith('/audio/speech/models')) return Response.json({ data: [speech(model, [])] });
    if (url.endsWith('/model/' + manualID)) {
      if (++lookup === 1) return new Response('', { status: 404 });
      return lookup === 2 ? Response.json(fishVoice(manualID, 'Recovered')) : new Response('', { status: 503 });
    }
    throw Error('Unexpected request');
  });
  const manual = async (p = make()) => (await p.listVoices()).find(v => v.id === model + '#' + manualID);
  expect((await manual())?.label).toContain('not found');
  await manual();
  await f.provider(model, { ...config, includeManual: false }).checkConnection!();
  await manual();
  expect(lookup).toBe(1);
  await make().checkConnection!();
  expect(lookup).toBe(1);
  const recovered = { id: model + '#' + manualID, label: 'Recovered', locale: 'zh' };
  expect(await Promise.all([manual(), manual()])).toEqual([recovered, recovered]);
  expect(await manual()).toEqual(recovered);
  expect(lookup).toBe(2);
  await make().checkConnection!();
  const retry = make();
  expect(await manual(retry)).toEqual(recovered);
  expect(lookup).toBe(3);
  expect(retry.voiceListNotices?.()).toContainEqual(expect.objectContaining({ kind: 'stale' }));
  for (const [url, init] of f.fetch.mock.calls) {
    expect(init?.method).not.toBe('POST');
    if (String(url).endsWith('/model/' + manualID)) {
      expect(init?.credentials).toBe('omit');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
    }
  }
});

it.each(['removed', 'no Fish endpoint', 'WAV only'])('uses current routes after Fish metadata resolves (%s, #557)', async change => {
  const f = fixture();
  const make = () => f.provider(model, { includeOfficial: false, includeManual: true, voices: manualID });
  f.fetch.mockResolvedValueOnce(Response.json({ data: [speech(model, [])] }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const [row] = await make().listVoices();
  let release!: (r: Response) => void;
  const waiting = new Promise<Response>(resolve => { release = resolve; });
  f.fetch.mockReturnValueOnce(waiting);
  const reading = make().synthesize('Read.', { voice: row.id, signal });
  await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(3));
  const listing = make().listVoices();
  await new Promise(resolve => setImmediate(resolve));

  const endpoints = [{ provider_slug: 'heygen', ...speech(model, [manualID]) }];
  if (change === 'WAV only') {
    const fish = speech(model, []);
    fish.output_modalities[0].supported_parameters.response_format.values = ['wav'];
    endpoints.push({ provider_slug: 'fish-audio/current', ...fish });
  }
  const updated = change === 'removed' ? [] : [{ id: model, endpoints }];
  f.fetch.mockResolvedValueOnce(Response.json({ data: [speech(other, ['eve']), ...updated] }));
  await f.provider(other).listVoices();
  release(Response.json(fishVoice(manualID, 'Recovered')));

  if (change === 'WAV only') await reading;
  else await expect(reading).rejects.toMatchObject({ kind: 'unavailable-choice' });
  const posts = f.fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)));
  expect(posts).toEqual(change === 'WAV only' ? [{
    model, voice: manualID, input: 'Read.', response_format: 'wav', provider: { only: ['fish-audio/current'] },
  }] : []);
  expect((await listing).map(v => v.id)).toEqual(change === 'WAV only' ? [row.id] : []);
});
