import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAudio, FakeAudioContext as TestAudioContext, loadZoteroReadAloud, readerWindow, voicesResponse } from './read-aloud/engine/zotero';
import { flush, VirtualClock } from './core/engine/harness';
import AdmZip from 'adm-zip';
import { documentIdOf } from '../src/core/document-id/identity';
import { bytesAsArchive } from '../src/core/document-id/zip';
import { POSITIONS_FILENAMES, serializePositions } from '../src/read-aloud/position-file';
import { SCHEMA_VERSION } from '../src/read-aloud/position-store';
import { SHARED_POSITIONS_FILENAMES, serializeSharedPositions } from '../src/read-aloud/xujialiu-positions-file';
import { englishBundle } from './setup';
import { compatibleVoicePrefix, OFFICIAL_ADDRESS as officialAddress } from '../src/core/providers/compatible-voice';
import { createDocumentVoices as documents, parseDocumentVoice, writeDefaultVoice } from '../src/core/document-voices';
import { COMPATIBLE_MIGRATION, PREF_PREFIX } from '../src/core/settings';

/**
 * The plugin's own startup() — every step of src/index.ts, not a module on
 * its own — run against a stand-in Zotero. Issue #143: a reader window
 * closed by a script's `reader._window.close()` skips Zotero's
 * `reader.close()`, so the reader stays in Zotero.Reader._readers with its
 * internal reader and iframe window dead. Six startup steps walked the
 * readers with no guard per reader and stopped at it, and the shortcuts
 * step never registered the listener that attaches readers opened later.
 * A walk a new step adds is only seen by a test of the whole startup.
 */

// Whichever test starts the plugin first also pays for loading the whole
// bundle: 1.3 s with this file alone, 6.4 s inside the full suite
// (2026-10-10), past the default 5 s.
vi.setConfig({ testTimeout: 30_000 });

const DEAD = new WeakSet<object>();

/** A wrapper into a nuked compartment: every touch throws, as Gecko's does. */
function deadWrapper(): object {
  const fail = (): never => {
    throw new TypeError("can't access dead object");
  };
  const wrapper = new Proxy({}, { get: fail, set: fail, has: fail, ownKeys: fail, getOwnPropertyDescriptor: fail, defineProperty: fail, deleteProperty: fail, getPrototypeOf: fail });
  DEAD.add(wrapper);
  return wrapper;
}

/** ReaderInstance's Proxy (xpcom/reader.js 76-89): a property the instance lacks is read off its internal reader. */
function readerInstance(fields: Record<string, unknown>): any {
  const proto = {
    get type() { return (this as any)._type; },
    get itemID() { return (this as any)._item?.id; },
  };
  return new Proxy(Object.assign(Object.create(proto), fields), {
    get(target, prop) {
      if (target[prop] === undefined && target._internalReader && target._internalReader[prop] !== undefined) {
        if (typeof target._internalReader[prop] === 'function') {
          return (...args: unknown[]) => target._internalReader[prop](...args);
        }
        return target._internalReader[prop];
      }
      return target[prop];
    },
    set(original, prop, value) {
      let target = original;
      if (!Object.prototype.hasOwnProperty.call(original, prop) && original._internalReader && target._internalReader[prop] !== undefined) {
        target = original._internalReader;
      }
      target[prop] = value;
      return true;
    },
  });
}

/**
 * A ReaderWindow after `reader._window.close()`: uninit never ran, the
 * reader content's compartment is nuked, and the chrome window is closed
 * but, living in the system compartment, not dead.
 */
function goneReaderWindow(): any {
  return readerInstance({
    stateFileName: '.zotero-reader-state',
    annotationItemIDs: [],
    _item: { id: 1, libraryID: 1, key: 'GONE0001' },
    _window: { closed: true, addEventListener() {}, removeEventListener() {} },
    _iframe: { contentWindow: null },
    _iframeWindow: deadWrapper(),
    _internalReader: deadWrapper(),
    _isReaderInitialized: true,
    _isUninitialized: false,
    _type: 'pdf',
  });
}

/** A live reader with nothing the plugin looks for: what each step reads of it is the trace of its visit. */
function spyReader(): { reader: object; reads: Set<string> } {
  const reads = new Set<string>();
  const internal = new Proxy({}, { get: (_target, prop) => void reads.add(String(prop)) });
  return { reader: { _internalReader: internal }, reads };
}

/** Anything: every property, call and construction answers another; never a thenable, an empty iterable, an exhausted enumerator. */
function anything(): any {
  const own = new Map<PropertyKey, unknown>();
  return new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      if (prop === Symbol.iterator) return function* () {};
      if (prop === Symbol.toPrimitive || prop === 'toString' || prop === 'valueOf') return () => '';
      if (prop === 'length') return 0;
      if (prop === 'hasMoreElements') return () => false;
      if (!own.has(prop)) own.set(prop, anything());
      return own.get(prop);
    },
    apply: () => anything(),
    construct: () => anything(),
    set: (_target, prop, value) => (own.set(prop, value), true),
  });
}

/** The given members, and anything for the rest. */
function stub(members: Record<PropertyKey, unknown>): any {
  return new Proxy(members, {
    get(target, prop) {
      if (!(prop in target)) target[prop as string] = prop === 'then' ? undefined : anything();
      return target[prop as string];
    },
  });
}

/** Fluent's Localization over the en-US file, sync, for the `strings` step. */
class Localization {
  private readonly bundle = englishBundle();
  formatValueSync(id: string, args?: Record<string, string | number>) {
    const message = this.bundle.getMessage(id);
    return message?.value ? this.bundle.formatPattern(message.value, args) : null;
  }
}

const ADDON_UPGRADE = 7;
let running: any = null;

/** A fresh bundle, started as Zotero starts it, with `readers` open; `setup` adds prefs and Zotero members. */
async function start(readers: unknown[], setup: { prefs?: Record<string, unknown> | Map<string, unknown>; zotero?: Record<string, unknown>; read?: () => Promise<Uint8Array>; registry?: object; windowWatcher?: object } = {}) {
  vi.resetModules();
  const prefs = setup.prefs instanceof Map ? setup.prefs : new Map<string, unknown>(Object.entries(setup.prefs ?? {}));
  const listeners: string[] = [];
  const errors: unknown[] = [];
  const Zotero = stub({
    Prefs: stub({
      get: (key: string) => prefs.get(key),
      set: (key: string, value: unknown) => void prefs.set(key, value),
      clear: (key: string) => void prefs.delete(key),
      prefHasUserValue: (key: string) => prefs.has(key),
      registerObserver: () => Symbol('observer'),
      unregisterObserver: () => {},
    }),
    Reader: stub({
      _readers: readers,
      registerEventListener: (type: string) => void listeners.push(type),
      unregisterEventListener: () => {},
    }),
    logError: (e: unknown) => void errors.push(e),
    debug: () => {},
    locale: 'en-US',
    ...setup.zotero,
  });
  Object.assign(globalThis, {
    Zotero,
    Components: stub({
      classes: stub({ '@mozilla.org/security/hash;1': { createInstance: () => {
        const hash = createHash('sha256');
        return { SHA256: 4, init() {}, update: (b: Uint8Array) => hash.update(b), finish: () => hash.digest('latin1') };
      } } }),
      utils: stub({
        ...(setup.registry && { getGlobalForObject: () => ({
          L10nRegistry: { getInstance: () => setup.registry }, L10nFileSource: { createMock: () => ({}) },
        }) }),
        isDeadWrapper: (value: unknown) => DEAD.has(value as object),
        exportFunction: (fn: unknown) => fn,
        waiveXrays: (value: unknown) => value,
        cloneInto: (value: unknown) => value,
      }),
    }),
    Services: stub({
      ww: setup.windowWatcher ?? anything(),
      wm: stub({ getEnumerator: () => ({ hasMoreElements: () => false }), getMostRecentWindow: () => null }),
      prefs: stub({ getChildList: (prefix: string) => [...prefs.keys()].filter(key => key.startsWith(prefix)) }),
    }),
    ChromeUtils: anything(),
    IOUtils: setup.read ? stub({ read: setup.read, stat: async () => ({ size: (await setup.read!()).length, lastModified: 1 }) }) : anything(),
    PathUtils: anything(),
    Localization,
    ADDON_DISABLE: 4,
    ADDON_UNINSTALL: 6,
  });
  await import('../src/index');
  const instance = Zotero.ZoteroTTS;
  running = instance;
  await instance.startup({ id: 'zotero-tts@xujialiu.top', version: '0.0.0-test', rootURI: 'file:///plugin/' });
  const report = JSON.parse(instance.diagnostics.startup()) as { failed: string[] };
  return { report, listeners, errors, prefs, diagnostics: instance.diagnostics };
}

afterEach(async () => {
  await running?.shutdown(ADDON_UPGRADE);
  running = null;
});

it.each(['before', 'after'])('returns Highlight current to Zotero when Settings loads %s Disable (#580)', async order => {
  const registerNotification = vi.fn(), unregisterNotification = vi.fn();
  await start([], { windowWatcher: { registerNotification, unregisterNotification } });
  const [observer] = registerNotification.mock.calls[0];
  const attrs = new Map([['tooltiptext', 'Zotero hint']]);
  const menu = {
    getAttribute: (key: string) => attrs.get(key) ?? null,
    setAttribute: (key: string, value: string) => attrs.set(key, value),
    removeAttribute: (key: string) => attrs.delete(key),
  };
  const win = Object.assign(new EventTarget(), { document: {
    readyState: 'loading', documentElement: { getAttribute: () => 'zotero:pref' },
    getElementById: (id: string) => id === 'read-aloud-highlight-granularity-menulist' ? menu : null,
  } });
  observer.observe(win, 'domwindowopened');
  const load = () => {
    win.document.readyState = 'complete';
    win.dispatchEvent(new Event('load'));
  };
  if (order === 'before') {
    load();
    expect(attrs.get('disabled')).toBe('true');
  }
  await running.shutdown(4);
  running = null;
  expect(unregisterNotification).toHaveBeenCalledWith(observer);
  if (order === 'after') load();
  expect(attrs).toEqual(new Map([['tooltiptext', 'Zotero hint']]));
});

it('applies only enabled Replacements and restores document priority when both are on (#309)', async () => {
  const prefix = 'extensions.zotero.zotero-tts.';
  const row = (text: string, readAs: string) => ({ text, readAs, mode: 'exact', matchCase: true });
  const saved = {
    [prefix + 'readAloud.replacements']: JSON.stringify([row('Dr', 'Doctor'), row('St', 'Street')]),
    [prefix + 'documentReplacements.user/ABCDEFGH']: JSON.stringify({ rows: [row('Dr', 'Drive')], ts: 10 }),
  };
  const { diagnostics, prefs } = await start([{ itemID: 1, _internalReader: {} }], {
    prefs: saved,
    zotero: { Items: stub({ get: () => ({ libraryID: 1, key: 'ABCDEFGH' }) }), Libraries: stub({ userLibraryID: 1 }) },
  });
  const spoken = async () => JSON.parse(await diagnostics.replacementsPreview('Dr St')).speech;
  expect(await spoken()).toBe('Drive Street');
  prefs.set(prefix + 'readAloud.documentReplacementsEnabled', false);
  expect(await spoken()).toBe('Doctor Street');
  prefs.set(prefix + 'readAloud.globalReplacementsEnabled', false);
  expect(await spoken()).toBe('Dr St');
  prefs.set(prefix + 'readAloud.documentReplacementsEnabled', true);
  expect(await spoken()).toBe('Drive St');
  prefs.set(prefix + 'readAloud.globalReplacementsEnabled', true);
  expect(await spoken()).toBe('Drive Street');
  for (const [key, value] of Object.entries(saved)) expect(prefs.get(key)).toBe(value);
});

it('keeps both lists and sync history intact when a Replacement move fails in the Player (#547)', async () => {
  const global = PREF_PREFIX + 'readAloud.replacements', doc = PREF_PREFIX + 'documentReplacements.user/ABCDEFGH';
  const moved = { text: 'IL', readAs: 'interleukin', mode: 'exact', matchCase: true };
  const prefs = new Map<string, unknown>([[global, JSON.stringify([moved])], [doc, JSON.stringify({ rows: [], ts: 10 })]]);
  const observers = new Map<string, Array<() => void>>();
  const Prefs = stub({
    get: (key: string) => prefs.get(key), clear: (key: string) => prefs.delete(key), prefHasUserValue: (key: string) => prefs.has(key),
    set(key: string, value: unknown) {
      if (key === global) throw Error('Refused global write');
      prefs.set(key, value);
      for (const fn of observers.get(key) ?? []) fn();
    },
    registerObserver(name: string, fn: () => void) {
      const key = 'extensions.zotero.' + name;
      observers.set(key, [...(observers.get(key) ?? []), fn]);
      return Symbol();
    },
  });
  const controls = new Map<string, any>();
  const control = () => Object.assign(new EventTarget(), { append() {}, setAttribute() {}, focus() {} });
  const getElementById = (id: string) => {
    if (!controls.has(id)) controls.set(id, control());
    return controls.get(id);
  };
  const document = () => Object.assign(new EventTarget(), { getElementById, createElementNS: control, querySelectorAll: () => [] });
  const main = document(), editor = document();
  const require = () => ({ createRoot: () => ({ render() {} }), createElement: (_: unknown, props: any) =>
    props.ref({ selection: { selected: new Set([0]), select() {} }, invalidate() {} }) });
  let closed: boolean | undefined;
  const parent = { openDialog(_url: string, _name: string, _flags: string, list: any) {
    list.init({ document: main, require, alert() {}, openDialog(_url: string, _name: string, _flags: string, row: any) {
      row.init({ document: editor });
      getElementById('ztts-replacement-scope').value = 'document';
      editor.dispatchEvent(new Event('dialogaccept'));
    } });
    getElementById('ztts-replacements-edit').dispatchEvent(new Event('command'));
    closed = main.dispatchEvent(new Event('dialogaccept', { cancelable: true }));
  } };
  const { diagnostics } = await start([{ itemID: 1, _internalReader: {}, _window: parent }], {
    prefs, zotero: { Prefs, Items: stub({ get: () => ({ libraryID: 1, key: 'ABCDEFGH' }) }), Libraries: stub({ userLibraryID: 1 }) },
  });
  const state = () => [global, doc, PREF_PREFIX + 'documentReplacementsChanged', PREF_PREFIX + 'webdav.syncState'].map(key => prefs.get(key));
  const before = state();
  diagnostics.openReplacementsWindow(0);
  await vi.waitFor(() => expect(closed).toBeDefined());
  expect(closed).toBe(false);
  expect(state()).toEqual(before);
});

it('moves an official account before catalog startup and does not publish credentials in diagnostics (#306)', async () => {
  const prefix = 'extensions.zotero.zotero-tts.';
  const { diagnostics, prefs, report } = await start([], { prefs: {
    [prefix + 'openai-official.apiKey']: 'fixture',
    [prefix + 'openai-official.voices']: 'alloy',
    [prefix + 'openai-official.enabled']: true,
    [prefix + 'compatible.baseURL']: 'https://other.example',
  } });
  expect(report.failed).toEqual([]);
  expect(JSON.parse(diagnostics.compatibleMigration())).toEqual({ completed: true, report: { conflict: true, official: true } });
  expect(prefs.has(prefix + 'openai-official.apiKey')).toBe(false);
  expect(prefs.get(prefix + 'compatible.apiKey')).toBe('fixture');
  expect(prefs.get(prefix + 'compatible.baseURL')).toBe('https://api.openai.com');
});

it('starts with current settings and SQLite positions when retired preferences are present', async () => {
  const prefix = 'extensions.zotero.zotero-tts.';
  const obsolete = {
    [prefix + 'readAloud.positions']: JSON.stringify({ v: 1, items: [] }),
    [prefix + 'openai.server']: 'mimo',
    [prefix + 'openai.model']: 'old-model',
  };
  const { prefs, report } = await start([], { prefs: { ...obsolete, [prefix + 'mimo.model']: 'current-model' } });
  expect(report.failed).toEqual([]);
  for (const [key, value] of Object.entries(obsolete)) expect(prefs.get(key)).toBe(value);
  expect(prefs.get(prefix + 'mimo.model')).toBe('current-model');
});

it('runs EPUB descriptions through Zotero with the original source identity and restores getPack (#694)', async () => {
  const source = Uint8Array.of(11);
  const attachment = { attachmentContentType: 'application/epub+zip', isFileAttachment: () => true,
    getFilePathAsync: async () => '/fixture.epub' };
  const native = vi.fn(async (_id: number, _opts?: unknown) => ({
    ok: true, bytes: Uint8Array.of(1).buffer, packVersion: 1, schemaMajorVersion: 1,
  }));
  const host = { getPack: native };
  const worker = {
    _enqueue: vi.fn(async (fn: () => Promise<unknown>) => fn()),
    _query: vi.fn(async () => ({ buf: Uint8Array.of(2).buffer })),
  };
  const hash = '78'.repeat(16);
  const module = { SDT_PACK_VERSION: 1, SDT_SCHEMA_VERSION: '1.2.0',
    openStructuredDocumentTextPack: async (bytes: ArrayBuffer) => ({
      getMetadata: () => ({ source: { hash }, processor: { type: 'epub', version: 2 }, characterCount: new Uint8Array(bytes)[0] }),
    }) };
  const win = { Promise, Array, require: () => module };
  const { diagnostics } = await start([], { zotero: {
    SDT: host, Items: { get: () => attachment }, PDFWorker: worker, getMainWindow: () => win,
  } });
  IOUtils.read = vi.fn(async () => source.slice());
  const digest = { MD5: 2, init: vi.fn(), update: vi.fn(), finish: () => 'x'.repeat(16) };
  Components.classes = { '@mozilla.org/security/hash;1': { createInstance: () => digest } };
  vi.stubGlobal('Worker', class {
    onmessage!: (event: unknown) => void;
    postMessage() { this.onmessage({ data: { bytes: Uint8Array.of(42) } }); }
    terminate() {}
  });
  try {
    const result = await host.getPack(1, { isPriority: true });
    expect(new Uint8Array(result.bytes)).toEqual(Uint8Array.of(2));
    expect(worker._query).toHaveBeenCalledWith('getStructuredDocumentText',
      { contentType: 'application/epub+zip', sourceHash: hash, buf: Uint8Array.of(42).buffer }, expect.any(Array));
    expect(worker._enqueue).toHaveBeenCalledWith(expect.any(Function), true);
    expect(JSON.parse(diagnostics.htmlDocuments())).toEqual([]);
    await running.shutdown(ADDON_UPGRADE);
    expect(host.getPack).toBe(native);
    running = null;
  } finally { vi.unstubAllGlobals(); }
});

describe('HTML compatibility startup wiring (#228)', () => {
  it('uses the queued Zotero worker on a copy, preserves the attachment, and restores getPack', async () => {
    const originalHTML = '<html><head><title>Local</title><p>A sentence.</p>';
    const normalized = '<html><head><title>Local</title></head><body><p>A sentence.</p></body></html>';
    const attachment = { attachmentContentType: 'text/html', attachmentLinkMode: 0, isFileAttachment: () => true, getFilePathAsync: async () => '/fixture.html' };
    const native = vi.fn(async (_itemID: number) => ({ ok: false, reason: 'unavailable' }));
    const host = { getPack: native };
    const worker = {
      _enqueue: vi.fn(async (fn: () => Promise<unknown>) => fn()),
      _query: vi.fn(async (_action: string, _input: { buf: ArrayBuffer }, _transfers: ArrayBuffer[]) => ({ buf: Uint8Array.of(2).buffer })),
    };
    const module = { SDT_PACK_VERSION: 1, SDT_SCHEMA_VERSION: '1.2.0',
      openStructuredDocumentTextPack: async (bytes: ArrayBuffer) => ({ getTopLevelBlockCount: () => new Uint8Array(bytes)[0] }) };
    const win = { Promise, Array, require: (name: string) => name === 'pako' ? { inflateRaw: (v: unknown) => v } : module };
    const { report, diagnostics } = await start([], { zotero: {
      SDT: host, Items: { get: () => attachment }, PDFWorker: worker, getMainWindow: () => win,
    } });
    expect(report.failed).not.toContain('HTML document compatibility');
    const read = vi.fn(async () => new TextEncoder().encode(originalHTML));
    IOUtils.read = read;
    const digest = { MD5: 2, init: vi.fn(), update: vi.fn(), finish: () => 'x'.repeat(16) };
    Components.classes = { '@mozilla.org/security/hash;1': { createInstance: () => digest } };
    const parse = vi.fn(() => ({ documentElement: { outerHTML: normalized } }));
    const previous = globalThis.DOMParser;
    Object.assign(globalThis, { DOMParser: class { parseFromString = parse; } });
    try {
      const result = await host.getPack(1);
      expect(result.ok).toBe(true);
      expect(read).toHaveBeenCalledWith('/fixture.html', { maxBytes: 16 * 1024 * 1024 + 1 });
      expect(parse).toHaveBeenCalledWith(originalHTML, 'text/html');
      expect(worker._enqueue).toHaveBeenCalledOnce();
      expect(worker._query).toHaveBeenCalledWith('getStructuredDocumentText', expect.objectContaining({ contentType: 'text/html' }), expect.any(Array));
      const payload = worker._query.mock.calls[0][1];
      expect(new TextDecoder().decode(payload.buf)).toBe('<!DOCTYPE html>\n' + normalized);
      expect(attachment.attachmentLinkMode).toBe(0);
      expect(JSON.parse(diagnostics.htmlDocuments())).toEqual([expect.objectContaining({ status: 'compatibility', blocks: 2 })]);
      await running.shutdown(ADDON_UPGRADE);
      expect(host.getPack).toBe(native);
      running = null;
    } finally { Object.assign(globalThis, { DOMParser: previous }); }
  });
});

function deferredStep() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe('PDF repair lifetime (#666)', () => {
  it.each(['tab', 'uninit', 'both', 'upgrade', 'upgrade during analysis'])('releases loads before the reader or plugin disappears on %s', async close => {
    const first = { type: 'paragraph', content: [{ text: 'an unfinished' }], pageRects: [[0, 50, 80, 500, 95]] };
    const next = { type: 'paragraph', content: [{ text: 'sentence.' }], pageRects: [[0, 50, 60, 500, 75]] };
    const content = [first, next, ...Array(10_000).fill({ type: 'heading' })];
    const sdt = { structure: { content } };
    const late = deferredStep(), failed = new Error('analysis failed');
    const publish = vi.fn(), native = vi.fn(), closeDatabase = vi.fn();
    class Manager {
      active = false;
      lang = 'en';
      segmentGranularity = 'sentence';
      deactivate() { this.active = false; }
      setSegments() { publish(); }
      clearSegments() {}
    }
    class Reader {
      _type = 'pdf';
      _readAloudManager = new Manager();
      _sdt = sdt;
      delay = false;
      fail = false;
      async _loadSDT() {
        const fail = this.fail;
        if (this.delay) await late.promise;
        if (fail) throw failed;
        return this._sdt;
      }
      async _requestReadAloudSegments() { native(); }
      _materializeSourcePositions() {}
      _captureReadAloudStart() {}
      _findReadAloudStartIndex() { return 0; }
      _findFirstVisibleSegmentIndex() { return 0; }
    }
    const internal = new Reader();
    const onClose = vi.fn(), uninit = vi.fn();
    const tab = { id: 'pdf', onClose };
    const reader = readerInstance({
      tabID: tab.id, _type: 'pdf', uninit, _internalReader: internal,
      _window: Object.assign(new EventTarget(), { Zotero_Tabs: { _tabs: [tab] } }),
      _iframeWindow: Object.assign(new EventTarget(), { Promise }),
    });
    const store = deferredStep();
    const { diagnostics, errors } = await start([reader], { zotero: {
      DBConnection: class {
        async valueQueryAsync() { return SCHEMA_VERSION; }
        async queryAsync() { return []; }
        async closeDatabase() { closeDatabase(); await store.promise; }
      },
    } });
    let shutdown: Promise<void> | undefined;
    try {
      expect(JSON.parse(diagnostics.skippedLines())[0]).toMatchObject({ patched: true, enabled: true, joinEnabled: true });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const resolved = vi.fn(), finished = vi.fn();
      const loads = [internal._loadSDT().then(resolved), internal._loadSDT().then(resolved)];
      internal._readAloudManager.active = true;
      internal.delay = close === 'upgrade during analysis';
      const reading = internal._requestReadAloudSegments().then(finished);
      internal.delay = true;
      const answer = internal._loadSDT();
      internal.fail = true;
      const rejection = internal._loadSDT().catch(error => error);
      await flush();
      expect(resolved).not.toHaveBeenCalled();
      expect(finished).not.toHaveBeenCalled();
      if (close === 'tab' || close === 'both') tab.onClose();
      if (close === 'uninit' || close === 'both') reader.uninit();
      if (close.startsWith('upgrade')) shutdown = running.shutdown(ADDON_UPGRADE);
      await flush();
      // The next scan timer has not run and the store is still held.
      if (shutdown) {
        expect(closeDatabase).toHaveBeenCalledOnce();
        expect(internal._readAloudManager.active).toBe(false);
      }
      expect(resolved).toHaveBeenCalledTimes(2);
      expect(finished).toHaveBeenCalledOnce();
      expect(resolved.mock.calls.every(([value]) => value === sdt)).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(close === 'tab' || close === 'both' ? 1 : 0);
      expect(uninit).toHaveBeenCalledTimes(close === 'uninit' || close === 'both' ? 1 : 0);
      store.resolve();
      await shutdown;
      late.resolve();
      await vi.advanceTimersByTimeAsync(10);
      await Promise.all([...loads, reading]);
      expect(await answer).toBe(sdt);
      expect(await rejection).toBe(failed);
      expect(first).not.toHaveProperty('nextPart');
      expect(next).not.toHaveProperty('previousPart');
      if (shutdown) expect(internal._readAloudManager.active).toBe(false);
      expect(publish).not.toHaveBeenCalled();
      expect(native).not.toHaveBeenCalled();
      expect(errors).toEqual([]);
    } finally {
      late.resolve();
      store.resolve();
      vi.useRealTimers();
      if (shutdown) { await shutdown; running = null; }
    }
  });
});

describe('Settings pane registration (#521)', () => {
  it.each(['success', 'rejection', 'disable'])('waits for the host registration: %s', async mode => {
    const held = deferredStep();
    const entered = deferredStep();
    const failure = new Error('Duplicate pane');
    let present = false;
    const register = vi.fn(async () => {
      entered.resolve();
      await held.promise;
      if (mode === 'rejection') throw failure;
      present = true;
    });
    const pending = start([], { zotero: { PreferencePanes: { register, unregister: () => { present = false; } } } });
    await entered.promise;
    await flush();
    const before = JSON.parse(running.diagnostics.startup());
    const stop = mode === 'disable' ? running.shutdown(4) : null;
    held.resolve();
    const { report, errors, listeners } = await pending;
    await (stop ?? running.shutdown(4));
    running = null;
    expect(before.steps).toBeNull();
    expect(register).toHaveBeenCalledOnce();
    expect(report.failed).toEqual(mode === 'rejection' ? ['settings pane'] : []);
    expect(errors).toEqual(mode === 'rejection' ? [failure] : []);
    expect(listeners).toEqual(mode === 'disable' ? [] : ['renderToolbar']);
    expect(present).toBe(false);
  });

  it.each([false, true])('removes only the retired pane after the shutdown deadline, re-enable %s', async restart => {
    const entered = deferredStep();
    const held = deferredStep();
    const panes: string[] = [];
    const second = deferredStep();
    let calls = 0;
    const host = {
      PreferencePanes: {
        async register() {
          const first = !calls++;
          if (first) { entered.resolve(); await held.promise; }
          panes.push(first ? 'retired' : 'new');
        },
        unregister() { panes.length = 0; },
      },
      File: { getResourceAsync: async () => { if (calls) second.resolve(); return ''; } },
    };
    const pending = start([], { zotero: host });
    await entered.promise;
    vi.useFakeTimers();
    try {
      const stop = running.shutdown(4);
      await vi.advanceTimersByTimeAsync(3100);
      await stop;
      vi.useRealTimers();
      const next = restart ? start([], { zotero: { ...host, ZoteroTTSPendingPane: Zotero.ZoteroTTSPendingPane } }) : null;
      if (next) { await second.promise; await flush(); }
      held.resolve();
      await pending;
      if (next) await next;
      else running = null;
      expect(panes).toEqual(restart ? ['new'] : []);
    } finally { vi.useRealTimers(); }
  });

  it('skips registration if the Compatible migration failed', async () => {
    const register = vi.fn();
    const { report } = await start([], {
      prefs: { 'extensions.zotero.zotero-tts.compatibleMigration': 'invalid' },
      zotero: { PreferencePanes: { register } },
    });
    expect(report.failed).toContain('Compatible account');
    expect(register).not.toHaveBeenCalled();
  });
});

describe('Disable during startup (#520)', () => {
  it.each(['locale', 'open', 'load', 'stalled open'])('retires the pending %s step', async phase => {
    const readers: any[] = [];
    const held = deferredStep();
    const entered = deferredStep();
    const wait = async (step: string) => {
      if (phase.replace('stalled ', '') === step) { entered.resolve(); await held.promise; }
    };
    const registry = { hasSource: () => false, registerSources: vi.fn(), removeSources: vi.fn() };
    const handles = new Set<object>();
    const subscriptions = new Set<symbol>();
    const subscribe = () => { const token = Symbol(); subscriptions.add(token); return token; };
    const unsubscribe = (token: symbol) => subscriptions.delete(token);
    const debug = vi.fn();
    const startup = start(readers, { registry, zotero: {
      debug,
      File: { getResourceAsync: async () => { await wait('locale'); return ''; } },
      DBConnection: class {
        constructor() { handles.add(this); }
        async valueQueryAsync() { await wait('open'); return SCHEMA_VERSION; }
        async queryAsync(sql: string) { if (sql.includes('FROM documents')) await wait('load'); return []; }
        async closeDatabase() { handles.delete(this); }
      },
      Prefs: stub({ get: () => undefined, prefHasUserValue: () => false, registerObserver: subscribe, unregisterObserver: unsubscribe }),
      Notifier: { registerObserver: subscribe, unregisterObserver: unsubscribe },
    } });
    await entered.promise;
    if (phase === 'stalled open') vi.useFakeTimers();
    try {
      const stop = running.shutdown(4);
      if (phase === 'stalled open') {
        await vi.advanceTimersByTimeAsync(3100);
        await stop;
      }
      held.resolve();
      await stop;
      const { listeners } = await startup;
      running = null;
      const reader = {};
      readers.push(reader);
      expect(reader).not.toHaveProperty('_getReadAloudRemoteInterface');
      expect(listeners).toEqual([]);
      expect(handles.size).toBe(0);
      expect(subscriptions.size).toBe(0);
      if (phase === 'locale') expect(registry.registerSources).not.toHaveBeenCalled();
      expect(debug).not.toHaveBeenCalledWith('[zotero-tts] started');
    } finally { vi.useRealTimers(); }
  });
});

describe('startup with a reader whose window is gone (issue #143)', () => {
  it('starts every step with no reader open: the stand-in is enough for all of them', async () => {
    const { report, listeners } = await start([]);
    expect(report.failed).toEqual([]);
    expect(listeners).toContain('renderToolbar');
  });

  it('starts every step, and still listens for the readers opened later', async () => {
    const { report, listeners } = await start([goneReaderWindow()]);
    expect(report.failed).toEqual([]);
    expect(listeners).toContain('renderToolbar');
  });

  it('attaches a reader listed after it exactly as a reader open alone', async () => {
    const alone = spyReader();
    await start([alone.reader]);
    await running.shutdown(ADDON_UPGRADE);
    const after = spyReader();
    await start([goneReaderWindow(), after.reader]);
    expect(alone.reads.size).toBeGreaterThan(0);
    expect([...after.reads].sort()).toEqual([...alone.reads].sort());
  });

  it('logs nothing about it', async () => {
    const { errors } = await start([goneReaderWindow()]);
    expect(errors.map(String).filter((e) => e.includes('dead object'))).toEqual([]);
  });

  it('keeps the per-reader diagnostics answering, its own row marked gone', async () => {
    const { diagnostics } = await start([goneReaderWindow(), spyReader().reader]);
    for (const name of ['highlight', 'autoScroll', 'sentenceInView', 'skippedLines', 'textSettings', 'playerVoiceList']) {
      const rows = JSON.parse(diagnostics[name]());
      expect({ name, rows: rows.length, gone: rows[0] }).toEqual({ name, rows: 2, gone: { gone: true } });
    }
  });
});

describe('runtime walks with a listed reader whose window is gone (#218)', () => {
  const live = () => ({ itemID: 2, _internalReader: { _readAloudManager: { selectedVoiceID: 'live-voice' } } });
  const deadErrors = (errors: unknown[]) => errors.map(String).filter(line => line.includes('dead object'));

  it.each([
    ['voiceSwitch', { index: 1, selected: 'live-voice' }],
    ['providerTiers', { signedIn: expect.any(Boolean) }],
    ['highlightLevels', { itemID: 2 }],
    ['highlightKey', { itemID: 2 }],
  ] as const)('%s reports both rows and keeps the original order', async (name, expectedLive) => {
    const { diagnostics, errors } = await start([goneReaderWindow(), live()]);
    const report = JSON.parse(await diagnostics[name]());
    const rows = (report.before ?? report).readers;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ gone: true });
    expect(rows[1]).toMatchObject(expectedLive);
    expect(deadErrors(errors)).toEqual([]);
  });

  it('keeps a voice switch aimed at the gone index from reaching a different reader', async () => {
    const { diagnostics, errors } = await start([goneReaderWindow(), live()]);
    const before = JSON.parse(diagnostics.voiceSwitch());
    expect(JSON.parse(diagnostics.voiceSwitch(1, 0))).toEqual(before);
    expect(deadErrors(errors)).toEqual([]);
  });

  it('schedules the server backup on a document replacement edit', async () => {
    const observers: Array<() => void> = [];
    let enabled = false;
    const prefs = stub({
      get: (key: string) => key.endsWith('webdav.enabled') || key.endsWith('webdav.autoUploadSettings') ? enabled : undefined,
      registerObserver: (key: string, callback: () => void) => {
        if (key === 'zotero-tts.documentReplacementsChanged') observers.push(callback);
        return Symbol();
      },
    });
    const { diagnostics } = await start([], { zotero: { Prefs: prefs } });
    enabled = true;
    for (const notify of observers) notify();
    expect(JSON.parse(diagnostics.settingsUpload()).autoUpload.pending).toBe(true);
    enabled = false;
  });

  it('spreads a changed global speed to the live reader past the gone one', async () => {
    const setSpeed = vi.fn();
    let speed = 100;
    const observers: Array<() => void> = [];
    const prefs = stub({
      get: (key: string) => key.endsWith('readAloud.speedPercent') ? speed : undefined,
      registerObserver: (key: string, callback: () => void) => {
        if (key === 'zotero-tts.readAloud.speedPercent') observers.push(callback);
        return Symbol();
      },
    });
    const reader = { _internalReader: { _readAloudManager: { setSpeed } } };
    const { errors } = await start([goneReaderWindow(), reader], { zotero: { Prefs: prefs } });
    speed = 150;
    for (const notify of observers) notify();
    expect(setSpeed).toHaveBeenCalledWith(1.5, false);
    expect(deadErrors(errors)).toEqual([]);
  });

  it('takes over from a speaking reader past a gone reader without logging an error', async () => {
    const pause = vi.fn();
    const speaking = { _internalReader: { _readAloudManager: { active: true, paused: false, pause } } };
    const startAt = vi.fn();
    const target = readerInstance({
      _item: { id: 3, libraryID: 1, key: 'TARGET03' },
      _type: 'pdf',
      _internalReader: { _readAloudManager: {}, startReadAloudAtPosition: startAt },
      _iframeWindow: { addEventListener() {}, removeEventListener() {} },
    });
    const { errors } = await start([goneReaderWindow(), speaking, target]);
    await target._getReadAloudRemoteInterface({ Promise }).getVoices();
    target._internalReader.startReadAloudAtPosition();
    expect(startAt).toHaveBeenCalledOnce();
    expect(pause).toHaveBeenCalledOnce();
    expect(deadErrors(errors)).toEqual([]);
  });

  it('restores the live reader on disable without logging a dead-object error', async () => {
    const original = vi.fn();
    const internal = { _syncPersistedVoicesToManager: original, _readAloudManager: {} };
    const { errors } = await start([goneReaderWindow(), { _internalReader: internal }]);
    expect(internal._syncPersistedVoicesToManager).not.toBe(original);
    await running.shutdown(4);
    running = null;
    expect(internal._syncPersistedVoicesToManager).toBe(original);
    expect(deadErrors(errors)).toEqual([]);
  });
});

it('lets the second reader receive a shared speech request after the first reader closes (#302)', async () => {
  const reader = (id: number) => readerInstance({
    _item: { id, libraryID: 1, key: 'READER0' + id },
    _internalReader: { _readAloudManager: {} },
    _iframeWindow: { addEventListener() {}, removeEventListener() {} },
    _type: 'pdf',
  });
  const a = reader(1), b = reader(2);
  await start([a, b], {
    prefs: {
      'extensions.zotero.zotero-tts.compatible.baseURL': 'http://localhost:8880',
      'extensions.zotero.zotero-tts.compatible.model': 'test',
    },
    zotero: { getMainWindow: () => stub({ Blob, AbortController }) },
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    await gate;
    return new Response('shared audio', { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  try {
    const first = a._getReadAloudRemoteInterface({ Promise });
    const second = b._getReadAloudRemoteInterface({ Promise });
    const segment = { text: 'This sentence occurs in both readers.' };
    const voice = { id: 'compatible::' + compatibleVoicePrefix('http://localhost:8880') + 'alloy' };
    const firstAudio = first.getAudio(segment, voice);
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    const secondAudio = second.getAudio(segment, voice);
    a._window = deadWrapper();
    release();
    const [, result] = await Promise.all([firstAudio, secondAudio]);
    expect(await result.audio.text()).toBe('shared audio');
    expect(request).toHaveBeenCalledOnce();
  } finally {
    release();
    request.mockRestore();
  }
});

it('keeps Zotero 11 Premium resume synchronous and separate from the Player voice (#534)', async () => {
  const reader = readerInstance({ _type: 'pdf' });
  const native = { getSwitchedFromPremium: vi.fn(() => true), setSwitchedFromPremium: vi.fn() };
  Object.getPrototypeOf(reader)._getReadAloudRemoteInterface = () => native;
  await start([reader]);
  const remote = reader._getReadAloudRemoteInterface({ Promise });
  expect(remote.getSwitchedFromPremium()).toBe(false);
  expect(remote.setSwitchedFromPremium(true)).toBeUndefined();
  expect(remote.getSwitchedFromPremium()).toBe(false);
  expect(native.getSwitchedFromPremium).not.toHaveBeenCalled();
  expect(native.setSwitchedFromPremium).not.toHaveBeenCalled();
});

describe('a voice list that lands after its tab closed (issue #165)', () => {
  it('is planned against nothing: the closed reader is not read, and nothing is logged', async () => {
    const manager = { active: false, paused: true };
    const reader = readerInstance({ _item: { id: 7, libraryID: 1, key: 'LIST0001' }, _internalReader: { _readAloudManager: manager }, _iframeWindow: { addEventListener() {}, removeEventListener() {} }, _type: 'pdf' });
    const { errors } = await start([reader]);
    const iface = reader._getReadAloudRemoteInterface({ Promise });
    const listed = iface.getVoices();
    // The tab closes while the list is on its way: what the reader held dies with its window
    reader._internalReader = deadWrapper();
    reader._iframeWindow = deadWrapper();
    await Promise.race([listed, new Promise((resolve) => setTimeout(resolve, 2000))]);
    expect(errors.map((e) => String((e as Error)?.message ?? e)).filter((e) => e.includes('dead object'))).toEqual([]);
  });
});

describe('a pause sends both positions files up at once (issue #161)', () => {
  const FOLDER = 'https://dav.test/positions/';
  const FILES = ['zotero-openreader-positions.json', 'openreader-positions.json'];

  /** A WebDAV folder in memory: GET answers what the last PUT left, or 404; every request is logged with the clock. */
  function davFolder() {
    const files = new Map<string, string>();
    const log: { method: string; name: string; at: number }[] = [];
    const fetch = async (target: string, init: { method: string; body?: string }) => {
      const name = target.slice(FOLDER.length);
      log.push({ method: init.method, name, at: Date.now() });
      if (init.method === 'PUT') {
        files.set(name, init.body ?? '');
        return new Response(null, { status: 201 });
      }
      const text = files.get(name);
      return text === undefined ? new Response(null, { status: 404 }) : new Response(text, { status: 200 });
    };
    return { fetch, log };
  }

  /** A PDF reader with an open Read Aloud session, speaking, at a sentence of page 1. */
  function speakingReader() {
    const manager = { active: true, paused: false };
    const internal = { _readAloudManager: manager, _state: { readAloudState: { savedPosition: { pageIndex: 0, rects: [[10, 20, 30, 40]] } } } };
    const reader = readerInstance({ _item: { id: 5 }, _internalReader: internal, _type: 'pdf' });
    return { reader, manager };
  }

  const realFetch = globalThis.fetch;
  afterEach(async () => {
    await running?.shutdown(ADDON_UPGRADE);
    running = null;
    vi.useRealTimers();
    globalThis.fetch = realFetch;
  });

  it.each([false, true])('an idle duplicate causes no repeated sync, but a real pause requests both files once: reversed=%s', async (reversed) => {
    vi.useFakeTimers();
    const dav = davFolder();
    globalThis.fetch = dav.fetch as never;
    const item = { id: 5, libraryID: 1, key: 'PAUSE001', attachmentContentType: 'application/pdf' };
    const speaking = speakingReader();
    const idle = speakingReader();
    idle.manager.active = false;
    idle.manager.paused = true;
    const readers = reversed ? [speaking.reader, idle.reader] : [idle.reader, speaking.reader];
    await start(readers, {
      prefs: {
        'extensions.zotero.zotero-tts.webdav.url': FOLDER,
        'extensions.zotero.zotero-tts.webdav.syncPositions': true,
      },
      zotero: {
        Items: stub({ get: (id: number) => (id === 5 ? item : null), getIDFromLibraryAndKey: (lib: number, key: string) => (lib === 1 && key === item.key ? 5 : false) }),
        Libraries: stub({ exists: (lib: number) => lib === 1, userLibraryID: 1 }),
      },
    });
    await vi.advanceTimersByTimeAsync(5000);
    dav.log.length = 0;
    await vi.advanceTimersByTimeAsync(2000);
    expect(dav.log.filter((request) => FILES.includes(request.name))).toEqual([]);
    speaking.manager.paused = true;
    await vi.advanceTimersByTimeAsync(1000);
    for (const name of FILES) expect(dav.log.filter((request) => request.method === 'GET' && request.name === name)).toHaveLength(1);
    dav.log.length = 0;
    await vi.advanceTimersByTimeAsync(2000);
    expect(dav.log.filter((request) => FILES.includes(request.name))).toEqual([]);
  });

  it('requests both files within one sampler tick of the pause, not after a quiet period', async () => {
    vi.useFakeTimers();
    const dav = davFolder();
    globalThis.fetch = dav.fetch as never;
    const item = { id: 5, libraryID: 1, key: 'PAUSE001', attachmentContentType: 'application/pdf' };
    const { reader, manager } = speakingReader();
    const { diagnostics } = await start([reader], {
      prefs: {
        'extensions.zotero.zotero-tts.webdav.url': FOLDER,
        'extensions.zotero.zotero-tts.webdav.syncPositions': true,
      },
      zotero: {
        Items: stub({ get: (id: number) => (id === 5 ? item : null), getIDFromLibraryAndKey: (lib: number, key: string) => (lib === 1 && key === item.key ? 5 : false) }),
        Libraries: stub({ exists: (lib: number) => lib === 1, userLibraryID: 1 }),
      },
    });
    // The startup syncs settle and the sampler records the sentence being spoken
    await vi.advanceTimersByTimeAsync(5000);
    const sync = JSON.parse(diagnostics.positionSync());
    expect({ native: sync.transport.lastOutcome, shared: sync.shared.transport.lastOutcome, rows: sync.localEntries }).toEqual({ native: 'ok', shared: 'ok', rows: 1 });

    manager.paused = true;
    const pausedAt = Date.now();
    await vi.advanceTimersByTimeAsync(1000);
    const after = dav.log.filter((request) => request.at >= pausedAt && FILES.includes(request.name));
    for (const name of FILES) expect(after.some((request) => request.method === 'GET' && request.name === name)).toBe(true);
  });
});

// Issue #173: the folder's switch gates every use of it, from the start
describe('the WebDAV folder switch at startup', () => {
  const FOLDER = 'https://dav.test/folder/';
  const realFetch = globalThis.fetch;
  afterEach(async () => {
    await running?.shutdown(ADDON_UPGRADE);
    running = null;
    vi.useRealTimers();
    globalThis.fetch = realFetch;
  });

  /** Starts with the positions sync ticked and the folder set, counting what reaches it. */
  async function startWith(prefs: Record<string, unknown>) {
    vi.useFakeTimers();
    const requests: string[] = [];
    globalThis.fetch = (async (target: string, init: { method: string }) => {
      requests.push(`${init.method} ${target}`);
      return new Response(null, { status: 404 });
    }) as never;
    const { diagnostics } = await start([], {
      prefs: {
        'extensions.zotero.zotero-tts.webdav.url': FOLDER,
        'extensions.zotero.zotero-tts.webdav.syncPositions': true,
        'extensions.zotero.zotero-tts.webdav.syncSettings': true,
        ...prefs,
      },
    });
    await vi.advanceTimersByTimeAsync(5000);
    return { diagnostics, requests };
  }

  it('turns the folder on for a profile that already had an address, and the sync goes on', async () => {
    const { diagnostics, requests } = await startWith({});
    const sync = JSON.parse(diagnostics.positionSync());
    expect({ folder: sync.folder, outcome: sync.transport.lastOutcome }).toEqual({ folder: true, outcome: 'ok' });
    expect(JSON.parse(diagnostics.settingsSync()).folder).toBe(true);
    expect(requests.length).toBeGreaterThan(0);
  });

  it('leaves a disabled folder alone: nothing reaches it, whatever the sync switches say', async () => {
    // A profile past the upgrade whose folder was then disabled
    const { diagnostics, requests } = await startWith({ 'extensions.zotero.zotero-tts.webdav.enabledMigrated': true });
    expect(JSON.parse(diagnostics.positionSync()).folder).toBe(false);
    expect(JSON.parse(diagnostics.settingsSync()).folder).toBe(false);
    expect(requests).toEqual([]);
  });

  it.each([false, true])('keeps the newest backup after overlapping writes, manual first=%s (#449)', async manualFirst => {
    vi.useFakeTimers();
    const prefix = 'extensions.zotero.zotero-tts.';
    const volume = prefix + 'readAloud.volume';
    const stored: number[] = [];
    const attempts: number[] = [];
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    globalThis.fetch = async (target, init) => {
      if (init?.method === 'MKCOL') return new Response(null, { status: 405 });
      if (init?.method !== 'PUT' || !String(target).endsWith('zotero-tts-settings_Desktop.json')) return new Response(null, { status: 404 });
      const value = JSON.parse(String(init.body)).settings['readAloud.volume'];
      attempts.push(value);
      if (attempts.length === 1) {
        await held;
        if (manualFirst) return new Response(null, { status: 409 });
      }
      stored.push(value);
      return new Response(null, { status: 204 });
    };
    const { prefs } = await start([], { prefs: { [prefix + 'webdav.url']: FOLDER, [prefix + 'webdav.machineId']: 'Desktop',
      [prefix + 'webdav.autoUploadSettings']: true, [prefix + 'webdav.syncPositions']: false, [volume]: 55 } });
    let manual!: () => Promise<void>, schedule!: () => void;
    const upload = stub({ addEventListener: (_: string, fn: typeof manual) => { manual = fn; } });
    const machine = stub({ addEventListener: (_: string, fn: typeof schedule) => { schedule = fn; } });
    running.prefsPane.onPaneLoad(stub({ getElementById: (id: string) =>
      id === 'ztts-webdav-upload' ? upload : id === 'ztts-webdav-machine-id' ? machine : anything() }));
    const automatic = async () => { schedule(); await vi.advanceTimersByTimeAsync(10000); };
    let button: Promise<void>;
    if (manualFirst) button = manual();
    else await automatic();
    expect(attempts).toEqual([55]);
    prefs.set(volume, 70);
    if (manualFirst) await automatic();
    else button = manual();
    prefs.set(volume, 75);
    release();
    await button!;
    await running.shutdown(ADDON_UPGRADE);
    running = null;
    expect(stored).toEqual([55, 75]);
    expect(attempts).toEqual(manualFirst ? [55, 55, 75] : [55, 75]);
  });

  it('sends only the folder probe when verification of a legacy backup fails (#448)', async () => {
    vi.useFakeTimers();
    const prefix = 'extensions.zotero.zotero-tts.';
    const values = new Map<string, unknown>([[prefix + 'webdav.url', FOLDER], [prefix + 'webdav.enabled', true],
      [prefix + 'webdav.syncPositions', false]]);
    const observers = new Map<string, Set<() => void>>();
    const prefs = {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => {
        if (values.get(key) === value) return;
        values.set(key, value);
        observers.get(key)?.forEach(fn => fn());
      },
      prefHasUserValue: (key: string) => values.has(key),
      registerObserver(name: string, fn: () => void) {
        const key = 'extensions.zotero.' + name;
        if (!observers.has(key)) observers.set(key, new Set());
        observers.get(key)!.add(fn);
      },
    };
    const methods: string[] = [];
    globalThis.fetch = async (_, init) => { methods.push(init!.method!); return new Response(null, { status: 403 }); };
    await start([], { zotero: { Prefs: stub(prefs) } });
    await vi.advanceTimersByTimeAsync(100);
    const { applyBackup, parseBackup, BACKUP_FORMAT } = await import('../src/core/settings-backup');
    const { initWebDAVRows } = await import('../src/ui/webdav-rows');
    const { createWebDAVClient } = await import('../src/core/webdav');
    const rows = initWebDAVRows({ getElementById: () => null }, {
      prefs, machineId: { get: () => 'desktop', set: v => v },
      createClient: (cfg, isCurrent) => createWebDAVClient(cfg, { fetch, isCurrent }),
    });
    const parsed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1,
      settings: { 'webdav.url': 'https://restore.example/folder/', 'webdav.syncSettings': true } }));
    applyBackup(prefs, parsed);
    await rows.verifyEnabled(parsed.settings['webdav.enabled'] as boolean);
    expect(methods).toEqual(['PROPFIND']);
    expect(prefs.get(prefix + 'webdav.enabled')).toBe(false);
  });

  it('retires a pending Cloudflare listing on shutdown before a speech probe (#597)', async () => {
    vi.useFakeTimers();
    const prefix = 'extensions.zotero.zotero-tts.';
    const shared = { format: 'zotero-tts-shared-settings', version: 1, items: [
      { key: 'cloudflare.enabled', value: true, ts: 300, by: 'other' },
      { key: 'cloudflare.apiToken', value: 'fixture', ts: 300, by: 'other' },
      { key: 'cloudflare.accountId', value: 'fixture', ts: 300, by: 'other' },
    ] };
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const methods: string[] = [];
    globalThis.fetch = async (target, init) => {
      if (String(target).endsWith('shared-settings.json')) return Response.json(shared);
      if (!String(target).includes('api.cloudflare.com')) return new Response(null, { status: 404 });
      methods.push(init?.method ?? 'GET');
      return init?.method === 'POST' ? Response.json({ result: { audio: 'AQ==' } }) : pending;
    };
    await start([], { prefs: { [prefix + 'webdav.url']: FOLDER, [prefix + 'webdav.syncSettings']: true },
      zotero: { getMainWindow: () => stub({ AbortController }) } });
    await vi.advanceTimersByTimeAsync(100);
    expect(methods).toEqual(['GET']);
    const shutdown = running.shutdown(ADDON_UPGRADE);
    finish(Response.json({ result: [{ name: '@cf/myshell-ai/melotts' }] }));
    await shutdown;
    running = null;
    expect(methods).toEqual(['GET']);
  });

  it('rechecks an adopted account after Disable and a fresh startup (#447)', async () => {
    vi.useFakeTimers();
    const prefix = 'extensions.zotero.zotero-tts.';
    const folder = prefix + 'webdav.enabled';
    const enabled = prefix + 'openrouter.enabled';
    const shared = { format: 'zotero-tts-shared-settings', version: 1, items: [
      { key: 'openrouter.enabled', value: true, ts: 300, by: 'other' },
      { key: 'openrouter.apiKey', value: 'fixture', ts: 300, by: 'other' },
    ] };
    let finish!: (reply: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    let checks = 0;
    globalThis.fetch = async target => {
      if (String(target).endsWith('/key')) return ++checks === 1 ? pending : new Response(null, { status: 401 });
      if (String(target).endsWith('shared-settings.json')) return Response.json(shared);
      return new Response(null, { status: 404 });
    };
    const first = await start([], { prefs: { [prefix + 'webdav.url']: FOLDER, [prefix + 'webdav.syncSettings']: true } });
    await vi.advanceTimersByTimeAsync(100);
    expect(first.prefs.get(enabled)).toBe(true);
    expect(checks).toBe(1);
    first.prefs.set(folder, false);
    finish(new Response(null, { status: 401 }));
    await vi.advanceTimersByTimeAsync(100);
    await running.shutdown(ADDON_UPGRADE);
    expect(first.prefs.get(enabled)).toBe(true);
    const second = await start([], { prefs: { ...Object.fromEntries(first.prefs), [folder]: true } });
    await vi.advanceTimersByTimeAsync(100);
    expect(checks).toBe(2);
    expect(second.prefs.get(enabled)).toBe(false);
  });
});

// Issue #219: the shutdown's final WebDAV pushes each get a bound of 8 s
// (index.ts SYNC_SHUTDOWN_TIMEOUT_MS); a folder that stops answering must
// cost one bound, not one per file
describe('the shutdown with a WebDAV folder that stops answering (issue #219)', () => {
  const FOLDER = 'https://dav.test/folder/';
  const SYNC_SHUTDOWN_TIMEOUT_MS = 8000;
  const realFetch = globalThis.fetch;
  afterEach(async () => {
    vi.useRealTimers();
    globalThis.fetch = realFetch;
  });

  /** Starts against a folder that answers, then black-holes it and shuts down; how long the shutdown held, and which files it asked for. */
  async function shutdownAgainstHangingFolder(prefs: Record<string, unknown>) {
    vi.useFakeTimers();
    let reachable = true;
    const hung: string[] = [];
    globalThis.fetch = (async (target: string) => {
      if (reachable) return new Response(null, { status: 404 });
      hung.push(target.slice(FOLDER.length));
      return new Promise<Response>(() => {});
    }) as never;
    const { report } = await start([], { prefs: { 'extensions.zotero.zotero-tts.webdav.url': FOLDER, ...prefs } });
    expect(report.failed).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    reachable = false;
    const quitAt = Date.now();
    let heldFor = -1;
    const stopped = running.shutdown(ADDON_UPGRADE).then(() => void (heldFor = Date.now() - quitAt));
    running = null;
    for (let i = 0; i < 40 && heldFor < 0; i++) await vi.advanceTimersByTimeAsync(1000);
    await stopped;
    return { heldFor, hung };
  }

  it('starts no PUT or trailing GET when both startup GETs finish after the shutdown closes the store (#343)', async () => {
    vi.useFakeTimers();
    const requests: string[] = [];
    const closeDatabase = vi.fn();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    // Both files are valid but noncanonical: an active sync would PUT them back.
    const replies = new Map([
      [FOLDER + POSITIONS_FILENAMES[0], ' ' + serializePositions([])],
      [FOLDER + SHARED_POSITIONS_FILENAMES[0], ' ' + serializeSharedPositions([])],
    ]);
    globalThis.fetch = async (target, init) => {
      requests.push(`${init?.method} ${target}`);
      await held;
      return new Response(replies.get(String(target)));
    };
    const prefsPrefix = 'extensions.zotero.zotero-tts.webdav.';
    const migrated = JSON.stringify([JSON.stringify([FOLDER, ''])]);
    try {
      const { report, errors } = await start([], {
        prefs: {
          [prefsPrefix + 'url']: FOLDER,
          [prefsPrefix + 'syncPositions']: true,
          [prefsPrefix + 'positionFilenameMigrations.' + POSITIONS_FILENAMES[1]]: migrated,
          [prefsPrefix + 'positionFilenameMigrations.' + SHARED_POSITIONS_FILENAMES[1]]: migrated,
        },
        zotero: { DBConnection: class {
          valueQueryAsync() { return SCHEMA_VERSION; }
          queryAsync() { return []; }
          closeDatabase = closeDatabase;
        } },
      });
      expect(report.failed).toEqual([]);
      await vi.advanceTimersByTimeAsync(0);
      const expected = [...replies.keys()].map(url => 'GET ' + url).sort();
      expect([...requests].sort()).toEqual(expected);

      const shutdown = running.shutdown(ADDON_UPGRADE);
      await vi.advanceTimersByTimeAsync(SYNC_SHUTDOWN_TIMEOUT_MS - 1);
      expect(closeDatabase).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(closeDatabase.mock.calls).toEqual([[true]]);
      await shutdown;
      running = null;
      expect(errors.map(String)).toEqual(expect.arrayContaining([
        'Error: zotero-tts: position sync flush timed out at shutdown',
        'Error: zotero-tts: shared position sync flush timed out at shutdown',
      ]));

      release();
      await vi.advanceTimersByTimeAsync(1000);
      expect([...requests].sort()).toEqual(expected);
    } finally {
      release();
    }
  });

  it('lets go within one bound at the default switches, both positions files asked for at once', async () => {
    const { heldFor, hung } = await shutdownAgainstHangingFolder({ 'extensions.zotero.zotero-tts.webdav.syncPositions': true });
    expect(hung.sort()).toEqual(['openreader-positions.json', 'zotero-openreader-positions.json']);
    expect(heldFor).toBeLessThanOrEqual(SYNC_SHUTDOWN_TIMEOUT_MS + 1000);
  });

  it('lets go within one bound with the settings sync on too', async () => {
    const { heldFor, hung } = await shutdownAgainstHangingFolder({
      'extensions.zotero.zotero-tts.webdav.syncPositions': true,
      'extensions.zotero.zotero-tts.webdav.syncSettings': true,
    });
    expect(hung.sort()).toEqual(['openreader-positions.json', 'zotero-openreader-positions.json', 'zotero-tts-shared-settings.json']);
    expect(heldFor).toBeLessThanOrEqual(SYNC_SHUTDOWN_TIMEOUT_MS + 1000);
  });
});

// Issue #203: diagnostics.sharedSettings() shows a secret only as a length;
// a file a copy from before #113 wrote keeps that section's preset memory,
// whose remembered servers carry their keys and headers
describe('diagnostics.sharedSettings() on a file an older copy wrote (issue #203)', () => {
  const FOLDER = 'https://dav.test/folder/';
  const KEY = 'fake-openai-key-do-not-print';
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('shows the old preset memory as a length, like the keys in it', async () => {
    const file = {
      format: 'zotero-tts-shared-settings',
      version: 1,
      items: [
        { key: 'openai.apiKey', value: KEY, ts: 1000, by: 'old-mac' },
        { key: 'openai.presetValues', value: JSON.stringify({ openai: { apiKey: KEY, model: 'tts-1', headers: 'Authorization: Bearer x' } }), ts: 1000, by: 'old-mac' },
        { key: 'readAloud.volume', value: 120, ts: 1000, by: 'old-mac' },
      ],
    };
    globalThis.fetch = (async () => new Response(JSON.stringify(file), { status: 200 })) as never;
    const { diagnostics } = await start([], { prefs: { 'extensions.zotero.zotero-tts.webdav.url': FOLDER } });
    const shown = await diagnostics.sharedSettings();
    expect(shown).not.toContain(KEY);
    const items = JSON.parse(shown).items as { key: string; value: unknown }[];
    expect(items.find((i) => i.key === 'openai.presetValues')?.value).toMatch(/^<\d+ chars>$/);
    expect(items.find((i) => i.key === 'openai.apiKey')?.value).toBe(`<${KEY.length} chars>`);
    // The control: a value that is no secret is shown as it is
    expect(items.find((i) => i.key === 'readAloud.volume')?.value).toBe(120);
  });
});

describe('legacy position filenames (#263)', () => {
  it('merges into existing files once per folder and remembers completion across restart', async () => {
    let folder = 'https://dav.test/retirement/';
    const desktop = 'zotero-openreader-positions.json';
    const shared = 'openreader-positions.json';
    const oldDesktop = 'zotero-tts-positions.json';
    const oldShared = 'xujialiu-positions.json';
    const pdf = { lib: 1, key: 'PDF00001', pos: { pageIndex: 7, rects: [[1, 2, 1, 2]] }, ts: 3000 };
    const snapshot = { lib: 1, key: 'HTML0001', pos: { value: 'body > p' }, ts: 2000 };
    const epub = {
      id: `sha256:${'c'.repeat(64)}`, format: 'epub', publicationId: null, locator: 'epubcfi(/6/4!/4/2)',
      anchor: { exact: 'The phone’s sentence.', prefix: '', suffix: '' }, stamp: { at: 3000, device: 'phone' },
    };
    const desktopText = (items: unknown[]) => JSON.stringify({ format: 'zotero-tts-positions', version: 1, items });
    const sharedText = (items: unknown[]) => JSON.stringify({ format: 'xujialiu-positions', version: 1, items });
    const files = new Map([
      [desktop, desktopText([snapshot, { ...pdf, ts: 1000 }])], [oldDesktop, desktopText([pdf])],
      [shared, sharedText([{ ...epub, stamp: { at: 1000, device: 'desktop' } }])], [oldShared, sharedText([epub])],
    ]);
    const requests: string[] = [];
    const folderPref = 'extensions.zotero.zotero-tts.webdav.url';
    const previousFetch = globalThis.fetch;
    vi.useFakeTimers();
    globalThis.fetch = (async (target: string, init: { method: string; body?: string }) => {
      const name = target.slice(folder.length);
      requests.push(`${init.method} ${name}`);
      if (init.method === 'PUT') {
        files.set(name, init.body ?? '');
        return new Response(null, { status: 201 });
      }
      const body = files.get(name);
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
    }) as never;
    try {
      const { prefs } = await start([], { prefs: {
        [folderPref]: folder,
        'extensions.zotero.zotero-tts.webdav.syncPositions': true,
      } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(requests.sort()).toEqual([`GET ${desktop}`, `GET ${shared}`, `GET ${oldDesktop}`, `GET ${oldShared}`, `PUT ${desktop}`, `PUT ${shared}`].sort());
      expect(files.get(desktop)).toBe(desktopText([snapshot, pdf]));
      expect(files.get(shared)).toBe(sharedText([epub]));
      expect(files.get(oldDesktop)).toBe(desktopText([pdf]));
      expect(files.get(oldShared)).toBe(sharedText([epub]));

      await running.shutdown(ADDON_UPGRADE);
      running = null;
      requests.length = 0;
      files.set(oldDesktop, desktopText([{ ...pdf, ts: 9000 }]));
      files.set(oldShared, sharedText([{ ...epub, stamp: { at: 9000, device: 'phone' } }]));
      const restarted = await start([], { prefs: { ...Object.fromEntries(prefs), [folderPref]: folder.slice(0, -1) } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(requests.sort()).toEqual([`GET ${desktop}`, `GET ${shared}`].sort());
      expect(files.get(desktop)).toBe(desktopText([snapshot, pdf]));
      expect(files.get(shared)).toBe(sharedText([epub]));

      await running.shutdown(ADDON_UPGRADE);
      running = null;
      requests.length = 0;
      folder = 'https://dav.test/another-folder/';
      files.delete(desktop);
      files.delete(shared);
      await start([], { prefs: { ...Object.fromEntries(restarted.prefs), [folderPref]: folder } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(requests.sort()).toEqual([`GET ${desktop}`, `GET ${shared}`, `GET ${oldDesktop}`, `GET ${oldShared}`, `PUT ${desktop}`, `PUT ${shared}`].sort());
      expect(files.get(desktop)).toBe(desktopText([{ ...pdf, ts: 9000 }]));
      expect(files.get(shared)).toBe(sharedText([{ ...epub, stamp: { at: 9000, device: 'phone' } }]));
    } finally {
      await running?.shutdown(ADDON_UPGRADE);
      running = null;
      globalThis.fetch = previousFetch;
      vi.useRealTimers();
    }
  });
});

describe('the positions sync across a group library numbered per computer, and the pane’s line (issues #187, #207)', () => {
  const FOLDER = 'https://dav.test/positions/';
  const KEY = 'K0LABPDF';
  const realFetch = globalThis.fetch;
  /** Answers for the Positions File come a second late while set. */
  let slowSharedFile = false;
  afterEach(async () => {
    slowSharedFile = false;
    await running?.shutdown(ADDON_UPGRADE);
    running = null;
    vi.useRealTimers();
    globalThis.fetch = realFetch;
  });

  /** A WebDAV folder in memory holding `files`: GET answers what is there or 404, PUT stores. */
  function serve(files: Map<string, string>) {
    globalThis.fetch = (async (target: string, init: { method: string; body?: string }) => {
      const name = target.slice(FOLDER.length);
      if (slowSharedFile && name === 'openreader-positions.json') await new Promise((resolve) => setTimeout(resolve, 1000));
      if (init.method === 'PUT') {
        files.set(name, init.body ?? '');
        return new Response(null, { status: 201 });
      }
      const text = files.get(name);
      return text === undefined ? new Response(null, { status: 404 }) : new Response(text, { status: 200 });
    }) as never;
  }

  const syncOn = {
    'extensions.zotero.zotero-tts.webdav.url': FOLDER,
    'extensions.zotero.zotero-tts.webdav.syncPositions': true,
  };

  it.each(['idle', 'paused', 'missing', 'legacy', 'ambiguous', 'empty', 'fallback', 'selection', 'unchanged'])('shares a PDF through the actual Play wiring: %s (#670)', async mode => {
    vi.useFakeTimers();
    const files = new Map<string, string>();
    serve(files);
    const bytes = readFileSync('test/fixtures/fixture-a.pdf');
    const shared = 'openreader-positions.json', desktop = 'zotero-openreader-positions.json';
    const id = 'sha256:6c389f205d9c915929973615340896daf50856b1810c958f820fd891c3eecb67';
    const item = { id: 5, libraryID: 1, key: KEY, attachmentContentType: 'application/pdf',
      getFilePathAsync: async () => 'fixture-a.pdf' };
    const frame = new EventTarget();
    const source = (i: number) => ({ pageIndex: i ? 2 : 1, rects: [[10, i * 20, 20, i * 20 + 10]] });
    const segments = ['First.', 'Earlier. Go', 'home. Later.', 'Last.'].map((text, i) => ({
      text, position: { start: [i, 0, 0], end: [i, 0, text.length] }, sourcePosition: source(i),
    }));
    if (mode === 'ambiguous') segments[3].text = 'Go home.';
    const collection = {
      segments, _sources: new Map(segments.map(s => [s, { chain: { text: s.text }, rawStart: 0, rawEnd: s.text.length }])),
      getWordTextSpans: (s: unknown) => s,
    };
    const played: number[] = [];
    const paused = ['paused', 'missing', 'ambiguous', 'unchanged'].includes(mode);
    class Manager {
      active = false;
      paused = true;
      activeSegment: typeof segments[number] | null = null;
      segments: typeof segments | null = null;
      setSegments(list: typeof segments, i: number) { this.segments = list; this.move(i); }
      move(i: number) {
        this.active = true;
        this.paused = false;
        this.activeSegment = segments[i];
        played.push(i);
        internal._onReadAloudEngineStateChanged();
      }
    }
    const manager = new Manager();
    class Internal {
      _type = 'pdf';
      _state = { readAloudState: { savedPosition: null as unknown } };
      _readAloudManager = manager;
      _readAloudSegments = collection;
      _sdt = { mapper: { textNodeSpansToSourcePosition: (s: typeof segments[number]) => s.sourcePosition } };
      _requestReadAloudSegments() {}
      _onReadAloudEngineStateChanged() {
        if (manager.activeSegment) this._state.readAloudState.savedPosition = manager.activeSegment.sourcePosition;
      }
      getSelectionPosition() { return mode === 'selection' ? source(0) : null; }
      _findReadAloudStartIndex(_list: unknown, target: any) { return target?.pageIndex === 1 ? 0 : null; }
      startReadAloudAtPosition(target?: unknown) {
        const i = this._findReadAloudStartIndex(segments, target ?? this.getSelectionPosition());
        if (!manager.active) manager.setSegments(segments, i ?? 0);
        else if (i !== null) manager.move(i);
      }
      toggleReadAloudPopup() { manager.active = false; }
      toggleReadAloudPaused() {
        manager.paused = !manager.paused;
        this._onReadAloudEngineStateChanged();
      }
    }
    const internal = new Internal();
    const reader = readerInstance({ _item: item, _type: 'pdf', _iframeWindow: frame, _internalReader: internal });
    if (mode === 'legacy' || mode === 'fallback') files.set(desktop, serializePositions([{ lib: 1, key: KEY, ts: 50, pos: source(0) }]));
    const { diagnostics } = await start([reader], { prefs: syncOn, read: async () => bytes, zotero: {
      Items: stub({ get: () => item, getIDFromLibraryAndKey: () => item.id }),
      Libraries: stub({ exists: () => true, userLibraryID: 1, getAll: () => [{ libraryID: 1, libraryType: 'user' }] }),
    } });
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(diagnostics.positionSync()).shared.documents.documents).toBe(1);
    expect(files.has(shared)).toBe(false);
    if (paused) {
      manager.setSegments(segments, 0);
      internal.toggleReadAloudPaused();
      await vi.advanceTimersByTimeAsync(50);
      expect(JSON.parse(files.get(shared)!).items[0].locator).toBe('pdf:page:1');
    }
    const phone = JSON.stringify({ format: 'xujialiu-positions', version: 1, items: [{
      id, format: 'openreader-pdf-v1', publicationId: null, locator: mode === 'unchanged' ? 'pdf:page:1' : 'pdf:1:2:987',
      anchor: { exact: ['missing', 'empty', 'fallback'].includes(mode) ? 'Absent.' : mode === 'unchanged' ? 'First.' : 'Go home.',
        prefix: '', suffix: '' },
      stamp: { at: Date.now() + 10000, device: 'Phone' },
    }] });
    if (mode !== 'legacy') files.set(shared, phone);
    frame.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), {
      key: ' ', code: 'Space', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false,
    }));
    await vi.advanceTimersByTimeAsync(50);
    if (mode === 'empty') { expect(played).toEqual([]); return; }
    expect(played).toEqual(mode === 'paused' ? [0, 1] : mode === 'idle' ? [1] : [0]);
    expect(manager.paused).toBe(false);
    internal.toggleReadAloudPaused();
    await vi.advanceTimersByTimeAsync(50);
    if (!['legacy', 'selection'].includes(mode)) expect(files.get(shared)).toBe(phone);
    manager.move(3);
    internal.toggleReadAloudPaused();
    await vi.advanceTimersByTimeAsync(50);
    const written = JSON.parse(files.get(shared)!).items[0];
    expect(written).toMatchObject({ id, format: 'openreader-pdf-v1', locator: 'pdf:page:2',
      anchor: { exact: segments[3].text } });
    expect(written.stamp.at).toEqual(JSON.parse(files.get(desktop)!).items[0].ts);
  });

  it.each(['desktop', 'empty', 'shared'])('starts once on Shift+Space after a %s pull (#295, #485)', async mode => {
    vi.useFakeTimers();
    const files = new Map<string, string>();
    serve(files);
    const epub = mode === 'shared';
    const archive = new AdmZip();
    archive.addFile('chapter.xhtml', Buffer.from('<p>Target.</p>'));
    const bytes = archive.toBuffer();
    const item = { id: 5, libraryID: 1, key: KEY, attachmentContentType: epub ? 'application/epub+zip' : 'application/pdf',
      getFilePathAsync: async () => 'fixture.epub' };
    const frame = new EventTarget();
    const startAt = vi.fn();
    const reader = readerInstance({ _item: item, _type: epub ? 'epub' : 'pdf', _iframeWindow: frame,
      _internalReader: { _readAloudManager: { active: false }, startReadAloudAtPosition: startAt,
        _loadSDT: async () => ({ structure: { content: [
          { anchor: { selectorMap: '/6/2!/4/2' }, content: [{ text: 'Target.' }] },
        ] } }) } });
    await start([reader], { prefs: syncOn, read: async () => bytes, zotero: {
      Items: stub({ get: () => item, getIDFromLibraryAndKey: () => item.id }),
      Libraries: stub({ exists: () => true, userLibraryID: 1, getAll: () => [{ libraryID: 1, libraryType: 'user' }] }),
    } });
    await vi.advanceTimersByTimeAsync(5000);
    if (epub) files.set('openreader-positions.json', JSON.stringify({ format: 'xujialiu-positions', version: 1, items: [{
      id: documentIdOf(bytesAsArchive(bytes)), publicationId: null, format: 'epub', locator: 'epubcfi(/6/2!/4/2)',
      anchor: { exact: 'Target.', prefix: '', suffix: '' }, stamp: { at: Date.now(), device: 'Phone' },
    }] }));
    if (mode === 'desktop') files.set('zotero-openreader-positions.json', JSON.stringify({ format: 'zotero-tts-positions', version: 1,
      items: [{ lib: 1, key: KEY, pos: { pageIndex: 8, rects: [[4, 4, 4, 4]] }, ts: Date.now() }] }));
    frame.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), {
      key: ' ', code: 'Space', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false,
    }));
    await vi.advanceTimersByTimeAsync(50);
    const expected = epub ? [{ start: [0, 0, 0], end: [0, 0, 7] }] : mode === 'desktop' ? [expect.objectContaining({ pageIndex: 8 })] : [];
    expect(startAt.mock.calls).toEqual([expected]);
  });

  it.each([
    ['documentVoices', { voice: { id: 'VoiceB', lang: 'en' }, manual: true, ts: 200 }],
    ['documentReplacements', { rows: [{ text: 'Dr', readAs: 'Doctor', mode: 'exact', matchCase: true }], ts: 200 }],
  ] as const)('backs up a received %s record even when it is the only change (#294)', async (branch, record) => {
    vi.useFakeTimers();
    const key = branch + '.user/ABCD1234';
    const prefix = 'extensions.zotero.zotero-tts.';
    const files = new Map([['zotero-tts-shared-settings.json', JSON.stringify({ format: 'zotero-tts-shared-settings', version: 1,
      items: [{ key, value: JSON.stringify(record), ts: 200, by: 'Laptop' }] })]]);
    serve(files);
    const { prefs } = await start([], { prefs: { [prefix + 'webdav.url']: FOLDER, [prefix + 'webdav.machineId']: 'Desktop',
      [prefix + 'webdav.autoUploadSettings']: true, [prefix + 'webdav.syncSettings']: true } });
    Services.prefs.getChildList = (name: string) => [...prefs.keys()].filter(k => k.startsWith(name));
    await vi.advanceTimersByTimeAsync(15000);
    expect(JSON.parse(String(prefs.get(prefix + key)))).toEqual({ ...record, shared: record.ts, order: record.ts });
    const backup = files.get('zotero-tts-settings_Desktop.json');
    expect(backup).toBeDefined();
    expect(JSON.parse(JSON.parse(backup!).settings[key])).toEqual(record);
  });

  it('takes the other computer’s entry for a group PDF under this computer’s number, never looking in a feed (#187)', async () => {
    vi.useFakeTimers();
    // The other computer numbers the group 2; here 2 is a feed, the group is 3
    const theirs = { lib: 2, key: KEY, pos: { pageIndex: 4, rects: [[100, 200, 100, 200]] }, ts: Date.now() + 60_000 };
    serve(new Map([['zotero-tts-positions.json', JSON.stringify({ format: 'zotero-tts-positions', version: 1, items: [theirs] })]]));
    const libraries = [
      { libraryID: 1, libraryType: 'user' },
      { libraryID: 2, libraryType: 'feed' },
      { libraryID: 3, libraryType: 'group' },
      // A feed holding the key too: were feeds searched, the key would be in two libraries and not taken
      { libraryID: 4, libraryType: 'feed' },
    ];
    const { diagnostics } = await start([], {
      prefs: syncOn,
      zotero: {
        Items: stub({ get: () => null, getIDFromLibraryAndKey: (lib: number, key: string) => (key === KEY && (lib === 3 || lib === 4) ? 10 + lib : false) }),
        Libraries: stub({ exists: (lib: number) => libraries.some((l) => l.libraryID === lib), userLibraryID: 1, getAll: () => libraries }),
      },
    });
    await vi.advanceTimersByTimeAsync(5000);
    const sync = JSON.parse(diagnostics.positionSync());
    expect(sync.transport).toMatchObject({ lastOutcome: 'ok', remoteEntries: 1, adopted: 1, remapped: 1 });
    expect(sync.localEntries).toBe(1);
  });

  it('says the sync failed while the Positions File (the phone’s) is a version this build cannot read (#207)', async () => {
    vi.useFakeTimers();
    // The plugin's own file is absent and taken on PUT; the Positions File is a later version
    serve(new Map([['xujialiu-positions.json', JSON.stringify({ format: 'xujialiu-positions', version: 2, items: [] })]]));
    const { diagnostics } = await start([], { prefs: syncOn });
    await vi.advanceTimersByTimeAsync(5000);
    const sync = JSON.parse(diagnostics.positionSync());
    expect({ own: sync.transport.lastOutcome, shared: sync.shared.transport.lastOutcome }).toEqual({ own: 'ok', shared: 'error' });

    // The owner opens the pane: the line under "Sync reading positions between computers"
    const line = { textContent: '', hidden: true as boolean | string | undefined };
    running.prefsPane.onPaneLoad(stub({ getElementById: (id: string) => (id === 'ztts-sync-positions-status' ? line : anything()) }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(line.textContent).toMatch(/^Reading positions sync failed .*version 2; this build reads up to 1\. Update OpenReader on this computer\.$/);
  });

  it('redraws the open pane’s line when the Positions File’s sync fails after the plugin’s own has finished (#207)', async () => {
    vi.useFakeTimers();
    const files = new Map<string, string>();
    serve(files);
    // The Positions File's sync ends a second after the plugin's own
    slowSharedFile = true;
    await start([], { prefs: syncOn });
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(running.diagnostics.positionSync()).shared.transport.lastOutcome).toBe('ok');
    // The phone's app writes a version this build cannot read; then the owner opens the pane
    files.set('openreader-positions.json', JSON.stringify({ format: 'xujialiu-positions', version: 2, items: [] }));
    const line = { textContent: '', hidden: true as boolean | string | undefined };
    running.prefsPane.onPaneLoad(stub({ getElementById: (id: string) => (id === 'ztts-sync-positions-status' ? line : anything()) }));
    await vi.advanceTimersByTimeAsync(500);
    expect(line.textContent).toMatch(/^Reading positions synced /);
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.parse(running.diagnostics.positionSync()).shared.transport.lastOutcome).toBe('error');
    expect(line.textContent).toMatch(/^Reading positions sync failed .*version 2/);
  });
});

it('prefills a full selection across a supplementary character at unit 200 (#367)', async () => {
  const text = '甲'.repeat(199) + '𠮷乙';
  const reader = { itemID: 1, _internalReader: { _state: { primaryViewSelectionPopup: { annotation: { text } } } } };
  const { diagnostics } = await start([reader], {
    zotero: { Items: stub({ get: () => ({ libraryID: 1, key: 'ABCDEFGH' }) }), Libraries: stub({ userLibraryID: 1 }) },
  });
  const open = vi.spyOn(await import('../src/ui/replacements-dialog'), 'openReplacementsDialog').mockReturnValue(null);
  try {
    diagnostics.openReplacementsWindow(0);
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    expect(open.mock.calls[0][2].prefill).toBe(text);
  } finally { open.mockRestore(); }
});

/** Keep the native manager alive when the plugin bundle is replaced. */
function retainedReader(itemID = 1) {
  const { ReadAloudManager } = loadZoteroReadAloud();
  const getAudio = vi.fn(async (_segment: { text: string }, _voice: { id: string }):
    Promise<{ audio: ReturnType<typeof fakeAudio> | null; error?: string }> => ({ audio: fakeAudio(2) }));
  const getVoices = vi.fn(async () => ({
    voices: voicesResponse(['fixture-a', 'fixture-b'], 'premium'), premiumCreditsRemaining: 50,
  }));
  const native = { getAudio, getVoices, getCreditsRemaining: async () => ({ premiumCreditsRemaining: 50 }) };
  const state = { loggedIn: true, readAloudState: { popupOpen: false, savedPosition: { pageIndex: 0 } } };
  const requested = vi.fn();
  const manager = new ReadAloudManager({
    onStateChange() {
      if (state.readAloudState.popupOpen && manager.selectedVoiceID && !manager.active) manager.activate();
    },
    onRequestSegments: requested, onSetVoice() {},
  });
  const closed = vi.fn();
  const internal = {
    _state: state, _readAloudManager: manager,
    _syncPersistedVoicesToManager() {},
    _captureReadAloudStart() { return manager.consumeTargetPosition(); },
    startReadAloudAtPosition(position = { pageIndex: 1 }) {
      manager.setTargetPosition(position);
      state.readAloudState.popupOpen = true;
      void manager.loadVoices(state.loggedIn);
      this._syncPersistedVoicesToManager();
    },
    toggleReadAloudPaused() { manager.togglePaused(); },
    toggleReadAloudPopup(open: boolean) {
      state.readAloudState.popupOpen = open;
      if (!open) { closed(); manager.deactivate(); }
    },
  };
  const win = { ...readerWindow(new VirtualClock()), addEventListener() {}, removeEventListener() {} };
  const reader = readerInstance({ _item: { id: itemID }, _iframeWindow: win, _internalReader: internal });
  Object.getPrototypeOf(reader)._getReadAloudRemoteInterface = () => native;
  function deliver() {
    if (!manager.active) return;
    const position = internal._captureReadAloudStart();
    manager.setSegments([{ text: 'Earlier.' }, { text: 'Target.' }], position?.pageIndex ?? 0, null);
  }
  return { reader, internal, manager, state, requested, closed, native, deliver, getAudio, getVoices };
}

function readerSetup() {
  return {
    prefs: {
      'extensions.zotero.zotero-tts.zotero-premium.enabled': true,
      'extensions.zotero.zotero-tts.readAloud.defaultVoice': JSON.stringify({ id: 'fixture-a', lang: 'en' }),
    },
    zotero: {
      Items: stub({ get: (id: number) => ({ id, key: 'READER0' + id, libraryID: 1, isFileAttachment: () => true }) }),
      Libraries: stub({ userLibraryID: 1 }),
    },
  };
}

it.each([true, false])('uses the device delay only off macOS, including in diagnostics (isMac=%s, #691)', async isMac => {
  const tab = retainedReader();
  const setup = readerSetup();
  const { diagnostics } = await start([tab.reader], { ...setup, zotero: { ...setup.zotero, isMac } });
  tab.internal.startReadAloudAtPosition();
  await flush();
  tab.deliver();
  await flush();
  const context = TestAudioContext.made.at(-1)!;
  const query = vi.fn(() => 0.18);
  context.baseLatency = 0.01;
  Object.defineProperty(context, 'outputLatency', { get: query });
  const { audio } = JSON.parse(diagnostics.engine()).readers[0];
  expect(audio.latency).toBeCloseTo(isMac ? 0.01 : 0.19);
  expect(query).toHaveBeenCalledTimes(isMac ? 0 : 1);
  tab.internal.toggleReadAloudPopup(false);
});

it.each([
  ['same', 12], ['same', Number.MAX_SAFE_INTEGER], ['other', 12], ['other', Number.MAX_SAFE_INTEGER],
  ['displaced', 12], ['displaced', 2 ** 53], ['official', 12],
] as const)('plays only the intended speaker after Compatible migration (%s, time %i, #468)', async (target, ts) => {
  const original = 'https://original.invalid';
  const official = target === 'displaced' || target === 'official';
  const address = official ? officialAddress : target === 'same' ? original : 'https://replacement.invalid';
  const name = compatibleVoicePrefix(address) + 'Eve';
  const doc = PREF_PREFIX + 'documentVoices.user/READER01';
  const favorites = PREF_PREFIX + 'readAloud.favoriteVoices';
  const id = 'compatible::' + name;
  const voice = { id: target === 'official' ? 'openai-official::Eve' : id, lang: 'mul' };
  let prefs: Record<string, unknown> = {
    [PREF_PREFIX + 'compatible.enabled']: !official, [PREF_PREFIX + 'compatible.baseURL']: original,
    [PREF_PREFIX + 'compatible.model']: 'demo-tts', [PREF_PREFIX + 'compatible.voices']: name + ',Eve',
    [PREF_PREFIX + 'readAloud.favoritesOnly']: official, [favorites]: JSON.stringify([voice.id]),
    [doc]: JSON.stringify({ voice, manual: true, ts }),
  };
  if (official) Object.assign(prefs, {
    [PREF_PREFIX + 'openai-official.enabled']: true, [PREF_PREFIX + 'openai-official.model']: 'demo-tts',
    [PREF_PREFIX + 'openai-official.voices']: 'Eve',
  });
  const zotero = { ...readerSetup().zotero, getMainWindow: () => stub({ Blob, AbortController }) };
  const tab = retainedReader();
  const posts: unknown[] = [];
  const wire = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (url !== address + '/v1/audio/speech' || init?.method !== 'POST') throw Error('Unexpected request');
    posts.push(JSON.parse(String(init.body)));
    return new Response(new Float64Array([2]).buffer, { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  async function play() {
    tab.internal.startReadAloudAtPosition();
    await flush();
    tab.deliver();
    await flush();
  }
  try {
    if (target === 'other') {
      const first = await start([], { prefs, zotero });
      await running.shutdown(ADDON_UPGRADE);
      running = null;
      prefs = { ...Object.fromEntries(first.prefs), [PREF_PREFIX + 'compatible.baseURL']: address };
    }
    const host = await start([tab.reader], { prefs, zotero });
    expect(host.report.failed).toEqual([]);
    expect(host.prefs.get(PREF_PREFIX + 'compatible.baseURL')).toBe(address);
    const saved = parseDocumentVoice(host.prefs.get(doc), 'local')!;
    expect(saved).toMatchObject({ manual: true, ts: ts === 12 ? 12 : 1 });
    await flush();
    expect(posts).toEqual([]);
    await play();
    if (target === 'other' || target === 'displaced') {
      expect(posts).toEqual([]);
      expect(tab.manager.active).toBe(false);
      expect(JSON.parse(String(host.prefs.get(doc))).voice).toEqual(saved.voice);
      expect(JSON.parse(String(host.prefs.get(favorites)))).toEqual([saved.voice.id]);
      expect(saved.voice.id).not.toBe(id);
      if (target === 'displaced') return;
      tab.manager.setLanguage('mul');
      tab.manager.selectVoice(id);
      await flush();
      expect(posts).toEqual([]);
      expect(JSON.parse(String(host.prefs.get(doc))).voice).toEqual(voice);
      await play();
    }
    expect(posts).toMatchObject([{ model: 'demo-tts', voice: target === 'same' ? name : 'Eve', input: 'Target.' }]);
  } finally {
    tab.internal.toggleReadAloudPopup(false);
    wire.mockRestore();
  }
});

it('can still inherit a different Provider when the Compatible checkpoint is unavailable (#468)', async () => {
  const tab = retainedReader();
  const voice = { id: 'fixture-a', lang: 'en' };
  const host = await start([tab.reader], {
    prefs: {
      [COMPATIBLE_MIGRATION]: 'invalid',
      [PREF_PREFIX + 'zotero-premium.enabled']: true,
      [PREF_PREFIX + 'readAloud.memory']: JSON.stringify({ voice }),
    },
    zotero: readerSetup().zotero,
  });
  try {
    expect(host.report.failed).toEqual(['Compatible account']);
    tab.internal.startReadAloudAtPosition();
    await flush();
    tab.deliver();
    await flush();
    expect(tab.manager.selectedVoiceID).toBe(voice.id);
    expect(tab.getAudio).toHaveBeenCalled();
  } finally { tab.internal.toggleReadAloudPopup(false); }
});

it.each(['ordinary', 'mixed', 'refused', 'dropped', 'partial', 'inherit', 'paused'])(
  'keeps Compatible speech behind a verified migration on startup and restart: %s (#468)', async mode => {
    const address = 'https://original.invalid', name = compatibleVoicePrefix(address) + 'Eve';
    const speaker = mode === 'ordinary' ? 'Eve' : name;
    const prefs = new Map<string, unknown>([
      [PREF_PREFIX + 'compatible.baseURL', address], [PREF_PREFIX + 'compatible.enabled', true],
      [PREF_PREFIX + 'compatible.model', 'demo-tts'], [PREF_PREFIX + 'compatible.voices', name + ',Eve'],
    ]);
    const backend = { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => { prefs.set(key, value); } };
    const choice = (raw: string) => ({ id: 'compatible::' + raw, lang: 'mul' });
    writeDefaultVoice(backend, choice(mode === 'inherit' ? name : 'Eve'));
    const voices = documents(backend, () => 1700000000000);
    const large = mode === 'ordinary' || mode === 'mixed';
    const midBatch = mode === 'partial' || mode === 'inherit';
    if (large || midBatch) {
      for (let i = 1; i < (large ? 14000 : 240); i++) {
        const key = 'user/' + String(i).padStart(8, '0');
        if (mode === 'mixed' && i % 2) voices.choose(key, choice(name));
        else voices.open(key);
      }
    }
    if (mode !== 'inherit') voices.choose('user/READER01', choice(speaker));
    const set = prefs.set.bind(prefs);
    let block = false;
    prefs.set = (key, value) => {
      if (typeof value === 'string' && Buffer.byteLength(value) > 1024 * 1024) throw Error('Preference limit (#14)');
      if (block && key === (midBatch ? PREF_PREFIX + 'documentVoices.user/00000100' : COMPATIBLE_MIGRATION)) {
        if (mode === 'dropped') return prefs;
        throw Error('Checkpoint refused');
      }
      return set(key, value);
    };
    const posts: unknown[] = [];
    const wire = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url !== address + '/v1/audio/speech' || init?.method !== 'POST') throw Error('Unexpected request');
      posts.push(JSON.parse(String(init.body)));
      return new Response(new Float64Array([2]).buffer, { headers: { 'Content-Type': 'audio/mpeg' } });
    });
    const panes = vi.fn(async () => {});
    const zotero = { ...readerSetup().zotero, getMainWindow: () => stub({ Blob, AbortController }),
      PreferencePanes: stub({ register: panes }) };
    let tab = retainedReader();
    try {
      if (mode === 'paused') {
        prefs.set(COMPATIBLE_MIGRATION, 'done');
        await start([tab.reader], { prefs, zotero });
        tab.internal.startReadAloudAtPosition();
        await flush();
        tab.manager.pause();
        tab.deliver();
        expect(tab.manager._controller).toBeTruthy();
        await running.shutdown(ADDON_UPGRADE);
        running = null;
        prefs.delete(COMPATIBLE_MIGRATION);
      }
      for (const first of [true, false]) {
        block = first && !large;
        panes.mockClear();
        const host = await start([tab.reader], { prefs, zotero });
        await flush();
        expect(host.report.failed).toEqual(block ? ['Compatible account'] : []);
        expect(panes).toHaveBeenCalledTimes(block ? 0 : 1);
        expect(JSON.parse(host.diagnostics.settingsSync()).transport === 'not started').toBe(block);
        expect(posts).toEqual([]);
        if (first && mode === 'paused') tab.internal.toggleReadAloudPaused();
        else {
          tab.internal.startReadAloudAtPosition();
          await flush();
          tab.deliver();
        }
        await flush();
        if (block) expect(posts).toEqual([]);
        else {
          expect(prefs.get(COMPATIBLE_MIGRATION)).toBe('done');
          expect(posts).toMatchObject([{ model: 'demo-tts', voice: speaker, input: 'Target.' }]);
          if (midBatch) {
            const original = choice(compatibleVoicePrefix(address) + (mode === 'inherit' ? name : 'Eve'));
            expect(voices.get('user/00000001')?.voice).toEqual(original);
            expect(voices.get('user/00000239')?.voice).toEqual(original);
          }
        }
        tab.internal.toggleReadAloudPopup(false);
        await running.shutdown(ADDON_UPGRADE);
        running = null;
        posts.length = 0;
        tab = retainedReader();
      }
    } finally {
      tab.internal.toggleReadAloudPopup(false);
      wire.mockRestore();
    }
  },
);

it.each([true, false])('keeps the saved voice visible after a System favorite edit, Only favorites=%s (#468)', async only => {
  const address = 'https://fixture.invalid', prefix = compatibleVoicePrefix(address);
  const key = PREF_PREFIX + 'readAloud.favoriteVoices', doc = PREF_PREFIX + 'documentVoices.user/READER01';
  const local = 'system::Reader', other = 'system::Other';
  const globalKey = PREF_PREFIX + 'readAloud.defaultVoice';
  const savedDefault = JSON.stringify({ id: local, lang: 'en' });
  const prefs = new Map<string, unknown>([
    [PREF_PREFIX + 'compatible.enabled', true], [PREF_PREFIX + 'compatible.baseURL', address],
    [PREF_PREFIX + 'compatible.model', 'demo-tts'], [PREF_PREFIX + 'compatible.voices', 'Eve,Amy'],
    [PREF_PREFIX + 'system.enabled', true], [PREF_PREFIX + 'readAloud.favoritesOnly', only],
    [globalKey, savedDefault], [PREF_PREFIX + 'documentVoiceMigrated', true],
    [key, JSON.stringify(['compatible::Eve', 'compatible::Amy', other, ...(only ? [local] : [])])],
    [doc, JSON.stringify({ voice: { id: 'compatible::Eve', lang: 'mul' }, manual: true, ts: 12 })],
  ]);
  const set = prefs.set.bind(prefs);
  prefs.set = (k, v) => {
    if (k === doc) throw Error('interrupted');
    return set(k, v);
  };
  type Player = Parameters<typeof import('../src/ui/player').createPluginPlayer>[0];
  let player!: Player;
  vi.doMock('../src/ui/player', async load => {
    const real = await load<typeof import('../src/ui/player')>();
    return { ...real, createPluginPlayer(deps: Player) { player = deps; return real.createPluginPlayer(deps); } };
  });
  vi.doMock('../src/core/providers/system', async load => ({
    ...await load<typeof import('../src/core/providers/system')>(),
    createSystemProvider: () => ({
      id: 'system', capabilities: { wordTimestamps: false },
      listVoices: async () => ['Reader', 'Other'].map(id => ({ id, label: id, locale: 'en-US' })),
    }),
  }));
  const wire = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('Unexpected request'));
  const run = async (editing: boolean) => {
    const tab = retainedReader();
    try {
      const host = await start([tab.reader], { prefs,
        zotero: { ...readerSetup().zotero, getMainWindow: () => stub({ Blob, AbortController }) } });
      expect(host.report.failed).toEqual(editing ? ['Compatible account'] : []);
      tab.internal.startReadAloudAtPosition();
      await flush();
      if (editing) {
        prefs.set = set;
        await player.command(tab.reader, 'favorite', local);
      }
      const state = player.snapshot(tab.reader);
      const eve = 'compatible::' + prefix + 'Eve', amy = 'compatible::' + prefix + 'Amy';
      expect.soft(state.favorites).toEqual([eve, amy, other, ...(only ? [] : [local])]);
      expect(prefs.get(globalKey)).toBe(only ? '' : savedDefault);
      if (!editing) {
        expect.soft(state.voice).toBe(eve);
        expect.soft(state.voices).toContainEqual(expect.objectContaining({ value: eve, label: 'Eve' }));
      }
    } finally {
      tab.internal.toggleReadAloudPopup(false);
      await running?.shutdown(ADDON_UPGRADE);
      running = null;
    }
  };
  try {
    await run(true);
    await run(false);
    await run(false);
    expect(wire).not.toHaveBeenCalled();
  } finally {
    wire.mockRestore();
    vi.doUnmock('../src/ui/player');
    vi.doUnmock('../src/core/providers/system');
  }
});

it('plays a new System pick and the unchanged neighbor after an interrupted transfer (#468)', async () => {
  const address = 'https://fixture.invalid';
  const prefs = new Map<string, unknown>([
    [PREF_PREFIX + 'compatible.baseURL', address], [PREF_PREFIX + 'compatible.enabled', true],
    [PREF_PREFIX + 'compatible.model', 'demo-tts'], [PREF_PREFIX + 'compatible.voices', 'Eve'],
    [PREF_PREFIX + 'system.enabled', true],
  ]);
  const key = (n: number) => PREF_PREFIX + 'documentVoices.user/READER' + String(n).padStart(2, '0');
  for (let n = 1; n <= 65; n++) prefs.set(key(n), JSON.stringify({
    voice: { id: 'compatible::Eve', lang: 'mul' }, manual: true, ts: 12,
  }));
  const write = prefs.set.bind(prefs);
  prefs.set = (k, v) => {
    if (k === key(65)) throw Error('interrupted');
    return write(k, v);
  };
  const calls: string[] = [];
  const audio = () => new Blob([new Float64Array([2])], { type: 'audio/mpeg' });
  vi.doMock('../src/core/providers/system', async importOriginal => ({
    ...await importOriginal<typeof import('../src/core/providers/system')>(),
    createSystemProvider: () => ({
      id: 'system', capabilities: { wordTimestamps: false },
      listVoices: async () => [{ id: 'Reader', label: 'Reader', locale: 'en-US' }],
      synthesize: async (text: string, { voice }: { voice: string }) => {
        calls.push('system::' + voice + ' ' + text);
        return { audio: audio() };
      },
    }),
  }));
  const wire = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (url !== address + '/v1/audio/speech' || init?.method !== 'POST') throw Error('Unexpected request');
    const body = JSON.parse(String(init.body));
    calls.push('compatible::' + body.voice + ' ' + body.input);
    return new Response(audio());
  });
  const zotero = { ...readerSetup().zotero, getMainWindow: () => stub({ Blob, AbortController }) };
  try {
    const first = retainedReader();
    const cut = await start([first.reader], { prefs, zotero });
    expect(cut.report.failed).toEqual(['Compatible account']);
    first.internal.startReadAloudAtPosition();
    await flush();
    first.manager.setLanguage('en');
    first.manager.selectVoice('system::Reader');
    await flush();
    expect(parseDocumentVoice(prefs.get(key(1)))?.voice.id).toBe('system::Reader');
    expect(calls).toEqual([]);
    first.internal.toggleReadAloudPopup(false);
    await running.shutdown(ADDON_UPGRADE);
    running = null;
    prefs.set = write;
    for (let cycle = 0; cycle < 2; cycle++) {
      const tabs = [retainedReader(1), retainedReader(2)];
      const host = await start(tabs.map(t => t.reader), { prefs, zotero });
      expect(host.report.failed).toEqual([]);
      for (const tab of tabs) {
        tab.internal.startReadAloudAtPosition();
        await flush();
        tab.deliver();
        await flush();
        tab.internal.toggleReadAloudPopup(false);
      }
      expect(calls.splice(0)).toEqual(['system::Reader Target.', 'compatible::Eve Target.']);
      await running.shutdown(ADDON_UPGRADE);
      running = null;
    }
  } finally {
    wire.mockRestore();
    vi.doUnmock('../src/core/providers/system');
  }
});

it.each(['withdrawn', 'withdrawn with cache', 'failed after send', 'sent', 'keep edit', 'stop'])(
  'prefetches Azure speech after a Replacement toggle (%s, #421)', async mode => {
    const { clock, made } = TestAudioContext;
    const tab = retainedReader();
    const prefix = 'extensions.zotero.zotero-tts.';
    const enabled = prefix + 'readAloud.globalReplacementsEnabled';
    const values = new Map<string, unknown>(Object.entries({
      [prefix + 'azure.enabled']: true, [prefix + 'azure.apiKey']: 'fixture', [prefix + 'azure.region']: 'fixture',
      [prefix + 'cacheAudio']: mode === 'withdrawn with cache',
      [prefix + 'readAloud.defaultVoice']: JSON.stringify({ id: 'azure::en-US-AvaNeural', lang: 'en-US' }),
      [prefix + 'readAloud.replacements']: JSON.stringify([{ text: 'Fourth', readAs: 'Updated', mode: 'exact', matchCase: true }]),
      [enabled]: false,
    }));
    const observers = new Set<() => void>();
    const prefs = stub({
      get: (key: string) => values.get(key),
      prefHasUserValue: (key: string) => values.has(key),
      set(key: string, value: unknown) {
        if (values.get(key) === value) return;
        values.set(key, value);
        if (key === enabled) observers.forEach(fn => fn());
      },
      registerObserver(key: string, fn: () => void) {
        if ('extensions.zotero.' + key === enabled) observers.add(fn);
        return fn;
      },
      unregisterObserver: (fn: () => void) => observers.delete(fn),
    });
    const sent = mode === 'failed after send' || mode === 'sent';
    const frames: [string, number, number][] = [];
    const durations: Record<string, number> = { 'Opening.': 4, 'Middle.': 4.125, 'Third.': 4.25, 'Fourth.': 4.75, 'Updated.': 5 };
    let startAt = 0, connections = 0;
    class Socket {
      id = ++connections;
      closed = false;
      onopen?: () => void;
      onerror?: () => void;
      onmessage?: (event: { data: string | ArrayBuffer }) => void;
      constructor() { setTimeout(() => this.onopen?.(), this.id === 4 && !sent ? 2500 : 0); }
      close() { this.closed = true; }
      send(frame: string) {
        if (!frame.startsWith('Path: ssml\r\n')) return;
        const text = frame.match(/<voice name="[^"]+">([^<]+)<\/voice>/)?.[1];
        if (!text || !durations[text]) throw new Error('Unexpected speech');
        frames.push([text, Date.now() - startAt, this.id]);
        setTimeout(() => {
          if (this.closed) return;
          if (this.id === 4 && mode === 'failed after send') return this.onerror?.();
          const header = new TextEncoder().encode('Path: audio\r\n');
          const bytes = new Uint8Array(new Float64Array([durations[text]]).buffer);
          this.onmessage?.({ data: Uint8Array.of(0, header.length, ...header, ...bytes).buffer });
          this.onmessage?.({ data: 'Path: turn.end\r\n\r\n{}' });
        }, this.id === 4 && sent ? 2500 : this.id > 3 ? 1200 : 0);
      }
    }
    const wire = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (!String(url).endsWith('/voices/list')) throw new Error('Unexpected request');
      return Response.json([{ ShortName: 'en-US-AvaNeural', DisplayName: 'Test', Locale: 'en-US' }]);
    });
    try {
      const host = await start([tab.reader], { zotero: {
        ...readerSetup().zotero, Prefs: prefs, Utilities: stub({ randomString: () => 'test' }),
        getMainWindow: () => stub({ Blob, AbortController, WebSocket: Socket }),
      } });
      await flush();
      expect(host.report.failed).toEqual([]);
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      TestAudioContext.made = [];
      TestAudioContext.clock = Object.assign(new VirtualClock(), { now: Date.now, setTimeout, clearTimeout });
      tab.internal.startReadAloudAtPosition({ pageIndex: 0 });
      await flush();
      tab.internal._captureReadAloudStart();
      startAt = Date.now();
      tab.manager.setSegments(['Opening.', 'Middle.', 'Third.', 'Fourth.'].map(text => ({ text })), 0, null);
      const until = async (ms: number) => {
        await flush();
        await vi.advanceTimersByTimeAsync(startAt + ms - Date.now());
        await flush();
      };
      await until(1500);
      tab.manager.pause();
      expect(connections).toBe(4);
      await until(2000);
      prefs.set(enabled, true);
      await until(2600); // The old socket has opened while the correction is in effect.
      if (mode !== 'keep edit') prefs.set(enabled, false);
      await until(3000);
      if (mode === 'stop') tab.internal.toggleReadAloudPopup(false);
      else tab.manager.play();
      await until(14800);
      const failed = mode === 'failed after send';
      if (mode !== 'stop') expect.soft(tab.manager.buffering).toBe(failed);
      await until(24000);
      const sources = TestAudioContext.made.flatMap(context => context.sources);
      const fourth = mode === 'keep edit' ? 'Updated.' : 'Fourth.';
      if (!sent) expect(frames.some(([, , id]) => id === 4)).toBe(false);
      if (mode === 'stop') {
        expect(frames).toHaveLength(3);
        expect(sources).toHaveLength(1);
        return;
      }
      expect.soft(frames.slice(3).map(([text, at]) => [text, at])).toEqual(
        failed ? [['Fourth.', 2], ['Fourth.', 14475]] : [[fourth, sent ? 2 : 3000]],
      );
      expect(sources.at(-1)).toMatchObject({ buffer: { duration: durations[fourth] }, at: failed ? 15.675 : 14.474, offset: 0 });
      expect(tab.manager.error).toBeNull();
    } finally {
      tab.internal.toggleReadAloudPopup(false);
      Object.assign(TestAudioContext, { clock, made });
      vi.useRealTimers();
      wire.mockRestore();
    }
  },
);

it.each(['ready', 'delayed'])('shares a retained Compatible sentence after an upgrade with discovery %s (#527)', async phase => {
  const a = retainedReader(1), b = retainedReader(2);
  const prefix = 'extensions.zotero.zotero-tts.', address = 'https://fixture.invalid';
  const saved = { id: 'compatible::' + compatibleVoicePrefix(address) + 'Eve', lang: 'mul' };
  const host = {
    prefs: {
      [prefix + 'compatible.enabled']: true, [prefix + 'compatible.baseURL']: address,
      [prefix + 'compatible.model']: 'demo-tts', [prefix + 'cacheAudio']: true,
      [prefix + 'compatibleMigration']: 'done',
      [prefix + 'readAloud.defaultVoice']: JSON.stringify(saved),
    },
    zotero: { ...readerSetup().zotero, getMainWindow: () => stub({ Blob, AbortController }) },
  };
  const listing = deferredStep();
  const posts: string[] = [];
  let delayed = false, lists = 0;
  const wire = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (url === address + '/v1/audio/voices') {
      lists++;
      if (delayed) await listing.promise;
      return Response.json({ voices: ['Eve'] });
    }
    if (url === address + '/v1/audio/speech' && init?.method === 'POST') {
      posts.push(String(init.body));
      return new Response(new Float64Array([2]).buffer, { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    throw Error('Unexpected request');
  });
  try {
    const first = await start([a.reader, b.reader], host);
    a.internal.startReadAloudAtPosition();
    await flush();
    a.manager.pause();
    a.deliver();
    expect(a.manager._controller).toBeTruthy();
    await running.shutdown(ADDON_UPGRADE);
    running = null;
    delayed = phase === 'delayed';
    const next = await start([a.reader, b.reader], { ...host, prefs: Object.fromEntries(first.prefs) });
    await flush();
    expect(lists).toBeGreaterThan(1);
    expect(a.manager.paused).toBe(true);
    expect(posts).toEqual([]);
    a.internal.toggleReadAloudPaused();
    await flush();
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0])).toMatchObject({ model: 'demo-tts', voice: 'Eve', input: 'Target.' });
    delayed = false;
    listing.resolve();
    await flush();
    b.internal.startReadAloudAtPosition();
    await flush();
    b.deliver();
    await flush();
    expect(a.manager.paused).toBe(true);
    expect(b.manager.active && !b.manager.paused).toBe(true);
    expect(b.manager.error).toBeNull();
    expect(next.errors).toEqual([]);
    expect(posts).toHaveLength(1);
  } finally {
    listing.resolve();
    a.internal.toggleReadAloudPopup(false);
    b.internal.toggleReadAloudPopup(false);
    wire.mockRestore();
  }
});

it.each([
  'staggered', 'together', 'cached', 'second 503', 'second offline', 'close first', 'background first',
  'concrete', 'concrete second 429',
])('validates a retained Compatible choice once before speech after upgrade: %s (#527)', async mode => {
  const concrete = mode.startsWith('concrete');
  const tabs = concrete ? [retainedReader()] : [retainedReader(1), retainedReader(2)];
  const readers = tabs.map(t => t.reader);
  const prefix = 'extensions.zotero.zotero-tts.', address = 'https://fixture.invalid';
  const speaker = concrete ? '@model/solo' : 'Eve';
  const id = 'compatible::' + compatibleVoicePrefix(address) + (concrete ? speaker : '@model/demo-tts/Eve');
  const host = {
    prefs: {
      [prefix + 'compatible.enabled']: true, [prefix + 'compatible.baseURL']: address,
      [prefix + 'compatible.model']: concrete ? 'demo-tts' : '', [prefix + 'compatible.voices']: concrete ? '' : speaker,
      [prefix + 'cacheAudio']: concrete || mode === 'cached' || mode.startsWith('second'),
      [prefix + 'compatibleMigration']: 'done',
      [prefix + 'readAloud.defaultVoice']: JSON.stringify({ id, lang: 'mul' }),
    },
    zotero: { ...readerSetup().zotero, getMainWindow: () => stub({ Blob, AbortController }) },
  };
  const background = deferredStep(), first = deferredStep(), second = deferredStep();
  const posts: unknown[] = [];
  let phase = 'setup', lookups = 0;
  const wire = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (url === address + (concrete ? '/v1/audio/voices' : '/v1/models')) {
      if (phase === 'background') await background.promise;
      else if (phase === 'play') {
        if (++lookups === 1) await first.promise;
        else {
          await second.promise;
          if (mode === 'second offline') throw Error('Offline');
          if (mode === 'second 503') return new Response(null, { status: 503 });
          if (mode === 'concrete second 429') return new Response(null, { status: 429 });
        }
      }
      return Response.json(concrete ? { voices: [speaker] } : { data: [{ id: 'demo-tts' }] });
    }
    if (url === address + '/v1/audio/speech' && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return new Response(new Float64Array([2]).buffer, { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    throw Error('Unexpected request');
  });
  try {
    const previous = await start(readers, host);
    for (const tab of tabs) {
      tab.internal.startReadAloudAtPosition({ pageIndex: 0 });
      await flush();
      tab.manager.pause();
      tab.internal._captureReadAloudStart();
      // Longer than the short-text silence threshold so a failed list is visible.
      tab.manager.setSegments([{ text: 'Identical target sentence.' }], 0, null);
      await flush();
      expect(tab.manager._controller).toBeTruthy();
    }
    await running.shutdown(ADDON_UPGRADE);
    running = null;
    phase = 'background';
    const next = await start(readers, { ...host, prefs: Object.fromEntries(previous.prefs) });
    await flush();
    phase = 'play';
    for (const tab of tabs) {
      expect(tab.manager.paused).toBe(true);
      tab.internal.toggleReadAloudPaused();
      await flush();
      if (mode === 'background first' && tab === tabs[0]) {
        expect(lookups).toBe(1);
        background.resolve();
        await flush();
      }
    }
    const last = tabs.at(-1)!;
    if (!concrete) expect(tabs[0].manager.paused).toBe(true);
    expect(last.manager.paused).toBe(false);
    expect(posts).toHaveLength(mode === 'background first' ? 1 : 0);
    if (mode === 'close first') tabs[0].internal.toggleReadAloudPopup(false);
    first.resolve();
    if (mode !== 'together') await flush();
    second.resolve();
    await flush();
    expect.soft(last.manager.error).toBeNull();
    expect.soft(last.manager.active && !last.manager.paused).toBe(true);
    expect.soft(posts).toMatchObject([{ model: 'demo-tts', voice: speaker, input: 'Identical target sentence.' }]);
    expect.soft(lookups).toBe(1);
    background.resolve();
    await flush();
    expect(posts).toHaveLength(1);
    if (mode === 'close first') {
      for (const error of next.errors) expect(error).toMatchObject({ kind: 'network', message: expect.stringMatching(/cancel/) });
    } else expect(next.errors).toEqual([]);
  } finally {
    first.resolve();
    second.resolve();
    background.resolve();
    for (const tab of tabs) tab.internal.toggleReadAloudPopup(false);
    wire.mockRestore();
  }
});

it.each([
  ['published', 'stall', 'different'],
  ['published', 'stall', 'same'],
  ['published', 'delayed', 'different'],
  ['published', '503', 'different'],
  ['removed', 'stall', 'different'],
  ['published', 'stall', 'retry'],
  ['closed', 'stall', 'different'],
  ['closed', '503', 'different'],
  ['closed', 'stall', 'same'],
  ['paused', 'stall', 'different'],
  ['paused', '503', 'different'],
])('resumes a retained Compatible reader after %s with a %s listing and %s speech (#527)',
  async (state, response, speech) => {
    const closed = state === 'closed', removed = state === 'removed';
    const published = state === 'published' || removed;
    const a = retainedReader(1), b = retainedReader(2);
    const address = 'https://fixture.invalid', prefix = 'extensions.zotero.zotero-tts.';
    const id = 'compatible::' + compatibleVoicePrefix(address) + '@model/demo-tts/Eve';
    const host = {
      prefs: {
        [prefix + 'compatible.enabled']: true, [prefix + 'compatible.baseURL']: address,
        [prefix + 'compatible.model']: '', [prefix + 'compatible.voices']: 'Eve',
        [prefix + 'compatibleMigration']: 'done',
        [prefix + 'cacheAudio']: speech !== 'same',
        [prefix + 'readAloud.defaultVoice']: JSON.stringify({ id, lang: 'mul' }),
      },
      zotero: { ...readerSetup().zotero, getMainWindow: () => stub({ Blob, AbortController }) },
    };
    const first = 'The first reader is waiting.';
    const second = speech === 'same' ? first : 'An independent second sentence.';
    const background = deferredStep(), foreground = deferredStep();
    const posts: string[] = [];
    let phase = 'setup', lookups = 0;
    const wire = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url === address + '/v1/models') {
        if (phase === 'background') {
          await background.promise;
          if (removed) return Response.json({ data: [{ id: 'other-tts' }] });
        } else if (phase === 'play' && ++lookups === 1) {
          await foreground.promise;
          if (response === '503') return new Response(null, { status: 503 });
        }
        return Response.json({ data: [{ id: 'demo-tts' }] });
      }
      if (url === address + '/v1/audio/speech' && init?.method === 'POST') {
        const { model, voice, input } = JSON.parse(String(init.body));
        if (model !== 'demo-tts' || voice !== 'Eve') throw Error('Unexpected choice');
        posts.push(input);
        if (speech === 'retry' && posts.length === 1) return new Response(null, { status: 503 });
        return new Response(new Float64Array([60]).buffer, { headers: { 'Content-Type': 'audio/mpeg' } });
      }
      throw Error('Unexpected request');
    });
    try {
      const old = await start([a.reader, b.reader], host);
      for (const tab of [a, b]) {
        tab.internal.startReadAloudAtPosition({ pageIndex: 0 });
        await flush();
        tab.manager.pause();
        tab.internal._captureReadAloudStart();
        tab.manager.setSegments([{ text: tab === a ? first : second }], 0, null);
        await flush();
        expect(tab.manager._controller).toBeTruthy();
      }
      await running.shutdown(ADDON_UPGRADE);
      running = null;
      phase = 'background';
      await start([a.reader, b.reader], { ...host, prefs: Object.fromEntries(old.prefs) });
      await flush();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      phase = 'play';
      a.internal.toggleReadAloudPaused();
      await flush();
      await vi.advanceTimersByTimeAsync(100);
      if (published) background.resolve();
      if (closed) a.internal.toggleReadAloudPopup(false);
      await flush();
      expect(a.manager.active).toBe(!closed);
      await vi.advanceTimersByTimeAsync(100);
      expect(lookups).toBe(1);
      expect(posts).toEqual([]);
      b.internal.toggleReadAloudPaused();
      await flush();
      if (!closed) expect(a.manager.paused).toBe(true);
      expect.soft(lookups).toBe(published ? 1 : 2);
      expect.soft(posts).toEqual(removed ? [] : [second]);
      if (speech === 'retry') {
        expect.soft(b.manager.error).toBe('unknown');
        b.manager.retry();
        await flush();
      }
      if (response !== 'stall') foreground.resolve();
      await vi.advanceTimersByTimeAsync(30_001);
      await flush();
      const expected = removed ? [] : speech === 'retry' ? [second, second] : [second];
      if (response === 'delayed' && !closed) expected.push(first);
      expect(posts).toEqual(expected);
      expect(b.manager.active).toBe(true);
      expect(b.manager.error).toBe(removed ? 'unknown' : null);
      expect(b.manager.paused).toBe(removed);
      foreground.resolve();
      background.resolve();
      await flush();
      expect(lookups).toBe(published ? 1 : 2);
      expect(posts).toEqual(expected);
    } finally {
      vi.useRealTimers();
      foreground.resolve();
      background.resolve();
      a.internal.toggleReadAloudPopup(false);
      b.internal.toggleReadAloudPopup(false);
      wire.mockRestore();
    }
  },
);

function accountEvents(...tabs: ReturnType<typeof retainedReader>[]) {
  let notify!: () => void;
  const Notifier = {
    registerObserver(observer: { notify(): void }, types: string[]) {
      if (types.includes('api-key')) notify = observer.notify;
      return types[0];
    },
    unregisterObserver() {},
  };
  return {
    Notifier,
    change(signedIn: boolean) {
      for (const tab of tabs) tab.state.loggedIn = signedIn;
      notify();
    },
  };
}

describe('Zotero account changes during Voice discovery (#523)', () => {
  const prefix = 'extensions.zotero.zotero-tts.';
  const favoriteKey = prefix + 'readAloud.favoriteVoices';
  const documentKey = prefix + 'documentVoices.user/READER01';

  it.each(['unlink', 'replace', 'close', 'timeout'])('discards the old listing and requires a fresh Play after %s', async mode => {
    const tab = retainedReader();
    const setup = readerSetup();
    const account = accountEvents(tab);
    const held = deferredStep();
    tab.getVoices.mockImplementationOnce(async () => {
      await held.promise;
      return { voices: voicesResponse(['fixture-a', 'retired'], 'premium'), premiumCreditsRemaining: 50 };
    });
    const local = vi.fn(async () => Response.json({ voices: ['af_heart'] }));
    vi.stubGlobal('fetch', local);
    if (mode === 'timeout') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { diagnostics, prefs } = await start([tab.reader], {
        prefs: { ...setup.prefs, [prefix + 'local.enabled']: true, [favoriteKey]: '["fixture-a"]' },
        zotero: { ...setup.zotero, Notifier: account.Notifier },
      });
      const ids = () => tab.manager.allVoices.map((voice: { id: string }) => voice.id);
      const saved = prefs.get(documentKey);
      expect(saved).toBeDefined();
      tab.internal.startReadAloudAtPosition();
      await flush();
      expect(JSON.parse(diagnostics.liveVoiceList())[0].sources).toMatchObject({ local: 'ready', zotero: 'loading' });
      expect(tab.getVoices).toHaveBeenCalledOnce();
      if (mode === 'close') tab.internal.toggleReadAloudPopup(false);
      if (mode === 'timeout') {
        await vi.advanceTimersByTimeAsync(20_001);
        expect(JSON.parse(diagnostics.liveVoiceList())[0].sources.zotero).toBe('failed');
      }
      account.change(false);
      if (mode === 'replace') account.change(true);
      await flush();
      held.resolve();
      await flush();
      tab.deliver();
      await flush();
      expect(tab.getAudio).not.toHaveBeenCalled();
      expect(tab.requested).not.toHaveBeenCalled();
      expect(ids()).not.toContain('retired');
      if (mode !== 'close') {
        expect(ids()).toContain('local::af_heart');
        expect(ids().includes('fixture-a')).toBe(mode === 'replace');
      }
      expect(prefs.get(documentKey)).toBe(saved);
      expect(prefs.get(favoriteKey)).toBe('["fixture-a"]');
      if (mode !== 'replace') account.change(true);
      await flush();
      expect(tab.requested).not.toHaveBeenCalled();
      tab.internal.startReadAloudAtPosition();
      await flush();
      tab.deliver();
      await flush();
      expect(tab.requested).toHaveBeenCalledOnce();
      expect(tab.getAudio).toHaveBeenCalledOnce();
      expect(tab.getAudio.mock.calls[0][1].id).toBe('fixture-a');
      tab.manager.deactivate();
    } finally {
      held.resolve();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('keeps a pending local Play through sign-out', async () => {
    const tab = retainedReader();
    const setup = readerSetup();
    const account = accountEvents(tab);
    const held = deferredStep();
    vi.stubGlobal('fetch', async () => { await held.promise; return Response.json({ voices: ['af_heart'] }); });
    try {
      await start([tab.reader], {
        prefs: { ...setup.prefs, [prefix + 'local.enabled']: true,
          [prefix + 'readAloud.defaultVoice']: JSON.stringify({ id: 'local::af_heart', lang: 'en' }) },
        zotero: { ...setup.zotero, Notifier: account.Notifier },
      });
      tab.internal.startReadAloudAtPosition();
      await flush();
      expect(tab.requested).not.toHaveBeenCalled();
      account.change(false);
      held.resolve();
      await flush();
      expect(tab.requested).toHaveBeenCalledOnce();
      expect(tab.manager.selectedVoiceID).toBe('local::af_heart');
      expect(tab.getAudio).not.toHaveBeenCalled();
    } finally { held.resolve(); vi.unstubAllGlobals(); }
  });
});

describe('account changes while a Premium sentence is pending (#524)', () => {
  it.each(['unlink', 'replace', 'current', 'pending Credits', 'disable'])('limits the refusal to the requesting account: %s', async mode => {
    const a = retainedReader(), b = retainedReader(2);
    const account = accountEvents(a, b);
    const setup = readerSetup();
    const audio = deferredStep(), credits = deferredStep();
    const readCredits = vi.fn(async () => { await credits.promise; return { premiumCreditsRemaining: 0 }; });
    const { diagnostics, prefs } = await start([a.reader, b.reader], {
      prefs: setup.prefs,
      zotero: { ...setup.zotero, Notifier: account.Notifier, Sync: {
        Data: { Local: { getAPIKey: async () => undefined } },
        Runner: { getAPIClient: () => ({ getReadAloudCreditsRemaining: readCredits }) },
      } },
    });
    Services.appShell.hiddenDOMWindow = mode === 'unlink' ? null : { Promise };
    const tier = 'extensions.zotero.zotero-tts.zotero-premium.enabled';
    const set = vi.spyOn(Zotero.Prefs, 'set');
    const reminders: string[] = [];
    const doc = {
      getElementById: () => null, createElementNS: () => anything(),
      body: { appendChild(node: { id: string }) { if (node.id === 'ztts-zotero-reminder') reminders.push(node.id); } },
    };
    a.reader._window = { document: doc };
    a.getAudio.mockImplementationOnce(async () => {
      await audio.promise;
      return { audio: null, error: mode === 'pending Credits' ? 'quota-exceeded' : 'daily-limit-exceeded' };
    });
    try {
      b.internal.startReadAloudAtPosition();
      await flush();
      b.manager.pause();
      b.deliver();
      a.internal.startReadAloudAtPosition();
      await flush();
      a.deliver();
      await flush();
      expect(a.getAudio).toHaveBeenCalledOnce();
      expect(b.getAudio).not.toHaveBeenCalled();
      expect(b.manager.active && b.manager.paused).toBe(true);
      if (mode === 'pending Credits') {
        audio.resolve();
        await flush();
        expect(readCredits).toHaveBeenCalledOnce();
      }
      if (mode === 'disable') {
        await running.shutdown(4);
        running = null;
      } else if (mode !== 'current') {
        account.change(false);
        if (mode !== 'unlink') account.change(true);
      }
      audio.resolve();
      credits.resolve();
      await flush();
      const current = mode === 'current';
      const closeCount = current || mode === 'disable' ? 1 : 0;
      expect([a.closed.mock.calls.length, b.closed.mock.calls.length]).toEqual([closeCount, closeCount]);
      expect(reminders).toHaveLength(current ? 1 : 0);
      expect(set.mock.calls.filter(([key]) => key === tier)).toHaveLength(current ? 1 : 0);
      expect(prefs.get(tier)).toBe(!current);
      expect(JSON.parse(diagnostics.zoteroRefusals()).last?.action).toBe(current ? 'daily-limit' : undefined);
      if (mode === 'unlink' || mode === 'replace') expect(a.manager.error).toBe('network');
    } finally {
      audio.resolve();
      credits.resolve();
      set.mockRestore();
      a.manager.deactivate();
      b.manager.deactivate();
    }
  });
});

describe('a delayed Credits poll against a retained catalog Provider (#525)', () => {
  it.each(['reopen', 'upgrade', 'account refresh', 'account reset', 'early', 'current'])('uses only current Credits after %s', async mode => {
    const accountChanged = mode.startsWith('account');
    const tab = retainedReader();
    const setup = readerSetup();
    const account = accountEvents(tab);
    const held = deferredStep();
    const poll = vi.spyOn(tab.native, 'getCreditsRemaining').mockImplementationOnce(async () => {
      await held.promise;
      return { premiumCreditsRemaining: 0 };
    });
    const offers = voicesResponse(['fixture-a'], 'premium');
    tab.getVoices.mockImplementation(async () => ({
      voices: { premium: offers.premium.map(row => ({ ...(row as object), creditsPerMinute: 4 })) },
      premiumCreditsRemaining: 50,
    }));
    const host = { ...setup, zotero: { ...setup.zotero, Notifier: account.Notifier } };
    await start([tab.reader], host);
    const m = tab.manager;
    try {
      tab.internal.startReadAloudAtPosition();
      await flush();
      m.pause();
      tab.deliver();
      const old = m._controller;
      const provider = old.voice.provider;
      expect(m.minutesRemaining).toBe(12.5);
      Object.assign(tab.native, { resetCredits: poll });
      const pending = mode === 'account reset' ? m.resetCredits() : m.refreshCreditsRemaining();
      expect(poll).toHaveBeenCalledOnce();
      if (mode === 'early' || mode === 'current') {
        held.resolve();
        await pending;
        expect(m.minutesRemaining).toBe(0);
        if (mode === 'current') return;
      }
      if (mode === 'upgrade') {
        await running.shutdown(ADDON_UPGRADE);
        running = null;
        await start([tab.reader], host);
      } else if (accountChanged) {
        account.change(false);
        account.change(true);
      } else {
        tab.internal.toggleReadAloudPopup(false);
        await flush();
        tab.internal.startReadAloudAtPosition();
        await flush();
        m.pause();
        tab.deliver();
      }
      await flush();
      expect(m._voice.provider).toBe(provider);
      if (accountChanged) expect(m._controller).toBe(old);
      else expect(m._controller).not.toBe(old);
      expect(m.minutesRemaining).toBe(12.5);
      held.resolve();
      await pending;
      expect(m.minutesRemaining).toBe(12.5);
      m.setSegments([{ text: 'Next sentence.' }], 0, null);
      m.play();
      await flush();
      expect(tab.getAudio.mock.calls.map(([segment]) => segment.text)).toEqual(['Next sentence.']);
      expect(m.error).toBeNull();
    } finally {
      held.resolve();
      tab.internal.toggleReadAloudPopup(false);
    }
  });
});

describe('initial Segmentation during replacement of the plugin (#519)', () => {
  it.each(['shutdown', 'gap', 'successor', 'changed', 'disable'])('keeps the first start silent until Play: %s', async phase => {
    const t = retainedReader();
    const setup = readerSetup();
    const first = await start([t.reader], setup);
    t.internal.startReadAloudAtPosition();
    await flush();
    expect(t.requested).toHaveBeenCalledOnce();
    expect(t.manager.active).toBe(true);
    expect(t.manager._controller).toBeNull();
    const stopping = running.shutdown(phase === 'disable' ? 4 : ADDON_UPGRADE);
    running = null;
    if (phase === 'shutdown') t.deliver();
    await stopping;
    if (phase === 'disable') {
      expect(t.manager.active).toBe(false);
      expect(t.closed).toHaveBeenCalledOnce();
      expect(t.manager._options.remoteInterface).toBe(t.native);
      t.deliver();
      expect(t.getAudio).not.toHaveBeenCalled();
      return;
    }
    if (phase === 'gap') t.deliver();
    if (phase === 'changed') first.prefs.set('extensions.zotero.zotero-tts.documentVoices.user/READER01',
      JSON.stringify({ voice: { id: 'fixture-b', lang: 'en' }, manual: true, ts: 10 }));
    const second = await start([t.reader], { ...setup, prefs: Object.fromEntries(first.prefs) });
    if (phase === 'successor' || phase === 'changed') t.deliver();
    await flush();
    expect(t.getAudio).not.toHaveBeenCalled();
    expect(t.manager.paused).toBe(true);
    expect(t.state.readAloudState.savedPosition).toEqual({ pageIndex: 0 });
    if (phase === 'changed') {
      expect(t.manager.active).toBe(false);
      t.internal.startReadAloudAtPosition();
      await flush();
      t.deliver();
    } else {
      expect(t.manager._controller).toBeTruthy();
      t.internal.toggleReadAloudPaused();
    }
    await flush();
    expect(t.getAudio.mock.calls.map(([segment, voice]) => [segment.text, voice.id]))
      .toEqual([['Target.', phase === 'changed' ? 'fixture-b' : 'fixture-a']]);
    expect([...first.errors, ...second.errors]).toEqual([]);
    t.manager.deactivate();
  });
});

it('uses a stable native audio target across reader closure and resets sharing on account change (#439)', async () => {
  let notify!: () => void;
  const unregisterObserver = vi.fn();
  const readers: any[] = [];
  await start(readers, { zotero: {
    Notifier: {
      registerObserver(observer: { notify(): void }, types: string[]) {
        if (types.includes('api-key')) notify = observer.notify;
        return types[0];
      },
      unregisterObserver,
    },
  } });
  const chrome = { Promise };
  Services.appShell.hiddenDOMWindow = chrome;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const targets: unknown[] = [];
  function open(id: number) {
    const win = { Promise };
    const reader = readerInstance({
      _item: { id, libraryID: 1, key: 'READER0' + id }, _type: 'pdf', _iframeWindow: win,
      _internalReader: { _state: { loggedIn: true }, _readAloudManager: {} },
    });
    Object.getPrototypeOf(reader)._getReadAloudRemoteInterface = (target: object) => ({
      async getAudio(segment: { text: string }, voice: { id: string }) {
        targets.push(target);
        await wait;
        if (DEAD.has(target)) throw Error('dead target');
        return { audio: new Blob([segment.text, voice.id]) };
      },
    });
    readers.push(reader);
    return { reader, win, iface: reader._getReadAloudRemoteInterface(win) };
  }
  const a = open(1), b = open(2);
  const segment = Proxy.revocable({ text: 'Shared.' }, {});
  const voice = Proxy.revocable({ id: 'premium', locale: 'en-US', cacheVersion: 7 }, {});
  void a.iface.getAudio(segment.proxy, voice.proxy);
  const read = () => b.iface.getAudio({ ...segment.proxy }, { ...voice.proxy });
  const second = read();
  const beforeChange = targets.length;
  notify?.();
  const after = read();
  DEAD.add(a.win);
  segment.revoke();
  voice.revoke();
  release();
  expect(beforeChange).toBe(1);
  expect(targets).toHaveLength(2);
  for (const target of targets) expect(target).toBe(chrome);
  for (const result of await Promise.all([second, after])) expect(await result.audio.text()).toBe('Shared.premium');
  await running.shutdown(ADDON_UPGRADE);
  running = null;
  expect(unregisterObserver).toHaveBeenCalledWith('api-key');
});

it.each(['shutdown', 'off-on', 'account', 'other tier'])('retires pending Premium refusals at the correct boundary: %s (#442)', async change => {
  type EngineModule = typeof import('../src/read-aloud/engine');
  type EngineDeps = Parameters<EngineModule['createEngine']>[0];
  let refused!: NonNullable<EngineDeps['refused']>;
  vi.doMock('../src/read-aloud/engine', async importOriginal => {
    const actual = await importOriginal<EngineModule>();
    return { ...actual, createEngine(deps: EngineDeps) {
      refused = deps.refused!;
      return actual.createEngine(deps);
    } };
  });
  const readers: unknown[] = [];
  const prefix = 'extensions.zotero.zotero-tts.';
  const switches = new Map<string, unknown>([[prefix + 'zotero-premium.enabled', true]]);
  const observers = new Map<string, Array<() => void>>();
  let accountChanged!: () => void;
  let release!: (credits: { premiumCreditsRemaining: number }) => void;
  const pending = new Promise<{ premiumCreditsRemaining: number }>(resolve => { release = resolve; });
  const getReadAloudCreditsRemaining = vi.fn(() => pending);
  const set = (key: string, value: unknown) => {
    switches.set(key, value);
    for (const notify of observers.get(key) ?? []) notify();
  };
  try {
    const { diagnostics } = await start(readers, { zotero: {
      Prefs: stub({
        get: (key: string) => switches.get(key), set,
        prefHasUserValue: (key: string) => switches.has(key),
        registerObserver(name: string, callback: () => void) {
          const key = 'extensions.zotero.' + name;
          observers.set(key, [...observers.get(key) ?? [], callback]);
          return Symbol();
        },
      }),
      Notifier: stub({ registerObserver(observer: { notify(): void }, types: string[]) {
        if (types.includes('api-key')) accountChanged = observer.notify;
        return types[0];
      } }),
      Sync: stub({ Runner: stub({ getAPIClient: () => ({ getReadAloudCreditsRemaining }) }) }),
    } });
    refused({}, { tier: 'premium', code: 'quota-exceeded', minutes: 1 });
    await new Promise(resolve => setImmediate(resolve));
    expect(getReadAloudCreditsRemaining).toHaveBeenCalledOnce();
    if (change === 'shutdown') {
      await running.shutdown(4);
      running = null;
    } else if (change === 'account') accountChanged();
    else {
      const key = prefix + (change === 'other tier' ? 'zotero-standard.enabled' : 'zotero-premium.enabled');
      set(key, false);
      set(key, true);
    }
    const close = vi.fn();
    readers.push({ _internalReader: { _readAloudManager: { active: true, selectedTier: 'premium' }, toggleReadAloudPopup: close } });
    release({ premiumCreditsRemaining: 0 });
    await new Promise(resolve => setImmediate(resolve));
    const current = change === 'other tier';
    expect(close).toHaveBeenCalledTimes(current ? 1 : 0);
    expect(switches.get(prefix + 'zotero-premium.enabled')).toBe(!current);
    expect(JSON.parse(diagnostics.zoteroRefusals()).last?.action).toBe(current ? 'used-up' : undefined);
  } finally {
    vi.doUnmock('../src/read-aloud/engine');
  }
});

it('keeps a displaced default unassigned after the legacy shortcut changes (#505)', async () => {
  const keys = 'extensions.zotero.zotero-tts.shortcuts.';
  const { prefs, diagnostics } = await start([], { prefs: { [keys + 'speedUp']: 'Shift+S' } });
  expect(prefs.get(keys + 'speedUp')).toBe('Shift+S');
  expect(prefs.get(keys + 'stopReading')).toBe('');
  prefs.set(keys + 'speedUp', '');
  expect(JSON.parse(await diagnostics.stopKey()).shortcut).toBe('');
  expect(prefs.has(keys + 'speedDown')).toBe(false);
});

// The tab, manager and its pack promise outlive both plugin instances (#695).
it.each(['prefetched', 'paused', 'bounded', 'Player closed', 'retained Play', 'extension Play'])('reads restored EPUB descriptions after an in-place update: %s (#695)', async phase => {
  const tab = retainedReader();
  const { manager, reader, getAudio, internal } = tab;
  const host = readerSetup();
  const nativePlay = manager.play;
  const extension = vi.fn(function (this: unknown) { return Reflect.apply(nativePlay, this, []); });
  if (phase === 'extension Play') {
    Object.defineProperty(manager, 'play', { value: extension, writable: true, configurable: true });
  }
  const initialPlay = Object.getOwnPropertyDescriptor(manager, 'play');
  const hash = '78'.repeat(16);
  const metadata = (characterCount: number) => ({ processor: { type: 'epub', version: 2 }, source: { hash }, characterCount });
  const row = (text: string, step: number) => ({ text, sourcePosition: { type: 'FragmentSelector', value: 'epubcfi(/6/2!/4/' + step + '/1:0)' } });
  const intro = row('Two terms follow.', 4);
  const old = [row('Earlier.', 2), intro, row('Harbor Beacon', 6)];
  const fresh = [old[0], row('Inserted.', 3), intro, row('Harbor', 6), row('Shelter.', 8), row('Beacon', 10)];
  const pack = (count: number) => ({
    getMetadata: async () => metadata(count),
    materialize: async () => ({ structure: { metadata: metadata(count), content: count === 1 ? old : fresh }, mapper: { sourceToSDTPosition: () => null } }),
  });
  class Epub {
    [key: string]: any;
    async getSDTReader(): Promise<ReturnType<typeof pack>> {
      return this._sdtReaderPromise ??= Promise.resolve(this._getSDTPack()).then(p => pack(new Uint8Array(p.bytes)[0]));
    }
    async _loadSDT() {
      return this._sdt ?? (this._sdtPromise ??= this.getSDTReader().then(async p => this._sdt = await p.materialize()));
    }
    _findReadAloudStartIndex(list: any[], target: any) {
      const i = list.findIndex(s => s.sourcePosition.value === target.value);
      return i < 0 ? null : i;
    }
    _findFirstVisibleSegmentIndex() { return 0; }
    _captureReadAloudStart() { return this._readAloudManager.consumeTargetPosition(); }
    async _requestReadAloudSegments() {
      const sdt = await this._loadSDT();
      const m = this._readAloudManager;
      if (!sdt || !m.active) return;
      const segments = sdt.structure.content.map((s: any) => ({ ...s }));
      this._readAloudSegments = { segments };
      const target = this._captureReadAloudStart();
      m.setSegments(segments, target ? this._findReadAloudStartIndex(segments, target) : 0, null);
    }
  }
  Object.setPrototypeOf(internal, Epub.prototype);
  const ir = Object.assign(internal, { _type: 'epub', _getSDTPack: () => (globalThis as any).Zotero.SDT.getPack(1) }) as any;
  const module = { SDT_PACK_VERSION: 1, SDT_SCHEMA_VERSION: '1.2.0',
    openStructuredDocumentTextPack: async (bytes: ArrayBuffer) => pack(new Uint8Array(bytes)[0]) };
  const win = { Promise, Array, require: () => module };
  const setup = { ...host, read: async () => readFileSync('test/fixtures/anchor-integrity/anchor-integrity.epub'), zotero: { ...host.zotero, getMainWindow: () => win,
    Items: stub({ get: (id: number) => ({ ...host.zotero.Items.get(id), attachmentContentType: 'application/epub+zip', getFilePathAsync: async () => '/fixture.epub' }) }),
    SDT: { getPack: async () => ({ ok: true, bytes: Uint8Array.of(1).buffer, packVersion: 1, schemaMajorVersion: 1 }) },
    PDFWorker: { _enqueue: (fn: () => unknown) => fn(), _query: async () => ({ buf: Uint8Array.of(2).buffer }) },
  } };
  if (phase !== 'prefetched') {
    // The old tab prefetches after the first instance's startup walk.
    await start([reader], setup);
    ir._sdtReaderPromise = Promise.resolve(pack(1));
    internal.startReadAloudAtPosition();
    await flush();
    manager.pause();
    internal._captureReadAloudStart();
    await ir._loadSDT();
    ir._readAloudSegments = { segments: old };
    manager.setSegments(old, 1, phase === 'bounded' ? 2 : null);
    if (phase === 'Player closed') internal.toggleReadAloudPopup(false);
    // A pre-fix bundle compared its exported function directly with the
    // wrapper read back from the manager. Retain that actual Reading start
    // closure, including the native Play it captured before the upgrade.
    if (phase === 'retained Play') {
      expect(Object.hasOwn(manager, 'play')).toBe(true);
      expect(manager.play).not.toBe(nativePlay);
      manager.play = new Proxy(manager.play, {});
    }
    const outgoing = manager.play;
    await running.shutdown(ADDON_UPGRADE);
    running = null;
    if (phase === 'retained Play') expect(manager.play).toBe(outgoing);
    else expect(Object.getOwnPropertyDescriptor(manager, 'play')).toEqual(initialPlay);
  } else ir._sdtReaderPromise = Promise.resolve(pack(1));
  tab.requested.mockImplementation(() => void ir._requestReadAloudSegments());
  vi.stubGlobal('Worker', class {
    onmessage!: (e: unknown) => void;
    postMessage() { this.onmessage({ data: { bytes: Uint8Array.of(42) } }); }
    terminate() {}
  });
  try {
    const { report, errors } = await start([reader], setup);
    IOUtils.read = vi.fn(async () => Uint8Array.of(11));
    Components.classes = { '@mozilla.org/security/hash;1': { createInstance: () => ({ MD5: 2, init() {}, update() {}, finish: () => 'x'.repeat(16) }) } };
    await flush();
    expect(report.failed).toEqual([]);
    expect(manager.paused).toBe(true);
    expect(getAudio).not.toHaveBeenCalled();
    if (phase === 'prefetched' || phase === 'Player closed') ir.startReadAloudAtPosition(intro.sourcePosition);
    else {
      const { createPlayerController } = await import('../src/read-aloud/player-controller');
      const player = createPlayerController({
        prefs: { get() {}, set() {} }, labels: () => ({}), clone: (_, value) => value, message: key => key,
        start() { throw Error('Expected an adopted session'); }, close() {},
        togglePaused: r => r._internalReader.toggleReadAloudPaused(),
        rememberSpeed() {}, follow() {}, navigate() {}, followMode: () => 'A', manual() {}, anyReading: () => true,
      });
      await player.command(reader, 'play');
    }
    await flush();
    expect(errors).toEqual([]);
    expect.soft(manager.segments?.map((s: any) => s.text)).toEqual(fresh.map(s => s.text));
    expect(getAudio.mock.calls[0]?.[0].text).toBe(intro.text);
    if (phase === 'bounded') {
      expect(manager._forwardStopIndex).toBe(3);
      expect(getAudio).toHaveBeenCalledOnce();
    } else expect.soft(getAudio.mock.calls.map(([s]) => s.text)).toContain('Shelter.');
    if (phase === 'extension Play') {
      expect(extension).toHaveBeenCalledOnce();
      expect(extension.mock.contexts[0]).toBe(manager);
      await running.shutdown(ADDON_UPGRADE);
      running = null;
      expect(Object.getOwnPropertyDescriptor(manager, 'play')).toEqual(initialPlay);
      expect(manager.play).toBe(extension);
    }
  } finally { internal.toggleReadAloudPopup(false); vi.unstubAllGlobals(); }
});
