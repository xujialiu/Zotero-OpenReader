import { afterEach, expect, it, vi } from 'vitest';
import { PREF_PREFIX } from '../../src/core/settings';
import { onPaneLoad } from '../../src/ui/prefs-pane';
import { providerRowIds } from '../../src/ui/provider-rows';

class Control {
  value = '';
  label = '';
  children: Control[] = [];
  listeners = new Map<string, Set<() => unknown>>();
  getAttribute() { return null; }
  setAttribute() {}
  querySelectorAll() { return []; }
  addEventListener(type: string, listener: () => unknown) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: () => unknown) { this.listeners.get(type)?.delete(listener); }
  fire(type = 'command') { return Promise.all([...(this.listeners.get(type) ?? [])].map(listener => listener())); }
  replaceChildren(...options: Control[]) { this.children = options; }
}

afterEach(() => vi.unstubAllGlobals());

function pane() {
  const address = PREF_PREFIX + 'compatible.baseURL';
  const values = new Map<string, unknown>([[address, 'https://a.invalid'], [PREF_PREFIX + 'compatible.voices', 'eve']]);
  const watchers = new Map<{ key: string }, () => void>();
  const prefs = {
    get: (key: string) => values.get(key), prefHasUserValue: (key: string) => values.has(key),
    set(key: string, value: unknown) {
      if (values.get(key) === value) return;
      values.set(key, value);
      for (const [entry, watch] of watchers) if (entry.key === key) watch();
    },
    registerObserver(name: string, watch: () => void) {
      const token = { key: 'extensions.zotero.' + name };
      watchers.set(token, watch);
      return token;
    },
    unregisterObserver: (token: { key: string }) => watchers.delete(token),
  };
  vi.stubGlobal('Zotero', { Prefs: prefs, Notifier: { registerObserver() {}, unregisterObserver() {} },
    Reader: { _readers: [] }, Sync: { Runner: { enabled: false } }, logError: vi.fn(), debug() {}, locale: 'en-US' });
  const row = providerRowIds('compatible'), win = new Control(), field = new Control(), list = new Control();
  const elements = new Map(Object.values(row).map(id => [id, new Control()]));
  elements.set('ztts-compatible-model', field);
  elements.set('ztts-compatible-models', list);
  const doc = { getElementById: (id: string) => elements.get(id) ?? null, createElementNS: () => new Control(),
    defaultView: win, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, removeEventListener() {} };
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
    const host = new URL(String(url)).hostname;
    if (host === 'down.invalid') return new Response(null, { status: 503 });
    return Response.json({ data: [{ id: host === 'a.invalid' ? 'a-tts' : 'my-narrator' }] });
  });
  onPaneLoad(doc as unknown as Document, { providerDeps: () => ({ fetch, newRequestId: () => '', getWebSocket: () => WebSocket }) });
  return { field, fetch, list, values, prefs, test: () => elements.get(row.test)!.fire(), enable: () => elements.get(row.toggle)!.fire(),
    change: (host: string) => prefs.set(address, 'https://' + host + '.invalid'), close: () => win.fire('unload'),
    choices: () => list.children.map(o => o.value) };
}

it('keeps only the current server’s manual suggestions when automatic expansion fails (#474)', async () => {
  const p = pane();
  await p.test();
  expect(p.choices()).toEqual(['All models', 'a-tts']);
  p.change('b');
  expect.soft(p.choices()).toEqual(['All models']);
  await p.enable();
  expect(p.values.get(PREF_PREFIX + 'compatible.enabled')).not.toBe(true);
  expect(p.choices()).toEqual(['All models', 'my-narrator']);
  expect(p.list.children[1].label).toBe('my-narrator');
  expect(p.fetch.mock.calls.some(([,init]) => init?.method === 'POST')).toBe(false);
  p.field.value = 'my-narrator';
  await p.field.fire('input');
  expect(p.values.get(PREF_PREFIX + 'compatible.model')).toBe('my-narrator');
  await p.test();
  expect(p.fetch.mock.calls.filter(([,init]) => init?.method === 'POST')).toHaveLength(1);
  p.field.value = '';
  await p.field.fire('input');
  p.change('down');
  await p.test();
  expect(p.choices()).toEqual(['All models']);
  p.change('a');
  await p.test();
  expect(p.choices()).toEqual(['All models', 'a-tts']);
  p.close();
});

it.each(['unload', 'return to address'])('discards stale Model results after %s (#474)', async action => {
  const p = pane();
  let release!: (res: Response) => void;
  p.fetch.mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }));
  const check = p.test();
  if (action === 'unload') p.close();
  else { p.change('b'); p.change('a'); }
  const before = p.choices();
  release(Response.json({ data: [{ id: 'stale-tts' }] }));
  await check;
  expect(p.choices()).toEqual(before);
  if (action !== 'unload') p.close();
});

it.each(['apiKey', 'headers'])('retires discovered Models after a same-address %s change (#612)', async field => {
  const p = pane();
  const key = PREF_PREFIX + 'compatible.' + field;
  await p.test();
  expect(p.choices()).toEqual(['All models', 'a-tts']);
  p.field.value = 'typed-model';
  await p.field.fire('input');
  expect(p.choices()).toContain('a-tts');
  const before = p.fetch.mock.calls.length;
  p.prefs.set(key, field === 'apiKey' ? 'fixture' : 'X-Account: second');
  expect(p.choices()).toEqual(['All models']);
  expect(p.field.value).toBe('typed-model');
  expect(p.fetch.mock.calls).toHaveLength(before);
  await p.close();
});

it.each(['apiKey', 'headers'])('rejects a late discovery after changing %s and back (#612)', async field => {
  const p = pane();
  const key = PREF_PREFIX + 'compatible.' + field;
  p.prefs.set(key, '');
  let release!: (response: Response) => void;
  p.fetch.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const pending = p.test();
  p.prefs.set(key, field === 'apiKey' ? 'fixture' : 'X-Account: second');
  p.prefs.set(key, '');
  release(Response.json({ data: [{ id: 'stale-tts' }] }));
  await pending;
  expect(p.choices()).toEqual(['All models']);
  await p.test();
  expect(p.choices()).toEqual(['All models', 'a-tts']);
  await p.close();
});
