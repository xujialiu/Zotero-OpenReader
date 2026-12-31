import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPluginPlayer } from '../../src/ui/player';
import { DEFAULTS } from '../../src/core/settings';
import { createReadAloudShortcuts } from '../../src/ui/read-aloud-shortcuts';
import { createReadingStart } from '../../src/read-aloud/reading-start';
import { createPlayerStop } from '../../src/read-aloud/player-stop';
import { createEngine } from '../../src/read-aloud/engine';
import { VirtualClock } from '../core/engine/harness';
import { fakeAudio, loadZoteroReadAloud, readerWindow, voicesResponse } from '../read-aloud/engine/zotero';
import { createPlayerController, type PlayerSnapshot } from '../../src/read-aloud/player-controller';
import { t } from '../../src/core/l10n';

const HIDING_RULE = '.read-aloud-popup, #read-aloud { display: none !important; }';

/** The few DOM calls the Player makes on a reader's document, over plain objects. */
function fakeElement(tag: string): any {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const attributes = new Map<string, string>();
  const el: any = {
    tagName: tag.toUpperCase(), id: '', className: '', type: '', title: '', hidden: false, textContent: '',
    src: '', alt: '', width: 0, height: 0, children: [] as any[], parent: null as any,
    contentWindow: null, contentDocument: null,
    style: { cssText: '', left: '', top: '', width: '', height: '', setProperty() {} },
    classList: { toggle() {} },
    setAttribute(name: string, value: unknown) { attributes.set(name, String(value)); },
    getAttribute(name: string) { return attributes.get(name) ?? null; },
    toggleAttribute() {},
    append(...nodes: any[]) { for (const node of nodes) { node.remove?.(); node.parent = el; el.children.push(node); } },
    before(node: any) {
      const parent = el.parent;
      if (!parent) return;
      node.remove?.();
      node.parent = parent;
      parent.children.splice(parent.children.indexOf(el), 0, node);
    },
    remove() {
      const parent = el.parent;
      if (!parent) return;
      parent.children.splice(parent.children.indexOf(el), 1);
      el.parent = null;
    },
    addEventListener(type: string, fn: (event: unknown) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
    click() { for (const fn of listeners.get('click') ?? []) fn({ stopPropagation() {} }); },
    getBoundingClientRect: () => ({ top: 0, bottom: 41, left: 0, right: 800, width: 800, height: 41 }),
    querySelector: () => null,
  };
  return el;
}

function matches(el: any, selector: string): boolean {
  if (selector.startsWith('#')) return el.id === selector.slice(1);
  if (selector.startsWith('.')) return String(el.className).split(' ').includes(selector.slice(1));
  return el.tagName === selector.toUpperCase();
}

function fakeReader(options: { frameLoads?: boolean } = {}) {
  const frameLoads = options.frameLoads ?? true;
  const winListeners: Array<{ type: string; fn: (event: unknown) => void; capture: boolean }> = [];
  const win: any = {
    listeners: winListeners,
    /** A pointerdown in the reader's own page: the capturing listeners hear it first. */
    pointerdown(target: unknown) {
      for (const { fn } of winListeners.filter(l => l.type === 'pointerdown').sort((a, b) => Number(b.capture) - Number(a.capture))) fn({ type: 'pointerdown', target });
    },
    closed: false, innerWidth: 1200, innerHeight: 800,
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '', backgroundColor: 'rgb(255, 255, 255)', color: '', fontFamily: '', fontSize: '', borderColor: '' }),
    addEventListener(type: string, fn: (event: unknown) => void, capture?: unknown) { winListeners.push({ type, fn, capture: capture === true }); },
    removeEventListener(type: string, fn: (event: unknown) => void, capture?: unknown) {
      const index = winListeners.findIndex(l => l.type === type && l.fn === fn && l.capture === (capture === true));
      if (index >= 0) winListeners.splice(index, 1);
    },
  };
  const root = fakeElement('html');
  const head = fakeElement('head');
  const body = fakeElement('body');
  root.append(head, body);
  const toolbar = fakeElement('div');
  toolbar.className = 'toolbar';
  const headphones = fakeElement('button');
  headphones.id = 'read-aloud';
  toolbar.append(headphones);
  const popup = fakeElement('div');
  popup.className = 'read-aloud-popup';
  body.append(toolbar, popup);
  const all = (): any[] => {
    const found: any[] = [];
    const walk = (el: any) => { for (const child of el.children) { found.push(child); walk(child); } };
    walk(root);
    return found;
  };
  const doc: any = {
    defaultView: win, documentElement: root, head, body,
    createElement(tag: string) {
      const el = fakeElement(tag);
      if (tag === 'iframe') {
        el.contentWindow = new EventTarget();
        el.contentDocument = {
          documentElement: { style: { setProperty() {} } },
          querySelector: (selector: string) => (selector === '.player' && frameLoads ? {} : null),
        };
      }
      return el;
    },
    querySelector: (selector: string) => all().find(el => matches(el, selector)) ?? null,
    querySelectorAll: (selectors: string) => {
      const list = selectors.split(',').map(s => s.trim());
      return all().filter(el => list.some(selector => matches(el, selector)));
    },
    getElementById: (id: string) => all().find(el => el.id === id) ?? null,
  };
  return { reader: { _iframeWindow: { document: doc } }, doc, win, head, body };
}

function snapshot(opened: boolean): PlayerSnapshot {
  return {
    expandOnOpen: false, opened, active: opened, playing: false, buffering: false,
    provider: '', locale: '', voice: '', speed: 1, volume: 100, automatic: true, followMode: 'A', chooseVoice: false,
    providers: [], locales: [], voices: [], favorites: [], error: null,
  };
}

function fakePrefs(values: Record<string, unknown> = {}) {
  const map = new Map(Object.entries(values));
  return {
    get: (key: string) => map.get(key),
    set: (key: string, value: unknown) => { map.set(key, value); },
    setDefault: (key: string, value: string) => { if (!map.has(key)) map.set(key, value); },
  };
}

function setup(options: { prefs?: Record<string, unknown> } = {}) {
  const state = { opened: false };
  const deps = {
    uri: 'resource://zotero-tts-player/player.html',
    iconURI: 'resource://zotero-tts-player/icon.png',
    dead: () => false,
    error: vi.fn(),
    exportResize() {}, exportFloating() {}, exportMenu() {}, exportLayout() {},
    renderLayout: () => false,
    closeMenu: vi.fn(),
    prefs: fakePrefs(options.prefs),
    snapshot: vi.fn(() => snapshot(state.opened)),
    command: vi.fn(async () => {}),
    exportCommand() {},
    update: () => true,
    strings: () => ({}),
    watchSettings: () => () => {},
    notice: vi.fn(),
    listenKeys: () => () => {},
  };
  return { deps, state };
}

const styles = (head: any) => head.children.filter((el: any) => el.id === 'ztts-player-style');
const toggleOf = (doc: any) => doc.getElementById('ztts-player-toggle');
const frameOf = (doc: any) => doc.getElementById('ztts-player-frame');

/** A real paused Engine controller retained by the manager when the Player attaches. */
async function retainedPlayer() {
  const { reader, doc, head } = fakeReader();
  const { deps } = setup();
  const clock = new VirtualClock();
  Object.assign(reader._iframeWindow, readerWindow(clock));
  const { ReadAloudManager } = loadZoteroReadAloud();
  const manager = new ReadAloudManager({
    remoteInterface: { getVoices: async () => ({ voices: voicesResponse(['system::sam']) }) },
    onRequestSegments() {}, onStateChange() {}, onSetVoice() {},
  });
  const close = vi.fn((open: boolean) => { if (!open) manager.deactivate(); });
  const internal = {
    _readAloudManager: manager, toggleReadAloudPopup: close,
    toggleReadAloudPaused: () => manager.togglePaused(), startReadAloudAtPosition: () => manager.play(),
  };
  Object.assign(reader, { _internalReader: internal });
  const getAudio = vi.fn(async () => ({ audio: fakeAudio(10) }));
  const engine = createEngine({
    clock, error: deps.error, exportFunction: fn => fn, waiveXrays: v => v, isDead: () => false,
    cloneInto: v => v, toLocal: v => new Float32Array(v), audioSource: () => ({ getAudio }),
    isPluginVoice: () => true, volume: () => 0, notice() {},
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  engine.attach(reader);
  await manager.loadVoices(true);
  manager.setLanguage('en');
  manager.activate();
  manager.pause();
  manager.setSegments([{ text: 'A sentence.' }], 0, null);
  expect(engine.bound(reader)).toBe(true);
  const labels = vi.fn(() => ({}));
  const controller = createPlayerController({
    prefs: deps.prefs, labels, clone: (_, value) => value, message: key => key,
    start: () => internal.startReadAloudAtPosition(), close: () => internal.toggleReadAloudPopup(false),
    togglePaused: () => internal.toggleReadAloudPaused(), rememberSpeed() {}, follow() {}, navigate() {},
    followMode: () => 'A', manual() {}, anyReading: () => manager.active,
  });
  const update = vi.fn(() => true);
  const exportCommand = vi.fn();
  const renderLayout = vi.fn(deps.renderLayout);
  const player = createPluginPlayer({ ...deps, ...controller, update, exportCommand, renderLayout });
  const start = createReadingStart({
    readers: () => [reader], ownsCatalog: () => true, choice: () => ({ id: 'system::sam', lang: 'en-US' }),
    catalog: () => null, report() {}, error: deps.error, refuseFailedStart: player.refuseFailedStart,
  });
  start.attach(reader);
  return {
    reader, doc, head, manager, engine, player, labels, getAudio, close, update, exportCommand, renderLayout,
    error: deps.error, notice: deps.notice,
    dispose() { player.dispose(); start.dispose(); manager.deactivate(); engine.dispose(); },
  };
}

describe('the Player, the only player (#134)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  describe.each(['top', 'A', 'B'])('toolbar close in Layout %s (#683)', layout => {
    it.each(['none', 'layout', 'reader'])('keeps controls until Reading stops, failure = %s', async failure => {
      const f = await retainedPlayer();
      try {
        f.renderLayout.mockReturnValue(true);
        f.player.attach(f.reader);
        f.player.setLayout(layout);
        const button = toggleOf(f.doc), frame = frameOf(f.doc);
        button.click();
        await vi.advanceTimersByTimeAsync(300);
        expect(frame.getAttribute('data-layout')).toBe(layout);
        expect(f.engine.session(f.reader)?.isPlaying).toBe(true);

        const error = new Error('Close failed in ' + failure);
        const fail = () => { throw error; };
        if (failure === 'layout') f.renderLayout.mockImplementationOnce(fail);
        if (failure === 'reader') f.close.mockImplementationOnce(fail);
        button.click();
        await vi.advanceTimersByTimeAsync(500);
        expect(f.close).toHaveBeenCalledExactlyOnceWith(false);
        if (failure !== 'none') expect(f.error).toHaveBeenCalledExactlyOnceWith(error);
        if (failure === 'reader') {
          expect(f.notice).toHaveBeenCalledExactlyOnceWith(f.reader, error.message);
          expect(f.player.isOpen(f.reader)).toBe(true);
          expect(frame.hidden).toBe(false);
          expect(button.getAttribute('aria-expanded')).toBe('true');
          const command = f.exportCommand.mock.lastCall![1];
          command('play');
          await vi.advanceTimersByTimeAsync(0);
          expect(f.manager.paused).toBe(true);
          button.click();
          await vi.advanceTimersByTimeAsync(500);
          expect(f.close).toHaveBeenCalledTimes(2);
        }
        expect(frame.hidden).toBe(true);
        expect(button.getAttribute('aria-expanded')).toBe('false');
        expect(f.manager.active).toBe(false);
        expect(f.engine.bound(f.reader)).toBe(false);
        expect(f.getAudio).toHaveBeenCalledOnce();
      } finally { f.dispose(); }
    });
  });

  it('stops speech from the toolbar even when the next snapshot throws (#655)', async () => {
    const f = await retainedPlayer();
    try {
      f.player.attach(f.reader);
      await vi.advanceTimersByTimeAsync(100);
      toggleOf(f.doc).click();
      await vi.advanceTimersByTimeAsync(100);
      expect(f.engine.session(f.reader)?.isPlaying).toBe(true);
      expect(f.getAudio).toHaveBeenCalledOnce();
      f.labels.mockImplementationOnce(() => { throw new Error('snapshot failed'); });
      toggleOf(f.doc).click();
      await vi.advanceTimersByTimeAsync(500);
      expect(frameOf(f.doc).hidden).toBe(true);
      expect(f.close).toHaveBeenCalledExactlyOnceWith(false);
      expect(f.manager.active).toBe(false);
      expect(f.engine.bound(f.reader)).toBe(false);
      expect(f.getAudio).toHaveBeenCalledOnce();
      expect(f.notice).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it.each(['initial snapshot', 'frame export', 'first update'])(
    'closes a retained session despite persistent snapshot failure after %s (#655)', async failure => {
      const f = await retainedPlayer();
      try {
        if (failure === 'frame export') f.exportCommand.mockImplementation(() => { throw new Error('export failed'); });
        if (failure !== 'initial snapshot') f.player.attach(f.reader);
        f.labels.mockImplementation(() => { throw new Error('snapshot failed'); });
        if (failure === 'initial snapshot') f.player.attach(f.reader);
        await vi.advanceTimersByTimeAsync(800);
        expect(styles(f.head)[0].textContent).toContain(HIDING_RULE);
        expect(f.close).toHaveBeenCalledExactlyOnceWith(false);
        expect(f.manager.active).toBe(false);
        expect(f.engine.bound(f.reader)).toBe(false);
        expect(f.notice).toHaveBeenCalledExactlyOnceWith(f.reader, t('ztts-player-failed'));
        expect(f.getAudio).not.toHaveBeenCalled();
      } finally { f.dispose(); }
    });

  it.each(['update', 'snapshot'])('recovers from a single %s exception after connecting the frame (#651)', async failure => {
    const f = await retainedPlayer();
    try {
      f.player.attach(f.reader);
      const fail = () => { throw new Error('temporary publication failure'); };
      if (failure === 'update') f.update.mockImplementationOnce(fail);
      else f.labels.mockImplementationOnce(fail);
      await vi.advanceTimersByTimeAsync(100);
      expect(f.exportCommand).toHaveBeenCalledOnce();
      expect(f.error).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(900);
      expect(f.update).toHaveBeenCalledTimes(failure === 'update' ? 2 : 1);
      expect(f.exportCommand).toHaveBeenCalledOnce();
      expect(f.close).not.toHaveBeenCalled();
      expect(f.notice).not.toHaveBeenCalled();
      expect(f.manager.paused).toBe(true);
      expect(f.getAudio).not.toHaveBeenCalled();
      toggleOf(f.doc).click();
      await vi.advanceTimersByTimeAsync(10);
      expect(frameOf(f.doc).hidden).toBe(false);
      expect(f.engine.session(f.reader)?.isPlaying).toBe(true);
      expect(f.getAudio).toHaveBeenCalledOnce();
    } finally { f.dispose(); }
  });

  it.each(['before refresh', 'after refresh'])('refuses a start %s while the first update still fails (#651)', async when => {
    const f = await retainedPlayer();
    try {
      f.update.mockImplementation(() => { throw new Error('update unavailable'); });
      f.player.attach(f.reader);
      await vi.advanceTimersByTimeAsync(when === 'before refresh' ? 100 : 550);
      if (when === 'before refresh') f.manager.play();
      expect(f.close).toHaveBeenCalledExactlyOnceWith(false);
      expect(f.notice).toHaveBeenCalledExactlyOnceWith(f.reader, t('ztts-player-failed'));
      expect(f.manager.active).toBe(false);
      expect(f.getAudio).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it("hides Zotero's own player and headphone button in every reader, whatever the retired switch holds", () => {
    const { deps } = setup({ prefs: { 'extensions.zotero.zotero-tts.readAloud.usePluginPlayer': false } });
    const { reader, doc, head } = fakeReader();
    const player = createPluginPlayer(deps);
    player.attach(reader);
    expect(styles(head)).toHaveLength(1);
    expect(styles(head)[0].textContent).toContain(HIDING_RULE);
    expect(toggleOf(doc).hidden).toBe(false);
    expect(doc.querySelector('.toolbar').children.map((el: any) => el.id)).toEqual(['ztts-player-toggle', 'read-aloud']);
    player.dispose({ handBack: true });
  });

  it('opens from its toolbar button, and reports itself open, with no setting to consult', async () => {
    const { deps } = setup({ prefs: { 'extensions.zotero.zotero-tts.readAloud.usePluginPlayer': false } });
    const { reader, doc } = fakeReader();
    const player = createPluginPlayer(deps);
    player.attach(reader);
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.command).toHaveBeenCalledWith(reader, 'open', undefined);
    expect(frameOf(doc).hidden).toBe(false);
    expect(player.isOpen(reader)).toBe(true);
    expect(JSON.parse(JSON.stringify(player.inspect()))).not.toHaveProperty('enabled');
    player.dispose({ handBack: true });
  });

  it.each(['shortcut', 'native'])('reveals a retained Player on %s resume without a second Play (#522)', async path => {
    const { createReadAloudShortcuts } = await import('../../src/ui/read-aloud-shortcuts');
    const { DEFAULTS } = await import('../../src/core/settings');
    const { loadZoteroReadAloud } = await import('../read-aloud/engine/zotero');
    const { ReadAloudManager } = loadZoteroReadAloud();
    const manager = new ReadAloudManager({ onStateChange() {} });
    manager._active = true;
    const { deps } = setup();
    const a = fakeReader(), b = fakeReader();
    const player = createPluginPlayer({ ...deps, snapshot: reader => ({
      ...snapshot(true), playing: reader === a.reader && !manager.paused, expandOnOpen: true,
    }) });
    const shortcuts = createReadAloudShortcuts({
      prefs: deps.prefs, getBindings: () => DEFAULTS.shortcuts, getManager: () => manager,
      canReadAloud: () => true, startReadAloud: () => manager.play(), togglePaused: () => manager.togglePaused(),
      isPluginPlayerOpen: player.isOpen,
    });
    const press = (key: string, code: string) => shortcuts.handleKeyDown({
      key, code, shiftKey: true, ctrlKey: false, altKey: false, metaKey: false,
      preventDefault() {}, stopPropagation() {},
    }, () => a.reader);
    try {
      player.attach(a.reader);
      player.attach(b.reader);
      await vi.advanceTimersByTimeAsync(500);
      expect(frameOf(a.doc).hidden).toBe(true);
      expect(press('P', 'KeyP')).toBe(false);
      if (path === 'shortcut') expect(press(' ', 'Space')).toBe(true);
      else manager.play();
      await vi.advanceTimersByTimeAsync(550);
      expect(manager.paused).toBe(false);
      expect(frameOf(a.doc).hidden).toBe(false);
      expect(toggleOf(a.doc).getAttribute('aria-expanded')).toBe('true');
      expect(player.inspect().readers[0].expanded).toBe(true);
      expect(frameOf(b.doc).hidden).toBe(true);
      expect(press('P', 'KeyP')).toBe(true);
      manager.pause();
      await vi.advanceTimersByTimeAsync(250);
      manager.play();
      await vi.advanceTimersByTimeAsync(250);
      expect(player.isOpen(a.reader)).toBe(true);
      expect(deps.command).not.toHaveBeenCalled();
    } finally { shortcuts.dispose(); player.dispose(); }
  });

  it('reveals a retained Player whose resume fails between refreshes (#595)', async () => {
    const { deps } = setup();
    const a = fakeReader(), b = fakeReader();
    const { ReadAloudManager } = loadZoteroReadAloud();
    const manager = new ReadAloudManager({ onStateChange() {} });
    manager._active = true;
    Object.assign(a.reader, { _internalReader: { _readAloudManager: manager } });
    const keys = createReadAloudShortcuts({
      prefs: deps.prefs, getBindings: () => DEFAULTS.shortcuts, getManager: () => manager,
      canReadAloud: () => true, startReadAloud: () => manager.play(), togglePaused: () => manager.togglePaused(),
    });
    const controller = createPlayerController({
      prefs: deps.prefs, labels: () => ({}), clone: (_, value) => value, message: key => key,
      start() {}, close() {}, togglePaused() {}, rememberSpeed() {}, follow() {}, navigate() {},
      followMode: () => 'A', manual() {}, anyReading: () => true,
    });
    let shown: PlayerSnapshot | undefined;
    const player = createPluginPlayer({
      ...deps, snapshot: reader => reader === a.reader ? controller.snapshot(reader) : snapshot(true),
      update: (target, json) => { if (target === frameOf(a.doc).contentWindow) shown = JSON.parse(json); return true; },
    });
    try {
      player.attach(a.reader);
      player.attach(b.reader);
      await vi.advanceTimersByTimeAsync(500);
      expect(player.isOpen(a.reader)).toBe(false);
      expect(keys.smartPlay(a.reader)).toBe(true);
      expect(manager.paused).toBe(false);
      manager._error = 'network';
      manager.pause();
      await vi.advanceTimersByTimeAsync(550);
      expect(shown).toMatchObject({ playing: false, error: 'ztts-player-playback-error', retry: 'playback' });
      expect(frameOf(a.doc).hidden).toBe(false);
      expect(toggleOf(a.doc).getAttribute('aria-expanded')).toBe('true');
      expect(frameOf(b.doc).hidden).toBe(true);
      expect(deps.command).not.toHaveBeenCalled();
    } finally { keys.dispose(); player.dispose(); }
  });

  it.each(['playback', 'catalog'] as const)('keeps the successor closed for a preexisting or unrelated %s error (#595)', async retry => {
    const { deps } = setup();
    const { reader, doc } = fakeReader();
    let error = retry === 'playback' ? 'already failed' : null;
    const player = createPluginPlayer({ ...deps, snapshot: () => ({ ...snapshot(true), error, retry }) });
    try {
      player.attach(reader);
      if (retry === 'catalog') error = 'listing failed';
      await vi.advanceTimersByTimeAsync(550);
      expect(frameOf(doc).hidden).toBe(true);
      expect(toggleOf(doc).getAttribute('aria-expanded')).toBe('false');
    } finally { player.dispose(); }
  });

  it('keeps a retained Player closed on Stop and opens on the next fresh start (#522)', async () => {
    const { deps, state } = setup();
    const { reader, doc } = fakeReader();
    state.opened = true;
    const player = createPluginPlayer(deps);
    player.attach(reader);
    state.opened = false;
    await vi.advanceTimersByTimeAsync(250);
    expect(frameOf(doc).hidden).toBe(true);
    state.opened = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(frameOf(doc).hidden).toBe(false);
    player.dispose();
  });

  it("puts the hiding rule in first, so a fault later in attach still keeps Zotero's player hidden", () => {
    const { deps } = setup();
    const { reader, win, head } = fakeReader();
    win.ResizeObserver = class { constructor() { throw new Error('no ResizeObserver here'); } };
    const player = createPluginPlayer(deps);
    player.attach(reader);
    expect(deps.error).toHaveBeenCalled();
    expect(styles(head)).toHaveLength(1);
    expect(styles(head)[0].textContent).toContain(HIDING_RULE);
    player.dispose({ handBack: true });
  });

  it('closes a reading started in a reader whose attach failed, and says the player could not load', async () => {
    const { deps, state } = setup();
    const { reader, win } = fakeReader();
    Object.assign(reader, { _internalReader: { _readAloudManager: { get active() { return state.opened; } } } });
    win.ResizeObserver = class { constructor() { throw new Error('no ResizeObserver here'); } };
    const player = createPluginPlayer(deps);
    player.attach(reader);
    state.opened = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(deps.command).toHaveBeenCalledWith(reader, 'close');
    expect(deps.notice).toHaveBeenCalledWith(reader, t('ztts-player-failed'));
    player.dispose({ handBack: true });
  });

  it.each(['snapshot', 'frame', 'command', 'button'])(
    'blocks a retained resume after a failed %s setup and recovers on reattachment (#619)', async failure => {
      const { deps } = setup();
      const { reader, doc, head } = fakeReader();
      const { ReadAloudManager } = loadZoteroReadAloud();
      const manager = new ReadAloudManager({ onStateChange() {} });
      const speech = vi.fn();
      manager._active = true;
      manager._controller = { clearFailures() {}, set paused(value: boolean) { if (!value) speech(); } };
      const internal = {
        _readAloudManager: manager,
        startReadAloudAtPosition: () => manager.play(),
        toggleReadAloudPaused: () => manager.togglePaused(),
      };
      Object.assign(reader, { _internalReader: internal });
      const fail = () => { throw new Error('setup failed'); };
      if (failure === 'snapshot') deps.snapshot.mockImplementationOnce(fail);
      if (failure === 'frame') deps.exportResize = vi.fn().mockImplementationOnce(fail);
      if (failure === 'command') deps.exportCommand = vi.fn().mockImplementationOnce(fail);
      if (failure === 'button') {
        const create = doc.createElement;
        doc.createElement = (tag: string) => {
          if (tag === 'button') { doc.createElement = create; fail(); }
          return create(tag);
        };
      }
      const player = createPluginPlayer(deps);
      const start = createReadingStart({
        readers: () => [reader], ownsCatalog: () => true, choice: () => ({ id: 'premium', lang: 'en' }),
        catalog: () => null, report() {}, error: deps.error, refuseFailedStart: player.refuseFailedStart,
      });
      try {
        player.attach(reader);
        start.attach(reader);
        await vi.advanceTimersByTimeAsync(100);
        expect(deps.error).toHaveBeenCalledOnce();
        expect(styles(head)[0].textContent).toContain(HIDING_RULE);
        internal.toggleReadAloudPaused();
        expect(speech).not.toHaveBeenCalled();
        expect(manager.paused).toBe(true);
        expect(deps.notice).toHaveBeenCalledExactlyOnceWith(reader, t('ztts-player-failed'));
        player.attach(reader);
        await vi.advanceTimersByTimeAsync(100);
        expect(styles(head)).toHaveLength(1);
        expect(speech).not.toHaveBeenCalled();
        internal.toggleReadAloudPaused();
        expect(speech).toHaveBeenCalledOnce();
      } finally { start.dispose(); player.dispose({ handBack: true }); }
      expect(styles(head)).toHaveLength(0);
    });

  it('removes the hiding rule on Disable even if the first snapshot failed (#619)', () => {
    const { deps } = setup();
    const { reader, head } = fakeReader();
    deps.snapshot.mockImplementation(() => { throw new Error('snapshot failed'); });
    const player = createPluginPlayer(deps);
    player.attach(reader);
    expect(styles(head)).toHaveLength(1);
    player.dispose({ handBack: true });
    expect(styles(head)).toHaveLength(0);
  });

  it('shows the message instead of starting a reading when its frame never finished loading', async () => {
    const { deps } = setup();
    const { reader, doc } = fakeReader({ frameLoads: false });
    const player = createPluginPlayer(deps);
    player.attach(reader);
    await vi.advanceTimersByTimeAsync(100 * 50 + 100);
    expect(deps.error).toHaveBeenCalled();
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.command).not.toHaveBeenCalledWith(reader, 'open', undefined);
    expect(deps.notice).toHaveBeenCalledWith(reader, t('ztts-player-failed'));
    expect(frameOf(doc).hidden).toBe(true);
    player.dispose({ handBack: true });
  });

  it.each(['shortcut', 'native', 'resume', 'media', 'attach'])(
    'refuses %s before a failed Player can request speech (#541)', async path => {
      const { deps } = setup();
      const { reader, doc, win } = fakeReader({ frameLoads: false });
      if (path === 'attach') win.ResizeObserver = class { constructor() { throw new Error('attach'); } };
      const getAudio = vi.fn();
      const manager = { active: path === 'resume' || path === 'media', paused: true, play: getAudio, setSpeed() {} };
      const internal = {
        _readAloudManager: manager,
        startReadAloudAtPosition: getAudio,
        toggleReadAloudPaused: () => manager.play(),
      };
      Object.assign(reader, { _internalReader: internal });
      const player = createPluginPlayer(deps);
      const start = createReadingStart({
        readers: () => [reader], ownsCatalog: () => true, choice: () => ({ id: 'premium', lang: 'en' }),
        catalog: () => null, report() {}, error: deps.error, refuseFailedStart: player.refuseFailedStart,
      });
      const keys = createReadAloudShortcuts({
        prefs: deps.prefs, getBindings: () => DEFAULTS.shortcuts, getManager: () => manager,
        canReadAloud: () => true, needsVoice: player.refuseFailedStart, prepareStart: start.prepare,
        startReadAloud: () => internal.startReadAloudAtPosition(), togglePaused: () => internal.toggleReadAloudPaused(),
      });
      try {
        player.attach(reader);
        start.attach(reader);
        await vi.advanceTimersByTimeAsync(5100);
        if (path === 'native' || path === 'attach') internal.startReadAloudAtPosition();
        else if (path === 'resume') internal.toggleReadAloudPaused();
        else if (path === 'media') manager.play();
        else expect(keys.smartPlay(reader)).toBe(true);
        expect(getAudio).not.toHaveBeenCalled();
        expect(start.hasPending()).toBe(false);
        expect(deps.notice).toHaveBeenCalledWith(reader, t('ztts-player-failed'));
        if (path === 'shortcut') {
          frameOf(doc).contentDocument.querySelector = () => ({});
          player.attach(reader);
          await vi.advanceTimersByTimeAsync(60);
          expect(getAudio).not.toHaveBeenCalled();
          keys.smartPlay(reader);
          expect(getAudio).toHaveBeenCalledTimes(1);
        }
      } finally { keys.dispose(); start.dispose(); player.dispose(); }
    });

  it('retires a Play whose Voice becomes available after frame failure (#541)', async () => {
    const { deps } = setup();
    const { reader } = fakeReader({ frameLoads: false });
    const choice = { id: 'test', lang: 'en' };
    const voice = { id: 'test', language: 'en', label: 'Test', tier: 'premium', sentenceDelay: 0, segmentGranularity: 'sentence' };
    const internal = {
      _readAloudManager: { selectedVoiceID: voice.id, _voice: voice },
      startReadAloudAtPosition() {},
    };
    Object.assign(reader, { _internalReader: internal });
    const player = createPluginPlayer(deps);
    let ready = false;
    const start = createReadingStart({
      readers: () => [reader], ownsCatalog: () => true, choice: () => choice,
      catalog: () => ready ? { offered: [voice], published: [voice], sources: {}, rejectedKeys: [], zotero: null } : null,
      report() {}, error: deps.error, refuseFailedStart: player.refuseFailedStart,
    });
    try {
      player.attach(reader);
      start.attach(reader);
      internal.startReadAloudAtPosition();
      expect(start.hasPending()).toBe(true);
      await vi.advanceTimersByTimeAsync(5100);
      ready = true;
      expect(start.mayActivate(reader, choice)).toBe(false);
      expect(start.hasPending()).toBe(false);
    } finally { start.dispose(); player.dispose(); }
  });

  it('closes a reading opened by any other way into a reader whose frame never loaded, once', async () => {
    const { deps, state } = setup();
    const { reader, doc } = fakeReader({ frameLoads: false });
    Object.assign(reader, { _internalReader: { _readAloudManager: { get active() { return state.opened; } } } });
    const player = createPluginPlayer(deps);
    player.attach(reader);
    await vi.advanceTimersByTimeAsync(100 * 50 + 100);
    state.opened = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(deps.command).toHaveBeenCalledWith(reader, 'close');
    expect(deps.notice).toHaveBeenCalledTimes(1);
    expect(frameOf(doc).hidden).toBe(true);
    state.opened = false;
    await vi.advanceTimersByTimeAsync(500);
    expect(deps.notice).toHaveBeenCalledTimes(1);
    player.dispose({ handBack: true });
  });

  it("leaves the hiding rule in place across an upgrade, and the successor's replaces it", () => {
    const { deps } = setup();
    const { reader, doc, head } = fakeReader();
    const old = createPluginPlayer(deps);
    old.attach(reader);
    old.dispose({ handBack: false });
    expect(toggleOf(doc)).toBeNull();
    expect(frameOf(doc)).toBeNull();
    expect(styles(head)).toHaveLength(1);
    expect(styles(head)[0].textContent.trim()).toBe(HIDING_RULE);
    const successor = createPluginPlayer(setup().deps);
    successor.attach(reader);
    expect(styles(head)).toHaveLength(1);
    expect(doc.querySelectorAll('#ztts-player-toggle')).toHaveLength(1);
    expect(doc.querySelectorAll('#ztts-player-frame')).toHaveLength(1);
    successor.dispose({ handBack: true });
  });

  it("hands the reader back on a disable or uninstall: nothing of the Player's stays", () => {
    const { deps } = setup();
    const { reader, doc, head } = fakeReader();
    const player = createPluginPlayer(deps);
    player.attach(reader);
    player.dispose({ handBack: true });
    expect(styles(head)).toHaveLength(0);
    expect(toggleOf(doc)).toBeNull();
    expect(frameOf(doc)).toBeNull();
  });

  it("keeps Zotero's popups over it: the frame sits under them, and the Top bar moves the Appearance popup below itself (#164)", async () => {
    const { deps } = setup();
    const { reader, doc, head } = fakeReader();
    const player = createPluginPlayer(deps);
    player.attach(reader);
    expect(frameOf(doc).style.cssText).toContain('z-index:35;');
    expect(styles(head)[0].textContent).not.toContain('.appearance-popup');
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(frameOf(doc).style.cssText).toContain('z-index:35;');
    expect(styles(head)[0].textContent).toContain('.appearance-popup { margin-top: 41px !important; }');
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(styles(head)[0].textContent).not.toContain('.appearance-popup');
    player.dispose({ handBack: true });
  });

  it('leaves the Appearance popup where Zotero puts it with the Bottom bar and the Floating panel (#164)', async () => {
    for (const layout of ['A', 'B']) {
      const { deps } = setup({ prefs: { 'extensions.zotero.zotero-tts.readAloud.playerLayout': layout } });
      const { reader, doc, head } = fakeReader();
      const player = createPluginPlayer(deps);
      player.attach(reader);
      toggleOf(doc).click();
      await vi.advanceTimersByTimeAsync(0);
      expect(frameOf(doc).hidden).toBe(false);
      expect(styles(head)[0].textContent).not.toContain('.appearance-popup');
      expect(styles(head)[0].textContent).not.toContain('.find-popup');
      player.dispose({ handBack: true });
    }
  });

  it("closes the Player's open menu on a click anywhere in the reader's own page: the toolbar, the sidebar, Zotero's popups (#213)", async () => {
    const { deps } = setup();
    const { reader, doc, win } = fakeReader();
    const player = createPluginPlayer(deps);
    player.attach(reader);
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    const sidebar = fakeElement('div');
    win.pointerdown(sidebar);
    // The Player closed: there is no menu to close, and no call is made
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    win.pointerdown(sidebar);
    expect(deps.closeMenu).toHaveBeenCalledTimes(1);
    expect(deps.closeMenu).toHaveBeenCalledWith(frameOf(doc).contentWindow);
    // Heard in the capture phase, so a widget that stops the click cannot keep the menu open
    expect(win.listeners.filter((l: any) => l.type === 'pointerdown').map((l: any) => l.capture)).toEqual([true]);
    player.dispose({ handBack: true });
    expect(win.listeners.filter((l: any) => l.type === 'pointerdown')).toEqual([]);
  });

  it("keeps closing the menu harmless when the Player's page cannot be reached (#213)", async () => {
    const { deps } = setup();
    deps.closeMenu.mockImplementation(() => { throw new Error('dead object'); });
    const { reader, doc, win } = fakeReader();
    const player = createPluginPlayer(deps);
    player.attach(reader);
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(() => win.pointerdown(fakeElement('div'))).not.toThrow();
    expect(deps.error).toHaveBeenCalled();
    player.dispose({ handBack: true });
  });

  it.each([false, true])('keeps a blocked heart separate from playback failure=%s (#504)', async failed => {
    const { reader, doc } = fakeReader();
    const { deps } = setup();
    let send!: (action: string, value?: unknown) => void;
    let shown: { error: string | null; retry: string | null } | undefined;
    const player = createPluginPlayer({
      ...deps,
      snapshot: () => ({ ...snapshot(true), error: failed ? 'Playback failed' : null, retry: failed ? 'playback' : 'catalog' }),
      exportCommand: (_, command) => { send = command; },
      command: async (_, action) => { if (action === 'favorite') throw new Error('Voice in use'); },
      update: (_, json) => { shown = JSON.parse(json); return true; },
    });
    player.attach(reader);
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(60);
    send('favorite', 'azure::ava');
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.notice).toHaveBeenCalledWith(reader, 'Voice in use');
    expect(shown).toMatchObject(failed ? { error: 'Playback failed', retry: 'playback' } : { error: 'Voice in use', retry: null });
    player.dispose();
  });

  it('starts closed over a reading its predecessor left open, and its button carries the reading on', async () => {
    const { deps, state } = setup();
    state.opened = true;
    const { reader, doc } = fakeReader();
    const player = createPluginPlayer(deps);
    player.attach(reader);
    await vi.advanceTimersByTimeAsync(500);
    expect(frameOf(doc).hidden).toBe(true);
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.command).toHaveBeenCalledWith(reader, 'open', undefined);
    expect(frameOf(doc).hidden).toBe(false);
    player.dispose({ handBack: true });
  });
});

describe('Player geometry and recovery', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('keeps a dragged Floating panel reachable after expansion and resize (#337)', async () => {
    const { deps } = setup({ prefs: { 'extensions.zotero.zotero-tts.readAloud.playerLayout': 'B' } });
    const { reader, doc, win } = fakeReader();
    let move!: (dx: number, dy: number) => void, resize!: (height: number) => void;
    const player = createPluginPlayer({ ...deps,
      exportFloating: (_, fn) => { move = fn; }, exportResize: (_, fn) => { resize = fn; },
    });
    player.attach(reader);
    toggleOf(doc).click();
    await vi.advanceTimersByTimeAsync(60);
    const frame = frameOf(doc);
    frame.getBoundingClientRect = () => ({ left: parseFloat(frame.style.left), top: parseFloat(frame.style.top), width: 300, height: parseFloat(frame.style.height) });
    resize(108);
    move(1400, 900);
    expect(frame.style.top).toBe('692px');
    resize(202);
    expect(frame.style.top).toBe('598px');
    win.innerWidth = 800;
    win.innerHeight = 600;
    win.listeners.find((l: { type: string }) => l.type === 'resize')!.fn({});
    expect(frame.style.left).toBe('500px');
    expect(frame.style.top).toBe('398px');
    player.dispose();
  });

  it('offers Settings instead of an empty Player on a disabled or signed-out opening (#398)', async () => {
    for (const reason of ['disabled','signed-out'] as const) {
      const { deps } = setup();
      const { reader, doc } = fakeReader();
      const offerSettings = vi.fn();
      const player = createPluginPlayer({ ...deps, emptyCatalog: () => reason, offerSettings });
      player.attach(reader);
      toggleOf(doc).click();
      expect(offerSettings).toHaveBeenCalledWith(reader, expect.any(String), 'Open OpenReader settings', 'Cancel');
      expect(player.isOpen(reader)).toBe(false);
      expect(deps.command).not.toHaveBeenCalled();
      player.dispose();
    }
  });

  it('waits for completed empty discovery and offers recovery once (#398)', async () => {
    const { deps, state } = setup();
    const { reader } = fakeReader();
    let ready = false;
    const offerSettings = vi.fn();
    const player = createPluginPlayer({ ...deps, snapshot: () => ({ ...snapshot(state.opened), active: false }),
      emptyCatalog: () => ready ? 'empty' : null, offerSettings });
    player.attach(reader);
    state.opened = true;
    await vi.advanceTimersByTimeAsync(300);
    expect(offerSettings).not.toHaveBeenCalled();
    ready = true;
    await vi.advanceTimersByTimeAsync(750);
    expect(deps.command).toHaveBeenCalledWith(reader, 'close');
    expect(offerSettings).toHaveBeenCalledTimes(1);
    expect(player.isOpen(reader)).toBe(false);
    player.dispose();
  });
});

describe('Stop during a Position pull (#507)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function tab() {
    const { reader, doc } = fakeReader();
    const { ReadAloudManager } = loadZoteroReadAloud();
    const segments = vi.fn();
    const manager = new ReadAloudManager({ onRequestSegments: segments, onStateChange() {} });
    manager._voice = { id: 'system::sam', language: 'en-US', segmentGranularity: 'sentence' };
    const state = { popupOpen: false };
    const close = vi.fn(() => { state.popupOpen = false; manager.deactivate(); });
    const internal = {
      _readAloudManager: manager, _state: { readAloudState: state },
      startReadAloudAtPosition() { state.popupOpen = true; manager.activate(); },
      toggleReadAloudPopup: close,
    };
    return { reader: { ...reader, _internalReader: internal }, doc, manager, segments, close };
  }

  it.each(['toolbar', 'hidden paused', 'keyboard', 'toolbar close', 'activated', 'superseded'])(
    'closes and counts each Player once with a held lookup — %s', async mode => {
      const a = tab(), b = tab();
      const readers = () => [a.reader, b.reader];
      const native = createPlayerStop({ readers });
      if (mode === 'hidden paused') {
        b.manager.activate();
        b.manager.pause();
      }
      const start = createReadingStart({
        readers, ownsCatalog: () => true, choice: () => ({ id: 'system::sam', lang: 'en' }),
        catalog: () => null, report() {}, error(error) { throw error; },
      });
      for (const reader of readers()) start.attach(reader);
      const { deps } = setup();
      const toasts: number[] = [];
      let release!: () => void;
      const lookup = new Promise<void>(resolve => { release = resolve; });
      const keys = createReadAloudShortcuts({
        prefs: deps.prefs, getBindings: () => DEFAULTS.shortcuts, getManager: () => a.manager,
        canReadAloud: () => true, prepareStart: start.prepare,
        startReadAloud: () => a.reader._internalReader.startReadAloudAtPosition(),
        resumeLastPosition(reader) {
          const token = start.token(reader);
          void lookup.then(() => {
            if (start.current(reader, token)) start.continueAt(reader, () => a.reader._internalReader.startReadAloudAtPosition());
          });
          return true;
        },
        anyPlayerOpen: () => start.hasPending() || native.open().length > 0 || player.visibleReaders().length > 0,
        stopAllPlayers() {
          start.cancelAll();
          return new Set([...native.stopAll(), ...player.closeStopped()]).size;
        },
        showStopToast: (_, count) => toasts.push(count),
      });
      const controller = createPlayerController({
        prefs: deps.prefs, labels: () => ({}), followMode: () => 'A', hasSavedVoice: () => true,
        clone: (_, value) => value, message: key => key, start: keys.smartPlay, close: r => r._internalReader.toggleReadAloudPopup(false),
        togglePaused() {}, rememberSpeed() {}, follow() {}, navigate() {}, manual() {}, anyReading: () => false,
      });
      const player = createPluginPlayer({ ...deps, ...controller });
      const press = (code: string) => keys.handleKeyDown({
        code, key: code === 'Space' ? ' ' : 'S', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false,
        preventDefault() {}, stopPropagation() {},
      }, () => a.reader);
      try {
        for (const reader of readers()) player.attach(reader);
        if (mode === 'keyboard') expect(press('Space')).toBe(true);
        else toggleOf(a.doc).click();
        await vi.advanceTimersByTimeAsync(300);
        expect(player.isOpen(a.reader)).toBe(mode !== 'keyboard');
        expect(frameOf(b.doc).hidden).toBe(true);
        expect(start.hasPending()).toBe(true);
        expect(a.segments).not.toHaveBeenCalled();
        if (mode === 'activated') {
          release();
          await vi.advanceTimersByTimeAsync(300);
          expect(a.manager.active).toBe(true);
        }
        if (mode === 'superseded') start.cancel(a.reader);
        if (mode === 'toolbar close') toggleOf(a.doc).click();
        else expect(press('KeyS')).toBe(true);
        expect(player.visibleReaders()).toEqual([]);
        expect(frameOf(a.doc).hidden).toBe(true);
        expect(start.hasPending()).toBe(false);
        release();
        await vi.advanceTimersByTimeAsync(550);
        expect(frameOf(a.doc).hidden).toBe(true);
        expect(toggleOf(a.doc).getAttribute('aria-expanded')).toBe('false');
        expect(a.segments).toHaveBeenCalledTimes(mode === 'activated' ? 1 : 0);
        expect(a.close).toHaveBeenCalledTimes(mode === 'activated' || mode === 'toolbar close' ? 1 : 0);
        expect(b.close).toHaveBeenCalledTimes(mode === 'hidden paused' ? 1 : 0);
        expect(native.open()).toEqual([]);
        expect(toasts).toEqual(mode === 'toolbar close' ? [] : [mode === 'hidden paused' ? 2 : mode === 'keyboard' ? 0 : 1]);
        expect(press('KeyS')).toBe(false);
        toggleOf(a.doc).click();
        await vi.advanceTimersByTimeAsync(300);
        expect(frameOf(a.doc).hidden).toBe(false);
        expect(a.manager.active).toBe(true);
      } finally {
        player.dispose();
        start.dispose();
      }
    });
});
