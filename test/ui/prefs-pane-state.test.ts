import { refusedSpeech } from '../core/providers/refused-speech';
import { deferredAzure } from '../core/providers/deferred-azure';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProvider } from '../../src/core/providers/factory';
import { collectCatalog } from '../../src/read-aloud/catalog';
import { createRemoteInterface } from '../../src/read-aloud/remote-interface';
import { audioIdentity, DEFAULTS, loadSettings, PREF_PREFIX, SWITCH_IDS, type PrefsBackend, type ZoteroTier } from '../../src/core/settings';
import { applyBackup, BACKUP_FILENAME, BACKUP_FORMAT, flattenSettings } from '../../src/core/settings-backup';
import { createZoteroRefusals } from '../../src/read-aloud/zotero-refusals';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { createPlayerStop } from '../../src/read-aloud/player-stop';
import { createReadingImpact } from '../../src/read-aloud/settings-impact';
import { createSettingsSyncTransport, type SettingsSyncApplied } from '../../src/core/settings-sync-transport';
import { serializeSharedSettings, SYNCABLE_KEYS, type SyncState } from '../../src/core/settings-sync';
import { onPaneLoad, runConnectionCheck, type PaneHooks } from '../../src/ui/prefs-pane';
import { POSITIONS_IDS } from '../../src/ui/backup-rows';
import { providerRowIds } from '../../src/ui/provider-rows';
import { FISH_SOURCE_IDS } from '../../src/ui/fish-voice-sources';
import { FISH_MODEL_MENU_ID, FISH_MODEL_PREF } from '../../src/ui/fish-model-rows';

class Element {
  children: Element[] = [];
  appendChild(child: Element) { this.children.push(child); return child; }
  replaceChildren(...children: Element[]) { this.children = children; }
  disabled = false;
  checked = false;
  hidden = false;
  value = '';
  placeholder = '';
  textContent = '';
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<() => unknown>>();
  fields: Element[] = [];
  entries: Array<{ label: string; value: string }> = [];
  appendItem(label: string, value: string) { this.entries.push({ label, value }); }
  removeAllItems() { this.entries.length = 0; }
  setAttribute(name: string, value: string) { this.attrs.set(name, String(value)); }
  getAttribute(name: string) { return this.attrs.get(name) ?? null; }
  removeAttribute(name: string) { this.attrs.delete(name); }
  querySelectorAll() { return this.fields; }
  addEventListener(type: string, fn: () => unknown) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => unknown) { this.listeners.get(type)?.delete(fn); }
  fire(type = 'command') { return Promise.all([...this.listeners.get(type) ?? []].map(fn => fn())); }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0)) await clean();
  // Finish the pane's non-blocking catalog loads before removing its globals.
  await new Promise<void>(resolve => setImmediate(resolve));
  vi.unstubAllGlobals();
});

/** Real pane wiring, with synchronous Zotero pref notifications and no external network. */
function pane(initial: Record<string, unknown> = {}, hooks: PaneHooks = {}, body?: Element) {
  const store = new Map(Object.entries(flattenSettings(DEFAULTS)).map(([key, value]) => [PREF_PREFIX + key, value as unknown]));
  for (const id of SWITCH_IDS) store.set(`${PREF_PREFIX}${id}.enabled`, false);
  for (const [key, value] of Object.entries(initial)) store.set(PREF_PREFIX + key, value);
  const observers = new Map<number, { key: string; changed: () => void }>();
  let token = 0;
  const prefs: PrefsBackend = {
    get: key => store.get(key),
    set: (key, value) => {
      if (store.get(key) === value) return;
      store.set(key, value);
      for (const observer of [...observers.values()]) if (observer.key === key) observer.changed();
    },
  };
  const accountObservers = new Map<number, { notify(): void }>();
  const errors: unknown[] = [];
  vi.stubGlobal('Zotero', {
    isMac: false, isWin: false, locale: 'en-US',
    Prefs: {
      ...prefs,
      prefHasUserValue: (key: string) => store.has(key),
      registerObserver: (key: string, changed: () => void) => {
        observers.set(++token, { key: 'extensions.zotero.' + key, changed });
        return token;
      },
      unregisterObserver: (id: number) => observers.delete(id),
    },
    Notifier: {
      registerObserver: (observer: { notify(): void }) => { accountObservers.set(++token, observer); return token; },
      unregisterObserver: (id: number) => accountObservers.delete(id),
    },
    Sync: { Runner: { enabled: false } }, Reader: { _readers: [] },
    debug: () => {}, logError: (error: unknown) => errors.push(error),
  });
  const started = deferred();
  const finish = deferred();
  let holdSynthesis = false;
  const reached: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    reached.push(url);
    if (url.endsWith('/v1/audio/speech')) {
      started.resolve();
      if (holdSynthesis) await finish.promise;
      return new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]), { headers: { 'content-type': 'audio/mpeg' } });
    }
    if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'tts-1' }] });
    return Response.json({ models: [], data: [], voices: [] });
  });
  vi.stubGlobal('fetch', fetch);
  const elements = new Map<string, Element>();
  for (const id of [...Object.values(POSITIONS_IDS), 'ztts-restore', 'ztts-webdav-download', 'ztts-backup-message', 'ztts-favorites-only']) {
    elements.set(id, new Element());
  }
  for (const id of ['azure', 'cloudflare', 'compatible', 'fish', 'openrouter', 'system', 'zotero-standard', 'zotero-premium'] as const) {
    for (const key of Object.values(providerRowIds(id))) elements.set(key, new Element());
  }
  elements.set('ztts-compatible-model', new Element());
  elements.set('ztts-fish-api-key', new Element());
  const baseURL = new Element();
  elements.get(providerRowIds('compatible').section)!.fields = [baseURL];
  for (const id of [...Object.values(FISH_SOURCE_IDS), FISH_MODEL_MENU_ID]) elements.set(id, new Element());
  elements.get(providerRowIds('fish').section)!.fields = [FISH_SOURCE_IDS.official, FISH_SOURCE_IDS.own, FISH_SOURCE_IDS.manual, FISH_SOURCE_IDS.modelIds, FISH_MODEL_MENU_ID].map(id => elements.get(id)!);
  for (const key of ['library','include-official','include-manual','model-ids']) {
    elements.set('ztts-openrouter-fish-' + key, new Element());
  }
  for (const id of ['openrouter', 'fish']) {
    for (const suffix of ['model', 'model-status', 'model-retry']) {
      const key = 'ztts-' + id + '-' + suffix;
      if (!elements.has(key)) elements.set(key, new Element());
    }
  }
  elements.set('ztts-voices-speed', new Element());
  elements.set('ztts-voices-status', new Element());
  elements.set('ztts-voices-locales', new Element());
  elements.set('ztts-voices-list', new Element());
  const played: string[] = [];
  const win = Object.assign(new Element(), { AbortController });
  const doc = {
    body,
    createElementNS: (_ns: string, tag: string) => {
      if (tag === 'dialog' && body) {
        const dialog = new Element();
        return Object.assign(dialog, {
          showModal() {}, close() { void dialog.fire('close'); },
          remove() { body.children = body.children.filter(child => child !== dialog); },
        });
      }
      if (tag !== 'audio') return new Element();
      return Object.assign(new Element(), {
        src: '', pause() {}, async play() { played.push(atob(this.src.split(',')[1])); },
      });
    },
    defaultView: win,
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener: () => {}, removeEventListener: () => {},
  } as unknown as Document;
  onPaneLoad(doc, hooks);
  cleanups.push(() => win.fire('unload'));
  const row = (id: (typeof SWITCH_IDS)[number]) => {
    const ids = providerRowIds(id);
    return { toggle: elements.get(ids.toggle)!, test: elements.get(ids.test)!, result: elements.get(ids.result)! };
  };
  return {
    prefs, store, observers, errors, win, row, baseURL, elements, reached, played,
    voices: () => elements.get('ztts-voices-list')!.children,
    hold: () => { holdSynthesis = true; }, started: started.promise, finish: finish.resolve,
    accountObservers,
    accountChanged: () => { for (const observer of accountObservers.values()) observer.notify(); },
    typeURL: (value: string) => { if (!baseURL.disabled) prefs.set(PREF_PREFIX + 'compatible.baseURL', value); },
  };
}

const URL_PREF = PREF_PREFIX + 'compatible.baseURL';
const ENABLED_PREF = PREF_PREFIX + 'compatible.enabled';
const compatible = { 'compatible.baseURL': 'https://good.example', 'compatible.model': 'tts-1', 'compatible.voices': 'alloy' };

it('shows All models as the hint when the Compatible Model is cleared', async () => {
  const p = pane(compatible);
  const field = p.elements.get('ztts-compatible-model')!;
  expect(field.value).toBe('tts-1');
  field.value = '';
  await field.fire('input');
  expect(p.store.get(PREF_PREFIX + 'compatible.model')).toBe('');
  expect(field.placeholder).toBe('All models');
  await p.row('compatible').test.fire();
  expect(p.row('compatible').result.textContent).toContain('1 voices available');
  expect(p.reached).not.toContain('https://good.example/v1/audio/speech');
});

it('passes the Position export and import titles to the file picker (#405)', async () => {
  const init = vi.fn();
  class FilePicker {
    init = init;
    appendFilter() {}
    async show() { return 'cancel'; }
  }
  vi.stubGlobal('ChromeUtils', { importESModule: () => ({ FilePicker }) });
  const p = pane({}, { positionsIO: { list: () => [], importEntries: () => 0 } });
  await p.elements.get(POSITIONS_IDS.export)!.fire();
  await p.elements.get(POSITIONS_IDS.import)!.fire();
  expect(init.mock.calls.map(([, title]) => title)).toEqual(['Export reading positions', 'Import reading positions']);
});

describe('checked settings in the real pane (#214)', () => {
  it('holds the input during a real synthesis check and enables only the checked address', async () => {
    const p = pane(compatible);
    p.hold();
    const checking = p.row('compatible').toggle.fire();
    await p.started;
    p.typeURL('https://typo.example');
    p.finish();
    await checking;
    expect(p.store.get(ENABLED_PREF)).toBe(true);
    expect(p.store.get(URL_PREF)).toBe('https://good.example');
    expect(p.reached).toContain('https://good.example/v1/audio/speech');
    expect(p.reached.some(url => url.startsWith('https://typo.example'))).toBe(false);
  });

  it.each(['toggle', 'test'] as const)('discards an old %s result when settings change outside the input', async action => {
    const p = pane(compatible);
    p.hold();
    const checking = p.row('compatible')[action].fire();
    await p.started;
    p.prefs.set(URL_PREF, 'https://typo.example');
    const get = vi.spyOn(p.elements, 'get');
    p.finish();
    await checking;
    expect(get).not.toHaveBeenCalledWith('ztts-compatible-models');
    expect(p.store.get(ENABLED_PREF)).toBe(false);
    expect(p.row('compatible').result.textContent).toMatch(/settings changed.*check again/i);
    expect(p.baseURL.disabled).toBe(false);
  });

  it('does not enable from an answer that arrives after the pane closes', async () => {
    const p = pane(compatible);
    p.hold();
    const checking = p.row('compatible').toggle.fire();
    await p.started;
    await p.win.fire('unload');
    p.finish();
    await checking;
    expect(p.store.get(ENABLED_PREF)).toBe(false);
  });
});

describe('external tier changes in the real pane (#215)', () => {
  it.each([
    ['standard', 'quota-exceeded'], ['premium', 'quota-exceeded'],
    ['standard', 'daily-limit-exceeded'], ['premium', 'daily-limit-exceeded'],
  ] as const)('shows Enable after a %s %s refusal switches the tier off', async (tier, code) => {
    const key = `zotero-${tier}.enabled`;
    const p = pane({ [key]: true });
    expect(p.row(`zotero-${tier}`).toggle.getAttribute('label')).toBe('Disable');
    const refusals = createZoteroRefusals<unknown>({
      readers: () => [], usesTier: () => false, close: () => {},
      isOn: (t: ZoteroTier) => p.prefs.get(`${PREF_PREFIX}zotero-${t}.enabled`) === true,
      switchOff: (t: ZoteroTier) => p.prefs.set(`${PREF_PREFIX}zotero-${t}.enabled`, false),
      credits: async () => 0, remind: () => {}, label: () => 'Zotero voices', log: error => { throw error; },
    });
    await refusals.refused({}, { code, tier, minutes: 0 });
    expect(p.prefs.get(PREF_PREFIX + key)).toBe(false);
    expect(p.row(`zotero-${tier}`).toggle.getAttribute('label')).toBe('Enable');
  });

  it('removes the provider observers when the pane unloads', async () => {
    const p = pane();
    expect([...p.observers.values()].some(o => o.key === PREF_PREFIX + 'zotero-premium.enabled')).toBe(true);
    await p.win.fire('unload');
    expect(p.observers.size).toBe(0);
  });
});

describe('a checked System list reaches open Players (#241)', () => {
  it.each([true, false])('notifies live lists only for an accepted successful check (success: %s)', async success => {
    const voicesChanged = vi.fn();
    const reset = vi.fn();
    const p = pane({ 'system.enabled': true }, {
      voicesChanged,
      providerDeps: () => ({
        fetch: async () => { throw new Error('No network request is needed'); },
        getWebSocket: () => { throw new Error('No WebSocket is needed'); },
        newRequestId: () => 'unused',
        system: {
          backend: {
            platform: 'win', wordTimestamps: true, reset, stop: () => {}, state: () => ({}),
            send: async () => ({ id: 1, ok: true, voices: success ? [{ id: 'sapi5/David', name: 'David', desc: 'David', lang: 'en-US' }] : [], ms: 1000, words: [{ t: 10, c: 0, n: 4 }] }),
          },
          tempFile: async () => 'probe.wav', readFile: async () => new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]), removeFile: async () => {},
        },
      }),
    });
    await p.row('system').test.fire();
    expect(reset).toHaveBeenCalledOnce();
    expect(voicesChanged).toHaveBeenCalledTimes(success ? 1 : 0);
    // There is no enabled-pref notification to refresh open Players for this check.
    expect(p.prefs.get(PREF_PREFIX + 'system.enabled')).toBe(true);
    expect(p.row('system').result.textContent).toMatch(success ? /Connected/ : /no installed voices/);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(p.errors.map(error => String(error))).toEqual(success ? [] : ['Error: system: listing voices failed: Windows reported no installed voices']);
  });
});

describe('Fish source restrictions across pane refreshes (#216)', () => {
  it('owns Model and source choices through the same Provider settings group (#230)', async () => {
    const p = pane({ 'fish.includeManual': false });
    const model = p.elements.get(FISH_MODEL_MENU_ID)!;
    const manual = p.elements.get(FISH_SOURCE_IDS.manual)!;
    const ids = p.elements.get(FISH_SOURCE_IDS.modelIds)!;
    expect(model.entries.map(entry => entry.value)).toEqual(['All models', 's2.1-pro-free', 'drama-3', 's2-pro', 's2.1-pro']);
    expect(ids.disabled).toBe(true);
    model.value = 's2-pro';
    await model.fire();
    expect(p.prefs.get(FISH_MODEL_PREF)).toBe('s2-pro');
    manual.checked = true;
    await manual.fire();
    expect(p.prefs.get(PREF_PREFIX + 'fish.includeManual')).toBe(true);
    expect(ids.disabled).toBe(false);
    p.prefs.set(PREF_PREFIX + 'fish.enabled', true);
    expect([model.disabled, manual.disabled, ids.disabled]).toEqual([false, true, true]);
    model.value = 'drama-3';
    await model.fire();
    expect(p.prefs.get(FISH_MODEL_PREF)).toBe('drama-3');
    expect(model.value).toBe('drama-3');
    p.prefs.set(PREF_PREFIX + 'fish.enabled', false);
    p.prefs.set(PREF_PREFIX + 'fish.includeManual', false);
    p.accountChanged();
    expect([model.disabled, manual.disabled, ids.disabled]).toEqual([false, false, true]);
    await p.win.fire('unload');
    p.prefs.set(FISH_MODEL_PREF, 'drama-3');
    expect(model.value).toBe('drama-3');
    expect(p.observers.size).toBe(0);
  });

  it.each(['test', 'failed enable', 'account change'] as const)('retains the Manual voices restriction after %s', async action => {
    const p = pane({ 'fish.includeManual': false, 'fish.voices': 'saved-reference' });
    const ids = p.elements.get(FISH_SOURCE_IDS.modelIds)!;
    expect(ids.disabled).toBe(true);
    if (action === 'account change') p.accountChanged();
    else await p.row('fish')[action === 'test' ? 'test' : 'toggle'].fire();
    expect(ids.disabled).toBe(true);
    expect(p.prefs.get(PREF_PREFIX + 'fish.voices')).toBe('saved-reference');
  });
});

it('preserves the native System voice and speed through Enable and Disable (#324)', async () => {
  const p = pane({}, {
    providerDeps: () => ({
      fetch: async () => { throw Error('unexpected request'); }, getWebSocket: () => WebSocket, newRequestId: () => '',
      system: {
        backend: {
          platform: 'mac', wordTimestamps: false, reset() {}, stop() {}, state: () => ({}),
          send: async () => ({ id: 1, ok: true, voices: [{ id: 'osx/test', name: 'Test', desc: 'Test', lang: 'en-US' }] }),
        },
        tempFile: async () => 'stub', readFile: async () => new Uint8Array([1, 2, 3]), removeFile: async () => {},
      },
    }),
  });
  const key = 'extensions.zotero.reader.readAloudVoices';
  const voice = 'local-urn:moz-tts:osx:test';
  const saved = JSON.stringify({ en: { voice, tierVoices: { local: voice }, speed: 1.3 } });
  p.prefs.set(key, saved);
  for (const on of [true, false]) {
    await p.row('system').toggle.fire();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(p.prefs.get(PREF_PREFIX + 'system.enabled')).toBe(on);
    expect(p.prefs.get(key)).toBe(saved);
  }
});

it('finishes a connection check without reaching into a closed pane for Model suggestions (#332)', async () => {
  const p = pane(compatible);
  p.hold();
  const pending = p.row('compatible').test.fire();
  await p.started;
  await p.win.fire('unload');
  Object.assign(p.win, { closed: true });
  const get = vi.spyOn(p.elements, 'get');
  p.finish();
  await pending;
  expect(get).not.toHaveBeenCalledWith('ztts-compatible-models');
});

it('retries a failed public Model list with a valid enabled OpenRouter key and retains the selection', async () => {
  const { initModelMenu } = await import('../../src/ui/model-menu');
  const menu = new Element(), status = new Element(), retry = new Element();
  const items = new Map([['ztts-openrouter-model', menu], ['ztts-openrouter-model-status', status], ['ztts-openrouter-model-retry', retry]]);
  const values = new Map<string, string | boolean>([[PREF_PREFIX + 'openrouter.model', 'fish-audio/s3-pro:free'], [PREF_PREFIX + 'openrouter.enabled', true]]);
  const load = vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce([
    {id:'fish-audio/s3-pro:free', label:'S3 Pro (free)'}, {id:'fish-audio/s3-pro', label:'S3 Pro (paid)'},
  ]);
  const refuse = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const picker = initModelMenu({getElementById: id => items.get(id)}, 'openrouter', {
    prefs: { get:key => values.get(key), set:(key,value) => values.set(key, String(value)) },
    initial:[], load, refuse, changed: vi.fn(), checking: () => false,
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(menu.value).toBe('fish-audio/s3-pro:free');
  expect(retry.hidden).toBe(false);
  await retry.fire();
  expect(load).toHaveBeenLastCalledWith(true);
  expect(retry.hidden).toBe(true);
  expect(menu.entries[1].label).toBe('S3 Pro (free)');
  menu.value = 'fish-audio/s3-pro';
  await menu.fire();
  expect(menu.value).toBe('fish-audio/s3-pro:free');
  menu.value = '';
  await menu.fire();
  expect(values.get(PREF_PREFIX + 'openrouter.model')).toBe('');
  picker.dispose();
});

it('ignores an older MiMo listing after an authenticated check publishes the current choices', async () => {
  const { initModelMenu } = await import('../../src/ui/model-menu');
  const menu = new Element();
  const first = deferred();
  const entries = [{ id: 'mimo-v2.5-tts', label: 'mimo-v2.5-tts' }];
  const picker = initModelMenu({ getElementById: id => id === 'ztts-mimo-model' ? menu : null }, 'mimo', {
    prefs: { get: key => key.endsWith('apiKey') ? 'test' : entries[0].id, set: vi.fn() },
    initial: [], load: async () => { await first.promise; return []; },
    checking: () => false, refuse: async () => false, changed: vi.fn(),
  });
  picker.listed(entries);
  first.resolve();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(menu.disabled).toBe(false);
  expect(menu.entries).toEqual([{value:'All models',label:'All models'}, { value: entries[0].id, label: entries[0].label }]);
  picker.dispose();
});

it('shows Fish sources only for a specific OpenRouter Fish Model and remembers manual IDs and switches', async () => {
  const p = pane({ 'openrouter.model':'fish-audio/s3-pro:free' });
  const el = (id:string) => p.elements.get('ztts-openrouter-fish-' + id)!;
  expect(el('library').hidden).toBe(false);
  expect(el('include-official').checked).toBe(true);
  expect(el('model-ids').disabled).toBe(true);
  el('include-manual').checked=true;
  await el('include-manual').fire();
  expect(el('model-ids').disabled).toBe(false);
  el('model-ids').value='1'.repeat(32);
  await el('model-ids').fire('change');
  p.prefs.set(PREF_PREFIX+'openrouter.model','');
  expect(el('library').hidden).toBe(true);
  p.prefs.set(PREF_PREFIX+'openrouter.model','vendor/tts');
  expect(el('library').hidden).toBe(true);
  p.prefs.set(PREF_PREFIX+'openrouter.model','fish-audio/s2-pro');
  expect(el('library').hidden).toBe(false);
  expect(el('include-manual').checked).toBe(true);
  expect(el('model-ids').value).toBe('1'.repeat(32));
});

const settlePane = () => new Promise<void>(resolve => setImmediate(resolve));
const providerHooks = (fetch: typeof globalThis.fetch): PaneHooks => ({
  providerDeps: () => ({ fetch, getWebSocket: () => { throw Error('Unexpected socket'); }, newRequestId: () => 'unused' }),
});
const speechModel = (id: string, voices: string[] = []) => ({
  id, output_modalities: [{ type: 'speech', supported_parameters: { voice: { values: voices }, response_format: { values: ['mp3'] } } }],
});

it('ignores saved personal settings under a Fish Model and restores them in All models (#532)', async () => {
  const model = 'fish-audio/s3-pro', id = 'a'.repeat(32);
  const choice = JSON.stringify({ id: 'openrouter::' + model + '#', lang: 'mul' });
  const favorites = JSON.stringify(['openrouter::' + model + '#' + id]);
  const requests: string[] = [];
  const p = pane({
    'openrouter.enabled': true, 'openrouter.apiKey': 'fixture', 'openrouter.model': model,
    'openrouter.includeOfficial': false, 'openrouter.includeOwn': true,
    'readAloud.defaultVoice': choice, 'readAloud.favoriteVoices': favorites,
  }, providerHooks(async input => {
    const url = String(input);
    if (url.endsWith('/audio/speech/models')) {
      requests.push('models');
      return Response.json({ data: [speechModel(model)] });
    }
    if (url.includes('self=true')) {
      requests.push('personal');
      return Response.json({ items: [{ _id: id, title: 'My voice', languages: [] }] });
    }
    return Response.json({ data: [] });
  }));
  await settlePane();
  expect(p.voices()).toHaveLength(0);
  requests.length = 0;
  p.prefs.set(PREF_PREFIX + 'fish.apiKey', 'fixture');
  p.prefs.set(PREF_PREFIX + 'openrouter.includeOwn', false);
  p.prefs.set(PREF_PREFIX + 'openrouter.includeOwn', true);
  await settlePane();
  expect(requests).toEqual([]);
  p.prefs.set(PREF_PREFIX + 'openrouter.model', '');
  await settlePane();
  expect(requests).toEqual(['models', 'personal']);
  expect(p.voices().map(row => row.children[2].textContent)).toEqual([model + ' · Default voice', model + ' · My voice']);
  p.prefs.set(PREF_PREFIX + 'fish.apiKey', '');
  await settlePane();
  expect(p.voices().map(row => row.children[2].textContent)).toEqual([model + ' · Default voice']);
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.defaultVoice')).toBe(choice);
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoriteVoices')).toBe(favorites);
});

describe('preview cancellation before the first speech POST (#428)', () => {
  it.each(['cancel', 'supersede', 'close', 'keep'])('OpenRouter resolving a Fish voice: %s', async action => {
    const id = '3'.repeat(32), model = 'fish-audio/s3-pro';
    const pending = deferred(), release = deferred();
    const posts: string[] = [];
    let lookups = 0;
    const p = pane({
      'openrouter.enabled': true, 'openrouter.apiKey': 'fixture', 'openrouter.model': action === 'supersede' ? '' : model,
      'openrouter.includeOfficial': false, 'openrouter.includeManual': true, 'openrouter.voices': id,
    }, providerHooks(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/audio/speech/models')) return Response.json({ data: [speechModel(model)] });
      if (url.endsWith('/model/' + id)) {
        if (++lookups === 1) return new Response('', { status: 403 });
        pending.resolve();
        await release.promise;
        return Response.json({ _id: id, title: 'Recovered', languages: ['en'] });
      }
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)).voice ?? 'default');
        return new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });
      }
      return Response.json({ data: [] });
    }));
    await settlePane();
    const button = p.voices().find(row => row.children[2].textContent.endsWith(id))!.children[0];
    await button.fire('click');
    await pending.promise;
    expect(posts).toEqual([]);
    if (action === 'cancel') await button.fire('click');
    if (action === 'supersede') await p.voices().find(row => row.children[2].textContent === model + ' · Default voice')!.children[0].fire('click');
    if (action === 'close') await p.win.fire('unload');
    release.resolve();
    await settlePane();
    expect(posts).toEqual(action === 'keep' ? [id] : action === 'supersede' ? ['default'] : []);
    if (action === 'cancel') {
      await button.fire('click');
      await settlePane();
      expect(posts).toEqual([id]);
      expect(p.played).toEqual(['audio']);
    }
  });

  it.each(['cancel', 'close', 'reselect'])('Speechify preview waiting behind another voice: %s', async action => {
    const release = deferred(), started = deferred();
    const posts: string[] = [];
    const p = pane({ 'speechify.enabled': true, 'speechify.apiKey': 'fixture' }, providerHooks(async (input, init) => {
      if (String(input).includes('/v1/voices?')) {
        return Response.json({ voices: ['alice', 'bella'].map(id => ({ id, display_name: id, locale: 'en-US' })) });
      }
      if (init?.method !== 'POST') return Response.json({ data: [] });
      const voice = JSON.parse(String(init.body)).voice_id;
      posts.push(voice);
      if (voice === 'alice') { started.resolve(); await release.promise; }
      return Response.json({ audio_data: btoa(voice), audio_format: 'mp3' });
    }));
    await settlePane();
    const [a, b] = p.voices().map(row => row.children[0]);
    await a.fire('click');
    await started.promise;
    await b.fire('click');
    if (action === 'close') await p.win.fire('unload');
    else await b.fire('click');
    if (action === 'reselect') await b.fire('click');
    expect(posts).toEqual(['alice']);
    release.resolve();
    await settlePane();
    expect(posts).toEqual(action === 'reselect' ? ['alice', 'bella'] : ['alice']);
    expect(p.played).toEqual(action === 'reselect' ? ['bella'] : []);
  });
});

it('accepts a cached preview only from the current row after restoring a voice list (#460)', async () => {
  const posts: string[] = [];
  const p = pane({
    'mimo.enabled': true, 'mimo.apiKey': 'fixture', 'mimo.voices': 'Mia',
  }, providerHooks(async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ data: [] });
    const speaker = JSON.parse(String(init.body)).audio.voice;
    posts.push(speaker);
    return Response.json({ choices: [{ message: { audio: { data: btoa(speaker) } } }] });
  }));
  const restore = (speaker: string) => applyBackup(p.prefs, { settings: { 'mimo.voices': speaker }, ignored: [] });
  await settlePane();
  const original = p.voices()[0].children[0];
  await original.fire('click');
  await settlePane();
  await original.fire('click'); // Stop playback and keep the cached sample.
  expect(p.played).toEqual(['Mia']);

  restore('Dean');
  await original.fire('click');
  await settlePane();
  expect(p.played).toEqual(['Mia']);
  expect(p.voices()[0].children[2].textContent).toBe('Dean');

  restore('Mia');
  await settlePane();
  await original.fire('click');
  await settlePane();
  expect(p.played).toEqual(['Mia']);
  await p.voices()[0].children[0].fire('click');
  await settlePane();
  expect(p.played).toEqual(['Mia', 'Mia']);
  expect(posts).toEqual(['Mia']);
});

it.each([true, false])('retires old Fish Speech rows once per sync change, failed first upload=%s (#460, #454)', async fail => {
  const started = deferred(), release = deferred();
  const health: string[] = [], speech: string[] = [], lists: string[] = [];
  const hooks = providerHooks(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/references/list')) {
      const voice = url.includes('first.example') ? 'old' : 'new';
      lists.push(voice);
      return Response.json({ reference_ids: [voice] });
    }
    if (url.endsWith('/health')) { health.push(url); started.resolve(); await release.promise; return new Response('ok'); }
    if (init?.method === 'POST') {
      speech.push(JSON.parse(String(init.body)).reference_id);
      return new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });
    }
    return Response.json({ data: [] });
  });
  let synced!: (report: SettingsSyncApplied | null) => void;
  hooks.sync = {
    settings: { stats: () => null, watch: fn => { synced = fn; return () => {}; } },
    positions: { stats: () => null, shared: () => null, watch: () => () => {} },
    poke() {},
  };
  const p = pane({ 'fishspeech.enabled': true, 'fishspeech.baseURL': 'https://first.example', 'readAloud.volume': 51 }, hooks);
  await settlePane();
  const old = p.voices()[0];
  expect(old.children[2].textContent).toBe('old');
  p.prefs.set(PREF_PREFIX + 'azure.region', 'westus');
  await settlePane();
  expect(p.voices()[0]).toBe(old);

  let state: SyncState = { seeded: true, stamps: { 'readAloud.volume': 90 }, held: {} };
  let remote = serializeSharedSettings([
    { key: 'fishspeech.baseURL', value: 'https://second.example', ts: 100, by: 'other' },
    { key: 'fishspeech.headers', value: 'X-Mode: test', ts: 100, by: 'other' },
  ]);
  const download = vi.fn(async () => remote);
  const upload = vi.fn(async (_name: string, text: string) => { remote = text; });
  if (fail) upload.mockRejectedValueOnce(Error('offline'));
  const notify = vi.fn(synced);
  const transport = createSettingsSyncTransport({
    enabled: () => true, machine: () => 'here', readingTabs: () => [],
    client: () => ({ download, upload }),
    values: () => flattenSettings(loadSettings(p.prefs)),
    readState: () => structuredClone(state), writeState: next => { state = next; },
    write: (key, value) => p.prefs.set(PREF_PREFIX + key, value),
    checkProvider: id => runConnectionCheck(p.prefs, id, hooks.providerDeps!()), onSynced: notify,
    keys: SYNCABLE_KEYS.map(key => ({ key, observer: 'zotero-tts.' + key })),
    registerObserver: (name, changed) => Zotero.Prefs.registerObserver(name, changed),
    unregisterObserver: token => Zotero.Prefs.unregisterObserver(token as number),
    setTimeout: () => 0, clearTimeout() {}, now: () => 500, error() {}, debug() {},
  });
  transport.start();
  const task = transport.flush('pane');
  await started.promise;
  await settlePane();
  expect(lists).toEqual(['old', 'new']); // The pane reloaded before verification could list.
  expect(upload).not.toHaveBeenCalled();
  for (const button of old.children) await button.fire('click');
  expect(speech).toEqual([]);
  release.resolve();
  await task;
  await settlePane();
  expect(download).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledOnce();
  const batch = transport.stats().lastApplied;
  expect(batch?.applied.slice().sort()).toEqual(['fishspeech.baseURL', 'fishspeech.headers']);
  expect(notify.mock.calls).toEqual([[batch]]);
  expect(transport.stats().lastOutcome).toBe(fail ? 'error' : 'ok');
  expect(lists).toEqual(['old', 'new', 'new']); // One more list for the health check.
  await transport.flush(fail ? 'retry' : 'again');
  transport.stop();
  await settlePane();
  expect(download).toHaveBeenCalledTimes(2);
  expect(upload).toHaveBeenCalledTimes(fail ? 2 : 1);
  expect(health).toEqual(['https://second.example/v1/health']);
  expect(notify.mock.calls).toEqual([[batch], [null]]);
  expect(transport.stats()).toMatchObject({ lastOutcome: 'ok', lastApplied: batch, adopted: 0 });
  expect(speech).toEqual([]);
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.defaultVoice')).toBe(DEFAULTS.readAloud.defaultVoice);
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoriteVoices')).toBe(DEFAULTS.readAloud.favoriteVoices);
  expect(p.voices()[0].children[2].textContent).toBe('new');
  await p.voices()[0].children[0].fire('click');
  expect(speech).toEqual(['new']);
  expect(lists).toEqual(['old', 'new', 'new']);
});

it('retires a removed Compatible pair and replays it only after it returns and is clicked (#461)', async () => {
  const started = deferred(), release = deferred();
  const posts: string[] = [];
  let model = 'tts-1';
  const p = pane({ ...compatible, 'compatible.enabled': true, 'compatible.model': '' }, providerHooks(async (input, init) => {
    if (String(input).startsWith('https://good.example/v1/models')) return Response.json({ data: [{ id: model }] });
    if (init?.method === 'POST') {
      const chosen = JSON.parse(String(init.body)).model;
      posts.push(chosen);
      started.resolve();
      await release.promise;
      return new Response(chosen, { headers: { 'content-type': 'audio/mpeg' } });
    }
    return Response.json({ data: [] });
  }));
  await settlePane();
  const old = p.voices()[0].children[0];
  await old.fire('click');
  await started.promise;
  model = 'tts-1-hd';
  try {
    await p.row('compatible').test.fire();
    await settlePane();
    expect(p.voices()[0].children[2].textContent).toBe('tts-1-hd · alloy');
  } finally {
    release.resolve();
  }
  await settlePane();
  expect(p.played).toEqual([]);
  model = 'tts-1';
  await p.row('compatible').test.fire();
  await settlePane();
  await old.fire('click');
  await settlePane();
  expect(p.played).toEqual([]);
  await p.voices()[0].children[0].fire('click');
  await settlePane();
  expect(p.played).toEqual(['tts-1']);
  expect(posts).toEqual(['tts-1']);
});

it.each([true, false])('restoring All models shares pending audio only on a new click: %s (#461)', async reselect => {
  const release = deferred(), started = deferred();
  const posts: string[] = [];
  const p = pane({ ...compatible, 'compatible.enabled': true }, providerHooks(async (input, init) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'tts-1' }] });
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)).model);
      started.resolve();
      await release.promise;
      return new Response('sample', { headers: { 'content-type': 'audio/mpeg' } });
    }
    return Response.json({ data: [] });
  }));
  await settlePane();
  const old = p.voices()[0].children[0];
  await old.fire('click');
  await started.promise;
  applyBackup(p.prefs, {
    settings: { ...compatible, 'compatible.enabled': true, 'compatible.model': '' }, ignored: [],
  });
  await settlePane();
  await old.fire('click');
  expect(p.voices()[0].children[0].textContent).toBe('▶');
  if (reselect) await p.voices()[0].children[0].fire('click');
  release.resolve();
  await settlePane();
  expect(p.played).toEqual(reselect ? ['sample'] : []);
  expect(posts).toEqual(['tts-1']);
});

it('drops a pending Default voice preview on entering a specific Fish Model before its catalog arrives (#532)', async () => {
  const model = 'fish-audio/s3-pro', response = deferred(), reload = deferred();
  let switched = false, posted = false;
  const p = pane({
    'openrouter.enabled': true, 'openrouter.apiKey': 'fixture', 'openrouter.includeOfficial': false,
  }, providerHooks(async (input, init) => {
    if (String(input).endsWith('/audio/speech/models')) {
      if (switched) await reload.promise;
      return Response.json({ data: [speechModel(model)] });
    }
    if (init?.method === 'POST') {
      posted = true;
      await response.promise;
      return new Response('default', { headers: { 'content-type': 'audio/mpeg' } });
    }
    return Response.json({ data: [] });
  }));
  await settlePane();
  await p.voices()[0].children[0].fire('click');
  await settlePane();
  expect(posted).toBe(true);
  switched = true;
  p.prefs.set(PREF_PREFIX + 'openrouter.model', model);
  response.resolve();
  await settlePane();
  reload.resolve();
  expect(p.played).toEqual([]);
});

it('drops the old OpenRouter preview when its Model is filtered out (#461)', async () => {
  const release = deferred(), started = deferred();
  const old = 'vendor/tts', next = 'vendor/tts:free';
  const posts: string[] = [];
  const p = pane({
    'openrouter.enabled': true, 'openrouter.apiKey': 'fixture', 'openrouter.model': old,
  }, providerHooks(async (input, init) => {
    if (String(input).endsWith('/audio/speech/models')) {
      return Response.json({ data: [speechModel(old, ['Sam']), speechModel(next, ['Sam'])] });
    }
    if (init?.method === 'POST') {
      const model = JSON.parse(String(init.body)).model;
      posts.push(model);
      if (model === old) { started.resolve(); await release.promise; }
      return new Response(model, { headers: { 'content-type': 'audio/mpeg' } });
    }
    return Response.json({ data: [] });
  }));
  await settlePane();
  const menu = p.elements.get('ztts-openrouter-model')!;
  const choose = async (model: string) => {
    menu.value = model;
    await menu.fire();
    await settlePane();
    expect(p.prefs.get(PREF_PREFIX + 'openrouter.model')).toBe(model);
  };
  const button = () => p.voices()[0].children[0];
  await button().fire('click');
  await started.promise;
  await choose(next);
  release.resolve();
  await settlePane();
  expect(p.played).toEqual([]);
  await button().fire('click');
  await settlePane();
  expect(p.played).toEqual([next]);
  expect(button().textContent).toBe('■');
  await choose(old);
  await button().fire('click');
  await settlePane();
  expect(p.played).toEqual([next, old]);
  expect(posts).toEqual([old, next]);
});

describe('Model discovery recovery (#462)', () => {
  it.each(['openrouter', 'fish'])('refreshes the enabled %s catalog only after Retry succeeds', async id => {
    let offline = true, posts = 0;
    const voicesChanged = vi.fn();
    const hooks = providerHooks(async (input, init) => {
      if (init?.method === 'POST') posts++;
      const url = String(input);
      if (url.includes('self=true')) return Response.json({ items: [] });
      const router = url.endsWith('/audio/speech/models');
      if (router || url.endsWith('/compat/v1/models')) {
        if (offline) return new Response('', { status: 503 });
        return Response.json({ data: [router ? speechModel('vendor/tts', ['Sam'])
          : { id: 'fish-audio/s3-pro-free', architecture: { modality: 'text->speech' } }] });
      }
      return Response.json({ data: [] });
    });
    const selected = id === 'fish' ? 'All models' : '';
    const p = pane({
      [id + '.enabled']: true, [id + '.apiKey']: 'fixture', [id + '.model']: selected,
      'fish.includeOwn': true, 'fish.includeOfficial': false,
    }, { ...hooks, voicesChanged });
    await settlePane();
    const retry = p.elements.get('ztts-' + id + '-model-retry')!;
    const status = p.elements.get('ztts-voices-status')!;
    expect(retry.hidden).toBe(false);
    expect(status.textContent).toContain('Listing voices failed');
    await retry.fire();
    expect(voicesChanged).not.toHaveBeenCalled();
    offline = false;
    await retry.fire();
    await settlePane();
    expect(retry.hidden).toBe(true);
    expect(p.prefs.get(PREF_PREFIX + id + '.model')).toBe(selected);
    expect(p.voices()).toHaveLength(1);
    expect(status.textContent).not.toContain('Listing voices failed');
    expect(voicesChanged).toHaveBeenCalledOnce();
    expect(posts).toBe(0);
  });

  it.each(['disabled', 'disposed', 'superseded'])('ignores a %s retry result', async mode => {
    const voicesChanged = vi.fn(), release = deferred();
    let attempts = 0;
    const hooks = providerHooks(async input => {
      if (!String(input).endsWith('/audio/speech/models')) return Response.json({ data: [] });
      if (++attempts === 1) return new Response('', { status: 503 });
      if (attempts === 2) await release.promise;
      return Response.json({ data: [speechModel('vendor/tts', ['Sam'])] });
    });
    const p = pane({ 'openrouter.apiKey': 'fixture' }, { ...hooks, voicesChanged });
    await settlePane();
    const retry = p.elements.get('ztts-openrouter-model-retry')!;
    const pending = retry.fire();
    if (mode !== 'disabled') p.prefs.set(PREF_PREFIX + 'openrouter.enabled', true);
    if (mode === 'disposed') await p.win.fire('unload');
    if (mode === 'superseded') await retry.fire();
    release.resolve();
    await pending;
    await settlePane();
    expect(voicesChanged).toHaveBeenCalledTimes(mode === 'superseded' ? 1 : 0);
  });
});

it.each(['test', 'enable'])('recovers a missing OpenRouter manual Fish voice after %s (#463)', async action => {
  let lookups = 0, posts = 0;
  const model = 'fish-audio/s3-pro:free', id = '2'.repeat(32);
  const p = pane({
    'openrouter.enabled': true, 'openrouter.apiKey': 'fixture', 'openrouter.model': model,
    'openrouter.includeOfficial': false, 'openrouter.includeManual': true, 'openrouter.voices': id,
  }, providerHooks(async (input, init) => {
    const url = String(input);
    if (init?.method === 'POST') posts++;
    if (url.endsWith('/key')) return Response.json({ data: { label: 'fixture' } });
    if (url.endsWith('/audio/speech/models')) return Response.json({ data: [speechModel(model)] });
    if (url.endsWith('/model/' + id)) {
      if (++lookups === 1) return new Response('', { status: 404 });
      return Response.json({ _id: id, title: 'Recovered', languages: ['en'] });
    }
    return Response.json({ data: [] });
  }));
  await settlePane();
  const labels = () => p.voices().map(row => row.children[2].textContent);
  expect(labels()).toContain(id + ' (not found)');
  const row = p.row('openrouter');
  if (action === 'test') await row.test.fire();
  else { await row.toggle.fire(); await settlePane(); await row.toggle.fire(); }
  await settlePane();
  expect(row.result.textContent).toBe('API key verified.');
  expect(lookups).toBe(2);
  const english = p.elements.get('ztts-voices-locales')!.children.find(el => el.textContent.startsWith('English'));
  await english!.fire('click');
  expect(labels()).toEqual(['Recovered']);
  expect(p.prefs.get(PREF_PREFIX + 'openrouter.model')).toBe(model);
  expect(p.prefs.get(PREF_PREFIX + 'openrouter.voices')).toBe(id);
  expect(posts).toBe(0);
});

it.each(['', 'replacement'])('retires OpenRouter verification after editing the key to %j (#464)', async value => {
  let checks = 0;
  const p = pane({ 'openrouter.apiKey': 'fixture' }, providerHooks(async input => {
    if (String(input).endsWith('/key')) {
      checks++;
      return Response.json({ data: { label: 'fixture' } });
    }
    return Response.json({ data: [] });
  }));
  const row = p.row('openrouter');
  await row.test.fire();
  expect(row.result.textContent).toBe('API key verified.');
  p.prefs.set(PREF_PREFIX + 'openrouter.apiKey', value);
  await settlePane();
  expect(row.result.textContent).toBe('');
  expect(p.prefs.get(PREF_PREFIX + 'openrouter.enabled')).toBe(false);
  expect(checks).toBe(1);
});

describe('Global speed in Settings with a retained closed reader (#465)', () => {
  it.each(['global', 'sample only', 'empty'])('releases the slider at 2×: %s', async mode => {
    const p = pane({ 'readAloud.globalSpeed': mode !== 'sample only' });
    const dead = new Proxy({}, { get() { throw new TypeError("can't access dead object"); } });
    vi.stubGlobal('Components', { utils: { isDeadWrapper: (value: unknown) => value === dead } });
    const active = { active: true, selectedVoiceID: 'voice', setSpeed: vi.fn() };
    const idle = { active: false, selectedVoiceID: 'voice', setSpeed: vi.fn() };
    if (mode !== 'empty') Zotero.Reader._readers = [
      { _internalReader: { _readAloudManager: active } },
      { _internalReader: dead, _iframeWindow: dead },
      { _internalReader: null },
      { _internalReader: { _readAloudManager: idle } },
    ];
    const slider = p.elements.get('ztts-voices-speed')!;
    slider.value = '2';
    await slider.fire('change');
    expect(p.prefs.get(PREF_PREFIX + 'readAloud.speedPercent')).toBe(mode === 'sample only' ? 100 : 200);
    expect(p.errors).toEqual([]);
    if (mode === 'global') {
      expect(active.setSpeed).toHaveBeenCalledExactlyOnceWith(2, true);
      expect(idle.setSpeed).toHaveBeenCalledExactlyOnceWith(2, false);
    } else {
      expect(active.setSpeed).not.toHaveBeenCalled();
      expect(idle.setSpeed).not.toHaveBeenCalled();
    }
  });
});

it.each(['cancel', 'unload', 'reselect', 'submitted', 'keep'])('checks Azure preview demand on socket open after %s (#508)', async action => {
  const wire = deferredAzure();
  const p = pane({ 'azure.enabled': true, 'azure.apiKey': 'fixture' }, {
    providerDeps: () => ({
      getWebSocket: wire.getWebSocket, newRequestId: () => 'request',
      fetch: async url => String(url).endsWith('/voices/list')
        ? Response.json([{ ShortName: 'en-US-AvaNeural', Locale: 'en-US' }]) : Response.json({ data: [] }),
    }),
  });
  await settlePane();
  const button = p.voices()[0].children[0];
  await button.fire('click');
  expect(wire.sockets).toHaveLength(1);
  const [socket] = wire.sockets;
  expect(wire.ssml).toEqual([]);
  if (action === 'submitted') socket.onopen?.();
  if (action === 'unload') await p.win.fire('unload');
  else if (action !== 'keep') await button.fire('click');
  if (action === 'reselect') await button.fire('click');
  if (action !== 'submitted') socket.onopen?.();
  socket.reply();
  await settlePane();
  expect(wire.ssml).toHaveLength(action === 'cancel' || action === 'unload' ? 0 : 1);
  if (action === 'submitted') {
    expect(p.played).toEqual([]);
    await button.fire('click');
    await settlePane();
    expect(wire.sockets).toHaveLength(1);
  }
  expect(p.played).toEqual(action === 'cancel' || action === 'unload' ? [] : ['a']);
});

for (const id of ['speechify', 'cloudflare', 'fish'] as const) {
  it.each(['cancel', 'unload', 'reselect', 'keep'])(id + ' preview retries after %s only while wanted (#509)', async action => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const wire = refusedSpeech(id, id === 'cloudflare' ? 503 : 429);
      const p = pane({
        [id + '.enabled']: true, 'speechify.apiKey': 'fixture', 'cloudflare.accountId': 'account', 'cloudflare.apiToken': 'fixture',
        'fish.apiKey': 'fixture', 'fish.includeOfficial': false, 'fish.includeOwn': true, 'fish.model': 's3-pro',
      }, providerHooks(wire.fetch));
      await settlePane();
      const button = p.voices()[0].children[0];
      await button.fire('click');
      await settlePane();
      expect(wire.posts).toHaveLength(1);
      if (action === 'unload') await p.win.fire('unload');
      else if (action !== 'keep') await button.fire('click');
      if (action === 'reselect') await button.fire('click');
      await vi.advanceTimersByTimeAsync(1100);
      await settlePane();
      const canceled = action === 'cancel' || action === 'unload';
      expect(wire.posts).toHaveLength(canceled ? 1 : 2);
      expect(p.played).toEqual(canceled ? [] : ['a']);
      if (action === 'cancel') {
        await button.fire('click');
        await settlePane();
        expect(wire.posts).toHaveLength(2);
        expect(p.played).toEqual(['a']);
      }
    } finally { vi.useRealTimers(); }
  });
}

for (const mode of ['s3-pro', 'All models']) {
  it.each(['manual', 'official', 'own'])('publishes the refreshed %s Fish voice to the Player and browser in ' + mode + ' (#510)', async source => {
    const old = '1'.repeat(32), fresh = '2'.repeat(32), hold = deferred();
    let calls = 0, player: string[] = [];
    const posts: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)).reference_id);
        return new Response('data: {"audio_base64":"YQ=="}\n\n');
      }
      if (url.endsWith('/model?self=true&page_size=1')) return Response.json({ items: [] });
      if (url.endsWith('/compat/v1/models')) return Response.json({ data: [{ id: 'fish-audio/s3-pro', architecture: { modality: 'text->speech' } }] });
      if (!url.includes('api.fish.audio/model')) return Response.json({ data: [] });
      const initial = ++calls === 1;
      if (!initial) await hold.promise;
      const entry = { _id: initial ? old : fresh, languages: ['en'], title: initial ? 'Original' : 'Recovered' };
      if (source === 'manual') return initial ? new Response(null, { status: 404 }) : Response.json(entry);
      return Response.json({ items: [entry] });
    };
    const hooks = providerHooks(fetch);
    const make = () => createProvider('fish', loadSettings(p.prefs), hooks.providerDeps!());
    const reader = createRemoteInterface({
      getProvider: make, cacheVersion: () => '', listCatalog: async onListed => collectCatalog(['fish'], make, undefined, { onListed }),
      audioIdentity: (id, speaker) => audioIdentity(loadSettings(p.prefs), id, speaker, fetch),
    });
    // The pane starts its listing immediately and schedules the open Player's refresh on the next microtask.
    const p = pane({
      'fish.enabled': true, 'fish.apiKey': 'fixture', 'fish.model': mode, 'fish.voices': fresh,
      'fish.includeOfficial': source === 'official', 'fish.includeManual': source === 'manual', 'fish.includeOwn': source === 'own',
    }, { ...hooks, voicesChanged: () => {
      void Promise.resolve().then(() => reader.discoverVoices(catalog => { player = catalog.offered.map(v => v.id); }));
    } });
    await settlePane();
    expect(calls).toBe(1);
    await p.row('fish').test.fire();
    await settlePane();
    expect(calls).toBe(2);
    hold.resolve();
    await settlePane();
    const english = p.elements.get('ztts-voices-locales')!.children.find(el => el.textContent.startsWith('English'));
    await english!.fire('click');
    const row = p.voices().find(r => r.children[2].textContent.includes('Recovered'))!;
    await row.children[0].fire('click');
    await settlePane();
    const id = 'fish::' + (mode === 'All models' ? '@model/s3-pro/' : '') + 'en/' + fresh;
    const result = await reader.getAudio({ text: 'Reading one sentence.' }, { id, locale: 'en' });
    expect(posts).toEqual([fresh, fresh]);
    expect(player).toContain(id);
    expect(p.played).toEqual(['a']);
    expect(result.audio?.size).toBe(1);
    expect(calls).toBe(2);
  });
}

for (const id of ['azure', 'cloudflare'] as const) {
  it.each(['empty', '204', 'login', '401', 'audio'])(id + ' checks speech before Enable on %s (#513)', async reply => {
    let posts = 0;
    const p = pane({
      'azure.apiKey': 'fixture', 'azure.voice': 'en-US-AvaNeural', 'cloudflare.accountId': 'account', 'cloudflare.apiToken': 'fixture',
    }, providerHooks(async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        posts++;
        if (reply === '204' || reply === '401') return new Response(null, { status: Number(reply) });
        if (reply === 'login') return new Response('<html>Login</html>', { headers: { 'Content-Type': 'text/html' } });
        return new Response(reply === 'audio' ? 'audio' : null, { headers: { 'Content-Type': 'audio/mpeg' } });
      }
      if (url.endsWith('/voices/list')) return Response.json([{ ShortName: 'en-US-AvaNeural', Locale: 'en-US' }]);
      if (url.includes('/models/search?')) return Response.json({ result: [{ name: '@cf/deepgram/aura-1' }] });
      return Response.json({ data: [] });
    }));
    await settlePane();
    await p.row(id).toggle.fire();
    await settlePane();
    expect(posts).toBe(1);
    expect(p.prefs.get(PREF_PREFIX + id + '.enabled')).toBe(reply === 'audio');
    expect(p.row(id).result.textContent).toContain(reply === 'audio' ? 'Synthesis works.' : 'synthesis failed');
  });
}

describe('speech requests from a pending connection check (#682)', () => {
  for (const id of ['azure', 'cloudflare'] as const) {
    for (const action of ['toggle', 'test'] as const) {
      it.each(['unload', 'replace', 'undo', 'disable', 'volume', 'keep'])(id + ' ' + action + ' after %s', async change => {
        const list = deferred();
        let gets = 0, posts = 0;
        const enabled = PREF_PREFIX + id + '.enabled';
        const key = id === 'azure' ? 'azure.apiKey' : 'cloudflare.apiToken';
        const p = pane({
          [key]: 'fixture', 'cloudflare.accountId': 'account',
          [id + '.enabled']: change === 'disable' && action === 'test',
        }, providerHooks(async (input, init) => {
          if (init?.method === 'POST') {
            posts++;
            return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
          }
          const url = String(input);
          if (url.endsWith('/voices/list') || url.includes('/models/search?')) {
            gets++;
            await list.promise;
            return id === 'azure' ? Response.json([{ ShortName: 'en-US-AvaNeural', Locale: 'en-US' }])
              : Response.json({ result: [{ name: '@cf/deepgram/aura-1' }] });
          }
          return Response.json({ data: [] });
        }));
        await settlePane();
        const before = gets;
        const pending = p.row(id)[action].fire();
        await settlePane();
        expect([gets - before, posts]).toEqual([1, 0]);
        if (change === 'unload') await p.win.fire('unload');
        if (change === 'replace' || change === 'undo') p.prefs.set(PREF_PREFIX + key, 'replacement');
        if (change === 'undo') p.prefs.set(PREF_PREFIX + key, 'fixture');
        if (change === 'disable') {
          if (action === 'toggle') p.prefs.set(enabled, true);
          p.prefs.set(enabled, false);
        }
        if (change === 'volume') p.prefs.set(PREF_PREFIX + 'readAloud.volume', 40);
        list.resolve();
        await pending;
        const valid = change === 'keep' || change === 'volume';
        expect(posts).toBe(valid ? 1 : 0);
        expect(p.prefs.get(enabled)).toBe(valid && action === 'toggle');
        if (change === 'unload') expect(p.observers.size).toBe(0);
        else if (!valid) expect(p.row(id).result.textContent).toMatch(/settings changed/i);
      });
    }
  }

  it.each(['unload', 'replace', 'unload without controller', 'keep'])('Cloudflare retry after %s', async change => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const wire = refusedSpeech('cloudflare', 503);
      const p = pane({ 'cloudflare.accountId': 'account', 'cloudflare.apiToken': 'fixture' }, providerHooks(wire.fetch));
      if (change === 'unload without controller') Object.assign(p.win, { AbortController: undefined });
      const pending = p.row('cloudflare').test.fire();
      await settlePane();
      expect(wire.posts).toHaveLength(1);
      if (change.startsWith('unload')) await p.win.fire('unload');
      if (change === 'replace') p.prefs.set(PREF_PREFIX + 'cloudflare.apiToken', 'replacement');
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
      expect(wire.posts).toHaveLength(change === 'keep' ? 2 : 1);
    } finally { vi.useRealTimers(); }
  });

  it.each(['passed', 'failed', 'superseded'])('finishes a shared Azure restore check after unload: %s', async outcome => {
    const list = deferred();
    let posts = 0;
    const p = pane({ 'azure.enabled': true, 'azure.apiKey': 'fixture' }, providerHooks(async (input, init) => {
      if (init?.method === 'POST') {
        posts++;
        return outcome === 'passed' ? new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } })
          : new Response(null, { status: 401 });
      }
      if (!String(input).endsWith('/voices/list')) return Response.json({ data: [] });
      await list.promise;
      return Response.json([{ ShortName: 'en-US-AvaNeural', Locale: 'en-US' }]);
    }));
    const testing = p.row('azure').test.fire();
    await settlePane();
    restoreFile({ 'azure.enabled': true });
    const restoring = p.elements.get('ztts-restore')!.fire();
    await settlePane();
    expect(p.row('azure').result.textContent).toBe('Checking…');
    await p.win.fire('unload');
    if (outcome === 'superseded') p.prefs.set(PREF_PREFIX + 'azure.apiKey', 'replacement');
    list.resolve();
    await Promise.all([testing, restoring]);
    expect(posts).toBe(outcome === 'superseded' ? 0 : 1);
    expect(p.prefs.get(PREF_PREFIX + 'azure.enabled')).toBe(outcome !== 'failed');
    expect(p.observers.size).toBe(0);
  });
});

it.each([true, false])('checks a connecting preview during another listing when Azure remains enabled = %s (#544)', async keep => {
  const wire = deferredAzure();
  const listing = deferred();
  let requests = 0;
  const p = pane({ ...compatible, 'compatible.enabled': true, 'azure.enabled': true, 'azure.apiKey': 'fixture' }, {
    providerDeps: () => ({
      getWebSocket: wire.getWebSocket, newRequestId: () => 'request',
      fetch: async url => {
        if (!String(url).endsWith('/voices/list')) return Response.json({ data: [] });
        if (++requests === 2) await listing.promise;
        return Response.json([{ ShortName: 'en-US-AvaNeural', Locale: 'en-US' }]);
      },
    }),
  });
  await settlePane();
  await p.voices()[0].children[0].fire('click');
  await p.row('compatible').toggle.fire();
  expect(requests).toBe(2);
  if (!keep) await p.row('azure').toggle.fire();
  const [socket] = wire.sockets;
  socket.onopen?.();
  socket.reply();
  await settlePane();
  listing.resolve();
  expect(wire.ssml).toHaveLength(keep ? 1 : 0);
  expect(p.played).toEqual(keep ? ['a'] : []);
});

it.each([true, false])('checks Premium against the same account when credentials change = %s (#558)', async changed => {
  const p = pane();
  const credits = deferred();
  let account = 'first';
  let hold = false;
  Zotero.Sync.Data = { Local: { getAPIKey: async () => account } };
  const runner = Zotero.Sync.Runner;
  runner.enabled = true;
  runner.getAPIClient = ({ apiKey }: { apiKey: string }) => ({
    getReadAloudVoices: async () => ({
      voices: { premium: [{ creditsPerMinute: 10, voices: { p: { label: 'P' } }, locales: { en: ['p'] } }] },
    }),
    getReadAloudCreditsRemaining: async () => {
      if (hold && apiKey === 'first') await credits.promise;
      return { premiumCreditsRemaining: apiKey === 'first' ? 100 : 0 };
    },
  });
  p.accountChanged();
  await settlePane();
  const initialObservers = p.accountObservers.size;
  hold = true;
  const row = p.row('zotero-premium');
  const pending = row.toggle.fire();
  await settlePane();
  if (changed) {
    runner.enabled = false;
    p.accountChanged();
    account = 'second';
    runner.enabled = true;
    p.accountChanged();
  }
  credits.resolve();
  await pending;
  expect(p.prefs.get(PREF_PREFIX + 'zotero-premium.enabled')).toBe(!changed);
  expect(p.accountObservers.size).toBe(initialObservers);
  if (changed) {
    await row.toggle.fire();
    expect(row.result.textContent).toMatch(/No remaining time/);
    expect(p.prefs.get(PREF_PREFIX + 'zotero-premium.enabled')).toBe(false);
  }
});

it('retires a successful Compatible check as soon as the address changes (#593)', async () => {
  const p = pane(compatible);
  const row = p.row('compatible');
  await row.test.fire();
  expect(row.result.textContent).toContain('Synthesis works.');
  const requests = p.reached.slice();
  p.typeURL('https://different.example');
  expect(row.result.textContent).toBe('');
  expect(p.reached).toEqual(requests);
});

it.each(['off', 'signed in', 'standard', 'premium'])('lists only enabled Zotero Providers in the offline browser: %s (#618)', async state => {
  const p = pane();
  await settlePane();
  const list = vi.fn(async () => ({ error: 'network' }));
  const credits = vi.fn(async () => ({ standardCreditsRemaining: 10, premiumCreditsRemaining: 0 }));
  Zotero.Sync.Data = { Local: { getAPIKey: async () => null } };
  Zotero.Sync.Runner = {
    enabled: state === 'signed in',
    getAPIClient: () => ({ getReadAloudVoices: list, getReadAloudCreditsRemaining: credits }),
  };
  // One coalesced refresh for the final switch values, including the separate Credits rows.
  p.prefs.set(PREF_PREFIX + 'zotero-standard.enabled', true);
  if (state !== 'standard') p.prefs.set(PREF_PREFIX + 'zotero-standard.enabled', false);
  if (state === 'premium') p.prefs.set(PREF_PREFIX + 'zotero-premium.enabled', true);
  await settlePane();
  const status = p.elements.get('ztts-voices-status')!.textContent;
  expect(list).toHaveBeenCalledTimes(state === 'off' ? 0 : 1);
  expect(credits).toHaveBeenCalledTimes(state === 'signed in' ? 1 : 0);
  if (state === 'standard' || state === 'premium') expect(status).toContain("Zotero's own voices are unavailable");
  else expect(status).toBe('No provider is on: enable one above.');
});

it.each(['clear', 'replace', 'switch off', 'published', 'official', 'manual', 'unchanged'])(
  'checks an All models personal Fish preview before the new listing arrives: %s (#622)', async action => {
    const model = 'fish-audio/s3-pro', id = 'b'.repeat(32);
    const audio = deferred(), listing = deferred();
    let refreshing = false, posts = 0, reloads = 0;
    const p = pane({
      'openrouter.enabled': true, 'openrouter.apiKey': 'fixture', 'openrouter.includeOwn': true,
      'openrouter.includeOfficial': action === 'official', 'openrouter.includeManual': action === 'manual',
      'openrouter.voices': id, 'fish.apiKey': 'fixture',
    }, providerHooks(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/audio/speech/models')) {
        if (refreshing) { reloads++; await listing.promise; }
        return Response.json({ data: [speechModel(model, action === 'published' ? [id] : [])] });
      }
      if (url.includes('self=true')) {
        return Response.json({ items: refreshing ? [] : [{ _id: id, title: 'Personal', languages: [] }] });
      }
      if (url.includes('author_id=')) return Response.json({ items: [{ _id: id, type: 'tts', state: 'trained', title: 'Public', languages: [] }] });
      if (url.endsWith('/model/' + id)) return Response.json({ _id: id, title: 'Manual', languages: [] });
      if (init?.method === 'POST') {
        posts++;
        await audio.promise;
        return new Response('preview', { headers: { 'content-type': 'audio/mpeg' } });
      }
      return Response.json({ data: [] });
    }));
    await settlePane();
    const personal = () => p.voices().find(row => row.children[2].textContent.includes('Personal'));
    await personal()!.children[0].fire('click');
    await settlePane();
    expect(posts).toBe(1);
    refreshing = true;
    if (action === 'switch off') p.prefs.set(PREF_PREFIX + 'openrouter.includeOwn', false);
    else if (action !== 'unchanged') {
      const key = p.elements.get('ztts-fish-api-key')!;
      key.value = action === 'replace' ? 'replacement' : '';
      await key.fire('input');
    }
    audio.resolve();
    await settlePane();
    const beforeListing = [...p.played];
    listing.resolve();
    await settlePane();
    expect(reloads).toBe(action === 'unchanged' ? 0 : 1);
    expect(beforeListing).toEqual(['published', 'official', 'manual', 'unchanged'].includes(action) ? ['preview'] : []);
    expect(!!personal()).toBe(action === 'unchanged');
    expect(posts).toBe(1);
  },
);

it('keeps the sample slider independent of the Global default voice in Settings (#627)', async () => {
  const p = pane({ ...compatible, 'compatible.enabled': true, 'readAloud.globalSpeed': false });
  await settlePane();
  const slider = p.elements.get('ztts-voices-speed')!;
  slider.value = '2.5';
  await slider.fire('change');
  for (const selected of [true, false]) {
    await p.voices()[0].children[2].fire('click');
    expect(!!p.prefs.get(PREF_PREFIX + 'readAloud.defaultVoice')).toBe(selected);
    expect(slider.value).toBe('2.5');
    expect(p.prefs.get(PREF_PREFIX + 'readAloud.speedPercent')).toBe(100);
  }
  p.prefs.set(PREF_PREFIX + 'readAloud.globalSpeed', true);
  expect(slider.value).toBe('1');
});

function restoreFile(settings: Record<string, unknown>) {
  const content = JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings });
  class FilePicker {
    file = 'fixture.json';
    returnOK = 1;
    init() {}
    appendFilter() {}
    async show() { return this.returnOK; }
  }
  vi.stubGlobal('ChromeUtils', { importESModule: () => ({ FilePicker }) });
  vi.stubGlobal('Services', { prompt: { confirm: () => true } });
  vi.stubGlobal('IOUtils', { readUTF8: async () => content });
  return content;
}

it.each(['damaged', 'server', 'retired', 'valid', 'omitted', 'unknown field'])(
  'distinguishes skipped Compatible accounts from ordinary restore checks: %s (#642)', async kind => {
    const speech: string[] = [];
    let checkedRouter = 0;
    const p = pane({
      ...compatible, 'compatible.enabled': true, 'openrouter.enabled': true, 'openrouter.apiKey': 'fixture',
      'webdav.enabled': kind === 'server', 'webdav.url': 'https://dav.invalid/folder/',
    }, providerHooks(async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        speech.push(new URL(url).host);
        return new Response(null, { status: 503 });
      }
      if (url.endsWith('/key')) {
        checkedRouter++;
        return Response.json({ data: { label: 'fixture' } });
      }
      if (url.endsWith('/audio/speech/models')) return Response.json({ data: [speechModel('vendor/speech', ['Speaker'])] });
      return Response.json({ data: [{ id: 'tts-1' }] });
    }));
    await settlePane();
    const account = kind === 'retired' ? { 'openai-official.apiKey': [] }
      : kind === 'omitted' ? {} : kind === 'unknown field' ? { 'compatible.future': [] }
      : { ...compatible, 'compatible.enabled': true, 'compatible.baseURL': 'https://other.invalid',
          'compatible.apiKey': kind === 'valid' ? 'second' : [] };
    const content = restoreFile({ 'readAloud.volume': 60, ...account });
    if (kind === 'server') {
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => init.method === 'PROPFIND'
        ? new Response('<multistatus xmlns="DAV:"><response><href>/folder/</href><propstat><prop><resourcetype>' +
          '<collection/></resourcetype></prop></propstat></response><response><href>/folder/' + BACKUP_FILENAME +
          '</href></response></multistatus>', { status: 207 }) : new Response(content));
    }
    await p.elements.get(kind === 'server' ? 'ztts-webdav-download' : 'ztts-restore')!.fire();
    const report = p.elements.get('ztts-backup-message')!.textContent;
    expect(p.prefs.get(PREF_PREFIX + 'readAloud.volume'), report).toBe(60);
    expect(checkedRouter).toBe(1);
    const skipped = ['damaged', 'server', 'retired'].includes(kind);
    expect(speech).toEqual(skipped ? [] : [kind === 'valid' ? 'other.invalid' : 'good.example']);
    expect(p.prefs.get(ENABLED_PREF)).toBe(skipped);
    expect(p.prefs.get(URL_PREF)).toBe(kind === 'valid' ? 'https://other.invalid' : compatible['compatible.baseURL']);
    if (skipped) {
      expect(report).toContain('Skipped');
      expect(report).not.toContain('Turned off OpenAI Compatible');
    }
  },
);

it.each([
  { closed: false, previous: 0, current: 0 }, { closed: true, previous: 100, current: 0 },
  { closed: false, previous: 0, current: 100 }, { closed: true, previous: 0, current: 100 },
])('verifies a restored Premium switch on the replacement account: %j (#648)', async ({ closed, previous, current }) => {
  const p = pane();
  const key = PREF_PREFIX + 'zotero-premium.enabled';
  const hold = deferred();
  let account = 'first';
  const currentCheck = vi.fn(async () => ({ premiumCreditsRemaining: current }));
  Zotero.Sync.Data = { Local: { getAPIKey: async () => account } };
  const runner = Zotero.Sync.Runner;
  runner.enabled = true;
  runner.getAPIClient = ({ apiKey }: { apiKey: string }) => ({
    getReadAloudVoices: async () => ({
      voices: { premium: [{ creditsPerMinute: 10, voices: { p: { label: 'P' } }, locales: { en: ['p'] } }] },
    }),
    getReadAloudCreditsRemaining: apiKey === 'first' ? async () => {
      await hold.promise;
      return { premiumCreditsRemaining: previous };
    } : currentCheck,
  });
  restoreFile({ 'zotero-premium.enabled': true });
  const restore = p.elements.get('ztts-restore')!.fire();
  await settlePane();
  expect(p.prefs.get(key)).toBe(true);
  if (closed) await p.win.fire('unload');
  runner.enabled = false;
  p.accountChanged();
  account = 'second';
  runner.enabled = true;
  p.accountChanged();
  await settlePane();
  // The separate Credits display refresh has already completed.
  currentCheck.mockClear();
  hold.resolve();
  await restore;
  expect(p.prefs.get(key)).toBe(current > 0);
  expect(currentCheck).toHaveBeenCalledOnce();
  expect(p.accountObservers.size).toBe(closed ? 0 : 1);
  if (!closed) {
    expect(p.row('zotero-premium').result.textContent).toMatch(current ? /Signed in/ : /No remaining time/);
    expect(p.elements.get('ztts-backup-message')!.textContent).toContain(current ? 'all working' : 'Turned off Zotero Premium');
  }
});

describe('OpenRouter preview eligibility across a settings restore (#653)', () => {
  const noOfficial = { 'openrouter.includeOfficial': false };
  const noPersonal = { 'openrouter.includeOwn': false };
  const bothOff = { ...noOfficial, ...noPersonal };
  it.each([
    { name: 'official off first', changes: bothOff, play: false },
    { name: 'personal off first', changes: { ...noPersonal, ...noOfficial }, play: false },
    { name: 'key cleared', changes: { ...noOfficial, 'fish.apiKey': '' }, play: false },
    { name: 'key replaced first', changes: { 'fish.apiKey': 'replacement', ...noOfficial }, play: false },
    { name: 'official', changes: noPersonal, play: true },
    { name: 'personal', changes: noOfficial, play: true },
    { name: 'published', changes: bothOff, play: true },
    { name: 'manual', changes: bothOff, play: true },
  ])('keeps only an independently available reference: $name', async ({ name, changes, play }) => {
    const model = 'fish-audio/s3-pro', id = 'd'.repeat(32);
    const audio = deferred(), listing = deferred();
    let refreshing = false, posts = 0, reloads = 0;
    const p = pane({
      'openrouter.enabled': true, 'openrouter.apiKey': 'fixture', 'openrouter.includeOwn': true,
      'openrouter.includeOfficial': true, 'openrouter.includeManual': name === 'manual',
      'openrouter.voices': id, 'fish.apiKey': 'fixture',
    }, providerHooks(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/key')) return Response.json({ data: { label: 'fixture' } });
      if (url.endsWith('/audio/speech/models')) {
        if (refreshing) { reloads++; await listing.promise; }
        return Response.json({ data: [speechModel(model, name === 'published' ? [id] : [])] });
      }
      if (url.includes('self=true')) return Response.json({ items: refreshing && name !== 'personal'
        ? [] : [{ _id: id, title: 'Personal', languages: [] }] });
      if (url.includes('author_id=')) return Response.json({ items: [{ _id: id, title: 'Official', languages: [] }] });
      if (url.endsWith('/model/' + id)) return Response.json({ _id: id, title: 'Manual', languages: [] });
      if (init?.method === 'POST') {
        posts++;
        await audio.promise;
        return new Response('preview', { headers: { 'content-type': 'audio/mpeg' } });
      }
      return Response.json({ data: [] });
    }));
    await settlePane();
    const row = p.voices().find(row => row.children[2].textContent.includes('Personal'));
    await row!.children[0].fire('click');
    await settlePane();
    expect(posts).toBe(1);
    refreshing = true;
    restoreFile(changes);
    await p.elements.get('ztts-restore')!.fire();
    audio.resolve();
    await settlePane();
    const beforeListing = [...p.played];
    listing.resolve();
    await settlePane();
    expect(reloads).toBe(1);
    expect(beforeListing).toEqual(play ? ['preview'] : []);
    expect(posts).toBe(1);
  });
});

it.each([
  { action: 'keeps Book open when the Player unmarks the default', edit: 'default', cancel: false, enabled: false },
  { action: 'cancels silently after unmarking the default', edit: 'default', cancel: true, enabled: false },
  { action: 'accepts an unrelated favorite edit', edit: 'other', cancel: false, enabled: true },
  { action: 'accepts the default marked again', edit: 'restore', cancel: false, enabled: true },
])('Only favorites $action during confirmation (#686)', async ({ edit, cancel, enabled }) => {
  const voices = ['af_bella', 'af_nicole', 'af_sarah'];
  const allVoices = voices.map(name => ({
    id: 'local::' + name, label: name, tier: 'local', language: 'en-US', segmentGranularity: 'sentence', sentenceDelay: 0,
  }));
  const [current, home, other] = allVoices;
  const manager = { active: true, paused: true, selectedVoiceID: current.id, allVoices };
  const readAloudState = { popupOpen: true };
  const reader = { title: 'Book', _internalReader: {
    _readAloudManager: manager, _state: { readAloudState },
    toggleReadAloudPopup(open: boolean) { manager.active = readAloudState.popupOpen = open; },
  } };
  const readers = () => [reader];
  const stop = createPlayerStop({ readers });
  const impact = createReadingImpact({
    readers, title: r => r.title, pending: () => [], values: () => flattenSettings(loadSettings(p.prefs)),
    listings: () => ({ published: allVoices, sources: { local: 'ready' } }),
  });
  const body = new Element();
  const choice = JSON.stringify({ id: home.id, lang: 'en' });
  const p = pane({
    'local.enabled': true, 'local.baseURL': 'https://kokoro.invalid',
    'readAloud.defaultVoice': choice, 'readAloud.favoriteVoices': JSON.stringify([home.id, other.id]),
    'readAloud.favoritesOnly': false,
  }, {
    ...providerHooks(async () => Response.json({ voices })),
    affectedTabs: impact.affectedTabs,
    affectedPlayers: changes => impact.affectedSessions(changes).map(s => ({
      title: s.title, close: () => stop.close(s.reader as typeof reader),
    })),
  }, body);
  const player = createPlayerController({
    prefs: p.prefs, affectedTabs: impact.affectedTabs, anyReading: () => manager.active,
    message: key => key, labels: () => ({}), clone: (_, value) => value,
    start: vi.fn(), close: vi.fn(), togglePaused: vi.fn(), rememberSpeed: vi.fn(),
    follow: vi.fn(), manual: vi.fn(), navigate: vi.fn(), followMode: () => 'A',
  });
  await settlePane();
  const message = () => body.children[0].children[2].children[1].children.map(node => node.textContent).join('\n');
  const buttons = () => body.children[0].children[3].children;
  const box = p.elements.get('ztts-favorites-only')!;
  box.checked = true;
  const pending = box.fire();
  expect(message()).toContain('Book');
  expect(buttons().map(button => button.textContent)).toEqual(['Close and continue', 'Cancel']);
  await player.command(reader, 'favorite', edit === 'other' ? other.id : home.id);
  if (edit === 'restore') await player.command(reader, 'favorite', home.id);
  expect(stop.open().map(r => r.title)).toEqual(['Book']);
  expect(manager.active).toBe(true);
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoritesOnly')).toBe(false);
  await buttons()[cancel ? 1 : 0].fire('click');
  await pending;
  const marked = edit === 'other' ? [home.id] : edit === 'restore' ? [other.id, home.id] : [other.id];
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoriteVoices')).toBe(JSON.stringify(marked));
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.defaultVoice')).toBe(choice);
  expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoritesOnly')).toBe(enabled);
  expect(box.checked).toBe(enabled);
  if (!enabled && !cancel) {
    expect(message()).toContain('af_nicole is the default voice but not a favorite');
    await buttons()[0].fire('click');
  }
  expect(body.children).toHaveLength(0);
  expect(p.errors).toEqual([]);
  expect(stop.open().map(r => r.title)).toEqual(enabled ? [] : ['Book']);
  expect(manager).toMatchObject({ active: !enabled, paused: true, selectedVoiceID: current.id });
});

for (const id of ['compatible', 'mimo'] as const) {
  it.each([
    { taggedDefault: true, collision: false }, { taggedDefault: false, collision: false },
    { taggedDefault: true, collision: true }, { taggedDefault: false, collision: true },
  ])('checks Only favorites against the listed ' + id + ' pair: %j (#656)', async ({ taggedDefault, collision }) => {
    const model = id === 'mimo' ? 'mimo-v2.5-tts' : 'demo-tts';
    const literal = '@model/' + model + '/eve';
    const fetch = async () => Response.json({ data: [{ id: model }] });
    const hooks = providerHooks(fetch);
    const config = { enabled: true, apiKey: 'fixture', baseURL: 'https://server.invalid', model: 'All models' };
    const pair = async (voices: string) => {
      const provider = createProvider(id, { ...DEFAULTS, [id]: { ...DEFAULTS[id], ...config, voices } }, hooks.providerDeps!());
      const rows = await provider.listVoices();
      return id + '::' + rows.find(v => v.label === model + ' · eve')!.id;
    };
    const tagged = await pair('eve,' + literal);
    const ordinary = await pair('eve');
    expect(tagged).not.toBe(ordinary);
    const saved = JSON.stringify({ id: taggedDefault ? tagged : ordinary, lang: 'mul' });
    const p = pane({
      [id + '.enabled']: true, [id + '.apiKey']: config.apiKey, [id + '.model']: config.model,
      [id + '.voices']: collision ? 'eve,' + literal : 'eve', 'compatible.baseURL': config.baseURL,
      'readAloud.defaultVoice': saved,
      'readAloud.favoriteVoices': JSON.stringify(taggedDefault ? (collision ? [ordinary] : []) : [tagged]),
    }, hooks);
    const alert = vi.fn();
    vi.stubGlobal('Services', { prompt: { alert } });
    await settlePane();
    const heart = () => p.voices().find(row => row.children[2].textContent === model + ' · eve')!.children[1];
    if (taggedDefault && !collision) await heart().fire('click');
    expect(heart().textContent).toBe(taggedDefault && collision ? '♡' : '♥');
    const box = p.elements.get('ztts-favorites-only')!;
    box.checked = true;
    await box.fire();
    expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoritesOnly')).toBe(!collision);
    expect(alert).toHaveBeenCalledTimes(collision ? 1 : 0);
    expect(p.prefs.get(PREF_PREFIX + 'readAloud.defaultVoice')).toBe(saved);
    expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoriteVoices')).toBe(JSON.stringify([taggedDefault ? ordinary : tagged]));
    if (!collision) {
      await heart().fire('click');
      expect(p.prefs.get(PREF_PREFIX + 'readAloud.favoriteVoices')).toBe('[]');
      expect(p.prefs.get(PREF_PREFIX + 'readAloud.defaultVoice')).toBe('');
    }
  });
}
