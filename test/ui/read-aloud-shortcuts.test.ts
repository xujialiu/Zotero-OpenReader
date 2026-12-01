import { describe, expect, it, vi } from 'vitest';
import { HIGHLIGHT_SWITCH_PREFS } from '../../src/core/highlight-level';
import { READ_ALOUD_VOICES_PREF } from '../../src/core/read-aloud-speed';
import { VOLUME_PREF } from '../../src/core/read-aloud-volume';
import { PREF_PREFIX, type PrefsBackend } from '../../src/core/settings';
import { readGlobalSpeed, readMemory, SPEED_PERCENT_PREF, writeMemory } from '../../src/read-aloud/read-aloud-memory';
import {
  arrowKeyBelongsToWidget,
  createReadAloudShortcuts,
  deepActiveElement,
  isEditableTarget,
  isSpeaking,
  pickReader,
  type ReadAloudManagerLike,
  type ShortcutKeyEvent,
  type ReadAloudShortcutsDeps,
} from '../../src/ui/read-aloud-shortcuts';

function fakePrefs(initial: Record<string, unknown> = {}): PrefsBackend & { store: Record<string, unknown> } {
  const store = { ...initial };
  return {
    store,
    get: (k) => store[k],
    set: (k, v) => {
      store[k] = v;
    },
  };
}

function fakeManager() {
  const m = {
    active: true,
    speed: 1,
    lang: 'en' as string | null,
    selectedVoiceID: 'voice-1' as string | null,
    paused: false,
    setSpeed: vi.fn((speed: number, _persist?: boolean) => {
      m.speed = speed;
    }),
    skipBack: vi.fn((_granularity: 'sentence' | 'paragraph', _accelerate?: boolean) => {}),
    skipAhead: vi.fn((_granularity: 'sentence' | 'paragraph', _accelerate?: boolean) => {}),
  };
  return m satisfies ReadAloudManagerLike;
}

function keyEvent(partial: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent {
  return {
    key: 'C',
    code: 'KeyC',
    ctrlKey: false,
    altKey: false,
    shiftKey: true,
    metaKey: false,
    repeat: false,
    defaultPrevented: false,
    target: { tagName: 'DIV' },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...partial,
  };
}

const BINDINGS = {
  speedReset: 'Shift+Z',
  speedDown: 'Shift+X',
  speedUp: 'Shift+C',
  volumeDown: 'Shift+ArrowDown',
  volumeUp: 'Shift+ArrowUp',
  previousSentence: 'ArrowLeft',
  nextSentence: 'ArrowRight',
  previousParagraph: 'Shift+ArrowLeft',
  nextParagraph: 'Shift+ArrowRight',
  startFromSelection: 'Shift+Space',
  returnToSpoken: 'Shift+Enter',
  goToReadingPosition: 'Shift+R',
  toggleFollowing: 'Shift+M',
  toggleOptions: 'Shift+O',
  cyclePlayerLayout: 'Shift+P',
  stopReading: 'Shift+S',
  toggleWordHighlight: 'Shift+W',
  toggleAutoScroll: 'Shift+A',
  previousVoice: 'Shift+,',
  nextVoice: 'Shift+.',
  highlightSentence: 'Shift+H',
  underlineSentence: 'Shift+U',
};
const voicesPref = (prefs: { store: Record<string, unknown> }) => JSON.parse(prefs.store[READ_ALOUD_VOICES_PREF] as string);

function setup(over: Partial<ReadAloudShortcutsDeps> = {}) {
  const prefs = fakePrefs();
  const manager = fakeManager();
  const reader = { id: 'reader' };
  const showToast = vi.fn();
  const showVolumeToast = vi.fn();
  const lockPosition = vi.fn();
  const canReadAloud = vi.fn(() => true);
  const hasSelection = vi.fn(() => false);
  const startReadAloud = vi.fn();
  const togglePaused = vi.fn();
  const emitState = vi.fn();
  const forgetViewState = vi.fn();
  const resumeLastPosition = vi.fn(() => true);
  const optionsButton = { click: vi.fn() };
  const findOptionsButton = vi.fn((_reader: unknown) => optionsButton as { click(): void } | null);
  const rememberSpeed = vi.fn((_speed: number) => {});
  // The stop key's players (issue #71): two open, both closed by a press
  const anyPlayerOpen = vi.fn(() => true);
  const stopAllPlayers = vi.fn(() => 2);
  const showStopToast = vi.fn((_reader: unknown, _count: number, _doc: unknown) => {});
  // The highlight key (issue #67): the toast and what the manager's active word timestamp is
  const showHighlightToast = vi.fn((_reader: unknown, _levels: unknown, _timing: string) => {});
  const wordTiming = vi.fn((_reader: unknown): 'real' | 'stand-in' | 'none' => 'real');
  const log = vi.fn();
  const shortcuts = createReadAloudShortcuts({
    getBindings: () => BINDINGS,
    prefs,
    getManager: () => manager,
    showToast,
    showVolumeToast,
    lockPosition,
    canReadAloud,
    hasSelection,
    startReadAloud,
    togglePaused,
    emitState,
    forgetViewState,
    resumeLastPosition,
    findOptionsButton,
    rememberSpeed,
    anyPlayerOpen,
    stopAllPlayers,
    showStopToast,
    showHighlightToast,
    wordTiming,
    log,
    ...over,
  });
  return {
    shortcuts,
    prefs,
    manager,
    reader,
    showToast,
    showVolumeToast,
    lockPosition,
    canReadAloud,
    hasSelection,
    rememberSpeed,
    startReadAloud,
    togglePaused,
    emitState,
    forgetViewState,
    resumeLastPosition,
    optionsButton,
    findOptionsButton,
    anyPlayerOpen,
    stopAllPlayers,
    showStopToast,
    showHighlightToast,
    wordTiming,
    log,
    resolve: () => reader,
  };
}

describe('handleKeyDown', () => {
  it('ignores keys that match no binding, without touching the event', () => {
    const { shortcuts, manager, resolve } = setup();
    const event = keyEvent({ key: 'Q', code: 'KeyQ' });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });

  it("applies the matching action through the reader's manager and lets Zotero persist it", () => {
    const { shortcuts, manager, reader, showToast, resolve } = setup();
    const event = keyEvent({ key: 'C', code: 'KeyC' });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(manager.setSpeed).toHaveBeenCalledWith(1.05, true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(reader, 1.05);
  });

  it("steps from the manager's live speed, not from the pref", () => {
    const { shortcuts, manager, resolve } = setup();
    manager.speed = 2;
    shortcuts.handleKeyDown(keyEvent({ key: 'X', code: 'KeyX' }), resolve);
    expect(manager.setSpeed).toHaveBeenCalledWith(1.95, true);
  });

  it('resets to 1', () => {
    const { shortcuts, manager, resolve } = setup();
    manager.speed = 1.7;
    shortcuts.handleKeyDown(keyEvent({ key: 'Z', code: 'KeyZ' }), resolve);
    expect(manager.setSpeed).toHaveBeenCalledWith(1, true);
  });

  it('persists the speed itself when no voice is selected yet, since Zotero will not', () => {
    const { shortcuts, manager, prefs, resolve } = setup();
    manager.selectedVoiceID = null;
    shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve);
    expect(manager.setSpeed).toHaveBeenCalledWith(1.05, false);
    expect(voicesPref(prefs)).toEqual({ en: { speed: 1.05 } });
  });

  // Zotero's persistence path (reader._setReadAloudVoice) re-syncs and
  // activates an idle manager that still holds a voice from an earlier
  // popup: the shortcut would start playback with the popup closed.
  it('never lets Zotero persist for an idle manager, even one with a voice', () => {
    const { shortcuts, manager, prefs, resolve } = setup();
    manager.active = false;
    shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve);
    expect(manager.setSpeed).toHaveBeenCalledWith(1.05, false);
    expect(voicesPref(prefs)).toEqual({ en: { speed: 1.05 } });
  });

  // Until the manager has learned its language it has never been synced from
  // the pref, so its speed is the constructor default, not the user's setting
  it('starts from the persisted speed until the manager knows its language', () => {
    const { shortcuts, manager, prefs, resolve } = setup();
    manager.active = false;
    manager.lang = null;
    manager.speed = 1;
    prefs.set(READ_ALOUD_VOICES_PREF, JSON.stringify({ en: { speed: 1.5 } }));
    shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve);
    expect(manager.setSpeed).toHaveBeenCalledWith(1.55, false);
    expect(voicesPref(prefs)).toEqual({ en: { speed: 1.55 } });
  });

  describe('on a tab whose Player was never opened, so its manager knows no language (#197)', () => {
    const ONE_SPEED_EVERYWHERE = PREF_PREFIX + 'readAloud.globalSpeed';
    /** An idle manager with no language, and the memory as index.ts wires it: learnSpeed stores the Global speed. */
    function idle(prefsAtStart: Record<string, unknown> = {}) {
      const t = setup();
      Object.assign(t.prefs.store, prefsAtStart);
      t.manager.active = false;
      t.manager.lang = null;
      t.manager.speed = 1;
      t.rememberSpeed.mockImplementation((speed: number) => writeMemory(t.prefs, { ...readMemory(t.prefs), speed }));
      const press = (key: 'C' | 'X') => t.shortcuts.handleKeyDown(keyEvent({ key, code: `Key${key}` }), t.resolve);
      const toasts = () => t.showToast.mock.calls.map(([, speed]) => speed);
      return { ...t, press, toasts };
    }

    it("steps one 0.05x per press with no entry in Zotero's pref, where the Global speed keeps each press", () => {
      const { press, toasts, prefs } = idle();
      press('C');
      press('C');
      press('C');
      expect(toasts()).toEqual([1.05, 1.1, 1.15]);
      expect(readGlobalSpeed(prefs)).toBe(1.15);
      expect(prefs.store[READ_ALOUD_VOICES_PREF]).toBeUndefined();
    });

    it('starts from a Global speed already set, so the faster key never lowers it and the slower key never raises it', () => {
      const faster = idle({ [SPEED_PERCENT_PREF]: 150 });
      faster.press('C');
      expect(faster.toasts()).toEqual([1.55]);
      expect(readGlobalSpeed(faster.prefs)).toBe(1.55);
      const slower = idle({ [SPEED_PERCENT_PREF]: 80 });
      slower.press('X');
      expect(slower.toasts()).toEqual([0.75]);
    });

    it("starts from the Global speed, not Zotero's entries, while one speed is used everywhere: that is the speed the tab reads at", () => {
      const { press, toasts, prefs } = idle({ [SPEED_PERCENT_PREF]: 120, [READ_ALOUD_VOICES_PREF]: JSON.stringify({ en: { speed: 1.5 } }) });
      press('C');
      expect(toasts()).toEqual([1.25]);
      // Every entry follows, as before; memory-sync's observer learns the Global speed from it
      expect(voicesPref(prefs)).toEqual({ en: { speed: 1.25 } });
    });

    it("starts from Zotero's stored speed while one speed everywhere is off, as before", () => {
      const { press, toasts } = idle({ [ONE_SPEED_EVERYWHERE]: false, [SPEED_PERCENT_PREF]: 120, [READ_ALOUD_VOICES_PREF]: JSON.stringify({ en: { speed: 1.5 } }) });
      press('C');
      expect(toasts()).toEqual([1.55]);
    });

    it('steps the Global speed, where each press is kept, while one speed everywhere is off and Zotero stores no speed', () => {
      const { press, toasts, rememberSpeed } = idle({ [ONE_SPEED_EVERYWHERE]: false, [SPEED_PERCENT_PREF]: 120 });
      press('C');
      press('C');
      expect(toasts()).toEqual([1.25, 1.3]);
      expect(rememberSpeed).toHaveBeenLastCalledWith(1.3);
    });
  });

  // An idle manager on a tag no key resolves — an EPUB declaring en_US, a PDF
  // whose /Lang says EN — is read by Zotero under that tag (issue #26), but
  // Zotero never creates such an entry: it moves the manager to a language
  // it has a voice for before it persists (issue #59). So the pref is left
  // alone — the en entry, which every other English document reads, above
  // all — and the speed goes to the memory, which reaches the document once
  // memory-sync restores again on the language Zotero moved it to
  it('leaves the pref alone on a tag Zotero never persists under, and hands the speed to the memory', () => {
    const preferredLanguages = vi.fn(() => ['en-US', 'en']);
    const { shortcuts, manager, prefs, rememberSpeed, resolve } = setup({ preferredLanguages });
    manager.active = false;
    manager.lang = 'en_US';
    manager.speed = 1;
    prefs.set(READ_ALOUD_VOICES_PREF, JSON.stringify({ en: { speed: 1.7 } }));
    shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve);
    expect(manager.setSpeed).toHaveBeenCalledWith(1.05, false);
    expect(voicesPref(prefs)).toEqual({ en: { speed: 1.7 } });
    expect(rememberSpeed).toHaveBeenCalledWith(1.05);
    expect(preferredLanguages).toHaveBeenCalled();
  });

  // A profile with no entry at all and no reader: every-entry has nothing to
  // update, and the memory is the only place the speed can go
  it('hands the speed to the memory when there is no entry to write it into', () => {
    const { shortcuts, prefs, rememberSpeed, showToast, reader, resolve } = setup({ getManager: () => null });
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve)).toBe(true);
    expect(prefs.store[READ_ALOUD_VOICES_PREF]).toBeUndefined();
    expect(rememberSpeed).toHaveBeenCalledWith(1.05);
    expect(showToast).toHaveBeenCalledWith(reader, 1.05);
  });

  it('falls back to the pref alone when the reader has no manager', () => {
    const { shortcuts, prefs, reader, showToast, rememberSpeed, resolve } = setup({ getManager: () => null });
    prefs.set(READ_ALOUD_VOICES_PREF, JSON.stringify({ en: { speed: 1.5 } }));
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve)).toBe(true);
    expect(voicesPref(prefs)).toEqual({ en: { speed: 1.55 } });
    expect(showToast).toHaveBeenCalledWith(reader, 1.55);
    // The pref carried it: memory-sync's observer learns it from there
    expect(rememberSpeed).not.toHaveBeenCalled();
  });

  it('treats a manager lookup that throws as no manager, and records it', () => {
    const { shortcuts, prefs, rememberSpeed, log, resolve } = setup({
      getManager: () => {
        throw new Error('dead window');
      },
    });
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve)).toBe(true);
    // No entry to carry it: the memory gets the speed
    expect(prefs.store[READ_ALOUD_VOICES_PREF]).toBeUndefined();
    expect(rememberSpeed).toHaveBeenCalledWith(1.05);
    expect(log).toHaveBeenCalled();
  });

  it('does nothing when no reader is available', () => {
    const { shortcuts, manager } = setup();
    const event = keyEvent({ key: 'C', code: 'KeyC' });
    expect(shortcuts.handleKeyDown(event, () => null)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, manager, resolve } = setup();
    for (const target of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }]) {
      const event = keyEvent({ key: 'C', code: 'KeyC', target });
      expect(shortcuts.handleKeyDown(event, resolve), JSON.stringify(target)).toBe(false);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });

  it('accepts a custom editable check for listeners that need to look deeper than event.target', () => {
    const { shortcuts, manager, resolve } = setup();
    const event = keyEvent({ key: 'C', code: 'KeyC' });
    expect(shortcuts.handleKeyDown(event, resolve, { isEditable: () => true })).toBe(false);
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });

  it('repeats speed increases while the key is held', () => {
    const { shortcuts, manager, resolve } = setup();
    const event = keyEvent({ key: 'C', code: 'KeyC', repeat: true });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(manager.speed).toBe(1.05);
    shortcuts.handleKeyDown(keyEvent({ repeat: true }), resolve);
    expect(manager.speed).toBe(1.1);
  });

  it('skips events another listener already consumed', () => {
    const { shortcuts, manager, resolve } = setup();
    const event = keyEvent({ key: 'C', code: 'KeyC', defaultPrevented: true });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });

  it('logs a manager that throws, still persists the speed, and still consumes the key', () => {
    const { shortcuts, manager, prefs, log, showToast, resolve } = setup();
    manager.setSpeed.mockImplementation(() => {
      throw new Error('boom');
    });
    const event = keyEvent({ key: 'C', code: 'KeyC' });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
    expect(voicesPref(prefs)).toEqual({ en: { speed: 1.05 } });
    expect(showToast).toHaveBeenCalledWith(expect.anything(), 1.05);
  });

  it('re-reads the bindings on every key so a settings change applies immediately', () => {
    const bindings = { ...BINDINGS };
    const { shortcuts, manager, resolve } = setup({ getBindings: () => bindings });
    bindings.speedUp = 'Ctrl+K';
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve)).toBe(false);
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'k', code: 'KeyK', shiftKey: false, ctrlKey: true }), resolve)).toBe(true);
    expect(manager.setSpeed).toHaveBeenCalledTimes(1);
  });

  it('ignores bindings that are empty or unparsable', () => {
    const { shortcuts, resolve } = setup({
      getBindings: () => ({ ...BINDINGS, speedReset: '', speedDown: 'garbage', speedUp: 'Shift+C' }),
    });
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'Z', code: 'KeyZ' }), resolve)).toBe(false);
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC' }), resolve)).toBe(true);
  });
});

describe('navigation', () => {
  const right = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'ArrowRight', code: 'ArrowRight', shiftKey: false, ...partial });
  const left = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: false, ...partial });

  it('skips to the next or previous sentence through the manager and locks the view to the spoken position', () => {
    const { shortcuts, manager, reader, lockPosition, resolve } = setup();
    const event = right();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(manager.skipAhead).toHaveBeenCalledWith('sentence');
    expect(lockPosition).toHaveBeenCalledWith(reader);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(shortcuts.handleKeyDown(left(), resolve)).toBe(true);
    expect(manager.skipBack).toHaveBeenCalledWith('sentence');
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });

  it('skips by paragraph with Shift', () => {
    const { shortcuts, manager, resolve } = setup();
    shortcuts.handleKeyDown(right({ shiftKey: true }), resolve);
    expect(manager.skipAhead).toHaveBeenCalledWith('paragraph');
    shortcuts.handleKeyDown(left({ shiftKey: true }), resolve);
    expect(manager.skipBack).toHaveBeenCalledWith('paragraph');
  });

  describe("the reader's widgets that use the left and right arrows themselves (#212)", () => {
    /** The sidebar's Outline (reader.js: div.outline-view, role=listbox) and an item inside it. */
    const outline: any = { tagName: 'DIV', className: 'outline-view', closest: (selector: string) => (selector === '.outline-view' ? outline : null) };
    const outlineItem = { tagName: 'DIV', className: 'item', closest: (selector: string) => (selector === '.outline-view' ? outline : null) };
    /** A slider, such as the Appearance popup's size slider (reader.js: input type=range). */
    const slider: any = { tagName: 'INPUT', type: 'range', closest: (selector: string) => (selector === 'input[type="range"]' ? slider : null) };
    const keys = { ArrowRight: right(), ArrowLeft: left(), 'Shift+ArrowRight': right({ shiftKey: true }), 'Shift+ArrowLeft': left({ shiftKey: true }) };

    for (const [name, target] of Object.entries({ 'the Outline': outline, 'an Outline item': outlineItem, 'a slider': slider })) {
      it(`leaves every arrow Skip to ${name}, as Zotero's own key manager does, while a session is open`, () => {
        const { shortcuts, manager, resolve } = setup();
        manager.paused = true;
        for (const [key, base] of Object.entries(keys)) {
          const event = { ...base, target, preventDefault: vi.fn(), stopPropagation: vi.fn() };
          expect(shortcuts.handleKeyDown(event, resolve), key).toBe(false);
          expect(event.preventDefault, key).not.toHaveBeenCalled();
          expect(event.stopPropagation, key).not.toHaveBeenCalled();
        }
        expect(manager.skipAhead).not.toHaveBeenCalled();
        expect(manager.skipBack).not.toHaveBeenCalled();
      });
    }

    // The chrome window's listener hears a reader's key with the reader's frame as its target
    it('leaves them to the Outline when the listener finds it through the focus, not the target', () => {
      const { shortcuts, manager, resolve } = setup();
      const frame = { tagName: 'BROWSER', closest: () => null };
      const event = right({ target: frame });
      expect(shortcuts.handleKeyDown(event, resolve, { focused: () => outlineItem })).toBe(false);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(manager.skipAhead).not.toHaveBeenCalled();
    });

    it('still skips from the page, and keeps the other keys working on a focused slider', () => {
      const { shortcuts, manager, resolve } = setup();
      const page = { tagName: 'DIV', closest: () => null };
      expect(shortcuts.handleKeyDown(right({ target: page }), resolve, { focused: () => page })).toBe(true);
      expect(manager.skipAhead).toHaveBeenCalledWith('sentence');
      expect(shortcuts.handleKeyDown(keyEvent({ key: 'C', code: 'KeyC', target: slider }), resolve)).toBe(true);
      expect(manager.setSpeed).toHaveBeenCalledWith(1.05, true);
    });
  });

  it('works while paused: the new position is pushed after locking without playing', () => {
    const { shortcuts, manager, resolve, lockPosition, emitState, forgetViewState, togglePaused } = setup();
    manager.paused = true;
    expect(shortcuts.handleKeyDown(right(), resolve)).toBe(true);
    expect(manager.skipAhead).toHaveBeenCalledWith('sentence');
    expect(emitState).toHaveBeenCalled();
    expect(forgetViewState).toHaveBeenCalled();
    expect(lockPosition.mock.invocationCallOrder[0]).toBeLessThan(emitState.mock.invocationCallOrder[0]);
    expect(togglePaused).not.toHaveBeenCalled();
  });

  // The arrows page and scroll the reader; they are only borrowed while something is being read
  it('leaves the arrows to the reader when no Read Aloud session is open', () => {
    const { shortcuts, manager, resolve } = setup();
    manager.active = false;
    const event = right();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(manager.skipAhead).not.toHaveBeenCalled();
  });

  it('leaves the arrows alone without a manager, or with one that cannot skip', () => {
    const none = setup({ getManager: () => null });
    const event1 = right();
    expect(none.shortcuts.handleKeyDown(event1, none.resolve)).toBe(false);
    expect(event1.preventDefault).not.toHaveBeenCalled();
    const old = setup({ getManager: () => ({ active: true, setSpeed: () => {} }) });
    const event2 = right();
    expect(old.shortcuts.handleKeyDown(event2, old.resolve)).toBe(false);
    expect(event2.preventDefault).not.toHaveBeenCalled();
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, manager, resolve } = setup();
    const event = right({ target: { tagName: 'TEXTAREA' } });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(manager.skipAhead).not.toHaveBeenCalled();
  });

  it('swallows auto-repeat: one skip per press', () => {
    const { shortcuts, manager, resolve } = setup();
    expect(shortcuts.handleKeyDown(right({ repeat: true }), resolve)).toBe(true);
    expect(manager.skipAhead).not.toHaveBeenCalled();
  });

  it('logs a manager that throws and still consumes the key', () => {
    const { shortcuts, manager, log, resolve } = setup();
    manager.skipAhead.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(shortcuts.handleKeyDown(right(), resolve)).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('navigate() reports whether there was a session to skip in', () => {
    const { shortcuts, manager, reader } = setup();
    expect(shortcuts.navigate(reader, 'nextParagraph')).toBe(true);
    expect(manager.skipAhead).toHaveBeenCalledWith('paragraph');
    manager.active = false;
    expect(shortcuts.navigate(reader, 'previousParagraph')).toBe(false);
    expect(manager.skipBack).not.toHaveBeenCalled();
  });
});

describe('the volume keys (actions volumeDown / volumeUp)', () => {
  const down = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'ArrowDown', code: 'ArrowDown', ...partial });
  const up = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'ArrowUp', code: 'ArrowUp', ...partial });

  it('steps the volume pref by 10 while a session is open, and shows the level', () => {
    const { shortcuts, prefs, reader, manager, showVolumeToast, showToast, resolve } = setup();
    const event = down();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
    // An unset pref counts as 100
    expect(prefs.store[VOLUME_PREF]).toBe(90);
    expect(showVolumeToast).toHaveBeenCalledWith(reader, 90);
    expect(shortcuts.handleKeyDown(down(), resolve)).toBe(true);
    expect(shortcuts.handleKeyDown(up(), resolve)).toBe(true);
    expect(prefs.store[VOLUME_PREF]).toBe(90);
    expect(showVolumeToast).toHaveBeenLastCalledWith(reader, 90);
    // Nothing of the speed's is touched
    expect(manager.setSpeed).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    expect(prefs.store[READ_ALOUD_VOICES_PREF]).toBeUndefined();
  });

  it('works while paused: the level is a setting, not a playback state', () => {
    const { shortcuts, prefs, manager, resolve } = setup();
    manager.paused = true;
    expect(shortcuts.handleKeyDown(down(), resolve)).toBe(true);
    expect(prefs.store[VOLUME_PREF]).toBe(90);
  });

  // 100 is Zotero's own level and the most (issue #66): the up key at the
  // ceiling writes the same 100 and still shows it
  it('stops at 0 and at 100', () => {
    const { shortcuts, prefs, reader, showVolumeToast, resolve } = setup();
    prefs.store[VOLUME_PREF] = 5;
    expect(shortcuts.handleKeyDown(down(), resolve)).toBe(true);
    expect(prefs.store[VOLUME_PREF]).toBe(0);
    expect(shortcuts.handleKeyDown(down(), resolve)).toBe(true);
    expect(prefs.store[VOLUME_PREF]).toBe(0);
    expect(showVolumeToast).toHaveBeenLastCalledWith(reader, 0);
    prefs.store[VOLUME_PREF] = 95;
    shortcuts.handleKeyDown(up(), resolve);
    expect(prefs.store[VOLUME_PREF]).toBe(100);
    shortcuts.handleKeyDown(up(), resolve);
    expect(prefs.store[VOLUME_PREF]).toBe(100);
    expect(showVolumeToast).toHaveBeenLastCalledWith(reader, 100);
  });

  it('brings a level 1.11.1 stored above 100 down to 100 at the first key', () => {
    const { shortcuts, prefs, reader, showVolumeToast, resolve } = setup();
    prefs.store[VOLUME_PREF] = 150;
    expect(shortcuts.handleKeyDown(up(), resolve)).toBe(true);
    expect(prefs.store[VOLUME_PREF]).toBe(100);
    expect(showVolumeToast).toHaveBeenLastCalledWith(reader, 100);
  });

  it('leaves the keys to the reader when no Read Aloud session is open', () => {
    const { shortcuts, prefs, manager, showVolumeToast, resolve } = setup();
    manager.active = false;
    const event = down();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(prefs.store[VOLUME_PREF]).toBeUndefined();
    expect(showVolumeToast).not.toHaveBeenCalled();
  });

  it('leaves the keys alone without a manager', () => {
    const { shortcuts, prefs, resolve } = setup({ getManager: () => null });
    expect(shortcuts.handleKeyDown(up(), resolve)).toBe(false);
    expect(prefs.store[VOLUME_PREF]).toBeUndefined();
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, prefs, resolve } = setup();
    expect(shortcuts.handleKeyDown(up({ target: { tagName: 'INPUT', type: 'text' } }), resolve)).toBe(false);
    expect(prefs.store[VOLUME_PREF]).toBeUndefined();
  });

  it('swallows auto-repeat: one step per press', () => {
    const { shortcuts, prefs, resolve } = setup();
    expect(shortcuts.handleKeyDown(down({ repeat: true }), resolve)).toBe(true);
    expect(prefs.store[VOLUME_PREF]).toBeUndefined();
  });

  it('logs a pref write that throws, shows no level, and still consumes the key', () => {
    const { shortcuts, log, showVolumeToast, resolve } = setup({
      prefs: {
        get: () => 100,
        set: () => {
          throw new Error('pref refused');
        },
      },
    });
    const event = down();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(showVolumeToast).not.toHaveBeenCalled();
  });

  it('adjustVolume() reports the level it set', () => {
    const { shortcuts, reader } = setup();
    expect(shortcuts.adjustVolume(reader, 'volumeDown')).toBe(90);
    expect(shortcuts.adjustVolume(reader, 'volumeUp')).toBe(100);
    expect(shortcuts.adjustVolume(reader, 'volumeUp')).toBe(100);
  });
});

describe('the smart play key (action startFromSelection)', () => {
  const space = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: ' ', code: 'Space', shiftKey: true, ...partial });

  // Session open: the play button. The default fake manager is playing.
  it('pauses a playing session', () => {
    const { shortcuts, reader, togglePaused, startReadAloud, resumeLastPosition, resolve } = setup();
    const event = space();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(togglePaused).toHaveBeenCalledWith(reader);
    expect(startReadAloud).not.toHaveBeenCalled();
    expect(resumeLastPosition).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  // A stray selection must never steal the pause (user decision 2026-08-26)
  it('pauses even while text is selected', () => {
    const { shortcuts, manager, hasSelection, togglePaused, startReadAloud, resolve } = setup();
    manager.paused = false;
    hasSelection.mockReturnValue(true);
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(togglePaused).toHaveBeenCalled();
    expect(startReadAloud).not.toHaveBeenCalled();
  });

  // Zotero itself restarts from a selection on unpause (reader.js ~83595),
  // so the paused case needs nothing beyond the toggle
  it('resumes a paused session through the same toggle', () => {
    const { shortcuts, manager, reader, togglePaused, resolve } = setup();
    manager.paused = true;
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(togglePaused).toHaveBeenCalledWith(reader);
  });

  it('starts reading at the selection when idle', () => {
    const { shortcuts, manager, reader, hasSelection, startReadAloud, togglePaused, resumeLastPosition, resolve } = setup();
    manager.active = false;
    hasSelection.mockReturnValue(true);
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(startReadAloud).toHaveBeenCalledWith(reader);
    expect(togglePaused).not.toHaveBeenCalled();
    // An explicit resume position must not override the selection
    expect(resumeLastPosition).not.toHaveBeenCalled();
  });

  it('starts at the selection with no manager at all', () => {
    const none = setup({ getManager: () => null });
    none.hasSelection.mockReturnValue(true);
    expect(none.shortcuts.handleKeyDown(space(), none.resolve)).toBe(true);
    expect(none.startReadAloud).toHaveBeenCalled();
  });

  it('resumes at the stored position when idle with no selection', () => {
    const { shortcuts, manager, reader, resumeLastPosition, startReadAloud, resolve } = setup();
    manager.active = false;
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(resumeLastPosition).toHaveBeenCalledWith(reader);
    expect(startReadAloud).not.toHaveBeenCalled();
  });

  // Nothing stored: the key still starts — Zotero picks its own near-view
  // saved position or the first visible segment
  it('falls back to a plain start when nothing is stored', () => {
    const { shortcuts, manager, reader, startReadAloud, resolve } = setup({ resumeLastPosition: () => false });
    manager.active = false;
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(startReadAloud).toHaveBeenCalledWith(reader);
  });

  it('falls back to a plain start when the resume dep is not wired', () => {
    const idle = setup({ resumeLastPosition: undefined });
    idle.manager.active = false;
    expect(idle.shortcuts.handleKeyDown(space(), idle.resolve)).toBe(true);
    expect(idle.startReadAloud).toHaveBeenCalled();
  });

  // The reader never sees the key while Read Aloud exists; only an older
  // Zotero without startReadAloudAtPosition lets it page again
  it('falls through untouched when the reader has no Read Aloud', () => {
    const { shortcuts, startReadAloud, togglePaused, canReadAloud, resolve } = setup();
    canReadAloud.mockReturnValue(false);
    const event = space();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(startReadAloud).not.toHaveBeenCalled();
    expect(togglePaused).not.toHaveBeenCalled();
  });

  it('falls through when the deps are not wired', () => {
    const { shortcuts, resolve } = setup({ canReadAloud: undefined, startReadAloud: undefined });
    const event = space();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('treats a selection check that throws as "no selection", and records it', () => {
    const { shortcuts, manager, hasSelection, resumeLastPosition, log, resolve } = setup();
    manager.active = false;
    hasSelection.mockImplementation(() => {
      throw new Error('dead reader');
    });
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(resumeLastPosition).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('logs a resume that throws, then still starts plainly', () => {
    const { shortcuts, manager, startReadAloud, log, resolve } = setup({
      resumeLastPosition: () => {
        throw new Error('cloneInto');
      },
    });
    manager.active = false;
    const event = space();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.any(Error));
    expect(startReadAloud).toHaveBeenCalled();
  });

  it('logs a toggle that throws and still consumes the key', () => {
    const { shortcuts, togglePaused, log, resolve } = setup();
    togglePaused.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, togglePaused, resolve } = setup();
    const event = space({ target: { tagName: 'TEXTAREA' } });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(togglePaused).not.toHaveBeenCalled();
  });

  it('swallows auto-repeat: one action per press', () => {
    const { shortcuts, togglePaused, startReadAloud, resolve } = setup();
    expect(shortcuts.handleKeyDown(space({ repeat: true }), resolve)).toBe(true);
    expect(togglePaused).not.toHaveBeenCalled();
    expect(startReadAloud).not.toHaveBeenCalled();
  });

  it('smartPlay() reports whether Read Aloud exists to act on', () => {
    const { shortcuts, reader, togglePaused, canReadAloud } = setup();
    expect(shortcuts.smartPlay(reader)).toBe(true);
    expect(togglePaused).toHaveBeenCalledWith(reader);
    canReadAloud.mockReturnValue(false);
    expect(shortcuts.smartPlay(reader)).toBe(false);
    expect(togglePaused).toHaveBeenCalledTimes(1);
  });

  // Issue #224: an entry or language picked in the Player left the voice empty
  it.each([true, false])('starts nothing while the Player has no voice chosen (session open: %s), and consumes the key', (active) => {
    const needsVoice = vi.fn(() => true);
    const { shortcuts, manager, reader, togglePaused, startReadAloud, resolve } = setup({ needsVoice });
    manager.active = active;
    expect(shortcuts.handleKeyDown(space(), resolve)).toBe(true);
    expect(needsVoice).toHaveBeenCalledWith(reader);
    expect(togglePaused).not.toHaveBeenCalled();
    expect(startReadAloud).not.toHaveBeenCalled();
  });
});

describe('return to spoken position', () => {
  const enter = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'Enter', code: 'Enter', shiftKey: true, ...partial });

  // Locking makes the view follow the reading again; re-emitting the state
  // gives it a push to navigate on right away instead of at the next segment
  it('locks the view to the spoken position and re-emits the manager state', () => {
    const { shortcuts, reader, lockPosition, forgetViewState, emitState, resolve } = setup();
    const event = enter();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(lockPosition).toHaveBeenCalledWith(reader);
    expect(forgetViewState).toHaveBeenCalledWith(reader);
    expect(emitState).toHaveBeenCalledWith(reader);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it('works while paused: the view returns to the highlight without playing', () => {
    const { shortcuts, manager, lockPosition, resolve } = setup();
    manager.paused = true;
    expect(shortcuts.handleKeyDown(enter(), resolve)).toBe(true);
    expect(lockPosition).toHaveBeenCalled();
  });

  it('falls through when no Read Aloud session is open, or there is no manager', () => {
    const idle = setup();
    idle.manager.active = false;
    const event1 = enter();
    expect(idle.shortcuts.handleKeyDown(event1, idle.resolve)).toBe(false);
    expect(event1.preventDefault).not.toHaveBeenCalled();
    expect(idle.lockPosition).not.toHaveBeenCalled();
    const none = setup({ getManager: () => null });
    const event2 = enter();
    expect(none.shortcuts.handleKeyDown(event2, none.resolve)).toBe(false);
    expect(none.lockPosition).not.toHaveBeenCalled();
  });

  it('falls through when lockPosition is not wired', () => {
    const { shortcuts, emitState, resolve } = setup({ lockPosition: undefined });
    const event = enter();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(emitState).not.toHaveBeenCalled();
  });

  // The lock alone still brings the view back at the next highlight update
  it('still acts without emitState', () => {
    const { shortcuts, lockPosition, resolve } = setup({ emitState: undefined });
    expect(shortcuts.handleKeyDown(enter(), resolve)).toBe(true);
    expect(lockPosition).toHaveBeenCalled();
  });

  // Zotero's EPUB, snapshot and Reading Mode views navigate only on a
  // segment change: forgetting the view's last state makes the re-emitted
  // push count as the session's first, and only in this order (issue #76)
  it('forgets the view state between the lock and the re-emit', () => {
    const order: string[] = [];
    const { shortcuts, resolve } = setup({
      lockPosition: () => {
        order.push('lock');
      },
      forgetViewState: () => {
        order.push('forget');
      },
      emitState: () => {
        order.push('emit');
      },
    });
    expect(shortcuts.handleKeyDown(enter(), resolve)).toBe(true);
    expect(order).toEqual(['lock', 'forget', 'emit']);
  });

  // The PDF view needs no forgetting; unwired, the key is what it was
  it('still acts without forgetViewState', () => {
    const { shortcuts, lockPosition, emitState, resolve } = setup({ forgetViewState: undefined });
    expect(shortcuts.handleKeyDown(enter(), resolve)).toBe(true);
    expect(lockPosition).toHaveBeenCalled();
    expect(emitState).toHaveBeenCalled();
  });

  it('logs a forget that throws and still re-emits the state', () => {
    const forgetViewState = vi.fn(() => {
      throw new Error('Permission denied to access property "state"');
    });
    const { shortcuts, emitState, log, resolve } = setup({ forgetViewState });
    expect(shortcuts.handleKeyDown(enter(), resolve)).toBe(true);
    expect(forgetViewState).toHaveBeenCalled();
    expect(emitState).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('logs a lock that throws and still re-emits the state', () => {
    const { shortcuts, lockPosition, emitState, log, resolve } = setup();
    lockPosition.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(shortcuts.handleKeyDown(enter(), resolve)).toBe(true);
    expect(emitState).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, lockPosition, resolve } = setup();
    const event = enter({ target: { tagName: 'TEXTAREA' } });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(lockPosition).not.toHaveBeenCalled();
  });

  it('swallows auto-repeat: one return per press', () => {
    const { shortcuts, lockPosition, resolve } = setup();
    expect(shortcuts.handleKeyDown(enter({ repeat: true }), resolve)).toBe(true);
    expect(lockPosition).not.toHaveBeenCalled();
  });

  it('returnToSpoken() reports whether there was a session to return to', () => {
    const { shortcuts, manager, reader, lockPosition } = setup();
    expect(shortcuts.returnToSpoken(reader)).toBe(true);
    expect(lockPosition).toHaveBeenCalledWith(reader);
    manager.active = false;
    expect(shortcuts.returnToSpoken(reader)).toBe(false);
    expect(lockPosition).toHaveBeenCalledTimes(1);
  });
});

describe("the player's options key (action toggleOptions)", () => {
  const letterO = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'O', code: 'KeyO', shiftKey: true, ...partial });

  it('presses the options button and consumes the key', () => {
    const { shortcuts, optionsButton, findOptionsButton, reader, resolve } = setup();
    const event = letterO();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(findOptionsButton).toHaveBeenCalledWith(reader);
    expect(optionsButton.click).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  // Pressed again it presses the same button again: the panel is Zotero's
  // React state, and the button is what folds it back
  it('presses again to close, without tracking a state of its own', () => {
    const { shortcuts, optionsButton, resolve } = setup();
    shortcuts.handleKeyDown(letterO(), resolve);
    shortcuts.handleKeyDown(letterO(), resolve);
    expect(optionsButton.click).toHaveBeenCalledTimes(2);
  });

  it('falls through when no player is on screen', () => {
    const { shortcuts, resolve } = setup({ findOptionsButton: () => null });
    const event = letterO();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('falls through when the lookup is not wired at all', () => {
    const { shortcuts, resolve } = setup({ findOptionsButton: undefined });
    const event = letterO();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  // An open session is not the test: the popup can be on screen with the
  // manager idle, and a manager that is active with the popup gone has no
  // button to press
  it('asks only for the button, never the manager', () => {
    const { shortcuts, manager, optionsButton, resolve } = setup();
    manager.active = false;
    expect(shortcuts.handleKeyDown(letterO(), resolve)).toBe(true);
    expect(optionsButton.click).toHaveBeenCalledTimes(1);
  });

  it('logs a lookup that throws and lets the key through', () => {
    const { shortcuts, log, resolve } = setup({
      findOptionsButton: () => {
        throw new Error('dead document');
      },
    });
    const event = letterO();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('logs a click that throws, having already consumed the key', () => {
    const { shortcuts, optionsButton, log, resolve } = setup();
    optionsButton.click.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(shortcuts.handleKeyDown(letterO(), resolve)).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, optionsButton, resolve } = setup();
    const event = letterO({ target: { tagName: 'INPUT', type: 'text' } });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(optionsButton.click).not.toHaveBeenCalled();
  });

  it('swallows auto-repeat: one toggle per press', () => {
    const { shortcuts, optionsButton, resolve } = setup();
    expect(shortcuts.handleKeyDown(letterO({ repeat: true }), resolve)).toBe(true);
    expect(optionsButton.click).not.toHaveBeenCalled();
  });

  it('toggleOptions() reports whether there was a player to act on', () => {
    const { shortcuts, reader, optionsButton } = setup();
    expect(shortcuts.toggleOptions(reader)).toBe(true);
    expect(optionsButton.click).toHaveBeenCalledTimes(1);
    const none = setup({ findOptionsButton: () => null });
    expect(none.shortcuts.toggleOptions(none.reader)).toBe(false);
  });
});

describe('the stop key (action stopReading)', () => {
  const letterS = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'S', code: 'KeyS', shiftKey: true, ...partial });
  const windowDoc = { title: 'the chrome window' };
  /** A press on a chrome window's capturing listener: `currentTarget` is the window. */
  const fromWindow = (partial: Partial<ShortcutKeyEvent> = {}) => letterS({ currentTarget: { document: windowDoc }, ...partial });

  it('closes every player, says how many, and consumes the key', () => {
    const { shortcuts, stopAllPlayers, showStopToast, reader, resolve } = setup();
    const event = fromWindow();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(stopAllPlayers).toHaveBeenCalledTimes(1);
    expect(showStopToast).toHaveBeenCalledWith(reader, 2, windowDoc);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  // The one key that takes no reader: with the library tab selected
  // pickReader finds none, and the players in the other tabs still close
  it('acts without a reader, the toast going to the window the key came from', () => {
    const { shortcuts, stopAllPlayers, showStopToast } = setup();
    const event = fromWindow();
    expect(shortcuts.handleKeyDown(event, () => null)).toBe(true);
    expect(stopAllPlayers).toHaveBeenCalledTimes(1);
    expect(showStopToast).toHaveBeenCalledWith(null, 2, windowDoc);
  });

  it('falls through while no player is open anywhere', () => {
    const { shortcuts, stopAllPlayers, showStopToast, resolve } = setup({ anyPlayerOpen: () => false });
    const event = letterS();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(stopAllPlayers).not.toHaveBeenCalled();
    expect(showStopToast).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('falls through when the players are not wired at all', () => {
    const { shortcuts, resolve } = setup({ anyPlayerOpen: undefined });
    const event = letterS();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, stopAllPlayers, resolve } = setup();
    const event = letterS({ target: { tagName: 'INPUT', type: 'text' } });
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
    expect(stopAllPlayers).not.toHaveBeenCalled();
  });

  it('swallows auto-repeat: one stop per press', () => {
    const { shortcuts, stopAllPlayers, resolve } = setup();
    expect(shortcuts.handleKeyDown(letterS({ repeat: true }), resolve)).toBe(true);
    expect(stopAllPlayers).not.toHaveBeenCalled();
  });

  it('logs a stop that throws, having consumed the key, and the toast says none', () => {
    const { shortcuts, showStopToast, log, reader, resolve } = setup({
      stopAllPlayers: () => {
        throw new Error('dead object');
      },
    });
    const event = letterS();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
    expect(showStopToast).toHaveBeenCalledWith(reader, 0, null);
  });

  it('stopReading() returns the count closed and shows the toast where it is told', () => {
    const { shortcuts, reader, showStopToast } = setup();
    expect(shortcuts.stopReading(reader, windowDoc)).toBe(2);
    expect(showStopToast).toHaveBeenCalledWith(reader, 2, windowDoc);
    const none = setup({ stopAllPlayers: undefined });
    expect(none.shortcuts.stopReading(none.reader)).toBe(0);
    expect(none.showStopToast).toHaveBeenCalledWith(none.reader, 0, null);
  });
});

describe('the word highlight key (action toggleWordHighlight, issues #67 and #114)', () => {
  const letterW = (partial: Partial<ShortcutKeyEvent> = {}) => keyEvent({ key: 'W', code: 'KeyW', shiftKey: true, ...partial });
  const S = HIGHLIGHT_SWITCH_PREFS.sentence;
  const W = HIGHLIGHT_SWITCH_PREFS.word;

  it("turns the Word switch off by writing the plugin's own prefs, says what is highlighted now, and consumes the key", () => {
    const { shortcuts, prefs, reader, showHighlightToast, resolve } = setup();
    const event = letterW();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(prefs.store[W]).toBe(false);
    expect(prefs.store[S]).toBe(true);
    expect(showHighlightToast).toHaveBeenCalledWith(reader, { sentence: true, word: false }, 'real');
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it('turns it on again, the sentence kept', () => {
    const { shortcuts, prefs, reader, showHighlightToast, resolve } = setup();
    prefs.store[W] = false;
    expect(shortcuts.handleKeyDown(letterW(), resolve)).toBe(true);
    expect(prefs.store[W]).toBe(true);
    expect(prefs.store[S]).toBe(true);
    expect(showHighlightToast).toHaveBeenLastCalledWith(reader, { sentence: true, word: true }, 'real');
  });

  it('never leaves nothing highlighted: with the sentence off, turning the word off turns the sentence on', () => {
    const { shortcuts, prefs, reader, showHighlightToast, resolve } = setup();
    prefs.store[S] = false;
    prefs.store[W] = true;
    shortcuts.handleKeyDown(letterW(), resolve);
    expect(prefs.store).toMatchObject({ [S]: true, [W]: false });
    expect(showHighlightToast).toHaveBeenLastCalledWith(reader, { sentence: true, word: false }, 'real');
    // Both off in the prefs — a hand-edited profile — reads as the sentence, so the press turns the word on
    const odd = setup();
    odd.prefs.store[S] = false;
    odd.prefs.store[W] = false;
    odd.shortcuts.handleKeyDown(letterW(), odd.resolve);
    expect(odd.prefs.store).toMatchObject({ [S]: true, [W]: true });
  });

  it('tells the toast when the voice has no word timing, so a switch that shows nothing is explained', () => {
    const { shortcuts, prefs, reader, showHighlightToast, resolve } = setup({ wordTiming: () => 'stand-in' });
    prefs.store[W] = false;
    shortcuts.handleKeyDown(letterW(), resolve);
    expect(showHighlightToast).toHaveBeenCalledWith(reader, { sentence: true, word: true }, 'stand-in');
  });

  it('reports no timing when the lookup is not wired or throws, and still flips', () => {
    const unwired = setup({ wordTiming: undefined });
    unwired.shortcuts.handleKeyDown(letterW(), unwired.resolve);
    expect(unwired.showHighlightToast).toHaveBeenCalledWith(unwired.reader, { sentence: true, word: false }, 'none');
    const throwing = setup({
      wordTiming: () => {
        throw new Error('dead object');
      },
    });
    throwing.shortcuts.handleKeyDown(letterW(), throwing.resolve);
    expect(throwing.prefs.store[W]).toBe(false);
    expect(throwing.showHighlightToast).toHaveBeenCalledWith(throwing.reader, { sentence: true, word: false }, 'none');
    expect(throwing.log).toHaveBeenCalledWith(expect.any(Error));
  });

  // The level is a setting: it can be set before pressing play
  it('works with no Read Aloud session open, and without a manager at all', () => {
    const idle = setup();
    idle.manager.active = false;
    expect(idle.shortcuts.handleKeyDown(letterW(), idle.resolve)).toBe(true);
    expect(idle.prefs.store[W]).toBe(false);
    const none = setup({ getManager: () => null });
    expect(none.shortcuts.handleKeyDown(letterW(), none.resolve)).toBe(true);
    expect(none.prefs.store[W]).toBe(false);
  });

  it('does nothing without a reader: the library tab keeps the key', () => {
    const { shortcuts, prefs, showHighlightToast } = setup();
    const event = letterW();
    expect(shortcuts.handleKeyDown(event, () => null)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(prefs.store[W]).toBeUndefined();
    expect(showHighlightToast).not.toHaveBeenCalled();
  });

  it('lets typing through in editable fields', () => {
    const { shortcuts, prefs, resolve } = setup();
    expect(shortcuts.handleKeyDown(letterW({ target: { tagName: 'INPUT', type: 'text' } }), resolve)).toBe(false);
    expect(prefs.store[W]).toBeUndefined();
  });

  it('swallows auto-repeat: one flip per press', () => {
    const { shortcuts, prefs, resolve } = setup();
    expect(shortcuts.handleKeyDown(letterW({ repeat: true }), resolve)).toBe(true);
    expect(prefs.store[W]).toBeUndefined();
  });

  it('logs a pref write that throws, shows no toast, and still consumes the key', () => {
    const { shortcuts, log, showHighlightToast, resolve } = setup({
      prefs: {
        get: () => undefined,
        set: () => {
          throw new Error('pref refused');
        },
      },
    });
    const event = letterW();
    expect(shortcuts.handleKeyDown(event, resolve)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(showHighlightToast).not.toHaveBeenCalled();
  });

  it('toggleWordHighlight() reports the switches it set, or null when the write failed', () => {
    const { shortcuts, reader, prefs } = setup();
    expect(shortcuts.toggleWordHighlight(reader)).toEqual({ sentence: true, word: false });
    expect(shortcuts.toggleWordHighlight(reader)).toEqual({ sentence: true, word: true });
    expect(prefs.store[W]).toBe(true);
    const refused = setup({
      prefs: {
        get: () => undefined,
        set: () => {
          throw new Error('pref refused');
        },
      },
    });
    expect(refused.shortcuts.toggleWordHighlight(refused.reader)).toBeNull();
  });
});

describe('pickReader', () => {
  const win1 = { name: 'main' };
  const win2 = { name: 'reader window' };
  const r1 = { _window: win1, tabID: 'tab-1' };
  const r2 = { _window: win1, tabID: 'tab-2' };
  const r3 = { _window: win2, tabID: 'tab-3' };
  const readers = [r1, r2, r3];
  const none = () => false;

  it('prefers the reader whose Read Aloud is playing in that window', () => {
    expect(pickReader(readers, win1, 'tab-1', (r) => r === r2)).toBe(r2);
  });

  it('otherwise uses the reader in the selected tab', () => {
    expect(pickReader(readers, win1, 'tab-2', none)).toBe(r2);
  });

  it('returns null when the selected tab is not a reader and nothing is playing', () => {
    expect(pickReader(readers, win1, 'zotero-pane', none)).toBeNull();
  });

  it('in a window without tabs (a reader window) uses that window\'s reader', () => {
    expect(pickReader(readers, win2, null, none)).toBe(r3);
  });

  it('never picks a reader from another window', () => {
    expect(pickReader([r3], win1, null, () => true)).toBeNull();
    expect(pickReader([r3], win1, 'tab-3', () => true)).toBeNull();
  });
});

describe('isSpeaking', () => {
  const manager = (over: Partial<ReadAloudManagerLike>): ReadAloudManagerLike => ({ setSpeed() {}, ...over });

  it('is true only while active and not paused', () => {
    expect(isSpeaking(manager({ active: true, paused: false }))).toBe(true);
    expect(isSpeaking(manager({ active: false, paused: true }))).toBe(false);
    expect(isSpeaking(manager({ active: false, paused: false }))).toBe(false);
    expect(isSpeaking(null)).toBe(false);
  });

  it('a session paused on a background tab is active in Zotero, but not speaking', () => {
    // Zotero's pause() keeps `active` true; only closing the popup deactivates.
    // Such a tab must not capture the shortcuts from the tab the user is on.
    expect(isSpeaking(manager({ active: true, paused: true }))).toBe(false);
  });

  it('treats a manager without a paused field (older Zotero) as speaking while active', () => {
    expect(isSpeaking(manager({ active: true }))).toBe(true);
  });
});

describe('listen', () => {
  function fakeTarget() {
    const listeners: Record<string, Array<{ fn: (e: unknown) => void; opts: unknown }>> = {};
    return {
      listeners,
      addEventListener: vi.fn((type: string, fn: (e: unknown) => void, opts: unknown) => {
        (listeners[type] ??= []).push({ fn, opts });
      }),
      removeEventListener: vi.fn((type: string, fn: (e: unknown) => void) => {
        listeners[type] = (listeners[type] ?? []).filter((l) => l.fn !== fn);
      }),
    };
  }

  it('attaches one capturing keydown listener per target, however often it is asked', () => {
    const { shortcuts, resolve } = setup();
    const target = fakeTarget();
    shortcuts.listen(target, resolve);
    shortcuts.listen(target, resolve);
    const keydownCalls = target.addEventListener.mock.calls.filter(([type]) => type === 'keydown');
    expect(keydownCalls).toHaveLength(1);
    expect(keydownCalls[0][2]).toBe(true);
  });

  it('routes keys from the target to handleKeyDown', () => {
    const { shortcuts, manager, resolve } = setup();
    const target = fakeTarget();
    shortcuts.listen(target, resolve);
    target.listeners.keydown[0].fn(keyEvent({ key: 'C', code: 'KeyC' }));
    expect(manager.setSpeed).toHaveBeenCalledWith(1.05, true);
  });

  it('unlisten removes exactly the listener it added', () => {
    const { shortcuts, resolve } = setup();
    const target = fakeTarget();
    shortcuts.listen(target, resolve);
    const fn = target.listeners.keydown[0].fn;
    shortcuts.unlisten(target);
    expect(target.removeEventListener).toHaveBeenCalledWith('keydown', fn, true);
    expect(target.listeners.keydown).toHaveLength(0);
  });

  it('detaches itself when the target window unloads', () => {
    const { shortcuts, resolve } = setup();
    const target = fakeTarget();
    shortcuts.listen(target, resolve);
    const fn = target.listeners.keydown[0].fn;
    expect(target.listeners.unload).toHaveLength(1);
    target.listeners.unload[0].fn({});
    expect(target.removeEventListener).toHaveBeenCalledWith('keydown', fn, true);
  });

  it('dispose detaches every target', () => {
    const { shortcuts, resolve } = setup();
    const a = fakeTarget();
    const b = fakeTarget();
    shortcuts.listen(a, resolve);
    shortcuts.listen(b, resolve);
    shortcuts.dispose();
    expect(a.listeners.keydown).toHaveLength(0);
    expect(b.listeners.keydown).toHaveLength(0);
  });

  it('never lets an exception escape into the event loop', () => {
    const { shortcuts, log } = setup();
    const target = fakeTarget();
    shortcuts.listen(target, () => {
      throw new Error('reader gone');
    });
    expect(() => target.listeners.keydown[0].fn(keyEvent({ key: 'C', code: 'KeyC' }))).not.toThrow();
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('isEditableTarget', () => {
  it('recognizes text entry elements', () => {
    expect(isEditableTarget({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isEditableTarget({ tagName: 'input', type: 'search' })).toBe(true);
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isEditableTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableTarget({ localName: 'editable-text' })).toBe(true);
  });

  it('does not treat buttons, checkboxes or plain elements as editable', () => {
    expect(isEditableTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isEditableTarget({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isEditableTarget({ tagName: 'DIV' })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(undefined)).toBe(false);
  });
});

describe('arrowKeyBelongsToWidget (#212)', () => {
  const inside = (selector: string) => ({ closest: (s: string) => (s === selector ? {} : null) });
  it('gives ArrowLeft and ArrowRight to an Outline or a slider, and nothing else', () => {
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      expect(arrowKeyBelongsToWidget(key, inside('.outline-view'))).toBe(true);
      expect(arrowKeyBelongsToWidget(key, inside('input[type="range"]'))).toBe(true);
      expect(arrowKeyBelongsToWidget(key, inside('.toolbar'))).toBe(false);
    }
    for (const key of ['ArrowUp', 'ArrowDown', 'C', 'Enter']) expect(arrowKeyBelongsToWidget(key, inside('.outline-view'))).toBe(false);
  });

  it('answers false for no element, one without closest, and one whose closest throws', () => {
    expect(arrowKeyBelongsToWidget('ArrowRight', null)).toBe(false);
    expect(arrowKeyBelongsToWidget('ArrowRight', undefined)).toBe(false);
    expect(arrowKeyBelongsToWidget('ArrowRight', { tagName: 'DIV' })).toBe(false);
    expect(arrowKeyBelongsToWidget('ArrowRight', { closest: () => { throw new TypeError("can't access dead object"); } })).toBe(false);
  });
});

describe('deepActiveElement', () => {
  it('follows focus into nested frames and shadow roots', () => {
    const inner = { tagName: 'TEXTAREA' };
    const doc = {
      activeElement: {
        tagName: 'IFRAME',
        contentDocument: {
          activeElement: {
            tagName: 'CUSTOM-ELEMENT',
            shadowRoot: { activeElement: { tagName: 'IFRAME', contentDocument: { activeElement: inner } } },
          },
        },
      },
    };
    expect(deepActiveElement(doc)).toBe(inner);
  });

  it('returns null without a focused element', () => {
    expect(deepActiveElement({ activeElement: null })).toBeNull();
    expect(deepActiveElement(null)).toBeNull();
  });
});

describe('player layout shortcut', () => {
  it('cycles and saves top, bottom, floating, top while the plugin player is open', () => {
    const isPluginPlayerOpen = vi.fn(() => true);
    const { shortcuts, prefs, resolve, reader } = setup({ isPluginPlayerOpen });
    const press = () => shortcuts.handleKeyDown(keyEvent({ key: 'P', code: 'KeyP' }), resolve);
    expect(press()).toBe(true);
    expect(prefs.get(PREF_PREFIX + 'readAloud.playerLayout')).toBe('A');
    press();
    expect(prefs.get(PREF_PREFIX + 'readAloud.playerLayout')).toBe('B');
    press();
    expect(prefs.get(PREF_PREFIX + 'readAloud.playerLayout')).toBe('top');
    expect(isPluginPlayerOpen).toHaveBeenCalledWith(reader);
  });
});

describe('held speed actions', () => {
  it('repeats rebound speed keys and stops applying speed at the bounds', () => {
    const { shortcuts, manager, resolve } = setup({ getBindings: () => ({ ...BINDINGS, speedUp: 'Alt+U', speedDown: 'Alt+D' }) });
    const up = () => keyEvent({ key: 'u', code: 'KeyU', shiftKey: false, altKey: true, repeat: true });
    const down = () => keyEvent({ key: 'd', code: 'KeyD', shiftKey: false, altKey: true, repeat: true });
    expect(shortcuts.handleKeyDown(keyEvent({ repeat: true }), resolve)).toBe(false);
    manager.speed = 2.95;
    shortcuts.handleKeyDown(up(), resolve);
    shortcuts.handleKeyDown(up(), resolve);
    expect(manager.speed).toBe(3);
    expect(manager.setSpeed).toHaveBeenCalledTimes(1);
    manager.setSpeed.mockClear();
    manager.speed = 0.55;
    shortcuts.handleKeyDown(down(), resolve);
    shortcuts.handleKeyDown(down(), resolve);
    expect(manager.speed).toBe(0.5);
    expect(manager.setSpeed).toHaveBeenCalledTimes(1);
  });

  it('does not repeat reset or change speed while typing', () => {
    const { shortcuts, manager, resolve } = setup();
    shortcuts.handleKeyDown(keyEvent({ key: 'Z', code: 'KeyZ', repeat: true }), resolve);
    for (const code of ['KeyC', 'KeyX']) {
      shortcuts.handleKeyDown(keyEvent({ key: code.slice(3), code, repeat: true, target: { tagName: 'INPUT', type: 'text' } }), resolve);
    }
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });
});

describe('player layout key guards and customization', () => {
  it('leaves the key alone when the plugin player is closed, disabled or unavailable', () => {
    for (const isPluginPlayerOpen of [undefined, () => false]) {
      const { shortcuts, prefs, resolve } = setup({ isPluginPlayerOpen });
      const event = keyEvent({ key: 'P', code: 'KeyP' });
      expect(shortcuts.handleKeyDown(event, resolve)).toBe(false);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(prefs.get(PREF_PREFIX + 'readAloud.playerLayout')).toBeUndefined();
    }
  });

  it('keeps layout unchanged during typing, repeat, extra modifiers and missing reader', () => {
    const { shortcuts, prefs, resolve } = setup({ isPluginPlayerOpen: () => true });
    const event = (over: Partial<ShortcutKeyEvent>) => keyEvent({ key: 'P', code: 'KeyP', ...over });
    expect(shortcuts.handleKeyDown(event({ repeat: true }), resolve)).toBe(true);
    expect(shortcuts.handleKeyDown(event({ target: { tagName: 'TEXTAREA' } }), resolve)).toBe(false);
    expect(shortcuts.handleKeyDown(event({ ctrlKey: true }), resolve)).toBe(false);
    expect(shortcuts.handleKeyDown(event({}), () => null)).toBe(false);
    expect(prefs.get(PREF_PREFIX + 'readAloud.playerLayout')).toBeUndefined();
  });

  it('works while paused, follows manual choices and reads rebound or cleared keys immediately', () => {
    let binding = 'Alt+P';
    const { shortcuts, prefs, manager, resolve } = setup({ isPluginPlayerOpen: () => true, getBindings: () => ({ ...BINDINGS, cyclePlayerLayout: binding }) });
    manager.paused = true;
    prefs.set(PREF_PREFIX + 'readAloud.playerLayout', 'A');
    expect(shortcuts.handleKeyDown(keyEvent({ key: 'P', code: 'KeyP' }), resolve)).toBe(false);
    const key = () => keyEvent({ key: 'p', code: 'KeyP', shiftKey: false, altKey: true });
    expect(shortcuts.handleKeyDown(key(), resolve)).toBe(true);
    expect(prefs.get(PREF_PREFIX + 'readAloud.playerLayout')).toBe('B');
    binding = '';
    expect(shortcuts.handleKeyDown(key(), resolve)).toBe(false);
    expect(manager.paused).toBe(true);
    expect(manager.setSpeed).not.toHaveBeenCalled();
  });
});


describe('separate follow shortcuts (#153)', () => {
  it('distinguishes combined return, one-time return and A/M without starting paused audio', () => {
    let automatic = false;
    const locate = vi.fn((_reader: unknown, enable: boolean) => { if (enable) automatic = true; });
    const manual = vi.fn(() => { automatic = false; });
    const f = setup({ locate, followMode: () => automatic ? 'A' : 'M', manual, isPluginPlayerOpen: () => true });
    f.manager.paused = true;
    for (const [key, code, enable] of [['R', 'KeyR', false], ['Enter', 'Enter', true]] as const) {
      f.shortcuts.handleKeyDown(keyEvent({ key, code }), () => f.reader);
      expect(locate).toHaveBeenLastCalledWith(f.reader, enable);
      expect(automatic).toBe(enable);
    }
    f.shortcuts.handleKeyDown(keyEvent({ key: 'M', code: 'KeyM' }), () => f.reader);
    expect(manual).toHaveBeenCalledOnce(); expect(automatic).toBe(false);
    f.shortcuts.handleKeyDown(keyEvent({ key: 'M', code: 'KeyM' }), () => f.reader);
    expect(automatic).toBe(true); expect(f.manager.paused).toBe(true);
    expect(f.togglePaused).not.toHaveBeenCalled();
    automatic = false; locate.mockClear(); f.shortcuts.navigate(f.reader, 'nextSentence');
    expect(f.manager.skipAhead).toHaveBeenCalled(); expect(locate).not.toHaveBeenCalled();
    automatic = true; f.shortcuts.navigate(f.reader, 'nextSentence');
    expect(locate).toHaveBeenCalledWith(f.reader, false);
  });
});


it('leaves the new follow keys alone in editable fields and ignores held repeats', () => {
  const locate = vi.fn(); const manual = vi.fn();
  const f = setup({ locate, followMode: () => 'A', manual, isPluginPlayerOpen: () => true });
  for (const [key, code] of [['R', 'KeyR'], ['M', 'KeyM']]) {
    expect(f.shortcuts.handleKeyDown(keyEvent({ key, code, target: { tagName: 'INPUT' } }), () => f.reader)).toBe(false);
    expect(f.shortcuts.handleKeyDown(keyEvent({ key, code, repeat: true }), () => f.reader)).toBe(true);
  }
  expect(locate).not.toHaveBeenCalled(); expect(manual).not.toHaveBeenCalled();
  f.manager.active = false;
  expect(f.shortcuts.handleKeyDown(keyEvent({ key: 'R', code: 'KeyR' }), () => f.reader)).toBe(false);
});
