import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPluginPlayer } from '../../src/ui/player';
import type { PlayerSnapshot } from '../../src/read-aloud/player-controller';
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
        el.contentWindow = {};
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

describe('the Player, the only player (#134)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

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
    win.ResizeObserver = class { constructor() { throw new Error('no ResizeObserver here'); } };
    const player = createPluginPlayer(deps);
    player.attach(reader);
    state.opened = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(deps.command).toHaveBeenCalledWith(reader, 'close');
    expect(deps.notice).toHaveBeenCalledWith(reader, t('ztts-player-failed'));
    player.dispose({ handBack: true });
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

  it('closes a reading opened by any other way into a reader whose frame never loaded, once', async () => {
    const { deps, state } = setup();
    const { reader, doc } = fakeReader({ frameLoads: false });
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
