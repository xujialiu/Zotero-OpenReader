import type { FollowMode } from '../read-aloud/follow-intent';
import { readHighlightLevels, toggleWord, writeHighlightLevels, type HighlightLevels, type WordTiming } from '../core/highlight-level';
import { findPersistedSpeed, nextSpeed, persistSpeed, readPersistedSpeed, type SpeedAction } from '../core/read-aloud-speed';
import { clampVolume, nextVolume, VOLUME_PREF, type VolumeAction } from '../core/read-aloud-volume';
import { autoScrollMode, DEFAULTS, playerLayout, setPlayerLayout, PREF_PREFIX, type AutoScrollMode, type PrefsBackend } from '../core/settings';
import { readGlobalSpeed } from '../read-aloud/read-aloud-memory';
import {
  ANNOTATION_TYPE,
  isAnnotateAction,
  isHighlightAction,
  isNavigationAction,
  isVolumeAction,
  NAVIGATION,
  SHORTCUT_ACTIONS,
  type NavigationAction,
  type ShortcutAction,
  type SkipGranularity,
} from '../core/shortcut-actions';
import { matchesShortcut, parseShortcut, type KeyEventLike, type Shortcut } from '../core/shortcuts';

/**
 * The part of Zotero's ReadAloudManager (reader/src/common/read-aloud/
 * manager.ts, reached as `reader._internalReader._readAloudManager`) that
 * the shortcuts drive. While playing, `setSpeed(speed, true)` re-speaks the
 * current segment at the new rate and asks Zotero to persist it — the same
 * call the popup's slider makes. While idle, persisting through Zotero
 * would *start* playback (see adjust()), so the pref is written directly.
 * `skipBack` / `skipAhead` are the popup's skip buttons: one sentence, or
 * one paragraph (segments anchored `paragraphStart`), from the current
 * position; while paused they move the highlight without playing.
 */
export interface ReadAloudManagerLike {
  active?: boolean;
  paused?: boolean;
  speed?: number;
  lang?: string | null;
  selectedVoiceID?: string | null;
  setSpeed(speed: number, persist?: boolean): void;
  skipBack?(granularity: SkipGranularity, accelerate?: boolean): void;
  skipAhead?(granularity: SkipGranularity, accelerate?: boolean): void;
}

type SkippingManager = ReadAloudManagerLike & Required<Pick<ReadAloudManagerLike, 'skipBack' | 'skipAhead'>>;

/**
 * Whether this manager is speaking right now. Zotero's `active` means "the
 * Read Aloud session is open": pause() leaves it true, and only closing the
 * popup deactivates. A popup left open on a background tab therefore stays
 * `active` forever, and treating that as "playing" would route every
 * shortcut to the hidden tab instead of the one the user is looking at.
 */
export function isSpeaking(manager: ReadAloudManagerLike | null): boolean {
  return !!manager?.active && !manager.paused;
}

/** A session is open (playing or paused) and the manager knows how to skip. */
function canSkip(manager: ReadAloudManagerLike | null): manager is SkippingManager {
  return !!manager?.active && typeof manager.skipBack === 'function' && typeof manager.skipAhead === 'function';
}

export interface ShortcutKeyEvent extends KeyEventLike {
  repeat?: boolean;
  defaultPrevented?: boolean;
  target?: unknown;
  /** The window the listener sits on — where the stop key's toast goes when no reader was picked. */
  currentTarget?: unknown;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface EventTargetLike {
  addEventListener(type: string, listener: (event: any) => void, options?: unknown): void;
  removeEventListener(type: string, listener: (event: any) => void, options?: unknown): void;
}

export interface ReadAloudShortcutsDeps {
  /** Speed follows the document's language even with a multilingual Voice. */
  documentLanguage?(reader: unknown): string | null;
  hasVoiceDraft?(reader: unknown): boolean;
  /** Prepare the preceding/following voice while keeping the old audio playing. */
  switchVoice?(reader: unknown, direction: -1 | 1): void;
  /** Raw binding text per action. Read on every key, so a settings change applies at once. */
  getBindings(): Record<ShortcutAction, string>;
  /** Full-key pref access, for Zotero's reader.readAloudVoices pref. */
  prefs: PrefsBackend;
  getManager(reader: unknown): ReadAloudManagerLike | null;
  /** What Zotero's resolveLanguage reads as `navigator.languages` when it picks among regional entries of the pref: a reader window's, since the sandbox has none. Absent or empty, Zotero's default regions decide. */
  preferredLanguages?(): readonly string[];
  /**
   * A speed the pref cannot carry: the manager sits on a tag Zotero never
   * persists under (a PDF's raw `/Lang`, issue #59), or no entry exists at
   * all. memory-sync learns it the way its pref observer would have.
   */
  rememberSpeed?(speed: number): void;
  showToast?(reader: unknown, speed: number): void;
  /** The volume's own toast, the level in percent (the speed's shows `1.3×`). */
  showVolumeToast?(reader: unknown, level: number): void;
  /** After a skip, what the popup's own buttons do: lock the view to the spoken position, so it follows again. */
  lockPosition?(reader: unknown): void;
  /** Position once, optionally enabling continuous follow; never changes paused audio. */
  locate?(reader: unknown, automatic: boolean): void;
  followMode?(reader: unknown): FollowMode;
  engineFollowsSkip?(reader: unknown): boolean;
  manual?(reader: unknown): void;
  /**
   * Whether Read Aloud exists on this reader at all (Zotero's
   * `reader.startReadAloudAtPosition` feature-detect). The smart key is
   * consumed whenever it does, in every session state — it never falls
   * through to the reader, which would page up on Shift+Space.
   */
  canReadAloud?(reader: unknown): boolean;
  /**
   * Whether the view has a text selection to start reading from (the
   * selection-popup state). Only consulted while idle, to keep an explicit
   * resume position from overriding a selection; an open session toggles
   * regardless (a stray selection must never steal the pause).
   */
  hasSelection?(reader: unknown): boolean;
  /**
   * Zotero's own start: bare `reader.startReadAloudAtPosition()`. With a
   * selection it starts there; without one an idle reader opens the popup
   * and auto-plays from Zotero's near-view saved position, else the first
   * visible segment.
   */
  startReadAloud?(reader: unknown): void;
  /**
   * The popup's play button: `reader.toggleReadAloudPaused()`. Unpausing
   * locks the view to the spoken position, and with a selection present
   * Zotero itself restarts from the selection (reader.js ~83595) — the
   * paused case needs nothing beyond this toggle.
   */
  togglePaused?(reader: unknown): void;
  /**
   * Whether Play waits for a voice to be chosen in the Player (issue #224):
   * true says so over the document, and the play key starts nothing.
   */
  needsVoice?(reader: unknown): boolean;
  /** Reserve the new Play before any asynchronous position lookup. */
  prepareStart?(reader: unknown): void;
  /**
   * Make the reader's current view take the next state push as the
   * session's first (read-aloud/return-to-spoken.ts, issue #76). Zotero's
   * EPUB, snapshot and Reading Mode views navigate only on a segment
   * change, which a re-emitted state never is; forgetting the state they
   * hold, between the lock and the re-emit, has them re-lock and navigate
   * on that push through Zotero's own code. The PDF view is left alone.
   */
  forgetViewState?(reader: unknown): void;
  /**
   * Re-emit the manager's state (`manager._stateChanged()`, a queued
   * onStateChange with no audio side effects), so a view just locked by
   * lockPosition gets a push to scroll back on right away. The PDF view
   * navigates on any push while locked; the DOM views on this one, which
   * forgetViewState made their first.
   */
  emitState?(reader: unknown): void;
  /**
   * Start at the position stored for this document. True when there was
   * one and Zotero was asked to start there; false when this document has
   * nothing stored — the smart key then falls back to startReadAloud.
   */
  resumeLastPosition?(reader: unknown): boolean;
  /**
   * The player's Options button in the reader's own document
   * (ui/player-options.ts). Null when no player is on screen: the key then
   * falls through to the reader, the rule the arrows and Shift+Enter
   * follow. There is nothing else to ask — the panel's open/closed state
   * never leaves Zotero's React component.
   */
  findOptionsButton?(reader: unknown): { click(): void } | null;
  /** Whether the plugin player is displayed on this reader, including while paused. */
  isPluginPlayerOpen?(reader: unknown): boolean;
  /**
   * Whether a Read Aloud player is open in any tab of any window
   * (read-aloud/player-stop.ts `open()`, issue #71). The stop key is taken
   * only then and falls through otherwise; unwired, it is never taken.
   */
  anyPlayerOpen?(): boolean;
  /** Closes every open player the headphone button's way and returns how many it closed (`stopAll().length`). */
  stopAllPlayers?(): number;
  /**
   * The stop key's toast — "Stopped Read Aloud in N tabs" — where the key
   * was pressed: `reader` is the picked reader, null when the window had
   * none to pick (the library tab selected); `fallbackDoc` is then the
   * document the key was pressed in.
   */
  showStopToast?(reader: unknown, count: number, fallbackDoc: unknown): void;
  /**
   * The highlight key's toast (issues #67 and #114): the two switches as
   * they stand after the press, and what the reader's active word
   * timestamp is — a stand-in means the voice has no word timing, so the
   * Word switch changes nothing on screen and the toast has to say so.
   */
  showAutoScrollToast?(reader: unknown, mode: AutoScrollMode): void;
  showHighlightToast?(reader: unknown, levels: HighlightLevels, timing: WordTiming): void;
  /** What the manager's active word timestamp is (read-aloud/highlight-style.ts `wordTiming`). Unwired reads as none. */
  wordTiming?(reader: unknown): WordTiming;
  /**
   * Zotero's own H / U (reader.js 82110-82116, issue #145): annotate the
   * segment the manager names (`getSegmentToAnnotate`) through
   * `addAnnotationFromReadAloudSegment`, which opens the annotation popup,
   * or retypes the one already open. False when there was no segment.
   */
  annotate?(reader: unknown, type: 'highlight' | 'underline'): boolean;
  log?(e: unknown): void;
}

export interface HandleOptions {
  /** Replaces the default `event.target` check; chrome windows look at the focused element inside nested frames instead. */
  isEditable?(event: ShortcutKeyEvent): boolean;
  /** The element with focus, followed into nested frames: a chrome window hears a reader's key with the reader's frame as its target. */
  focused?(): unknown;
}

export interface ReadAloudShortcuts {
  /** Returns true when the key was consumed. `resolveReader` returning null means "not in a reader context, let the key through". */
  handleKeyDown(event: ShortcutKeyEvent, resolveReader: () => unknown, options?: HandleOptions): boolean;
  /** Apply a speed action to a reader and return the new speed. */
  adjust(reader: unknown, action: SpeedAction): number;
  /** Step the volume pref, which every open chain follows (read-aloud/volume.ts), and return the new level in percent. */
  adjustVolume(reader: unknown, action: VolumeAction): number;
  /** Skip by sentence or paragraph; false when the reader has no open Read Aloud session to skip in. */
  navigate(reader: unknown, action: NavigationAction): boolean;
  /** The smart play key; false when this reader has no Read Aloud to act on, so the key is left alone. */
  smartPlay(reader: unknown): boolean;
  /** Locate the spoken position and switch to automatic; false with no open session. */
  returnToSpoken(reader: unknown): boolean;
  goToReadingPosition(reader: unknown): boolean;
  toggleFollowing(reader: unknown): boolean;
  /** Unfold or fold the player's options panel; false when no player is on screen. */
  toggleOptions(reader: unknown): boolean;
  /** The stop key: close every open player and say how many; returns the count closed (0 unwired). */
  stopReading(reader: unknown, fallbackDoc?: unknown): number;
  /** Word highlight on / off — the plugin's Word switch; the switches as set, or null when the write failed. */
  toggleWordHighlight(reader: unknown): HighlightLevels | null;
  toggleAutoScroll(reader: unknown): AutoScrollMode | null;
  /** Attach a capturing keydown listener to a window; idempotent per window, detaches itself on unload. */
  listen(target: EventTargetLike, resolveReader: () => unknown, options?: HandleOptions): void;
  unlisten(target: EventTargetLike): void;
  dispose(): void;
}

export function createReadAloudShortcuts(deps: ReadAloudShortcutsDeps): ReadAloudShortcuts {
  const log = (e: unknown) => deps.log?.(e);

  // Parsed bindings keyed by their text, so parsing repeats only when a pref changes
  const parsed = new Map<string, Shortcut | null>();
  const shortcutFor = (text: string): Shortcut | null => {
    if (!parsed.has(text)) parsed.set(text, parseShortcut(text));
    return parsed.get(text) ?? null;
  };

  const actionFor = (event: ShortcutKeyEvent): ShortcutAction | null => {
    const bindings = deps.getBindings();
    for (const action of SHORTCUT_ACTIONS) {
      const shortcut = shortcutFor(bindings[action] ?? '');
      if (shortcut && matchesShortcut(shortcut, event)) return action;
    }
    return null;
  };

  const managerOf = (reader: unknown): ReadAloudManagerLike | null => {
    try {
      return deps.getManager(reader);
    } catch (e) {
      log(e);
      return null;
    }
  };

  /**
   * The speed a tab whose manager has not learned its language yet (its
   * Player never opened) will read at, and that a speed key steps from
   * (#197): the Global speed while one speed is used everywhere, else
   * Zotero's stored speed, else the Global speed again, which is where a
   * press goes when Zotero's pref has no entry to carry it. Each press
   * updates the Global speed: through rememberSpeed with no entry, through
   * memory-sync's observer of Zotero's pref with one.
   */
  function idleSpeed(lang: string | null, preferred: readonly string[]): number {
    const global = readGlobalSpeed(deps.prefs);
    if (global === null) return readPersistedSpeed(deps.prefs, lang, preferred);
    const everywhere = deps.prefs.get(PREF_PREFIX + 'readAloud.globalSpeed');
    if (typeof everywhere === 'boolean' ? everywhere : DEFAULTS.readAloud.globalSpeed) return global;
    return findPersistedSpeed(deps.prefs, lang, preferred) ?? global;
  }

  function adjust(reader: unknown, action: SpeedAction): number {
    const manager = managerOf(reader);
    const lang = deps.documentLanguage?.(reader) ?? manager?.lang ?? null;
    // A manager only learns the persisted speed once it knows its language
    // (reader._syncPersistedVoicesToManager); before that its `speed` is the
    // constructor default, not the user's setting, so start from the setting.
    const preferred = deps.preferredLanguages?.() ?? [];
    const current = lang && typeof manager?.speed === 'number' ? manager.speed : idleSpeed(lang, preferred);
    const next = nextSpeed(current, action);
    // A held key at the limit must not keep restarting the same segment.
    if (next === current && action !== 'speedReset') return next;

    // Let Zotero persist only while it is playing. Its persistence path
    // (reader._setReadAloudVoice) re-syncs and activates an idle manager
    // that still holds a voice from an earlier popup — audio would start
    // with the popup closed — and it does nothing at all without a voice.
    // Outside that one case write the pref ourselves; the reader picks it
    // up when the popup opens.
    let persistedByZotero = false;
    if (manager) {
      const canPersist = !!manager.active && !!manager.selectedVoiceID;
      try {
        manager.setSpeed(next, canPersist);
        persistedByZotero = canPersist;
      } catch (e) {
        log(e);
      }
    }
    // With no language known the pref is updated for every language: the
    // user asked for a speed, not for a speed in one language. A speed the
    // pref cannot carry at all goes to the memory instead (issue #59).
    const stored = persistedByZotero || persistSpeed(deps.prefs, lang, next, preferred);
    // An unchanged native entry emits no observer notification (#354).
    const global = readGlobalSpeed(deps.prefs);
    if (!stored || (global !== null && global !== next)) deps.rememberSpeed?.(next);

    deps.showToast?.(reader, next);
    return next;
  }

  /**
   * The volume is a setting, not a state of the manager: the pref is the
   * one thing written, and the observer behind it moves every open chain
   * (index.ts). A write that fails shows no toast — the level did not move.
   */
  function adjustVolume(reader: unknown, action: VolumeAction): number {
    const current = clampVolume(deps.prefs.get(VOLUME_PREF));
    const next = nextVolume(current, action);
    try {
      deps.prefs.set(VOLUME_PREF, next);
    } catch (e) {
      log(e);
      return current;
    }
    deps.showVolumeToast?.(reader, next);
    return next;
  }

  function navigate(reader: unknown, action: NavigationAction): boolean {
    const manager = managerOf(reader);
    if (!canSkip(manager)) return false;
    const { direction, granularity } = NAVIGATION[action];
    try {
      if (direction === 'back') manager.skipBack(granularity);
      else manager.skipAhead(granularity);
    } catch (e) {
      log(e);
    }
    // A paused skip still locates in A; M changes only the spoken position.
    if (!deps.engineFollowsSkip?.(reader) && deps.followMode?.(reader) !== 'M') goToReadingPosition(reader);
    return true;
  }

  /** Read Aloud exists here, so the key is ours in every session state. */
  const canSmartPlay = (reader: unknown): boolean => {
    if (!deps.startReadAloud || !deps.canReadAloud) return false;
    try {
      return deps.canReadAloud(reader);
    } catch (e) {
      log(e);
      return false;
    }
  };

  const hasSelection = (reader: unknown): boolean => {
    try {
      return deps.hasSelection?.(reader) ?? false;
    } catch (e) {
      log(e);
      return false;
    }
  };

  /**
   * The one position key (action `startFromSelection`, its historical pref
   * name — notes/shift_space_logic.md): a session that is open, playing or
   * paused, gets the play button; an idle reader starts at the selection,
   * else at the stored position, else wherever Zotero's own start would.
   */
  function smartPlay(reader: unknown): boolean {
    if (!canSmartPlay(reader)) return false;
    try {
      // An entry or language picked with no voice: nothing to read in yet (issue #224)
      if (deps.needsVoice?.(reader)) return true;
    } catch (e) {
      log(e);
    }
    if (managerOf(reader)?.active) {
      try {
        deps.togglePaused?.(reader);
      } catch (e) {
        log(e);
      }
      return true;
    }
    try { deps.prepareStart?.(reader); } catch (e) { log(e); }
    if (!hasSelection(reader)) {
      let resumed = false;
      try {
        resumed = deps.resumeLastPosition?.(reader) ?? false;
      } catch (e) {
        log(e);
      }
      if (resumed) return true;
    }
    try {
      deps.startReadAloud?.(reader);
    } catch (e) {
      log(e);
    }
    return true;
  }

  /** A session is open (the view has a spoken position to return to) and the lock is wired. */
  const canReturnToSpoken = (reader: unknown): boolean => !!(deps.locate || deps.lockPosition) && !!managerOf(reader)?.active;

  function toggleFollowing(reader: unknown): boolean {
    if (!deps.followMode || !deps.manual || !deps.locate) return false;
    try {
      if (deps.followMode(reader) === 'A') deps.manual(reader);
      else deps.locate(reader, true);
      return true;
    } catch (e) { log(e); return false; }
  }

  const returnToSpoken = (reader: unknown) => locate(reader, true);
  const goToReadingPosition = (reader: unknown) => locate(reader, false);

  function locate(reader: unknown, automatic: boolean): boolean {
    if (!canReturnToSpoken(reader)) return false;
    if (deps.locate) {
      try { deps.locate(reader, automatic); return true; }
      catch (e) { log(e); return false; }
    }
    try {
      deps.lockPosition?.(reader);
    } catch (e) {
      log(e);
    }
    // Between the lock and the push: the DOM views act on a push only when
    // it is their first (issue #76)
    try {
      deps.forgetViewState?.(reader);
    } catch (e) {
      log(e);
    }
    try {
      deps.emitState?.(reader);
    } catch (e) {
      log(e);
    }
    return true;
  }

  /** The Options button, or null when the player is not on screen (or the lookup is not wired). */
  const optionsButton = (reader: unknown): { click(): void } | null => {
    try {
      return deps.findOptionsButton?.(reader) ?? null;
    } catch (e) {
      log(e);
      return null;
    }
  };

  function toggleOptions(reader: unknown): boolean {
    const button = optionsButton(reader);
    if (!button) return false;
    try {
      button.click();
    } catch (e) {
      log(e);
    }
    return true;
  }

  /** Whether the stop key has anything to do; false when the players are not wired or the lookup throws. */
  const anyPlayerOpen = (): boolean => {
    try {
      return deps.anyPlayerOpen?.() ?? false;
    } catch (e) {
      log(e);
      return false;
    }
  };

  function stopReading(reader: unknown, fallbackDoc: unknown = null): number {
    let count = 0;
    try {
      count = deps.stopAllPlayers?.() ?? 0;
    } catch (e) {
      log(e);
    }
    try {
      deps.showStopToast?.(reader, count, fallbackDoc);
    } catch (e) {
      log(e);
    }
    return count;
  }

  /**
   * The highlight levels are the plugin's two switches (core/highlight-level.ts,
   * issue #114): the key flips the Word switch, and turning it off never
   * leaves nothing — the Sentence switch comes on in the same press. The
   * switches' prefs are the one thing written: the pin
   * (core/highlight-pin.ts) moves Zotero's own level inside the write, and
   * Zotero repaints every open reader. Like the volume, a write that fails
   * shows no toast — the switches did not move.
   */
  function toggleWordHighlight(reader: unknown): HighlightLevels | null {
    const next = toggleWord(readHighlightLevels(deps.prefs));
    try {
      writeHighlightLevels(deps.prefs, next);
    } catch (e) {
      log(e);
      return null;
    }
    let timing: WordTiming = 'none';
    try {
      timing = deps.wordTiming?.(reader) ?? 'none';
    } catch (e) {
      log(e);
    }
    try {
      deps.showHighlightToast?.(reader, next, timing);
    } catch (e) {
      log(e);
    }
    return next;
  }

  /** Writes only the mode; the observer refreshes views without changing follow intent. */
  function toggleAutoScroll(reader: unknown): AutoScrollMode | null {
    let next: AutoScrollMode;
    try {
      const current = autoScrollMode(deps.prefs.get(PREF_PREFIX + 'readAloud.autoScrollMode'));
      // Most scrolling to least, and around (#157)
      next = current === 'line' ? 'sentence' : current === 'sentence' ? 'outside' : 'line';
      deps.prefs.set(PREF_PREFIX + 'readAloud.autoScrollMode', next);
    } catch (e) { log(e); return null; }
    try { deps.showAutoScrollToast?.(reader, next); } catch (e) { log(e); }
    return next;
  }

  function handleKeyDown(event: ShortcutKeyEvent, resolveReader: () => unknown, options: HandleOptions = {}): boolean {
    if (event.defaultPrevented) return false;
    const action = actionFor(event);
    if (!action) return false;
    const isEditable = options.isEditable ?? ((e: ShortcutKeyEvent) => isEditableTarget(e.target));
    if (isEditable(event)) return false;
    if (arrowKeyBelongsToWidget(event.key, event.target) || arrowKeyBelongsToWidget(event.key, options.focused?.())) return false;
    const reader = resolveReader();
    // The stop key takes no reader: it closes every player in every window,
    // and is the one key that works with the library tab selected. Taken
    // only while a player is open somewhere, else left alone (issue #71)
    if (action === 'stopReading') {
      if (!anyPlayerOpen()) return false;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return true;
      stopReading(reader, documentOf(event));
      return true;
    }
    if (!reader) return false;
    // The arrow keys page and scroll the reader: a sentence or paragraph key
    // is borrowed only while a Read Aloud session is open (playing or
    // paused) and falls through untouched otherwise. The smart key is
    // consumed whenever Read Aloud exists — only an older Zotero without
    // startReadAloudAtPosition leaves Shift+Space paging. The options key
    // needs the player itself on screen: the button is all there is to press.
    // The volume keys follow the skip keys: only with a session open, since
    // the reader grows a selection and resizes an annotation with them. The
    // highlight key is taken on any reader, idle included: the level is a
    // setting, and setting it before pressing play is the natural order.
    if (isNavigationAction(action) && !canSkip(managerOf(reader))) return false;
    if (isVolumeAction(action) && !managerOf(reader)?.active) return false;
    if (action === 'startFromSelection' && !canSmartPlay(reader)) return false;
    if ((action === 'returnToSpoken' || action === 'goToReadingPosition') && !canReturnToSpoken(reader)) return false;
    if (action === 'toggleFollowing' && (!deps.isPluginPlayerOpen?.(reader) || !deps.followMode || !deps.manual || !deps.locate)) return false;
    if (action === 'toggleOptions' && !optionsButton(reader)) return false;
    if (action === 'cyclePlayerLayout' && !deps.isPluginPlayerOpen?.(reader)) return false;
    if ((action === 'previousVoice' || action === 'nextVoice') && !managerOf(reader)?.active && !deps.hasVoiceDraft?.(reader)) return false;
    // The annotate keys follow Zotero's own H and U: only with a session open
    if (isAnnotateAction(action) && !managerOf(reader)?.active) return false;
    event.preventDefault();
    event.stopPropagation();
    // Only speed stepping repeats at the system keyboard rate.
    if (event.repeat && action !== 'speedUp' && action !== 'speedDown') return true;
    if (isNavigationAction(action)) navigate(reader, action);
    else if (isVolumeAction(action)) adjustVolume(reader, action);
    else if (action === 'startFromSelection') smartPlay(reader);
    else if (action === 'returnToSpoken') returnToSpoken(reader);
    else if (action === 'goToReadingPosition') goToReadingPosition(reader);
    else if (action === 'toggleFollowing') toggleFollowing(reader);
    else if (action === 'toggleOptions') toggleOptions(reader);
    else if (action === 'cyclePlayerLayout') {
      const current = playerLayout(deps.prefs);
      setPlayerLayout(deps.prefs, current === 'top' ? 'A' : current === 'A' ? 'B' : 'top');
    } else if (isHighlightAction(action)) toggleWordHighlight(reader);
    else if (action === 'toggleAutoScroll') toggleAutoScroll(reader);
    else if (action === 'previousVoice' || action === 'nextVoice') deps.switchVoice?.(reader, action === 'previousVoice' ? -1 : 1);
    else if (isAnnotateAction(action)) {
      try {
        deps.annotate?.(reader, ANNOTATION_TYPE[action]);
      } catch (e) {
        log(e);
      }
    }
    else adjust(reader, action);
    return true;
  }

  const listeners = new Map<EventTargetLike, { keydown: (event: any) => void; unload: () => void }>();

  function listen(target: EventTargetLike, resolveReader: () => unknown, options?: HandleOptions): void {
    if (listeners.has(target)) return;
    const keydown = (event: ShortcutKeyEvent) => {
      try {
        handleKeyDown(event, resolveReader, options);
      } catch (e) {
        log(e);
      }
    };
    const unload = () => unlisten(target);
    listeners.set(target, { keydown, unload });
    target.addEventListener('keydown', keydown, true);
    target.addEventListener('unload', unload, { once: true });
  }

  function unlisten(target: EventTargetLike): void {
    const entry = listeners.get(target);
    if (!entry) return;
    listeners.delete(target);
    try {
      target.removeEventListener('keydown', entry.keydown, true);
      target.removeEventListener('unload', entry.unload);
    } catch (e) {
      log(e);
    }
  }

  function dispose(): void {
    for (const target of [...listeners.keys()]) unlisten(target);
  }

  return { handleKeyDown, adjust, adjustVolume, navigate, smartPlay, returnToSpoken, goToReadingPosition, toggleFollowing, toggleOptions, stopReading, toggleWordHighlight, toggleAutoScroll, listen, unlisten, dispose };
}

/** The document a key was pressed in: the listening window's, else the target's own; null when neither is reachable. */
function documentOf(event: ShortcutKeyEvent): unknown {
  const e = event as { currentTarget?: { document?: unknown } | null; target?: { ownerDocument?: unknown } | null };
  try {
    return e.currentTarget?.document ?? e.target?.ownerDocument ?? null;
  } catch {
    return null;
  }
}

/**
 * Which reader a key pressed in a chrome window should drive: one that is
 * playing, else the one in the selected tab, else none — so the shortcuts
 * do nothing while the user is in the library with nothing playing. A
 * window without a tab bar (a separate reader window) has exactly its own
 * reader.
 */
export function pickReader<R extends { _window?: unknown; tabID?: string }>(
  readers: readonly R[],
  win: unknown,
  selectedTabID: string | null,
  isActive: (reader: R) => boolean,
): R | null {
  const inWindow = readers.filter((r) => r._window === win);
  if (!inWindow.length) return null;
  const playing = inWindow.find((r) => {
    try {
      return isActive(r);
    } catch {
      return false;
    }
  });
  if (playing) return playing;
  if (selectedTabID === null) return inWindow[inWindow.length - 1];
  return inWindow.find((r) => r.tabID === selectedTabID) ?? null;
}

const NON_TEXT_INPUT_TYPES = new Set(['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image']);

/** True when a key pressed on this element would type into it, so shortcuts must stay out of the way. */
export function isEditableTarget(target: unknown): boolean {
  const el = target as { tagName?: unknown; localName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
  if (!el || typeof el !== 'object') return false;
  try {
    if (el.isContentEditable === true) return true;
    const tag = String(el.tagName ?? el.localName ?? '').toLowerCase();
    if (tag === 'input') return !NON_TEXT_INPUT_TYPES.has(String(el.type ?? 'text').toLowerCase());
    return tag === 'textarea' || tag === 'select' || tag === 'editable-text' || tag === 'textbox' || tag === 'search-textbox';
  } catch {
    return false;
  }
}

/**
 * True when a left or right arrow belongs to the focused widget, which uses
 * it itself: the sidebar's Outline expands and collapses an item with it, a
 * slider moves with it. Zotero's focus manager leaves exactly these two
 * keys to exactly these two widgets, with any modifiers (reader.js
 * `FocusManager._handleKeyDown`, "Allow to expand/collapse outline items
 * with left and right arrow keys"); so do the shortcuts (#212). Zotero's
 * own Read Aloud keys (`KeyboardManager._handleKeyDown`) still skip on them
 * while a session is open; that is Zotero's, not these shortcuts'.
 */
export function arrowKeyBelongsToWidget(key: string, element: unknown): boolean {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return false;
  const el = element as { closest?(selector: string): unknown } | null;
  try {
    return !!el && typeof el.closest === 'function' && !!(el.closest('.outline-view') || el.closest('input[type="range"]'));
  } catch {
    return false;
  }
}

/** The focused element, following focus down through nested frames (reader iframe, view iframe) and shadow roots. */
export function deepActiveElement(doc: unknown): unknown {
  let el = (doc as { activeElement?: unknown } | null)?.activeElement ?? null;
  for (let depth = 0; depth < 10 && el; depth++) {
    const host = el as { contentDocument?: { activeElement?: unknown }; shadowRoot?: { activeElement?: unknown } };
    const inner = host.contentDocument?.activeElement ?? host.shadowRoot?.activeElement ?? null;
    if (!inner) break;
    el = inner;
  }
  return el;
}
