import { describe, expect, it } from 'vitest';
import type { PauseSettings } from '../../../src/core/engine/gap';
import type { PrefetchSettings } from '../../../src/core/engine/prefetch';
import { EngineSession, type PlaybackNotice } from '../../../src/core/engine/session';
import type { EngineSegment, WordTiming } from '../../../src/core/engine/types';
import { EventLog, FakeAudio, FakeFetch, flush, segments, VirtualClock, voice, type FakeClip } from './harness';

const pauses = (sentence: number | null, paragraph: number | null): PauseSettings => ({
  sentence: { enabled: sentence !== null, ms: sentence ?? 0 },
  paragraph: { enabled: paragraph !== null, ms: paragraph ?? 0 },
});

function setup(options: { settings?: PauseSettings; texts?: string[]; lang?: string; sentenceDelay?: number; prefetch?: PrefetchSettings } = {}) {
  const clock = new VirtualClock();
  const audio = new FakeAudio(clock);
  const fetch = new FakeFetch();
  const log = new EventLog();
  const notices: PlaybackNotice[] = [];
  const errors: unknown[] = [];
  let settings = options.settings ?? pauses(0, 200);
  let prefetch = options.prefetch;
  const session = new EngineSession<FakeClip>({
    clock,
    audio,
    fetch: (segment, voice, signal, onRequest) => {
      const result = fetch.fetch(segment, voice, signal);
      onRequest?.();
      return result;
    },
    pauses: () => settings,
    ...(prefetch ? { prefetch: () => prefetch! } : {}),
    emit: log.emit,
    notice: (kind) => notices.push(kind),
    log: (e) => errors.push(e),
  });
  const list = segments(...(options.texts ?? ['¶One two three.', 'Four five.', 'Six seven eight.', '¶Nine ten.', 'Eleven.']));
  const v = voice('compatible::alloy', options.lang ?? 'en-US', options.sentenceDelay ?? 0);
  return {
    clock,
    audio,
    fetch,
    log,
    notices,
    errors,
    session,
    list,
    v,
    setSettings: (s: PauseSettings) => (settings = s),
    setPrefetch: (p: PrefetchSettings) => (prefetch = p),
    /** Bind as `_createController` does, then `paused = …`. */
    open(backwardStopIndex: number | null = 0, paused = false) {
      const result = session.bind({ voice: v, segments: list, backwardStopIndex, forwardStopIndex: null });
      session.setPaused(paused);
      return result;
    },
  };
}

/** Seconds a segment of the harness plays at 1×. */
const seconds = (text: string) => text.length * 0.05;

describe('EngineSession: sentence to sentence', () => {
  it('after 50 ms fetches only the next sentence from the selected start, and plays in order', async () => {
    const t = setup({ prefetch: { sentences: 5, requests: 2 } });
    t.fetch.hold = true;
    t.open(1);
    await t.clock.advance(49);
    expect(t.fetch.texts()).toEqual(['Four five.']);
    await t.clock.advance(1);
    expect(t.fetch.texts()).toEqual(['Four five.', 'Six seven eight.']);
    t.fetch.respond('Six seven eight.');
    await t.clock.advance(200);
    expect(t.audio.started).toHaveLength(0);
    expect(t.fetch.texts()).toHaveLength(2);
    t.fetch.respond('Four five.');
    await t.clock.advance(0);
    expect(t.fetch.texts()).toEqual(['Four five.', 'Six seven eight.', 'Nine ten.', 'Eleven.']);
    await t.clock.advance(500);
    expect(t.audio.started.map(s => s.clip.name)).toEqual(['compatible::alloy:Four five.', 'compatible::alloy:Six seven eight.']);
  });

  it('waits for first playback at concurrency one', async () => {
    const t = setup({ prefetch: { sentences: 5, requests: 1 } });
    t.fetch.hold = true;
    t.open(1);
    await t.clock.advance(300);
    expect(t.fetch.texts()).toEqual(['Four five.']);
    t.fetch.respond('Four five.');
    await t.clock.advance(0);
    expect(t.fetch.texts()).toEqual(['Four five.', 'Six seven eight.']);
  });

  it('rechecks a pending PDF omission and fetches the next readable sentence only for a live start', async () => {
    for (const stop of [false, true]) {
      const t = setup();
      t.fetch.hold = true;
      let checked = false;
      let finish!: () => void;
      const check = new Promise<void>(resolve => { finish = resolve; });
      t.session.notePages = {
        prepare: index => index === 1 && !checked ? check : undefined,
        omitted: index => checked && index === 1,
        revision: () => 0,
      };
      t.open();
      await t.clock.advance(51);
      expect(t.session.prefetchReport).toMatchObject({ startup: true, order: [1], open: 1 });
      if (stop) t.session.end();
      checked = true;
      finish();
      await flush();
      expect(t.fetch.texts()).toEqual(stop ? ['One two three.'] : ['One two three.', 'Six seven eight.']);
    }
  });

  it('drops the startup request when paused or stopped or when the selection ends', async () => {
    for (const action of ['pause', 'stop', 'selection', 'skip'] as const) {
      const t = setup();
      t.fetch.hold = true;
      t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 1, forwardStopIndex: action === 'selection' ? 2 : null });
      t.session.setPaused(false);
      await t.clock.advance(20);
      if (action === 'pause') t.session.setPaused(true);
      if (action === 'stop') t.session.end();
      if (action === 'skip') t.session.skipAhead('sentence');
      await t.clock.advance(35);
      expect(t.fetch.texts()).toEqual(['Four five.']);
    }
  });

  it('fetches the first segment, then plays it from the start at the speed, with its events in Read Aloud’s order', async () => {
    const t = setup();
    t.open(0);
    expect(t.session.buffering).toBe(true);
    expect(t.log.list()).toEqual(['BufferingChange:One two three.']);
    await t.clock.advance(0);
    expect(t.log.list()).toEqual(['BufferingChange:One two three.', 'BufferingChange:One two three.', 'ActiveSegmentChange:One two three.']);
    expect(t.audio.started.map((s) => [s.clip.name, s.offset, s.rate])).toEqual([['compatible::alloy:One two three.', 0, 1]]);
    expect(t.session.buffering).toBe(false);
    expect(t.session.position).toBe(0);
  });

  it('without the pane’s numbers, prefetches three ahead two at a time, as Read Aloud does, the next one asked for first', async () => {
    const t = setup();
    t.fetch.hold = true;
    t.open(0);
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    // Next first by score (+10000), then by risk
    expect(t.fetch.texts()).toEqual(['One two three.', 'Four five.', 'Six seven eight.']);
    t.fetch.respond('Four five.');
    await flush();
    expect(t.fetch.texts()).toEqual(['One two three.', 'Four five.', 'Six seven eight.', 'Nine ten.']);
  });

  it('prefetches as many sentences ahead as the setting says, with as many requests at once (issue #166)', async () => {
    const texts = Array.from({ length: 12 }, (_, i) => `Sentence number ${i}.`);
    const t = setup({ texts, prefetch: { sentences: 5, requests: 3 } });
    t.fetch.hold = true;
    t.open(0);
    t.fetch.respond(texts[0]);
    await t.clock.advance(0);
    expect(t.fetch.texts()).toEqual(texts.slice(0, 4));
    for (const text of texts.slice(1, 4)) t.fetch.respond(text);
    await flush();
    // Five past the one playing, never a sixth
    expect(t.fetch.texts()).toEqual(texts.slice(0, 6));
    t.fetch.respond(texts[4]);
    t.fetch.respond(texts[5]);
    await flush();
    expect(t.fetch.texts()).toEqual(texts.slice(0, 6));
    // What the diagnostics read: the last start's numbers and targets, and the most requests open at once
    expect(t.session.prefetchReport).toEqual({ from: 1, sentences: 5, requests: 3, order: [1, 2, 3, 4, 5], open: 0, peak: 3 });
  });

  it('reads the numbers at every start: a change applies from the next sentence (issue #166)', async () => {
    const texts = Array.from({ length: 12 }, (_, i) => `Sentence ${i}.`);
    const t = setup({ texts, prefetch: { sentences: 3, requests: 3 } });
    t.open(0);
    await t.clock.advance(0);
    expect(t.fetch.texts()).toEqual(texts.slice(0, 4));
    t.setPrefetch({ sentences: 8, requests: 5 });
    await t.clock.advance(seconds(texts[0]) * 1000 + 1);
    // Sentence 1 started: up to eight past it
    expect(t.session.position).toBe(1);
    expect(t.fetch.texts()).toEqual(texts.slice(0, 10));
  });

  it('after a skip, asks nothing more for the place it left; what is on its way finishes (issue #166)', async () => {
    const texts = Array.from({ length: 20 }, (_, i) => `Sentence ${i}.`);
    const t = setup({ texts, prefetch: { sentences: 5, requests: 1 } });
    t.fetch.hold = true;
    t.open(0);
    t.fetch.respond(texts[0]);
    await t.clock.advance(0);
    expect(t.fetch.texts()).toEqual(texts.slice(0, 2));
    t.session.skipAhead('sentence', true);
    await t.clock.advance(600);
    // The sentence skipped to is asked for at once, beside the one prefetch request still open
    expect(t.session.position).toBe(5);
    const target = texts[5];
    expect(t.fetch.texts()).toEqual([texts[0], texts[1], target]);
    t.fetch.respond(texts[1]);
    await flush();
    expect(t.fetch.texts()).toEqual([texts[0], texts[1], target]);
  });

  it.each([1, 2])('releases all %i old Prefetch slots on Stop and restart (#476)', async requests => {
    const texts = Array.from({ length: 12 }, (_, i) => `Sentence ${i}.`);
    const t = setup({ texts, prefetch: { sentences: 5, requests } });
    t.fetch.hold = true;
    t.open();
    t.fetch.respond(texts[0]);
    await flush();
    expect(t.session.prefetchReport?.open).toBe(requests);
    t.session.end();
    t.open(6);
    t.fetch.respond(texts[6]);
    await flush();
    expect(t.fetch.texts().slice(requests + 1)).toEqual(texts.slice(6, 7 + requests));
    for (let i = 1; i <= requests; i++) t.fetch.respond(texts[i]);
    await flush();
    expect(t.fetch.texts().slice(requests + 1)).toEqual(texts.slice(6, 7 + requests));
    expect(t.session.prefetchReport?.open).toBe(requests);
    t.fetch.respond(texts[7]);
    await flush();
    expect(t.fetch.texts().at(-1)).toBe(texts[7 + requests]);
  });

  it('ends a segment with Changing/Change to none, waits the gap, and fires the next Change just before its audio', async () => {
    const t = setup({ settings: pauses(300, 200) });
    t.open(0);
    await t.clock.advance(0);
    t.log.clear();
    await t.clock.advance(seconds('One two three.') * 1000);
    expect(t.log.list()).toEqual(['ActiveSegmentChanging:null', 'ActiveSegmentChange:null']);
    expect(t.session.position).toBe(1);
    expect(t.session.inGap).toBe(true);
    await t.clock.advance(299);
    expect(t.audio.started).toHaveLength(1);
    await t.clock.advance(1);
    expect(t.audio.started.map((s) => s.clip.name)).toEqual(['compatible::alloy:One two three.', 'compatible::alloy:Four five.']);
    expect(t.log.list().slice(2)).toEqual(['BufferingChange:Four five.', 'BufferingChange:Four five.', 'ActiveSegmentChange:Four five.']);
  });

  it('waits the paragraph setting alone before a paragraph, divided by the speed', async () => {
    const t = setup({ settings: pauses(300, 400) });
    t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 2, forwardStopIndex: null });
    t.session.setSpeed(2);
    t.session.setPaused(false);
    await t.clock.advance(0);
    await t.clock.advance((seconds('Six seven eight.') / 2) * 1000);
    expect(t.session.position).toBe(3);
    await t.clock.advance(199);
    expect(t.audio.started).toHaveLength(1);
    await t.clock.advance(1);
    expect(t.audio.started).toHaveLength(2);
    expect(t.audio.started[1].rate).toBe(2);
  });

  it('waits nothing while both switches are off, whatever the voice’s own delay', async () => {
    const t = setup({ settings: pauses(null, null), sentenceDelay: 300 });
    t.open(2);
    await t.clock.advance(0);
    await t.clock.advance(seconds('Six seven eight.') * 1000);
    expect(t.audio.started).toHaveLength(2);
  });

  it('reads the settings at every boundary', async () => {
    const t = setup({ settings: pauses(0, 0) });
    t.open(0);
    await t.clock.advance(0);
    t.setSettings(pauses(1000, 0));
    await t.clock.advance(seconds('One two three.') * 1000 + 999);
    expect(t.audio.started).toHaveLength(1);
    await t.clock.advance(1);
    expect(t.audio.started).toHaveLength(2);
  });

  it('drops the rest of the gap on a pause, and plays the next segment from its start on Play', async () => {
    const t = setup({ settings: pauses(1000, 0) });
    t.open(0);
    await t.clock.advance(0);
    await t.clock.advance(seconds('One two three.') * 1000 + 200);
    t.session.setPaused(true);
    expect(t.session.inGap).toBe(false);
    await t.clock.advance(5000);
    expect(t.audio.started).toHaveLength(1);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.map((s) => [s.clip.name.slice(s.clip.name.lastIndexOf(':') + 1), s.offset])).toEqual([
      ['One two three.', 0],
      ['Four five.', 0],
    ]);
  });

  it('at the end of the document goes back to where the run began and completes; Play starts there again', async () => {
    const t = setup({ settings: pauses(0, 0) });
    t.open(3);
    await t.clock.advance(0);
    await t.clock.advance(seconds('Nine ten.') * 1000);
    await t.clock.advance(seconds('Eleven.') * 1000);
    expect(t.log.list().slice(-3)).toEqual(['ActiveSegmentChanging:null', 'ActiveSegmentChange:null', 'Complete:null']);
    expect(t.session.position).toBe(3);
    expect(t.session.paused).toBe(false);
    // The manager pauses itself on Complete; Play sets paused = false again
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.at(-1)?.clip.name).toBe('compatible::alloy:Nine ten.');
  });

  it('stops at a forward stop, one past it, and completes (reader.js 39493-39498)', async () => {
    const t = setup({ settings: pauses(0, 0) });
    t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 0, forwardStopIndex: 2 });
    t.session.setPaused(false);
    await t.clock.advance(0);
    await t.clock.advance(seconds('One two three.') * 1000 + 1);
    await t.clock.advance(seconds('Four five.') * 1000 + 1);
    expect(t.log.list().slice(-5)).toEqual([
      'ActiveSegmentChanging:null',
      'ActiveSegmentChange:null',
      'ActiveSegmentChanging:Six seven eight.',
      'ActiveSegmentChange:Six seven eight.',
      'Complete:null',
    ]);
    expect(t.session.forwardStopIndex).toBe(null);
  });
});

describe('EngineSession: pause and resume', () => {
  it('cuts at once, keeps the word, and resumes exactly where it stopped within 5 s', async () => {
    const t = setup();
    t.fetch.timings = (s) => (s.text === 'One two three.' ? [{ start: 0, end: 0.2, charStart: 0, charEnd: 3 }, { start: 0.2, end: 0.45, charStart: 4, charEnd: 7 }] : null);
    t.open(0);
    await t.clock.advance(0);
    await t.clock.advance(300);
    expect(t.session.activeTimestampIndex).toBe(1);
    t.session.setPaused(true);
    expect(t.audio.current).toBeUndefined();
    expect(t.session.activeTimestampIndex).toBe(1);
    await t.clock.advance(4900);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.at(-1)?.offset).toBeCloseTo(0.3, 9);
    expect(t.audio.onsets).toEqual([]);
  });

  it('goes back one word after 5 s and two after 20 s, for an English voice', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(400);
    t.session.setPaused(true);
    await t.clock.advance(5000);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.onsets).toEqual([{ position: 0.4, words: 1 }]);
    expect(t.audio.started.at(-1)?.offset).toBeCloseTo(0, 9);
    await t.clock.advance(200);
    t.session.setPaused(true);
    await t.clock.advance(20_000);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.onsets[1].words).toBe(2);
  });

  it('resumes exactly after a long pause for a voice that is not English', async () => {
    const t = setup({ lang: 'de-DE' });
    t.open(0);
    await t.clock.advance(400);
    t.session.setPaused(true);
    await t.clock.advance(30_000);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.onsets).toEqual([]);
    expect(t.audio.started.at(-1)?.offset).toBeCloseTo(0.4, 9);
  });

  it('uses a paused offset only for the resume of that pause: a later return starts the sentence from its start', async () => {
    const t = setup({ settings: pauses(0, 0) });
    t.open(0);
    await t.clock.advance(500);
    t.session.setPaused(true);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.at(-1)?.offset).toBeCloseTo(0.5, 9);
    // Plays on into the next sentence, then back to the one once paused on
    await t.clock.advance(400);
    expect(t.session.position).toBe(1);
    t.session.skipBack('sentence');
    await t.clock.advance(600);
    expect(t.audio.started.at(-1)?.clip.name).toBe('compatible::alloy:One two three.');
    expect(t.audio.started.at(-1)?.offset).toBe(0);
  });

  it('keeps the resume through a skip away and back while paused, as Read Aloud does', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(300);
    t.session.setPaused(true);
    t.session.skipAhead('sentence');
    t.session.skipBack('sentence');
    await t.clock.advance(1000);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.at(-1)?.offset).toBeCloseTo(0.3, 9);
  });

  it('plays a sentence paused while its audio was on the way from the start', async () => {
    const t = setup();
    t.fetch.hold = true;
    t.open(0);
    t.session.setPaused(true);
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    expect(t.audio.started).toHaveLength(0);
    expect(t.session.buffering).toBe(false);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.map((s) => s.offset)).toEqual([0]);
  });

  it('asks a suspended output to run on Play', async () => {
    const t = setup();
    t.audio.isRunning = false;
    t.open(0);
    expect(t.audio.resumes).toBe(1);
  });
});

describe('EngineSession: skipping', () => {
  it('cuts the audio and moves the highlight at once, and fetches the target 600 ms after the last skip', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(100);
    t.log.clear();
    t.fetch.requests.length = 0;
    t.session.skipAhead('sentence');
    expect(t.audio.current).toBeUndefined();
    expect(t.log.list()).toEqual(['ActiveSegmentChanging:Four five.']);
    expect(t.session.lastSkipGranularity).toBe('sentence');
    await t.clock.advance(400);
    t.session.skipAhead('sentence');
    await t.clock.advance(599);
    expect(t.audio.started).toHaveLength(1);
    await t.clock.advance(1);
    expect(t.audio.started.at(-1)?.clip.name).toBe('compatible::alloy:Six seven eight.');
    expect(t.session.lastSkipGranularity).toBe('sentence');
  });

  it('moves only the highlight while paused: Changing and Change at once, nothing fetched', async () => {
    const t = setup();
    t.open(0, true);
    t.log.clear();
    t.session.skipAhead('paragraph');
    expect(t.log.list()).toEqual(['ActiveSegmentChanging:Nine ten.', 'ActiveSegmentChange:Nine ten.']);
    await t.clock.advance(1000);
    expect(t.fetch.requests).toHaveLength(0);
    expect(t.audio.started).toHaveLength(0);
  });

  it('skips by paragraphs and by five with accelerate, clamped to the document', () => {
    const t = setup({ texts: ['¶a', 'b', 'c', '¶d', 'e', '¶f', 'g', 'h', 'i', 'j'] });
    t.open(6, true);
    // From inside a paragraph, back past its own start to the previous one's (reader.js 39424-39429)
    t.session.skipBack('paragraph');
    expect(t.session.position).toBe(3);
    t.session.skipBack('paragraph');
    expect(t.session.position).toBe(0);
    t.session.skipAhead('paragraph');
    expect(t.session.position).toBe(3);
    t.session.skipAhead('sentence');
    t.session.skipBack('paragraph');
    expect(t.session.position).toBe(0);
    t.session.skipAhead('paragraph', true);
    expect(t.session.position).toBe(9);
    t.session.skipBack('sentence', true);
    expect(t.session.position).toBe(4);
    t.session.skipAhead('sentence', true);
    t.session.skipAhead('sentence', true);
    expect(t.session.position).toBe(9);
    t.session.skipBack('sentence', true);
    t.session.skipBack('sentence', true);
    expect(t.session.position).toBe(0);
  });

  it('fetches nothing for a skip whose session ended within the debounce', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(100);
    t.fetch.requests.length = 0;
    t.session.skipAhead('paragraph');
    t.session.end();
    await t.clock.advance(2000);
    expect(t.fetch.requests).toHaveLength(0);
  });
});

describe('EngineSession: speed', () => {
  it('re-stretches the clip playing at the same position, a hard cut', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(300);
    t.session.setSpeed(1.5);
    expect(t.audio.started.map((s) => [s.offset, s.rate, s.stopped])).toEqual([
      [0, 1, true],
      [0.3, 1.5, false],
    ]);
    await t.clock.advance(200);
    expect(t.session.currentPlaybackTime()).toBeCloseTo(0.6, 9);
  });

  it('applies at the next start while paused, in the gap or buffering', async () => {
    const t = setup({ settings: pauses(500, 0) });
    t.fetch.hold = true;
    t.open(0);
    t.session.setSpeed(2);
    t.fetch.hold = false;
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    expect(t.audio.started.map((s) => s.rate)).toEqual([2]);
    await t.clock.advance((seconds('One two three.') / 2) * 1000 + 100);
    t.session.setSpeed(1.25);
    expect(t.audio.started).toHaveLength(1);
    await t.clock.advance(400 / 1.25);
    // 500 ms at 2× is 250 ms; the new speed divides the next gap, the clip plays at it
    expect(t.audio.started.map((s) => s.rate)).toEqual([2, 1.25]);
  });
});

describe('EngineSession: errors and Retry', () => {
  it('lands on the failed segment, reports its error word, and fails again on Play without asking', async () => {
    const t = setup();
    t.fetch.answer = () => ({ audio: null, error: 'network' });
    t.open(0);
    await t.clock.advance(0);
    expect(t.log.list()).toEqual(['BufferingChange:One two three.', 'BufferingChange:One two three.', 'ActiveSegmentChange:One two three.', 'Error:One two three.']);
    expect(t.session.error).toBe('network');
    expect(t.notices.at(-1)).toBe('failed');
    t.log.clear();
    t.session.setPaused(false);
    expect(t.log.list()).toEqual(['ActiveSegmentChange:One two three.', 'Error:One two three.']);
    expect(t.fetch.requests).toHaveLength(1);
  });

  it('passes a provider’s own error word through: a rate limit reads as quota-exceeded, a Zotero daily limit as itself', async () => {
    for (const word of ['quota-exceeded', 'daily-limit-exceeded']) {
      const t = setup();
      t.fetch.answer = () => ({ audio: null, error: word });
      t.open(0);
      await t.clock.advance(0);
      expect(t.session.error).toBe(word);
    }
  });

  it('retries only a failed segment: ErrorCleared, then the segment is asked for again', async () => {
    const t = setup();
    let fail = true;
    const answer = t.fetch.answer;
    t.fetch.answer = (s, v) => (fail ? { audio: null, error: 'network' } : answer(s, v));
    t.open(0);
    await t.clock.advance(0);
    fail = false;
    t.log.clear();
    t.session.retry();
    expect(t.log.list()[0]).toBe('ErrorCleared:One two three.');
    expect(t.session.error).toBe(null);
    await t.clock.advance(0);
    expect(t.audio.started.map((s) => s.clip.name)).toEqual(['compatible::alloy:One two three.']);
    t.session.retry();
    expect(t.fetch.requests).toHaveLength(2 + 3);
  });

  it('forgets every failure on clearFailures, with ErrorCleared only while an error is set (issue #238)', async () => {
    const t = setup();
    let fail = true;
    const answer = t.fetch.answer;
    t.fetch.answer = (s, v) => (fail ? { audio: null, error: 'network' } : answer(s, v));
    t.open(0);
    await t.clock.advance(0);
    expect(t.session.error).toBe('network');
    fail = false;
    t.log.clear();
    t.session.clearFailures();
    expect(t.session.error).toBe(null);
    expect(t.log.list()).toEqual(['ErrorCleared:One two three.']);
    t.session.clearFailures();
    expect(t.log.list()).toHaveLength(1);
    expect(t.audio.started).toHaveLength(0);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.map((s) => s.clip.name)).toEqual(['compatible::alloy:One two three.']);
  });

  it('reports audio that will not decode as unknown, so the error shows and Retry works', async () => {
    const t = setup();
    let bad = true;
    const answer = t.fetch.answer;
    t.fetch.answer = (s, v) => (bad ? { audio: { name: 'x', duration: 1, undecodable: true } } : answer(s, v));
    t.open(0);
    await t.clock.advance(0);
    expect(t.session.error).toBe('unknown');
    expect(t.log.of('Error')).toEqual(['One two three.']);
    expect(t.errors).toHaveLength(1);
    bad = false;
    t.session.retry();
    await t.clock.advance(0);
    expect(t.audio.started).toHaveLength(1);
  });

  it('has the undecodable answer dropped where it is kept, so Retry reaches the provider again', async () => {
    const t = setup();
    const discarded: string[] = [];
    const session = new EngineSession<FakeClip>({
      clock: t.clock,
      audio: t.audio,
      fetch: (segment, v) => Promise.resolve({ audio: { name: segment.text, duration: 1, undecodable: true } }),
      discard: (segment, v) => discarded.push(`${v.id}:${segment.text}`),
      pauses: () => pauses(0, 0),
      emit: t.log.emit,
    });
    session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 0, forwardStopIndex: null });
    session.setPaused(false);
    await t.clock.advance(0);
    expect(session.error).toBe('unknown');
    expect(discarded).toEqual(['compatible::alloy:One two three.']);
  });

  it('asks once more for a segment whose read-ahead failed, when playback reaches it', async () => {
    const t = setup({ settings: pauses(0, 0) });
    const answer = t.fetch.answer;
    let fourFails = true;
    t.fetch.answer = (s, v) => (s.text === 'Four five.' && fourFails ? { audio: null, error: 'network' } : answer(s, v));
    t.open(0);
    await t.clock.advance(0);
    expect(t.fetch.texts().filter((x) => x === 'Four five.')).toHaveLength(1);
    expect(t.session.error).toBe(null);
    fourFails = false;
    await t.clock.advance(seconds('One two three.') * 1000);
    expect(t.fetch.texts().filter((x) => x === 'Four five.')).toHaveLength(2);
    expect(t.audio.started.at(-1)?.clip.name).toBe('compatible::alloy:Four five.');
    expect(t.log.of('Error')).toEqual([]);
  });

  it('keeps a failed startup Prefetch out of the first full window until playback (#421)', async () => {
    const t = setup({ texts: ['One.', 'Two.', 'Three.'] });
    t.fetch.hold = true;
    t.open();
    await t.clock.advance(50);
    t.fetch.respond('Two.', { error: 'network' });
    await flush();
    t.fetch.hold = false;
    t.fetch.respond('One.');
    await t.clock.advance(1);
    expect(t.fetch.texts()).toEqual(['One.', 'Two.', 'Three.']);
    await t.clock.advance(200);
    expect(t.fetch.texts()).toEqual(['One.', 'Two.', 'Three.', 'Two.']);
    expect(t.audio.current?.clip.name).toBe('compatible::alloy:Two.');
  });

  it.each(['edit', 'new reading'])('allows fresh Prefetch after failure followed by %s (#421)', async change => {
    const t = setup({ texts: ['One.', 'Two.', 'Three.'] });
    const answer = t.fetch.answer;
    t.fetch.answer = (segment, v) => segment.text === 'Three.' ? { error: 'network' } : answer(segment, v);
    t.open();
    await flush();
    t.fetch.answer = answer;
    if (change === 'edit') {
      t.session.refreshText(new Set([2]), { pending: null, stage: 'none', prepared: [], last: null, wordDecision: null, audioReady: [] });
    } else {
      t.session.end();
      t.open();
    }
    await flush();
    expect(t.fetch.texts().filter(text => text === 'Three.')).toHaveLength(2);
    expect(t.session.store?.cached(2)?.name).toBe('compatible::alloy:Three.');
  });

  it('fails a segment whose read-ahead playback was waiting on', async () => {
    const t = setup({ settings: pauses(0, 0) });
    t.fetch.hold = true;
    t.open(0);
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    await t.clock.advance(seconds('One two three.') * 1000);
    expect(t.session.buffering).toBe(true);
    t.fetch.respond('Four five.', { audio: null, error: 'unknown' });
    await flush();
    expect(t.log.of('Error')).toEqual(['Four five.']);
    expect(t.fetch.texts().filter((x) => x === 'Four five.')).toHaveLength(1);
  });

  it('drops an answer that lands after the run was started afresh or ended', async () => {
    const t = setup();
    t.fetch.hold = true;
    t.open(0);
    t.session.end();
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    expect(t.audio.started).toHaveLength(0);
    expect(t.log.of('ActiveSegmentChange')).toEqual([]);
  });
});

describe('EngineSession: the word, off the audio clock', () => {
  const stamps: WordTiming[] = [
    { start: 0, end: 0.2, charStart: 0, charEnd: 3 },
    { start: 0.2, end: 0.45, charStart: 4, charEnd: 7 },
    { start: 0.45, end: 0.7, charStart: 8, charEnd: 14 },
  ];

  it.each([2, 2.5, 3])('lights short words promptly with a quantized audio clock at %s×', async (speed) => {
    const t = setup({ texts: ['One two three.'] });
    const now = t.audio.now.bind(t.audio);
    const quantum = 128 / 48_000;
    t.audio.now = () => Math.floor(now() / quantum) * quantum;
    t.audio.latencySeconds = 0.0219;
    t.fetch.timings = () => [
      { start: 0, end: 0.08, charStart: 0, charEnd: 3 },
      { start: 0.08, end: 0.16, charStart: 4, charEnd: 7 },
      { start: 0.16, end: 0.24, charStart: 8, charEnd: 13 },
    ];
    t.open(0, true);
    t.session.setSpeed(speed);
    t.session.setPaused(false);
    // The audible start is 21.9 ms. Allow a render quantum and a small
    // retry, not another 15 ms, before each of these 80 ms words lights.
    await t.clock.advance(26);
    expect(t.session.activeTimestampIndex).toBe(0);
    await t.clock.advance(80 / speed);
    expect(t.session.activeTimestampIndex).toBe(1);
    await t.clock.advance(80 / speed);
    expect(t.session.activeTimestampIndex).toBe(2);
    expect(t.log.of('ActiveWordChange')).toHaveLength(3);
    t.session.end();
  });

  it('moves to each word as its start is played, at the speed', async () => {
    const t = setup();
    t.fetch.timings = (s) => (s.text === 'One two three.' ? stamps : null);
    t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 0, forwardStopIndex: null });
    t.session.setSpeed(2);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.log.of('ActiveWordChange')).toEqual(['One two three.']);
    expect(t.session.activeTimestampIndex).toBe(0);
    await t.clock.advance(99);
    expect(t.session.activeTimestampIndex).toBe(0);
    await t.clock.advance(1);
    expect(t.session.activeTimestampIndex).toBe(1);
    await t.clock.advance(125);
    expect(t.session.activeTimestampIndex).toBe(2);
    expect(t.log.of('ActiveWordChange')).toHaveLength(3);
  });

  it('waits for the sound: each word lights the output latency after the clock reaches it', async () => {
    const t = setup();
    t.audio.latencySeconds = 0.2;
    t.fetch.timings = () => stamps;
    t.open(0);
    await t.clock.advance(0);
    expect(t.session.activeTimestampIndex).toBe(null);
    await t.clock.advance(199);
    expect(t.session.activeTimestampIndex).toBe(null);
    await t.clock.advance(1);
    expect(t.session.activeTimestampIndex).toBe(0);
    await t.clock.advance(200);
    expect(t.session.activeTimestampIndex).toBe(1);
  });

  it('stays on the word while the sound stalls, and moves on when it runs again', async () => {
    const t = setup();
    t.fetch.timings = () => stamps;
    t.open(0);
    await t.clock.advance(100);
    t.audio.stall();
    await t.clock.advance(2000);
    expect(t.session.activeTimestampIndex).toBe(0);
    t.audio.unstall();
    await t.clock.advance(150);
    expect(t.session.activeTimestampIndex).toBe(1);
  });

  it('bounds clock checks when sound stalls just before a word, then follows it again', async () => {
    const t = setup();
    t.fetch.timings = () => stamps;
    t.open(0);
    await t.clock.advance(199.5);
    t.audio.stall();
    const now = t.audio.now.bind(t.audio);
    let reads = 0;
    t.audio.now = () => { reads++; return now(); };
    await t.clock.advance(1000);
    expect(t.session.activeTimestampIndex).toBe(0);
    // Includes the fake source's end checks: a frozen clock must not
    // consume a thousand callbacks per second near a boundary.
    expect(reads).toBeLessThan(100);
    t.audio.unstall();
    await t.clock.advance(20);
    expect(t.session.activeTimestampIndex).toBe(1);
    t.session.end();
  });

  it('follows the heard word after a late callback without replaying missed words', async () => {
    const t = setup({ texts: ['One two three.'] });
    t.fetch.timings = () => [
      { start: 0, end: 0.08, charStart: 0, charEnd: 3 },
      { start: 0.08, end: 0.16, charStart: 4, charEnd: 7 },
      { start: 0.16, end: 0.24, charStart: 8, charEnd: 13 },
    ];
    const schedule = t.clock.setTimeout.bind(t.clock);
    t.clock.setTimeout = (fn, ms) => schedule(fn, ms > 0 && ms < 100 ? ms + 35 : ms);
    t.open(0, true);
    t.session.setSpeed(3);
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.session.activeTimestampIndex).toBe(0);
    await t.clock.advance(65);
    expect(t.session.activeTimestampIndex).toBe(2);
    expect(t.log.of('ActiveWordChange')).toHaveLength(2);
    t.session.end();
  });

  it('cancels a short retry on pause and resets stalled backoff on a new source', async () => {
    const t = setup({ texts: ['One two three.'] });
    t.fetch.timings = () => stamps;
    t.open(0);
    await t.clock.advance(199.5);
    t.audio.stall();
    await t.clock.advance(1000);
    t.session.setPaused(true);
    const ticks = t.session.wordClock.ticks;
    await t.clock.advance(100);
    expect(t.session.wordClock.ticks).toBe(ticks);
    t.audio.unstall();
    t.session.setSpeed(3);
    t.session.setPaused(false);
    await t.clock.advance(5);
    expect(t.session.activeTimestampIndex).toBe(1);
    t.session.end();
    const endedTicks = t.session.wordClock.ticks;
    await t.clock.advance(1000);
    expect(t.session.wordClock.ticks).toBe(endedTicks);
  });

  it('on a resume, lights the word under the offset at once, as the timers of words already begun did', async () => {
    const t = setup();
    t.fetch.timings = () => stamps;
    t.open(0);
    await t.clock.advance(300);
    t.session.setPaused(true);
    t.log.clear();
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.log.of('ActiveWordChange')).toEqual(['One two three.']);
    expect(t.session.activeTimestampIndex).toBe(1);
  });

  it('lights a sentence-wide stand-in once, and keeps a negative first start (Kokoro)', async () => {
    const t = setup();
    t.fetch.timings = (s) =>
      s.text === 'One two three.' ? [{ start: 0, end: 86_400, charStart: 0, charEnd: 14 }] : [{ start: -0.05, end: 0.2, charStart: 0, charEnd: 4 }, { start: 0.2, end: 0.5, charStart: 5, charEnd: 9 }];
    t.open(0);
    await t.clock.advance(700);
    expect(t.log.of('ActiveWordChange')).toEqual(['One two three.']);
    await t.clock.advance(1);
    expect(t.session.activeTimestampIndex).toBe(0);
    expect(t.log.of('ActiveWordChange')).toEqual(['One two three.', 'Four five.']);
  });

  it('syncs the word to the sound on demand, and restates it after a carry-on', async () => {
    const t = setup();
    t.fetch.timings = () => stamps;
    t.open(0);
    await t.clock.advance(250);
    t.log.clear();
    t.session.syncActiveWordToPlayback();
    expect(t.log.list()).toEqual([]);
    t.session.restateWord();
    expect(t.log.list()).toEqual(['ActiveWordChange:One two three.']);
  });
});

describe('EngineSession: what the manager reads', () => {
  it('answers a segment’s timings by identity, and none for a segment it has no clip of', async () => {
    const t = setup();
    const stamp = [{ start: 0, end: 1, charStart: 0, charEnd: 3 }];
    t.fetch.timings = (s) => (s.text === 'One two three.' ? stamp : null);
    t.open(0);
    await t.clock.advance(0);
    expect(t.session.getTimestampsForSegment(t.list[0])).toBe(stamp);
    expect(t.session.getTimestampsForSegment({ text: 'One two three.' })).toBe(null);
    expect(t.session.getTimestampsForSegment(t.list[1])).toBe(null);
  });

  it('annotates the previous segment while under half and under 3 s into this one', async () => {
    const t = setup({ settings: pauses(0, 0) });
    t.open(0);
    await t.clock.advance(0);
    expect(t.session.getSegmentToAnnotate()).toBe(t.list[0]);
    await t.clock.advance(seconds('One two three.') * 1000 + 100);
    expect(t.session.position).toBe(1);
    expect(t.session.getSegmentToAnnotate()).toBe(t.list[0]);
    await t.clock.advance(300);
    expect(t.session.getSegmentToAnnotate()).toBe(t.list[1]);
  });

  it('keeps 32 decoded clips, the least recently used out first', async () => {
    const texts = Array.from({ length: 40 }, (_, i) => `Sentence number ${i}.`);
    const t = setup({ texts, settings: pauses(0, 0) });
    t.open(0);
    for (let i = 0; i < 38; i++) await t.clock.advance(seconds(texts[i]) * 1000);
    expect(t.session.store?.clips.size).toBe(32);
  });
});

describe('EngineSession: rebuilds', () => {
  it('carries on when the manager rebuilds onto the same voice and segments: no restart, no fetch', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(300);
    const requests = t.fetch.requests.length;
    expect(t.session.bind({ voice: voice(t.v.id), segments: t.list, backwardStopIndex: 0, forwardStopIndex: null })).toBe('carried-on');
    t.session.setPaused(false);
    expect(t.audio.started).toHaveLength(1);
    expect(t.audio.current).toBeDefined();
    expect(t.fetch.requests).toHaveLength(requests);
    // A later redundant Play restarts the sentence, as Read Aloud's does
    t.session.setPaused(false);
    await t.clock.advance(0);
    expect(t.audio.started.map((s) => s.offset)).toEqual([0, 0]);
  });

  it('carries on through a rebuild in the gap, keeping the run’s own start', async () => {
    const t = setup({ settings: pauses(500, 0) });
    t.open(1);
    await t.clock.advance(0);
    await t.clock.advance(seconds('Four five.') * 1000 + 100);
    expect(t.session.inGap).toBe(true);
    expect(t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 1, forwardStopIndex: null })).toBe('carried-on');
    t.session.setPaused(false);
    expect(t.session.inGap).toBe(true);
    await t.clock.advance(400);
    expect(t.audio.started.at(-1)?.clip.name).toBe('compatible::alloy:Six seven eight.');
    expect(t.session.backwardStopIndex).toBe(1);
  });

  it('starts afresh on a jump, on another voice and on new segments', async () => {
    for (const change of ['jump', 'voice', 'segments'] as const) {
      const t = setup();
      t.open(0);
      await t.clock.advance(300);
      const result = t.session.bind({
        voice: change === 'voice' ? voice('azure::en-US-AvaNeural') : t.v,
        segments: change === 'segments' ? segments('¶One two three.', 'Four five.') : t.list,
        backwardStopIndex: change === 'jump' ? 2 : 0,
        forwardStopIndex: null,
        jump: change === 'jump',
      });
      expect(result, change).toBe('started');
      expect(t.audio.current, change).toBeUndefined();
      t.session.setPaused(false);
      await t.clock.advance(0);
      expect(t.audio.started.at(-1)?.offset, change).toBe(0);
    }
  });

  it('after the end, starts afresh', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(100);
    t.session.end();
    expect(t.audio.current).toBeUndefined();
    expect(t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 0, forwardStopIndex: null })).toBe('started');
  });
});

describe('EngineSession: the output device', () => {
  it('rebuilds a stalled output 400 ms after a device change and replays from where it stopped', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(300);
    t.audio.stall();
    t.session.deviceChanged();
    await t.clock.advance(400);
    expect(t.audio.rebuilds).toBe(1);
    expect(t.audio.started.map((s) => [s.offset, s.stopped])).toEqual([
      [0, true],
      [0.3, false],
    ]);
  });

  it('leaves an output whose clock still moves alone', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(100);
    t.session.deviceChanged();
    await t.clock.advance(400);
    expect(t.audio.rebuilds).toBe(0);
    expect(t.audio.started).toHaveLength(1);
  });
});

describe('EngineSession: the preparing notice', () => {
  it('shows after 300 ms of waiting for audio and clears when the source starts', async () => {
    const t = setup();
    t.fetch.hold = true;
    t.open(0);
    await t.clock.advance(299);
    expect(t.notices).toEqual([]);
    await t.clock.advance(1);
    expect(t.notices).toEqual(['preparing']);
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    expect(t.notices).toEqual(['preparing', 'idle']);
  });

  it('never shows in the gap, nor for audio already decoded', async () => {
    const t = setup({ settings: pauses(2000, 0) });
    t.open(0);
    await t.clock.advance(0);
    await t.clock.advance(seconds('One two three.') * 1000 + 2000);
    expect(t.notices).toEqual([]);
  });

  it('waits for the output to run before it clears', async () => {
    const t = setup();
    t.fetch.hold = true;
    t.audio.isRunning = false;
    t.open(0);
    await t.clock.advance(300);
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    expect(t.notices).toEqual(['preparing']);
    t.audio.isRunning = true;
    t.session.outputChanged();
    expect(t.notices).toEqual(['preparing', 'idle']);
  });

  it('shows 300 ms after a skip, through the debounce, until the target plays', async () => {
    const t = setup();
    t.open(0);
    await t.clock.advance(100);
    t.session.skipAhead('sentence');
    await t.clock.advance(300);
    expect(t.notices).toEqual(['preparing']);
    await t.clock.advance(300);
    expect(t.notices).toEqual(['preparing', 'idle']);
  });

  it('gives way to the failure, and goes on a pause', async () => {
    const t = setup();
    t.fetch.hold = true;
    t.open(0);
    await t.clock.advance(300);
    t.fetch.respond('One two three.', { audio: null, error: 'network' });
    await flush();
    expect(t.notices).toEqual(['preparing', 'idle', 'failed']);
    const u = setup();
    u.fetch.hold = true;
    u.open(0);
    await u.clock.advance(300);
    u.session.setPaused(true);
    expect(u.notices).toEqual(['preparing', 'idle']);
  });
});

/** Segments shaped like the reader's, for `indexOf` by identity. */
export type { EngineSegment };

describe('remaining reading time', () => {
  it('does not consume time while buffering or paused, responds to speed, and survives completion rewind', async () => {
    const t = setup({ texts: ['One two three.'], settings: pauses(0, 0) });
    t.fetch.hold = true;
    t.open();
    expect(t.session.remainingTime()).toMatchObject({ status: 'estimating', seconds: null });
    await t.clock.advance(5000);
    expect(t.session.remainingTime()).toMatchObject({ status: 'estimating', seconds: null });
    t.fetch.respond('One two three.');
    await t.clock.advance(0);
    expect(t.session.remainingTime().seconds).toBeCloseTo(0.7);
    await t.clock.advance(200);
    t.session.setPaused(true);
    const paused = t.session.remainingTime().seconds;
    await t.clock.advance(1000);
    expect(t.session.remainingTime().seconds).toBe(paused);
    t.session.setSpeed(2);
    expect(t.session.remainingTime().seconds).toBeCloseTo(0.25);
    t.session.setPaused(false);
    await t.clock.advance(250);
    expect(t.session.remainingTime()).toMatchObject({ status: 'finished', seconds: 0 });
    expect(t.session.position).toBe(0);
    t.session.setPaused(false);
    expect(t.session.remainingTime().status).toBe('ready');
  });
});


it('bounds a selected reading range and freezes while its audio is still on the way', async () => {
  const t = setup({ texts: ['One two three.', 'Four five six.', 'Seven eight nine.'], settings: pauses(0, 0) });
  t.fetch.hold = true;
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 1, forwardStopIndex: 2 });
  t.session.setPaused(false);
  expect(t.session.remainingTime({ title: 'Part I', end: 3 })).toEqual({ status: 'estimating', scope: 'selection', seconds: null });
  await t.clock.advance(1000);
  expect(t.session.remainingTime()).toMatchObject({ status: 'estimating', seconds: null });
  t.fetch.respond('Four five six.');
  await t.clock.advance(701);
  expect(t.session.remainingTime()).toEqual({ status: 'finished', scope: 'selection', seconds: 0 });
});

it('counts only the unconsumed gap and excludes the boundary after a reading section', async () => {
  const t = setup({ texts: ['One two three.', 'Four five six.'], settings: pauses(1000, 0) });
  t.open();
  await t.clock.advance(0);
  expect(t.session.remainingTime({ title: 'Part I', end: 1 }).sectionSeconds).toBeCloseTo(0.7);
  await t.clock.advance(900);
  expect(t.session.remainingTime().seconds).toBeCloseTo(1.5);
  t.session.setPaused(true);
  // Dropping the actual gap does not permit an instantaneous display correction.
  expect(t.session.remainingTime().seconds).toBeCloseTo(1.5);
  await t.clock.advance(1000);
  expect(t.session.remainingTime().seconds).toBeCloseTo(1.5);
});

it('does not generate speech for estimation and forgets the old voice pace on a new voice', async () => {
  const t = setup({ texts: ['One two three.', 'Four five six.'], settings: pauses(0, 0) });
  t.open(0, true);
  for (let i = 0; i < 100; i++) t.session.remainingTime();
  expect(t.fetch.requests).toHaveLength(0);
  t.session.setPaused(false);
  await t.clock.advance(0);
  t.session.setPaused(true);
  expect(t.session.remainingTime().seconds).toBeCloseTo(1.4);
  t.session.bind({ voice: voice('other'), segments: t.list, backwardStopIndex: 0, forwardStopIndex: null });
  t.session.setPaused(true);
  expect(t.session.remainingTime()).toMatchObject({ status: 'estimating', seconds: null });
  expect(t.fetch.requests).toHaveLength(2);
});

it('returns to document scope when Play continues beyond a completed selection', async () => {
  const t = setup({ texts: ['One two three.', 'Four five six.', 'Seven eight nine.'], settings: pauses(0, 0) });
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 1, forwardStopIndex: 2 });
  t.session.setPaused(false);
  await t.clock.advance(701);
  expect(t.session.remainingTime()).toMatchObject({ scope: 'selection', status: 'finished' });
  t.session.setPaused(false);
  expect(t.session.remainingTime()).toMatchObject({ scope: 'document', status: 'estimating' });
  await t.clock.advance(0);
  expect(t.session.remainingTime().status).toBe('ready');
});

it('estimates the document when a skip moves past the selection stop', async () => {
  const t = setup({ texts: ['One two three.', 'Four five six.', 'Seven eight nine.'], settings: pauses(0, 0) });
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 0, forwardStopIndex: 1 });
  t.session.setPaused(true);
  t.session.skipAhead('sentence');
  expect(t.session.remainingTime()).toMatchObject({ status: 'estimating', scope: 'document', seconds: null });
});

describe('PDF footnotes during reading', () => {
  it('waits for the starting page, skips notes before synthesis and keeps source indices', async () => {
    const t = setup({ texts: ['Skip note.', 'Read this.', 'Another note.', 'Next passage.'] });
    let ready = false, release!: () => void;
    const wait = new Promise<void>(resolve => { release = () => { ready = true; resolve(); }; });
    t.session.notePages = { prepare: () => ready ? undefined : wait, omitted: i => i === 0 || i === 2, revision: () => 0 };
    t.open();
    expect(t.audio.started).toHaveLength(0);
    release(); await flush();
    expect(t.session.position).toBe(1);
    expect(t.audio.started[0]?.clip.name).toContain('Read this.');
    await t.clock.advance(700);
    expect(t.session.position).toBe(3);
    t.session.skipBack('sentence');
    await t.clock.advance(610);
    expect(t.session.position).toBe(1);
    expect(t.audio.started.some(s => s.clip.name.includes('note.'))).toBe(false);
  });

  it('finishes the playing sentence when late evidence identifies it and skips it on return', async () => {
    const t = setup({ texts: ['First.', 'Late footnote sentence.', 'Third.'] });
    let found = false;
    t.session.notePages = { prepare: () => undefined, omitted: i => found && i === 1, revision: i => Number(found && i === 1) };
    t.open(1); await flush();
    const playing = t.audio.started.at(-1)!;
    found = true;
    t.session.footnotesChanged(new Set([1]));
    expect(playing.stopped).toBe(false);
    await t.clock.advance(1250);
    expect(t.session.position).toBe(2);
    t.session.skipBack('sentence'); await t.clock.advance(610);
    expect(t.session.position).toBe(0);
  });
});

it.each([false, true])('lands on the last body sentence before trailing PDF notes (paused=%s)', async paused => {
  const t = setup({ texts: ['¶First body sentence.', 'Last body sentence.', '¶Endnote.'] });
  t.session.notePages = { prepare() {}, omitted: i => i === 2, revision: () => 0 };
  t.open(0, paused);
  await t.clock.advance(0);
  t.session.skipAhead('paragraph');
  await t.clock.advance(601);
  expect(t.session.position).toBe(1);
  expect(t.audio.started.map(s => s.clip.name)).toEqual(paused ? [] : [
    t.v.id + ':First body sentence.', t.v.id + ':Last body sentence.',
  ]);
});

it('clamps a paragraph skip to the last readable sentence within a PDF selection', async () => {
  const t = setup({ texts: ['¶First.', 'Last selected.', 'Omitted.', '¶Outside.'] });
  t.session.notePages = { prepare() {}, omitted: i => i === 2, revision: () => 0 };
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 0, forwardStopIndex: 3 });
  t.session.setPaused(true);
  t.session.skipAhead('paragraph');
  expect(t.session.position).toBe(1);
});

it('drops a superseded PDF start even when its page check finishes last', async () => {
  const t = setup({ texts: ['Old start.', 'Destination.'] });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let oldPageChecked = false;
  t.session.notePages = { prepare: i => i === 0 && !oldPageChecked ? wait : undefined,
    revision: () => 0, omitted: () => false };
  t.open(0);
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 1, forwardStopIndex: null, jump: true });
  t.session.setPaused(false);
  await flush();
  oldPageChecked = true; release(); await flush();
  expect(t.audio.started.map(s => s.clip.name)).toHaveLength(1);
  expect(t.session.position).toBe(1);
});

it('finishes a bounded PDF run containing only a note without requesting audio', async () => {
  const t = setup({ texts: ['Before.', 'Omitted.', 'Outside selection.'] });
  t.session.notePages = { prepare: () => undefined, revision: () => 0, omitted: i => i === 1 };
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 1, forwardStopIndex: 2 });
  t.session.setPaused(false); await flush();
  expect(t.session.remainingTime()).toMatchObject({ status: 'finished', scope: 'selection' });
  expect(t.fetch.requests).toHaveLength(0);
});

it('keeps a known PDF note out of both voices during Prefetch and Handoff', async () => {
  const t = setup({ texts: ['First paragraph.', 'Skipped note.', 'Next paragraph.'] });
  const target = voice('system::next');
  t.session.notePages = { prepare: () => undefined, omitted: i => i === 1, revision: () => 0 };
  t.open();
  await flush();
  t.session.prepareHandoff({
    target, notice: () => {}, commit: () => true,
    report: { pending: target.id, stage: '', prepared: [], last: null, wordDecision: null, audioReady: [] },
  });
  await t.clock.advance(300);
  expect(t.fetch.requests.filter(r => r.voice === target.id).map(r => r.text)).toContain('Next paragraph.');
  expect(t.fetch.requests.map(r => r.text)).not.toContain('Skipped note.');
});

it('rechecks an in-flight PDF sentence before playing stale audio', async () => {
  const t = setup({ texts: ['Late note.', 'Still readable.'] });
  let confirmed = false;
  t.session.notePages = { prepare: () => undefined, omitted: i => confirmed && i === 0, revision: i => Number(confirmed && i === 0) };
  t.fetch.hold = true;
  t.open();
  confirmed = true;
  t.session.footnotesChanged(new Set([0]));
  t.fetch.hold = false;
  t.fetch.respond('Late note.');
  await flush();
  expect(t.audio.started.map(s => s.clip.name)).toEqual([t.v.id + ':Still readable.']);
});

/** Hold a page inspection until the test supplies its omission decision. */
function deferPage(session: EngineSession<FakeClip>, index: number, omitted: number[] = []) {
  let checked = false;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  session.notePages = {
    prepare: i => i === index && !checked ? wait : undefined,
    omitted: i => checked && omitted.includes(i),
    revision: () => 0,
  };
  return () => { checked = true; release(); };
}

it.each(['two sentences', 'mixed directions and units'])('accumulates PDF Skips during inspection: %s', async sequence => {
  const t = setup({ texts: ['¶First.', 'Note.', '¶Second.', 'Third.', '¶Fourth.', 'Fifth.', '¶Sixth.'] });
  const checked = deferPage(t.session, 1, [1]);
  t.open(0, true);
  t.session.skipAhead('sentence');
  if (sequence === 'two sentences') {
    t.session.skipAhead('sentence');
  } else {
    t.session.skipAhead('paragraph');
    t.session.skipBack('sentence');
  }
  checked();
  await t.clock.advance(650);
  // First -> Second -> Third, or First -> Second -> Fourth -> Third.
  expect(t.session.currentSegment?.text).toBe('Third.');
  expect(t.log.of('ActiveSegmentChange')).toEqual(['Third.']);
  expect(t.audio.started).toEqual([]);
  expect(t.fetch.requests).toEqual([]);
});

it.each(['Pause', 'Jump', 'end and rebind', 'Retry'])('discards queued PDF Skips on %s', async command => {
  const t = setup();
  const checked = deferPage(t.session, 1);
  if (command === 'Retry') t.fetch.hold = true;
  t.open();
  if (command === 'Retry') {
    t.fetch.respond(t.list[0].text, { audio: null, error: 'network' });
    t.fetch.hold = false;
  }
  await t.clock.advance(0);
  t.session.skipAhead('sentence');
  t.session.skipAhead('sentence');
  if (command === 'Retry') {
    t.session.retry();
    await t.clock.advance(0);
    expect(t.audio.current?.clip.name).toBe(t.v.id + ':' + t.list[0].text);
  } else if (command === 'Pause') {
    t.session.setPaused(true);
  } else {
    if (command === 'end and rebind') t.session.end();
    t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 0, forwardStopIndex: null, jump: true });
    t.session.setPaused(true);
  }
  // A fresh Skip before the abandoned inspection returns must stand on its own.
  const starts = t.audio.started.length;
  t.session.skipAhead('paragraph');
  checked();
  await t.clock.advance(601);
  expect(t.session.position).toBe(3);
  expect(t.audio.started.slice(starts).map(s => s.clip.name)).toEqual(
    command === 'Retry' ? [t.v.id + ':' + t.list[3].text] : [],
  );
});

it('drops late audio while a playing PDF Skip waits, then plays only the final readable sentence', async () => {
  const t = setup();
  const checked = deferPage(t.session, 1);
  t.fetch.hold = true;
  t.open();
  t.session.skipAhead('sentence');
  t.session.skipAhead('sentence');
  t.fetch.respond(t.list[0].text);
  await t.clock.advance(1000);
  expect(t.audio.started).toEqual([]);
  expect(t.fetch.texts()).toEqual([t.list[0].text]);
  t.fetch.hold = false;
  checked();
  await t.clock.advance(599);
  expect(t.audio.started).toEqual([]);
  await t.clock.advance(1);
  expect(t.audio.started.map(s => s.clip.name)).toEqual([t.v.id + ':' + t.list[2].text]);
});

it('keeps a late Handoff waiting for the final PDF Skip target', async () => {
  const t = setup({ prefetch: { sentences: 0, requests: 1 } });
  const target = voice('system::next');
  const checked = deferPage(t.session, 2);
  t.open();
  await t.clock.advance(0);
  t.fetch.holding = v => v.id === target.id;
  t.session.prepareHandoff({
    target, notice: () => {}, commit: () => true,
    report: { pending: target.id, stage: '', prepared: [], last: null, wordDecision: null, audioReady: [] },
  });
  // Reach a sentence for which the old voice has no audio before the new voice answers.
  await t.clock.advance(710);
  expect(t.session.position).toBe(1);
  t.session.skipAhead('sentence');
  t.session.skipAhead('sentence');
  t.fetch.holding = null;
  t.fetch.respond(t.list[0].text);
  await t.clock.advance(100);
  expect(t.audio.started.map(s => s.clip.name)).toEqual([t.v.id + ':' + t.list[0].text]);
  checked();
  await t.clock.advance(650);
  expect(t.audio.current?.clip.name).toBe(target.id + ':' + t.list[3].text);
});

it('keeps queued paragraph Skips inside a PDF selection starting mid-paragraph', async () => {
  const t = setup({ texts: ['¶Outside.', 'First selected.', '¶Omitted.', '¶Last selected.', 'After.'] });
  const checked = deferPage(t.session, 2, [2]);
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 1, forwardStopIndex: 4 });
  t.session.setPaused(true);
  t.session.skipAhead('paragraph');
  t.session.skipBack('paragraph');
  checked();
  await t.clock.advance(650);
  expect(t.session.currentSegment).toBe(t.list[1]);
  expect(t.fetch.requests).toEqual([]);
});

it('accepts a fresh Skip after a deferred PDF inspection rejects', async () => {
  const t = setup();
  let reject!: (error: Error) => void;
  const wait = new Promise<void>((_, fail) => { reject = fail; });
  t.session.notePages = { prepare: i => i === 1 ? wait : undefined, omitted: () => false, revision: () => 0 };
  t.open(0, true);
  t.session.skipAhead('sentence');
  t.session.skipAhead('sentence');
  reject(new Error('page unavailable'));
  await flush();
  t.session.skipAhead('paragraph');
  expect(t.session.currentSegment).toBe(t.list[3]);
  expect(t.audio.started).toEqual([]);
});

it.each(['draft', 'rebuild'])('keeps a shared Voice ID in the selected Language on %s (#581)', async how => {
  const t = setup({ texts: ['First.', 'Second.', 'Third.', 'Fourth.', 'Fifth.'] });
  const languages: string[] = [];
  t.fetch.answer = (segment, v) => {
    languages.push(v.lang);
    return { audio: { name: v.lang + ':' + segment.text, duration: 1 } };
  };
  t.open();
  await t.clock.advance(100);
  expect(languages).toEqual(Array(4).fill('en-US'));
  const choose = () => {
    t.session.bind({ segments: t.list, voice: voice(t.v.id, 'en-GB'), backwardStopIndex: 0, forwardStopIndex: null });
    t.session.setPaused(true);
  };
  if (how === 'draft') {
    t.session.suspendPrefetch();
    t.session.setPaused(true);
    t.session.selectFromDraft(choose);
  } else choose();
  await t.clock.advance(100);
  expect(languages).toHaveLength(4);
  t.session.setPaused(false);
  await t.clock.advance(5100);
  expect(languages.slice(4)).toEqual(Array(5).fill('en-GB'));
  expect(t.audio.started.slice(1).map(entry => entry.clip.name)).toEqual(t.list.map(s => 'en-GB:' + s.text));
});

it.each(['speed', 'pause', 'Skip', 'paused', 'gap', 'moving', 'end'])('tracks the output clock across %s during device recovery (#592)', async action => {
  const t = setup({ texts: ['First sentence here.', 'Next sentence.'], settings: pauses(600, 600) });
  t.open();
  await t.clock.advance(action === 'gap' ? 1100 : 200);
  if (action === 'paused') t.session.setPaused(true);
  if (action !== 'moving') t.audio.stall();
  t.session.deviceChanged();
  t.session.deviceChanged();
  await t.clock.advance(100);
  if (action === 'speed' || action === 'moving') t.session.setSpeed(1.5);
  if (action === 'Skip') t.session.skipAhead('sentence');
  if (action === 'end') t.session.end();
  if (action === 'pause') t.session.setPaused(true);
  if (t.session.paused) {
    await t.clock.advance(500);
    expect(t.audio.current).toBeUndefined();
    t.session.setPaused(false);
  }
  await t.clock.advance(5000);
  expect(t.audio.rebuilds).toBe(action === 'moving' || action === 'end' ? 0 : 1);
  if (action === 'end') {
    expect(t.audio.current).toBeUndefined();
    return;
  }
  if (action === 'speed') expect(t.audio.started[2]).toMatchObject({ offset: 0.2, rate: 1.5 });
  if (action === 'Skip' || action === 'gap') expect(t.audio.started.slice(1).every(s => s.clip.name.endsWith('Next sentence.'))).toBe(true);
  expect(t.fetch.texts()).toEqual(['First sentence here.', 'Next sentence.']);
  expect(t.session.completed).toBe(true);
  expect(t.log.of('Complete')).toHaveLength(1);
});

it('settles a rendered ending exactly once on a stalled output device (#592)', async () => {
  const t = setup({ texts: ['One two.'] });
  t.audio.latencySeconds = 0.2;
  t.fetch.timings = () => [
    { start: 0, end: 0.22, charStart: 0, charEnd: 3 },
    { start: 0.3, end: 0.4, charStart: 4, charEnd: 7 },
  ];
  t.open();
  await t.clock.advance(430);
  expect(t.session.completed).toBe(false);
  t.audio.stall();
  t.session.deviceChanged();
  await t.clock.advance(1000);
  expect(t.log.of('Complete')).toHaveLength(1);
  expect(t.audio.started).toHaveLength(1);
  expect(t.clock.pending).toBe(0);
});

it('publishes the current sentence when recovery clears the previous delayed word (#592)', async () => {
  const t = setup({ texts: ['One two.', 'Another sentence.'] });
  t.audio.latencySeconds = 0.2;
  t.fetch.timings = segment => segment.text === 'One two.' ? [{ start: 0.3, end: 0.4, charStart: 4, charEnd: 7 }] : null;
  t.open();
  await t.clock.advance(430);
  expect(t.log.of('ActiveSegmentChange')).toEqual(['One two.']);
  t.audio.stall();
  t.session.deviceChanged();
  await t.clock.advance(500);
  expect(t.log.of('ActiveSegmentChange').at(-1)).toBe('Another sentence.');
  expect(t.audio.current?.clip.name).toContain('Another sentence.');
  expect(t.log.of('ActiveWordChange')).toEqual([]);
});

it.each([false, true])('deducts only a resumable offset after Skip away and back (paused first %s, #610)', async pausedFirst => {
  const t = setup({ texts: ['First.', 'Second.'] });
  t.fetch.answer = segment => ({ audio: { name: segment.text, duration: 34 } });
  t.open();
  await t.clock.advance(15_000);
  if (pausedFirst) t.session.setPaused(true);
  t.session.skipAhead('sentence');
  await t.clock.advance(100);
  t.session.skipBack('sentence');
  await t.clock.advance(100);
  if (!pausedFirst) t.session.setPaused(true);
  await t.clock.advance(1000);
  const section = { title: 'Opening', end: 1 };
  const expected = pausedFirst ? { seconds: 53, sectionSeconds: 19 } : { seconds: 68, sectionSeconds: 34 };
  expect(t.session.remainingTime(section)).toMatchObject(expected);
  t.session.setPaused(false);
  await t.clock.advance(0);
  expect(t.audio.current?.offset).toBe(pausedFirst ? 15 : 0);
  expect(t.session.remainingTime(section)).toMatchObject(expected);
});

it.each(['speed', 'resume', 'ordinary'])('annotates the finished sentence during a paragraph pause after %s (#620)', async action => {
  const t = setup({ texts: ['First.', '¶Next.'], settings: pauses(0, 700) });
  t.fetch.answer = segment => ({ audio: { name: segment.text, duration: 5 } });
  t.open();
  await t.clock.advance(4000);
  if (action === 'speed') t.session.setSpeed(2);
  if (action === 'resume') {
    t.session.setPaused(true);
    await t.clock.advance(100);
    t.session.setPaused(false);
  }
  await t.clock.advance(action === 'speed' ? 570 : 1070);
  expect(t.session.inGap).toBe(true);
  expect(t.session.getSegmentToAnnotate()).toBe(t.list[0]);
});

it.each([null, 3])('annotates the last sentence read after completion from sentence three (stop %s, #620)', async end => {
  const t = setup({ texts: ['One.', 'Two.', 'Three.', 'Four.'] });
  t.session.bind({ voice: t.v, segments: t.list, backwardStopIndex: 2, forwardStopIndex: end });
  t.session.setPaused(false);
  await t.clock.advance(2000);
  expect(t.session.completed).toBe(true);
  expect(t.session.position).toBe(end ?? 2);
  expect(t.session.getSegmentToAnnotate()).toBe(t.list[(end ?? 4) - 1]);
});

function setPdfBlocks(list: EngineSegment[], blocks: number[]): void {
  blocks.forEach((block, i) => Object.assign(list[i], {
    position: { start: [0, block, 0, i * 10], end: [0, block, 0, i * 10 + 5] },
  }));
}

it.each(['same', 'separate', 'unknown'])('uses PDF paragraph evidence for gaps, estimates and Skip (block %s, #625)', async block => {
  const t = setup({ texts: ['¶Opening.', '¶Note.', 'Body.', '¶Final.'], settings: pauses(100, 700) });
  if (block !== 'unknown') setPdfBlocks(t.list, [0, 1, block === 'same' ? 1 : 2, 3]);
  t.fetch.answer = segment => ({ audio: { name: segment.text, duration: 1 } });
  t.session.notePages = { prepare: () => undefined, omitted: i => i === 1, revision: () => 0 };
  t.open();
  await t.clock.advance(0);
  const estimate = t.session.remainingTime().seconds;
  await t.clock.advance(1800);
  expect(t.audio.started.map(source => source.at)).toEqual([0, block === 'same' ? 1.7 : 1.1]);
  expect(estimate).toBeCloseTo(block === 'same' ? 4.4 : 3.8);
  expect(t.session.currentSegment).toBe(t.list[2]);
  expect(t.list[2].anchor).toBeNull();
  expect(t.fetch.texts()).not.toContain('Note.');
  t.session.setPaused(true);
  t.session.skipAhead('paragraph');
  expect(t.session.position).toBe(3);
  t.session.skipBack('paragraph');
  expect(t.session.position).toBe(block === 'same' ? 2 : 0);
  t.session.skipBack('paragraph');
  expect(t.session.position).toBe(0);
  t.session.skipAhead('paragraph');
  expect(t.session.position).toBe(block === 'same' ? 2 : 3);
});

it.each([false, true])('finds retained PDF paragraph text after an omitted start (delayed %s, #625)', async delayed => {
  const t = setup({ texts: ['¶Opening.', '¶Note.', 'Body.', 'More.', '¶Final.'] });
  setPdfBlocks(t.list, [0, 1, 1, 1, 2]);
  const release = deferPage(t.session, 1, [1]);
  if (!delayed) release();
  t.open(4, true);
  t.session.skipBack('paragraph');
  if (delayed) release();
  await t.clock.advance(1);
  expect(t.session.currentSegment).toBe(t.list[2]);
  t.session.skipBack('paragraph');
  expect(t.session.currentSegment).toBe(t.list[0]);
  t.session.skipAhead('paragraph');
  expect(t.session.currentSegment).toBe(t.list[2]);
  t.session.skipAhead('paragraph');
  expect(t.session.currentSegment).toBe(t.list[4]);
  expect(t.fetch.requests).toEqual([]);
});

it('looks past a fully omitted paragraph to the first retained sentence of the preceding one (#625)', async () => {
  const t = setup({ texts: ['¶Opening.', '¶Note.', 'Body.', 'More.', '¶Whole note.', '¶Final.'] });
  setPdfBlocks(t.list, [0, 1, 1, 1, 2, 3]);
  const release = deferPage(t.session, 4, [1, 4]);
  t.open(5, true);
  t.session.skipBack('paragraph');
  release();
  await t.clock.advance(1);
  expect(t.session.currentSegment).toBe(t.list[2]);
});

it.each(['back', 'ahead'])('iterates over long runs of standalone PDF notes on Skip %s (#625)', direction => {
  const t = setup({ texts: [
    '¶Opening.', ...Array.from({ length: 1600 }, () => ['¶Standalone note.', 'More body.']).flat(), '¶Final.',
  ] });
  const final = t.list.length - 1;
  // All the notes are already known. A synchronous page lookup must not
  // add a stack frame for every discarded paragraph anchor.
  t.session.notePages = { prepare() {}, omitted: i => i < final && i % 2 === 1, revision: () => 0 };
  t.open(direction === 'back' ? final : 0, true);
  if (direction === 'back') t.session.skipBack('paragraph');
  else t.session.skipAhead('paragraph');
  expect(t.session.position).toBe(direction === 'back' ? 0 : final);
  expect(t.fetch.requests).toEqual([]);
});
