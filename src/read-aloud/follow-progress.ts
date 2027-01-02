import { autoScrollMode } from '../core/settings';
import type { WordTiming } from '../core/highlight-level';
import type { FollowIntent } from './follow-intent';
import type { Box, SentenceInViewDeps } from './sentence-in-view';

/**
 * Scroll at every line (#157): whether the sentence being read has a
 * highlighted word now (`word`), will have one once its first word is
 * spoken (`coming`), or has none to follow and scrolls at every sentence
 * (`sentence`).
 */
export type LineWords = 'word' | 'coming' | 'sentence';

/**
 * Which of the three a sentence is in. A word counts only while the Word
 * switch draws it; the whole-segment stand-in of a wordless voice is no
 * word; a sentence whose clip has real timings but no word active yet waits
 * for its first.
 */
export function lineWords(input: { wordShown: boolean; active: WordTiming; segment: WordTiming }): LineWords {
  if (!input.wordShown) return 'sentence';
  if (input.active === 'real') return 'word';
  if (input.active === 'stand-in') return 'sentence';
  return input.segment === 'real' ? 'coming' : 'sentence';
}

/** Whether two boxes lie on one line of text: they overlap vertically by at least half the shorter one's height. */
export function sameLine(a: Box, b: Box): boolean {
  const overlap = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return overlap > 0 && overlap >= Math.min(a[3] - a[1], b[3] - b[1]) / 2;
}

/** Source positions survive scrolling and reflow. Measure both in the same view at the advance. */
export interface SpokenText {
  state: any;
  sentence: any;
  word: any;
  run: number;
}

export type ResumeReason = 'start' | 'advance';
export type CheckVisibility = (text: SpokenText, reason: ResumeReason, nextLine?: SpokenText) => boolean;

export function visibleText(boxes: Box[], view: Box, line?: Box, panel?: Box): boolean {
  return boxes.some(b => {
    if (line && !sameLine(b, line)) return false;
    const left = Math.max(b[0], view[0]), top = Math.max(b[1], view[1]);
    const right = Math.min(b[2], view[2]), bottom = Math.min(b[3], view[3]);
    return right > left && bottom > top &&
      (!panel || left < panel[0] || top < panel[1] || right > panel[2] || bottom > panel[3]);
  });
}

// Wheel and repeated keys have no reliable end event in every reader.
// Expiry only allows a future advance, it never schedules a scroll.
const QUIET_MS = 180;
const samePosition = (a: any, b: any) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function createFollowProgress(deps: Pick<SentenceInViewDeps, 'now' | 'mode' | 'wordShown' | 'wordTiming' | 'segmentTiming' | 'error' | 'exportFunction'>) {
  let last: SpokenText | undefined;
  let held = false;
  let heldKey: string | undefined;
  let quietAt = 0;
  let pending = 0;
  const now = () => deps.now?.() ?? Date.now();
  function gesture(hold = false) {
    held ||= hold;
    quietAt = now() + QUIET_MS;
  }

  function scrolling() {
    if (held || now() < quietAt) gesture();
  }

  function navigation(result: any, target: any) {
    if (typeof result?.then === 'function') {
      const done = () => { pending--; };
      const callback = deps.exportFunction?.(done, target) ?? done;
      pending++;
      result.then(callback, callback);
    }
    return result;
  }

  function observe(reader: any, intent: FollowIntent, state: any, ready: boolean,
    check: CheckVisibility, correctedWord?: () => unknown): ResumeReason | false {
    if (!state?.active || !state.popupOpen || state.openReaderFinished) {
      last = undefined;
      intent.temporary = false;
      intent.spokenRun = undefined;
      return false;
    }
    if (state.paused) {
      // Resume and Retry can start on the same Segment in the same run.
      last = undefined;
      intent.spokenRun = undefined;
      return false;
    }
    if (state.openReaderWaiting || !state.activeSegment || state.openReaderRun == null) {
      if (intent.spokenRun == null || (state.openReaderWaiting && state.openReaderWaitingRun !== intent.spokenRun)) {
        intent.start ??= 'pending';
      }
      return false;
    }
    // Consume the opportunity even in a hidden pane or during a gesture.
    // A later word, focus change or scroll end must not replay it.
    const starting = intent.spokenRun !== state.openReaderRun;
    const blocked = intent.start === 'blocked';
    intent.spokenRun = state.openReaderRun;
    if (starting) intent.start = undefined;
    if (!starting && !intent.automatic && !intent.temporary) { last = undefined; return false; }
    try {
      const previous = last;
      const current: SpokenText = { state, run: state.openReaderRun,
        sentence: state.activeSegment.sourcePosition ?? state.activeSegment.position, word: state.activeWordSourcePosition };
      const resume = (reason: ResumeReason, text: SpokenText, nextLine?: SpokenText): ResumeReason | false => {
        if (!ready || held || heldKey || pending || now() < quietAt || !check(text, reason, nextLine)) return false;
        intent.automatic = true;
        intent.temporary = false;
        return reason;
      };
      if (starting) {
        last = current;
        return !intent.automatic && !blocked && resume('start', current);
      }
      if (!intent.temporary) { last = current; return false; }

      const words = autoScrollMode(deps.mode?.()) === 'line'
        ? lineWords({ wordShown: deps.wordShown?.() ?? true, active: deps.wordTiming?.(reader) ?? 'none',
          segment: deps.segmentTiming?.(reader) ?? 'none' }) : 'sentence';
      // Keep the last spoken line through the gap before a timed first word.
      if (words === 'coming') return false;
      if (words === 'word' && correctedWord) current.word = correctedWord();
      last = current;
      if (!previous || previous.run !== current.run) return false;
      const sameSentence = samePosition(previous.sentence, current.sentence);
      const byLine = words === 'word' && !!previous.word;
      if (sameSentence && (!byLine || samePosition(previous.word, current.word))) return false;
      if (words === 'word' && !current.word) return false;
      return resume('advance', previous, byLine ? current : undefined);
    } catch (error) {
      last = undefined;
      deps.error(error);
      return false;
    }
  }
  // A waiting Highlight can arrive even for prefetched speech. Placing
  // the sentence starts a smooth scroll that the first word may see
  // before it moves, too early to correct it (#693).
  function deferWaitingScroll(reader: unknown, state: any): boolean {
    return !!state.openReaderWaiting && !state.paused && !!last && last.run === state.openReaderWaitingRun
      && autoScrollMode(deps.mode?.()) === 'line' && (deps.wordShown?.() ?? true)
      && deps.segmentTiming?.(reader, state.activeSegment) !== 'stand-in';
  }

  return { observe, deferWaitingScroll, gesture, navigation, scrolling,
    keyDown(key: string) { heldKey = key; },
    keyUp(e: KeyboardEvent) { if (e.key === heldKey) heldKey = undefined; },
    release(e: Event) { held = false; if (e.type === 'blur') heldKey = undefined; },
    settled() { quietAt = 0; },
  };
}
