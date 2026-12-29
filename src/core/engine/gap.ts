import type { EngineSegment } from './types';
/**
 * The pause between sentences, and the pause where a paragraph begins, set
 * by the user for every voice in the player (issues #44, #142).
 *
 * Read Aloud's engine waits the voice's `sentenceDelay` — catalog data, 300
 * on a few Premium voices and 0 everywhere else — plus `DELAY_PARAGRAPH`
 * (200) when the next segment begins a paragraph (reader.js 39297,
 * 39504-39508), whatever the speed. The Engine waits `computeGap` instead,
 * and neither of those numbers enters it: before a paragraph, the paragraph
 * setting alone, the whole pause there and not an addition to the sentence
 * setting (issue #142, as xujialiu/OpenReader#60 reads it); elsewhere, the
 * sentence setting. Either is divided by the speed, and a switch that is off
 * means no pause. The settings are read at every boundary, so a change in
 * the pane lands on the next sentence in every open tab.
 */

import type { Settings } from '../settings';

export interface PauseSetting {
  enabled: boolean;
  /** At 1× speed, in milliseconds. */
  ms: number;
}

export interface PauseSettings {
  sentence: PauseSetting;
  paragraph: PauseSetting;
}

/** The two pause settings as the pane stores them (core/settings.ts). */
export function pauseSettingsOf(readAloud: Settings['readAloud']): PauseSettings {
  return {
    sentence: { enabled: readAloud.sentenceDelayEnabled, ms: readAloud.sentenceDelayMs },
    paragraph: { enabled: readAloud.paragraphDelayEnabled, ms: readAloud.paragraphDelayMs },
  };
}

export interface GapInput {
  /** Whether the upcoming segment begins a paragraph. */
  paragraph: boolean;
  /** The playback speed; anything that is not a positive number counts as 1×. */
  speed: number;
  settings: PauseSettings;
}

const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** The milliseconds to wait before the next segment. Pure, and the one place the arithmetic lives. */
export function computeGap(input: GapInput): number {
  const speed = finite(input.speed, 1) > 0 ? finite(input.speed, 1) : 1;
  const setting = input.paragraph ? input.settings.paragraph : input.settings.sentence;
  if (!setting.enabled) return 0;
  return Math.round(Math.max(0, finite(setting.ms, 0)) / speed);
}

export function continuesSentence(segment: Pick<EngineSegment, 'openReaderOffset' | 'openReaderContinuesSentence'>): boolean {
  return !!(segment.openReaderOffset || segment.openReaderContinuesSentence);
}

interface LocatedSegment extends EngineSegment {
  readonly position?: { start?: ArrayLike<number>; end?: ArrayLike<number> };
}

/** The last two SDT coordinates are the text node and offset. A separate
 * note loses its own pause even when body text follows it immediately. */
function sameBlock(opening: LocatedSegment, next: LocatedSegment): boolean {
  const start = opening.position?.start, end = opening.position?.end, body = next.position?.start;
  if (!start || start.length < 3 || end?.length !== start.length || body?.length !== start.length) return false;
  for (let i = 0; i < start.length - 2; i++) {
    if (!Number.isInteger(start[i]) || start[i] !== end[i] || start[i] !== body[i]) return false;
  }
  return true;
}

/** A skipped PDF opening can own the paragraph anchor of the first
 * surviving text. Leave the reader's Segment and index intact. */
export function retainedSegment(segments: ArrayLike<EngineSegment>, index: number, omitted?: (i: number) => boolean): EngineSegment {
  const segment = segments[index];
  if (omitted && segment.anchor !== 'paragraphStart') {
    for (let i = index - 1; i >= 0 && omitted(i); i--) {
      if (segments[i].anchor !== 'paragraphStart') continue;
      if (sameBlock(segments[i], segment)) return { text: segment.text, anchor: 'paragraphStart' };
      break;
    }
  }
  return segment;
}

/** The gap before `next`, by whether it begins a paragraph. */
export function gapBefore(next: Pick<EngineSegment, 'anchor' | 'openReaderOffset' | 'openReaderContinuesSentence'> | null | undefined, speed: number, settings: PauseSettings): number {
  if (next && continuesSentence(next)) return 0;
  return computeGap({ paragraph: next?.anchor === 'paragraphStart', speed, settings });
}
