import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { localeReader } from '../read-aloud/locale-reader';
import { t } from '../../src/core/l10n';

/**
 * The Player's own page (addon/content/player.js + player-controls.js) runs
 * in an iframe that the host stretches to 460 px while a menu is open
 * (zttsResizePreview). Only its own document hears a click on it. A click in
 * the reader's view, a sibling document, reaches it as a lost focus (the
 * focused element's focusout, then the window's blur); a click on the
 * reader's toolbar or sidebar reaches it not at all, and the host closes the
 * menu through zttsClosePopover instead (issue #213).
 */
class El {
  children: El[] = [];
  parent: El | null = null;
  className = '';
  textContent = '';
  title = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  scrollTop = 0;
  offsetWidth = 305;
  onclick: unknown;
  oninput?: () => void;
  value = '';
  set innerHTML(markup: string) {
    if (markup.includes('class="range-title"')) {
      this.replaceChildren(new El('strong'), new El('input', '', this.focusTarget), new El('div', 'presets'));
    }
  }
  constructor(public tag: string, className = '', public focusTarget?: { active: El | null }) {
    this.className = className;
  }
  classList = {
    add: (...names: string[]) => {
      this.className = [...new Set([...this.className.split(' ').filter(Boolean), ...names])].join(' ');
    },
    contains: (name: string) => this.className.split(' ').includes(name),
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classList.contains(name);
      this.className = this.className.split(' ').filter((n) => n && n !== name).concat(on ? [name] : []).join(' ');
    },
  };
  setAttribute(name: string, value: unknown) {
    this.attrs.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  append(...nodes: El[]) {
    for (const node of nodes) {
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes: El[]) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  contains(node: El | null): boolean {
    return !!node && (node === this || this.children.some((child) => child.contains(node)));
  }
  all(): El[] {
    return this.children.flatMap((child) => [child, ...child.all()]);
  }
  querySelector(selector: string): El | null {
    return this.all().find((el) => el.is(selector)) ?? null;
  }
  querySelectorAll(selector: string): El[] {
    return this.all().filter((el) => el.is(selector));
  }
  is(selector: string) {
    return selector.startsWith('.') ? this.classList.contains(selector.slice(1)) : this.tag === selector;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 100, bottom: 34, width: 100, height: 34 };
  }
  focus() {
    if (this.focusTarget) this.focusTarget.active = this;
  }
}

/** The real Player page scripts over a minimal DOM; only the host's resize callback is a stand-in. */
function loadPlayer(layout: 'top' | 'A') {
  const focus = { active: null as El | null };
  const make = (tag: string, className = '') => new El(tag, className, focus);
  const body = make('body');
  const fixed = new Map<string, El>();
  const fixedEl = (selector: string, tag = 'div', className = '') => {
    const el = make(tag, className);
    fixed.set(selector, el);
    return el;
  };
  for (const selector of ['#player-root', '.play', '.options-toggle', '.mode', '.layout-menu', '.replacements', '.status-button', '.player', '.remaining-time', '.voice-group']) fixedEl(selector);
  const pickers = ['provider', 'locale', 'voice'].map((key) => {
    const button = fixedEl(`[data-pick="${key}"]`, 'button');
    button.dataset.pick = key;
    button.append(make('span', 'value'), make('span', 'time-left'));
    return button;
  });
  for (const key of ['speed', 'volume']) {
    const button = fixedEl(`[data-adjust="${key}"]`, 'button');
    button.dataset.adjust = key;
    button.append(make('span', 'adjust-value'));
  }
  const groups: Record<string, El[]> = {
    '[data-pick]': pickers,
    '[data-adjust]': [fixed.get('[data-adjust="speed"]')!, fixed.get('[data-adjust="volume"]')!],
    '[data-navigate]': [],
  };

  const listeners = { document: new Map<string, Array<(event: any) => void>>(), window: new Map<string, Array<(event: any) => void>>() };
  const listen = (where: 'document' | 'window') => (type: string, fn: (event: any) => void) => {
    listeners[where].set(type, [...(listeners[where].get(type) ?? []), fn]);
  };
  const document = {
    body,
    get activeElement() {
      return focus.active;
    },
    createElement: (tag: string) => make(tag),
    querySelector: (selector: string) => fixed.get(selector) ?? body.querySelector(selector),
    querySelectorAll: (selector: string) => groups[selector] ?? body.querySelectorAll(selector),
    addEventListener: listen('document'),
  };
  const heights: number[] = [];
  const sandbox: Record<string, unknown> = {
    document,
    location: { search: `?embedded=1&variant=${layout}` },
    URLSearchParams,
    innerWidth: 1200,
    innerHeight: 460,
    addEventListener: listen('window'),
    zttsResizePreview: (height: number) => heights.push(height),
  };
  sandbox.window = sandbox;
  const context = createContext(sandbox);
  for (const file of ['player.js', 'player-controls.js']) runInContext(readFileSync(new URL(`../../addon/content/${file}`, import.meta.url), 'utf8'), context);

  const fire = (where: 'document' | 'window', type: string, event: Record<string, unknown> = {}) => {
    for (const fn of listeners[where].get(type) ?? []) fn({ type, ...event });
  };
  const update = (state: Record<string, unknown>) => (sandbox.zttsUpdate as (json: string) => void)(JSON.stringify(state));
  update({
    provider: 'p', locale: 'en', voice: 'v1', speed: 1, volume: 100, automatic: true, playing: false, active: true,
    providers: [{ value: 'p', label: 'P' }], locales: [{ value: 'en', label: 'English' }],
    voices: [{ value: 'v1', label: 'Voice 1' }, { value: 'v2', label: 'Voice 2' }], favorites: [],
  });
  const openVoiceList = () => (pickers[2].onclick as () => void)();
  /** What a click in the reader's view sends the Player: its focused element's focusout, then its window's blur, and no pointerdown. */
  const clickInTheView = () => {
    const focused = focus.active;
    focus.active = null;
    fire('document', 'focusout', { target: focused, relatedTarget: null });
    fire('window', 'blur');
  };
  const popover = () => body.querySelector('.popover');
  /** A click on the option labelled `label` in the open menu. */
  const pick = (label: string) => {
    const option = body.querySelectorAll('.option').find((el) => (el as unknown as { title: string }).title === label);
    if (!option) throw new Error(`no option ${label}`);
    (option.onclick as () => void)();
  };
  const openPicker = (key: 'provider' | 'locale' | 'voice') => (pickers[['provider', 'locale', 'voice'].indexOf(key)].onclick as () => void)();
  return { sandbox, body, heights, fire, update, pick, openPicker, focus, mode: fixed.get('.mode')!, play: fixed.get('.play')!, replacements: fixed.get('.replacements')!,
    status: fixed.get('.status-button')!, openVoiceList, clickInTheView,
    isOpen: () => !!popover(), menu: () => popover()?.getAttribute('aria-label') ?? null };
}

describe('an open Player menu and a click outside the Player (#213)', () => {
  for (const layout of ['top', 'A'] as const) {
    describe(`the ${layout === 'top' ? 'Top bar' : 'Bottom bar'}`, () => {
      it("opens, asks the host for 460 px, and a click on the Player's own page closes it", () => {
        const player = loadPlayer(layout);
        player.openVoiceList();
        expect(player.isOpen()).toBe(true);
        expect(player.heights.at(-1)).toBe(460);
        player.fire('document', 'pointerdown', { target: player.body });
        expect(player.isOpen()).toBe(false);
        expect(player.heights.at(-1)).toBe(34);
      });

      it('closes when the document is clicked, and gives the 460 px back', () => {
        const player = loadPlayer(layout);
        player.openVoiceList();
        player.clickInTheView();
        expect(player.isOpen(), 'the voice list is still open over the page').toBe(false);
        expect(player.heights.at(-1), 'the host frame is still 460 px tall').toBe(34);
      });

      it("closes when the host says the reader's own page was clicked, and gives the 460 px back", () => {
        const player = loadPlayer(layout);
        player.openVoiceList();
        (player.sandbox.zttsClosePopover as () => void)();
        expect(player.isOpen()).toBe(false);
        expect(player.heights.at(-1)).toBe(34);
      });

      it('asks the host for nothing when no menu is open', () => {
        const player = loadPlayer(layout);
        const asked = player.heights.length;
        player.clickInTheView();
        (player.sandbox.zttsClosePopover as () => void)();
        expect(player.heights).toHaveLength(asked);
      });
    });
  }
});

describe('a pick that leaves the Player without a voice (issue #224)', () => {
  const STATE = {
    provider: 'p', locale: 'en', voice: 'v1', speed: 1, volume: 100, automatic: true, playing: true, active: true, chooseVoice: false,
    providers: [{ value: 'p', label: 'P' }, { value: 'q', label: 'Q' }], locales: [{ value: 'en', label: 'English' }, { value: 'fr', label: 'French' }],
    voices: [{ value: 'v1', label: 'Voice 1' }, { value: 'v2', label: 'Voice 2' }], favorites: [],
  };

  it('grays Play out while no voice is chosen', () => {
    const player = loadPlayer('top');
    player.update(STATE);
    expect((player.play as unknown as { disabled: boolean }).disabled).toBe(false);
    player.update({ ...STATE, playing: false, voice: '', chooseVoice: true });
    expect((player.play as unknown as { disabled: boolean }).disabled).toBe(true);
  });

  it('opens the voice list after an entry pick that kept the language', () => {
    const player = loadPlayer('top');
    player.update(STATE);
    player.openPicker('provider');
    player.pick('Q');
    expect(player.isOpen()).toBe(false);
    player.update({ ...STATE, provider: 'q', playing: false, voice: '', chooseVoice: true });
    expect(player.menu()).toBe('Voice');
  });

  it('opens the language list when the entry has not the language', () => {
    const player = loadPlayer('top');
    player.update(STATE);
    player.openPicker('provider');
    player.pick('Q');
    player.update({ ...STATE, provider: 'q', locale: '', voices: [], playing: false, voice: '', chooseVoice: true });
    expect(player.menu()).toBe('Locale');
  });

  it('opens the voice list after a language pick', () => {
    const player = loadPlayer('top');
    player.update(STATE);
    player.openPicker('locale');
    player.pick('French');
    player.update({ ...STATE, locale: 'fr', playing: false, voice: '', chooseVoice: true });
    expect(player.menu()).toBe('Voice');
  });

  it('opens nothing after a pick of what is shown, nor later when the voice empties for another reason', () => {
    const player = loadPlayer('top');
    player.update(STATE);
    player.openPicker('provider');
    player.pick('P');
    player.update({ ...STATE, speed: 1.1 });
    player.update({ ...STATE, voice: '', chooseVoice: true });
    expect(player.isOpen()).toBe(false);
  });

  it('opens nothing for a voice pick', () => {
    const player = loadPlayer('top');
    player.update(STATE);
    player.openVoiceList();
    player.pick('Voice 2');
    player.update({ ...STATE, voice: 'v2' });
    expect(player.isOpen()).toBe(false);
  });
});

describe('the Replacements button (issue #237)', () => {
  it('closes an open menu and asks the host for the replacements window', () => {
    const player = loadPlayer('top');
    const sent: unknown[][] = [];
    player.sandbox.zttsCommand = (...args: unknown[]) => sent.push(args);
    player.openVoiceList();
    (player.replacements.onclick as () => void)();
    expect(player.isOpen()).toBe(false);
    expect(sent).toEqual([['replacements', undefined]]);
    expect(player.replacements.getAttribute('aria-label')).toBe('Replacements');
  });

  it('shows a skipped replacement on the ! after any error', () => {
    const player = loadPlayer('top');
    const status = player.status as unknown as { hidden: boolean; title: string };
    const base = {
      provider: 'p', locale: 'en', voice: 'v1', speed: 1, volume: 100, automatic: true, playing: true, active: true,
      providers: [{ value: 'p', label: 'P' }], locales: [{ value: 'en', label: 'English' }], voices: [{ value: 'v1', label: 'Voice 1' }], favorites: [],
    };
    player.update(base);
    expect(status.hidden).toBe(true);
    player.update({ ...base, warning: 'slow row' });
    expect([status.hidden, status.title]).toEqual([false, 'slow row']);
    player.update({ ...base, warning: 'slow row', error: 'failed' });
    expect(status.title).toBe('failed');
  });
});


it('shows partial automatic follow as mixed and clicks back to automatic', () => {
  const player = loadPlayer('top');
  const command = vi.fn();
  player.sandbox.zttsCommand = command;
  player.update({ followMode: 'P', automatic: false, providers: [], locales: [], voices: [], favorites: [] });
  expect(player.mode.textContent).toBe('P');
  expect(player.mode.getAttribute('aria-pressed')).toBe('mixed');
  (player.mode.onclick as () => void)();
  expect(command).toHaveBeenCalledWith('automatic', true);
});

it('keeps keyboard focus on the same choice or favorite across Player updates', () => {
  const player = loadPlayer('top');
  const providers = [{ value: 'local', label: 'Local' }, { value: 'system', label: 'System' }];
  const state = { providers, provider: 'local', locales: [], voices: providers, favorites: [], remaining: [{ text: '5 min' }] };
  player.update(state);
  player.openPicker('provider');
  player.body.querySelectorAll('.option')[1].focus();
  const send = vi.fn();
  player.sandbox.zttsCommand = send;
  player.update({ ...state, remaining: [{ text: '4 min' }] });
  const focused = player.focus.active!;
  expect(player.body.contains(focused)).toBe(true);
  (focused.onclick as () => void)();
  expect(send).toHaveBeenCalledWith('provider', 'system');

  player.openPicker('voice');
  player.body.querySelectorAll('.favorite-heart')[1].focus();
  player.update({ ...state, favorites: ['system'] });
  expect(player.focus.active).toBe(player.body.querySelectorAll('.favorite-heart')[0]);
});

it('offers Retry only for the operation named by the visible status (#504)', () => {
  const p = loadPlayer('top');
  const send = vi.fn();
  p.sandbox.zttsCommand = send;
  const voice = { value: 'azure::ava', label: 'Ava' };
  const state = { provider: 'azure', providers: [], voices: [voice], locales: [], favorites: [voice.value], active: true };
  p.update(state);
  p.openVoiceList();
  (p.body.querySelector('.favorite-heart')!.onclick as () => void)();
  expect(send).toHaveBeenCalledWith('favorite', voice.value);
  p.update({ ...state, error: 'Voice in use', retry: null });
  (p.status.onclick as () => void)();
  expect(p.body.querySelector('.error-message')?.textContent).toBe('Voice in use');
  expect(p.body.querySelector('.retry')).toBeNull();
  for (const retry of ['catalog', 'start', 'playback']) {
    p.update({ ...state, error: 'Failed ' + retry, retry });
    if (!p.isOpen()) (p.status.onclick as () => void)();
    expect(p.body.querySelector('.error-message')?.textContent).toBe('Failed ' + retry);
    (p.body.querySelector('.retry')!.onclick as () => void)();
    expect(send).toHaveBeenLastCalledWith('retry', retry);
  }
});

it('updates the open status on failure and closes it on recovery (#364)', () => {
  const p = loadPlayer('top');
  const state = { providers: [], voices: [], locales: [], favorites: [] };
  p.update({ ...state, loading: true });
  (p.status.onclick as () => void)();
  p.update({ ...state, error: 'Cannot reach Azure' });
  expect(p.body.querySelector('.error-message')?.textContent).toBe('Cannot reach Azure');
  expect(p.body.querySelector('.retry')).not.toBeNull();
  p.update({ ...state, voices: [{ value: 'x', label: 'X' }] });
  expect(p.isOpen()).toBe(false);
});

it('requires a Provider before Language and distinguishes a missing language from an empty catalog (#363)', () => {
  const p = loadPlayer('top');
  const state = { provider: '', providers: [{ value: 'p', label: 'P' }], locales: [{ value: 'en', label: 'English' }], voices: [], favorites: [] };
  p.update(state);
  const { document } = p.sandbox as unknown as { document: Document };
  const button = document.querySelector<HTMLButtonElement>('[data-pick="locale"]')!;
  expect(button.disabled).toBe(true);
  p.update({ ...state, provider: 'p', chooseVoice: true });
  expect(button.disabled).toBe(false);
  expect((p.status as unknown as HTMLElement).hidden).toBe(true);
});

it('disables Voice without a Provider even with stale rows, then shows both OpenRouter groups (#455)', () => {
  const p = loadPlayer('top');
  const { document } = p.sandbox as unknown as { document: Document };
  const button = document.querySelector<HTMLButtonElement>('[data-pick="voice"]')!;
  const voices = ['fish-audio/s3-pro', 'fish-audio/s3-pro:free'].map(model => ({
    value: 'openrouter::' + model + '#amy', label: model + ' · Amy', model, speaker: 'Amy',
  }));
  const state = { provider: '', providers: [{ value: 'openrouter', label: 'OpenRouter' }],
    locales: [{ value: 'en-US', label: 'English' }], voices, favorites: [] };
  p.update(state);
  expect(button.disabled).toBe(true);
  p.update({ ...state, provider: 'openrouter', locale: 'en-US', chooseVoice: true });
  expect(button.disabled).toBe(false);
  p.openVoiceList();
  expect(p.body.querySelectorAll('.model-toggle')).toHaveLength(2);
  expect(p.body.querySelectorAll('.model-price')).toHaveLength(2);
});

it('expands OpenRouter Models and searches their voices without changing the document on browse', () => {
  const player = loadPlayer('top');
  const send = vi.fn();
  player.sandbox.zttsCommand = send;
  const voices = ['first/speech', 'second/speech'].map(model => ({
    value: model + '/eve', label: model + ' · eve', model, speaker: 'eve',
  }));
  player.update({ provider: 'openrouter', locale: 'mul', voices, providers: [], locales: [], favorites: [] });
  player.openVoiceList();
  expect(player.body.querySelectorAll('.model-toggle')).toHaveLength(2);
  expect(player.body.querySelectorAll('.option')).toHaveLength(0);
  const first = player.body.querySelector('.model-toggle')!;
  (first.onclick as () => void)();
  expect(player.body.querySelectorAll('.option')).toHaveLength(1);
  expect(send).not.toHaveBeenCalled();
  const search = player.body.querySelector('input') as unknown as { value: string; oninput(): void };
  search.value = 'eve'; search.oninput();
  expect(player.body.querySelectorAll('.option')).toHaveLength(2);
  search.value = 'second'; search.oninput();
  expect(player.body.querySelectorAll('.option')).toHaveLength(1);
  (player.body.querySelector('.model-price')!.onclick as () => void)();
  expect(send).toHaveBeenCalledWith('model-price', 'second/speech/eve');
  (player.body.querySelector('.option')!.onclick as () => void)();
  expect(send).toHaveBeenCalledWith('voice', 'second/speech/eve');
});

it('lists speakers directly for one OpenRouter Model and keeps the pricing action', () => {
  const player = loadPlayer('top');
  const send = vi.fn();
  player.sandbox.zttsCommand = send;
  const model = 'fish-audio/s3-pro:free';
  const voice = { value: 'openrouter::' + model + '#speaker', label: 'Narrator', speaker: 'Narrator', model };
  player.update({ provider:'openrouter', openRouterModel:model, locale:'mul', voices:[voice], providers:[], locales:[], favorites:[] });
  player.openVoiceList();
  expect(player.body.querySelectorAll('.model-toggle')).toHaveLength(0);
  const option = player.body.querySelector('.option')!;
  expect(option.textContent).toBe('Narrator');
  (option.onclick as () => void)();
  expect(send).toHaveBeenCalledWith('voice', voice.value);
});

it('does not retarget a focused Retry when the visible failure changes (#504)', () => {
  const p = loadPlayer('top');
  const state = { providers: [], locales: [], voices: [], favorites: [] };
  p.update({ ...state, error: 'Listing failed', retry: 'catalog' });
  (p.status.onclick as () => void)();
  const previous = p.body.querySelector('.retry')!;
  previous.focus();
  p.update({ ...state, error: 'Listing failed', retry: 'catalog', volume: 60 });
  expect(p.body.querySelector('.retry')).toBe(previous);
  p.update({ ...state, error: 'Playback failed', retry: 'playback' });
  expect(p.body.contains(previous)).toBe(false);
  expect(p.body.querySelector('.retry')).not.toBeNull();
});

it('sends numeric speed changes from the slider and presets while Play waits (#506)', () => {
  const p = loadPlayer('top');
  const send = vi.fn();
  p.sandbox.zttsCommand = send;
  p.update({ providers: [], voices: [], locales: [], favorites: [], active: false,
    waitingForVoice: 'Loading Azure', speed: 1.2, volume: 100 });
  expect((p.play as unknown as HTMLButtonElement).disabled).toBe(true);
  const doc = p.sandbox.document as { querySelector(selector: string): El & { disabled?: boolean } };
  const control = doc.querySelector('[data-adjust="speed"]');
  expect(control.disabled).toBeFalsy();
  (control.onclick as () => void)();
  const slider = p.body.querySelector('input')!;
  slider.value = '1.25';
  slider.oninput!();
  const preset = p.body.querySelector('.presets')!.children.find(b => b.textContent === '1.50×')!;
  (preset.onclick as () => void)();
  expect(send.mock.calls).toEqual([['speed', 1.25], ['speed', 1.5]]);
});

describe('Retry beside a saved Standard Voice (#528)', () => {
  const azureError = t('ztts-player-voice-list-unreachable', { provider: 'Azure' });
  function connect(f: ReturnType<typeof localeReader>) {
    const page = loadPlayer('top');
    let sent: Promise<void> | undefined;
    const update = () => page.update({ ...f.state(), strings: { retry: t('ztts-player-retry') } });
    page.sandbox.zttsCommand = (action: string, value?: string) => { sent = f.command(action, value); };
    update();
    return {
      update,
      status() {
        if (!page.isOpen()) (page.status.onclick as () => void)();
        const retry = page.body.querySelector('.retry')!;
        expect(retry.textContent).toBe(t('ztts-player-retry'));
        return { message: page.body.querySelector('.error-message')?.textContent,
          operation: retry.dataset.operation, click: retry.onclick as () => void };
      },
      async click(button: () => void) {
        sent = undefined;
        button();
        expect(sent).toBeDefined();
        await sent;
        await f.clock.advance(5);
        update();
      },
      isOpen: page.isOpen,
      play: () => {
        expect((page.play as unknown as HTMLButtonElement).disabled).toBe(false);
        (page.play.onclick as () => void)();
      },
    };
  }

  it.each(['recovered', 'still missing', 'returns on Retry', 'no previous Play'])('retries the Azure listing without starting speech, UK Voice case: %s', async mode => {
    const locales = ['en-US'];
    const f = localeReader('en-GB', locales, { azureFavorite: true });
    await f.refresh();
    const page = connect(f);
    if (mode !== 'no previous Play') {
      await page.click(page.play);
      expect(f.problem()).toEqual({ kind: 'unavailable', id: 'b' });
      expect(f.pending()).toBeNull();
    }
    expect(f.speech).toEqual([]);
    if (mode === 'recovered' || mode === 'no previous Play') locales.push('en-GB');
    await f.refresh();
    page.update();
    const retry = page.status();
    expect(retry.message).toBe(azureError);
    expect.soft(retry.operation).toBe('catalog');
    const before = mode === 'no previous Play' ? 2 : 3;
    expect([f.listings(), f.azureListings()]).toEqual([before, before]);
    if (mode === 'returns on Retry') locales.push('en-GB');
    await page.click(retry.click);
    expect.soft(f.speech).toEqual([]);
    expect.soft([f.listings(), f.azureListings()]).toEqual([before + 1, before + 1]);
    expect(f.manager.active).toBe(false);
    if (mode === 'still missing') {
      expect(f.problem()).toEqual({ kind: 'unavailable', id: 'b' });
      expect(f.state().voice).toBe('');
    } else {
      expect(f.problem()).toBeNull();
      expect(f.state()).toMatchObject({ voice: 'b', locale: 'en-GB', playing: false });
      await page.click(page.play);
      expect(f.speech).toEqual(['en-GB', 'en-GB', 'en-GB']);
      expect(f.manager.selectedVoiceID).toBe('b');
    }
  });

  it.each(['refresh', 'Retry'])('keeps the missing UK error until the exact choice returns on %s', async action => {
    const locales = ['en-US'];
    const f = localeReader('en-GB', locales);
    await f.play();
    const page = connect(f);
    const retry = page.status();
    expect(retry).toMatchObject({ message: t('ztts-document-voice-unavailable', { voice: 'B' }), operation: 'start' });
    await f.refresh();
    page.update();
    expect(page.status().operation).toBe('start');
    expect(f.speech).toEqual([]);
    locales.push('en-GB');
    if (action === 'refresh') {
      await f.refresh();
      page.update();
      expect(page.isOpen()).toBe(false);
      expect(f.state()).toMatchObject({ active: false, error: null, voice: 'b', locale: 'en-GB' });
      await page.click(retry.click);
      expect(f.speech).toEqual([]);
    } else {
      await page.click(retry.click);
      expect(f.speech).toEqual(['en-GB']);
      expect(f.manager.active).toBe(true);
    }
    expect(f.listings()).toBe(3);
    expect(f.problem()).toBeNull();
  });

  it('distinguishes the same connection error from two different sources', async () => {
    const locales = ['en-US'];
    const f = localeReader('en-GB', locales, { azureFavorite: true, failFirstZoteroList: true });
    await f.play();
    const page = connect(f);
    expect(page.status()).toMatchObject({
      message: t('ztts-player-voice-list-unreachable', { provider: 'Zotero' }), operation: 'start',
    });
    await f.refresh();
    page.update();
    expect(f.problem()).toEqual({ kind: 'unreachable', source: 'zotero' });
    const retry = page.status();
    expect(retry).toMatchObject({ message: azureError, operation: 'catalog' });
    locales.push('en-GB');
    await page.click(retry.click);
    expect(f.problem()).toBeNull();
    expect(f.speech).toEqual([]);
    expect([f.listings(), f.azureListings()]).toEqual([3, 3]);
  });

  it('does not honor a stale start button after the UK Voice returns and Azure fails', async () => {
    const locales = ['en-US'];
    const f = localeReader('en-GB', locales, { azureFavorite: true });
    f.setAzureOffline(false);
    await f.play();
    const page = connect(f);
    const stale = page.status();
    expect(stale.operation).toBe('start');
    expect(f.problem()).toEqual({ kind: 'unavailable', id: 'b' });
    locales.push('en-GB');
    f.setAzureOffline(true);
    await f.refresh();
    // The old page can send its last command before the host's next poll.
    await page.click(stale.click);
    expect(f.speech).toEqual([]);
    expect(f.problem()).toBeNull();
    expect(page.status()).toMatchObject({ message: azureError, operation: 'catalog' });
    expect([f.listings(), f.azureListings()]).toEqual([2, 2]);
  });

  it.each([false, true])('keeps a pending Play distinct from a catalog Retry, expired = %s', async expired => {
    let release!: () => void;
    const waitForZotero = new Promise<void>(resolve => { release = resolve; });
    const f = localeReader('en-GB', ['en-GB'], { azureFavorite: true, waitForZotero, timeoutMs: 30 });
    await f.play();
    expect(f.pending()).toBe('b');
    if (expired) await f.clock.advance(30);
    const page = connect(f);
    const retry = page.status();
    expect(retry.message).toBe(azureError);
    expect.soft(retry.operation).toBe('catalog');
    const clicked = page.click(retry.click);
    await f.clock.advance(1);
    expect.soft(f.pending()).toBe(expired ? null : 'b');
    expect(f.speech).toEqual([]);
    release();
    await clicked;
    expect.soft([f.listings(), f.azureListings()]).toEqual([2, 2]);
    expect(f.speech).toEqual(expired ? [] : ['en-GB', 'en-GB', 'en-GB']);
    if (expired) {
      f.setAzureOffline(false);
      await f.refresh();
      page.update();
      expect(page.status()).toMatchObject({ message: t('ztts-player-voice-list-timeout', { provider: 'Zotero' }), operation: 'start' });
      expect(f.speech).toEqual([]);
    }
  });
});

it('explains temporary M in the tooltip and accessible label without changing the button action (#664)', () => {
  const player = loadPlayer('top');
  const base = { followMode: 'M', automatic: false, providers: [], locales: [], voices: [], favorites: [],
    strings: { manual: 'Manual', temporaryManual: 'Resumes when visible' } };
  player.update({ ...base, temporaryManual: true });
  expect(player.mode.textContent).toBe('M');
  expect(player.mode.title).toBe('Resumes when visible');
  expect(player.mode.getAttribute('aria-label')).toBe(player.mode.title);
  player.update({ ...base, temporaryManual: false });
  expect(player.mode.title).toBe('Manual');
});
