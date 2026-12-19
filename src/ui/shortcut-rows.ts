import { t } from '../core/l10n';
import { allowsBareArrows, SHORTCUT_ACTIONS, type ShortcutAction } from '../core/shortcut-actions';
import { DEFAULTS, loadSettings, PREF_PREFIX, type PrefsBackend } from '../core/settings';
import type { KeyEventLike } from '../core/shortcuts';
import { recorderOutcome, shortcutLabel } from './shortcut-recorder';

interface ElementLike {
  setAttribute(name: string, value: string): void;
  /** The armed button takes the focus, so the recording is the button's (issue #211). */
  focus?(): void;
  /** The message line's text (issue #31). */
  textContent: string;
  addEventListener(type: string, listener: (event: any) => void): void;
  classList: { toggle(name: string, force?: boolean): boolean };
}

/** The part of Document the rows need; tests pass a fake. */
export interface RowsDocument {
  getElementById(id: string): ElementLike | null;
  addEventListener(type: 'keydown' | 'focusin', listener: (event: any) => void, capture: boolean): void;
  removeEventListener(type: 'keydown' | 'focusin', listener: (event: any) => void, capture: boolean): void;
}

/** Whether a key aimed at `target` is typing into a field: a text input, a text area, an editable menulist or rich text. */
function isTextEntry(target: any): boolean {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const name = String(target.localName ?? '').toLowerCase();
  if (name === 'textarea' || name === 'search-textbox') return true;
  if (name === 'menulist') return !!target.editable;
  if (name !== 'input') return false;
  return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset', 'submit'].includes(String(target.type ?? 'text').toLowerCase());
}

type RecorderEvent = KeyEventLike & { preventDefault(): void; stopPropagation(): void };

/** The actions as the conflict message names them; thunks, since the strings are installed after this module loads (core/l10n.ts). */
const ACTION_NAMES: Record<ShortcutAction, () => string> = {
  speedReset: () => t('ztts-action-speed-reset'),
  speedDown: () => t('ztts-action-slower'),
  speedUp: () => t('ztts-action-faster'),
  volumeDown: () => t('ztts-action-quieter'),
  volumeUp: () => t('ztts-action-louder'),
  previousSentence: () => t('ztts-action-previous-sentence'),
  nextSentence: () => t('ztts-action-next-sentence'),
  previousParagraph: () => t('ztts-action-previous-paragraph'),
  nextParagraph: () => t('ztts-action-next-paragraph'),
  startFromSelection: () => t('ztts-action-play'),
  returnToSpoken: () => t('ztts-action-return'),
  goToReadingPosition: () => t('ztts-action-locate'),
  toggleFollowing: () => t('ztts-action-following'),
  toggleOptions: () => t('ztts-action-options'),
  cyclePlayerLayout: () => t('ztts-action-player-layout'),
  stopReading: () => t('ztts-action-stop'),
  toggleWordHighlight: () => t('ztts-action-word-highlight'),
  toggleAutoScroll: () => t('ztts-action-auto-scroll'),
  previousVoice: () => t('ztts-action-previous-voice'),
  nextVoice: () => t('ztts-action-next-voice'),
  highlightSentence: () => t('ztts-action-highlight-sentence'),
  underlineSentence: () => t('ztts-action-underline-sentence'),
};

/**
 * Wire the "Keyboard shortcuts" rows of the preferences pane. Each row has a
 * button showing the binding; clicking it records the next key combination
 * pressed anywhere in the pane (Esc cancels, Backspace clears). Bindings
 * are written straight to prefs, which the reader re-reads on every key.
 */
export function initShortcutRows(
  doc: RowsDocument, prefs: PrefsBackend, metaLabel: string, watch?: (refresh: () => void) => () => void,
): { refresh(): void; dispose(): void } {
  const prefKey = (action: ShortcutAction) => `${PREF_PREFIX}shortcuts.${action}`;
  const button = (action: ShortcutAction) => doc.getElementById(`ztts-key-${action}`);
  let recording: { action: ShortcutAction; handler: (event: RecorderEvent) => void; away: (event: any) => void } | null = null;

  /** Written as text: a description's `value` never wraps (issue #31). */
  const setMessage = (text: string) => {
    const line = doc.getElementById('ztts-key-message');
    if (line) line.textContent = text;
  };

  const refresh = () => {
    const bindings = loadSettings(prefs).shortcuts;
    for (const action of SHORTCUT_ACTIONS) {
      const el = button(action);
      if (!el) continue;
      const active = recording?.action === action;
      el.setAttribute('label', active ? t('ztts-recording') : shortcutLabel(bindings[action], metaLabel));
      el.classList.toggle('ztts-recording', active);
    }
  };

  const disarm = () => {
    if (recording) {
      doc.removeEventListener('keydown', recording.handler, true);
      doc.removeEventListener('focusin', recording.away, true);
    }
    recording = null;
  };
  const stop = () => {
    disarm();
    refresh();
  };

  /**
   * A recording is its row's button's (issue #211): the settings window is
   * one document for every pane, so a recording that heard every key there
   * took the next key typed into a Base URL or the search box. It ends when
   * the focus goes anywhere else, and a key aimed at a text field ends it and
   * reaches the field.
   */
  const start = (action: ShortcutAction) => {
    stop();
    setMessage('');
    const armed = button(action);
    const handler = (event: RecorderEvent & { target?: unknown }) => {
      if (isTextEntry(event.target)) {
        stop();
        return;
      }
      const outcome = recorderOutcome(event, action, loadSettings(prefs).shortcuts);
      if (outcome.kind === 'ignore') return;
      event.preventDefault();
      event.stopPropagation();
      if (outcome.kind === 'set') {
        prefs.set(prefKey(action), outcome.text);
      } else if (outcome.kind === 'clear') {
        prefs.set(prefKey(action), '');
      } else if (outcome.kind === 'reject') {
        setMessage(
          outcome.reason === 'conflict'
            ? t('ztts-key-conflict', { action: ACTION_NAMES[outcome.conflictsWith]() })
            : outcome.reason === 'unsupported'
              ? t('ztts-key-unsupported')
              : allowsBareArrows(action)
              ? t('ztts-key-needs-modifier-or-arrow')
              : t('ztts-key-needs-modifier'),
        );
      }
      stop();
    };
    const away = (event: any) => {
      if (event?.target !== armed) stop();
    };
    recording = { action, handler, away };
    doc.addEventListener('keydown', handler, true);
    refresh();
    armed?.focus?.();
    // After the focus has moved to the button, so its own focusin does not end it
    if (recording?.handler === handler) doc.addEventListener('focusin', away, true);
  };

  for (const action of SHORTCUT_ACTIONS) {
    button(action)?.addEventListener('command', () => (recording?.action === action ? stop() : start(action)));
    doc.getElementById(`ztts-key-clear-${action}`)?.addEventListener('command', () => {
      stop();
      prefs.set(prefKey(action), '');
      setMessage('');
      refresh();
    });
  }
  doc.getElementById('ztts-key-defaults')?.addEventListener('command', () => {
    stop();
    for (const action of SHORTCUT_ACTIONS) prefs.set(prefKey(action), DEFAULTS.shortcuts[action]);
    setMessage('');
    refresh();
  });
  refresh();

  const unwatch = watch?.(refresh);
  return { refresh, dispose() { unwatch?.(); disarm(); } };
}
