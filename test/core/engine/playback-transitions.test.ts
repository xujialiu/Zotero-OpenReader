import { describe, expect, it, vi } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import { FakeAudio, FakeFetch, VirtualClock, EventLog, segments, voice, type FakeClip } from './harness';

const pauses = () => ({ sentence: { enabled: true, ms: 0 }, paragraph: { enabled: true, ms: 0 } });
function fixture(texts: string[], requests = 2) {
  const clock = new VirtualClock(), audio = new FakeAudio(clock), fetch = new FakeFetch(), events = new EventLog();
  const s = new EngineSession<FakeClip>({ clock, audio, fetch: fetch.fetch, held: fetch.held, pauses, emit: events.emit,
    prefetch: () => ({ sentences: 3, requests }) });
  const omitted = new Set<number>();
  let resolve!: () => void;
  const hold = new Promise<void>(done => { resolve = done; });
  let checking = -1;
  s.notePages = { prepare: i => checking === i ? hold : undefined, omitted: i => omitted.has(i), revision: i => Number(omitted.has(i)) };
  const open = (index = 0) => {
    s.bind({ segments: segments(...texts), voice: voice('A'), backwardStopIndex: index, forwardStopIndex: null });
    s.setPaused(false);
  };
  const pick = () => s.prepareHandoff({ target: voice('B'), commit: () => true, notice() {},
    report: { pending: 'B', stage: 'preparing', prepared: [], last: null, wordDecision: null, audioReady: [] } })!;
  return { clock, audio, fetch, events, s, open, pick, hold(i: number) { checking = i; },
    omit(i: number) { omitted.add(i); s.footnotesChanged(new Set([i])); }, release() { checking = -1; resolve(); } };
}

it.each(['first start', 'device recovery', 'resume after a PDF update'])('reports one output failure on %s (#677)', async reason => {
  const f = fixture(['First sentence.', 'Next.']);
  if (reason !== 'first start') {
    f.open();
    await f.clock.advance(100);
  }
  vi.spyOn(f.audio, 'start').mockImplementationOnce(() => { throw new Error('Output unavailable'); });
  if (reason === 'first start') f.open();
  else if (reason === 'device recovery') {
    f.audio.stall();
    f.s.deviceChanged();
  } else {
    f.s.setPaused(true);
    f.omit(0);
    f.s.setPaused(false);
  }
  await f.clock.advance(1000);
  expect(f.events.of('Error')).toEqual(['First sentence.']);
  expect(f.s).toMatchObject({ waitsForPlay: true, error: 'unknown', isPlaying: false });
  expect(f.audio.current).toBeUndefined();
  if (reason === 'first start') expect(f.fetch.texts()).toEqual(['First sentence.']);
  f.s.end();
  expect(f.clock.pending).toBe(0);
});

it('starts a one-sentence replay in the chosen Voice (#379)', async () => {
  const f = fixture(['Only.']);
  f.open();
  await f.clock.advance(500);
  expect(f.s.completed).toBe(true);
  const h = f.pick();
  await f.clock.advance(300);
  h.play(() => f.s.setPaused(false));
  await f.clock.advance(1);
  expect(f.audio.current).toMatchObject({ clip: { name: 'B:Only.' }, offset: 0 });
});
it('uses a prepared Voice when the initial request fails (#381)', async () => {
  const f = fixture(['Slow.']);
  f.fetch.holding = v => v.id === 'A';
  f.open();
  f.pick();
  await f.clock.advance(300);
  f.fetch.respond('Slow.', { error: 'network' });
  await f.clock.advance(1);
  expect(f.events.of('Error')).toEqual([]);
  expect(f.audio.current?.clip.name).toBe('B:Slow.');
});
it('advances a waiting Handoff past a newly confirmed note (#387)', async () => {
  const f = fixture(['Note.', 'Next.']);
  f.open(1);
  await f.clock.advance(30);
  f.fetch.hold = true;
  f.pick();
  f.s.skipBack('sentence');
  await f.clock.advance(620);
  f.fetch.respond('Next.');
  await f.clock.advance(10);
  f.omit(0);
  f.fetch.respond('Note.');
  await f.clock.advance(50);
  expect(f.audio.current?.clip.name).toBe('B:Next.');
});
it.each([true, false])('keeps navigation over Pause during a page check (Skip %s, #388)', async skip => {
  const f = fixture(['One.', 'Two.']);
  f.hold(1);
  f.open();
  await f.clock.advance(skip ? 50 : 250);
  if (skip) f.s.skipAhead('sentence');
  f.s.setPaused(true);
  f.release();
  await f.clock.advance(800);
  expect(f.audio.current).toBeUndefined();
  f.s.setPaused(false);
  await f.clock.advance(10);
  expect(f.audio.current?.clip.name).toBe('A:Two.');
});
it('refills the window after page inspection identifies notes (#390)', async () => {
  const f = fixture(['One.', 'Note.', 'Second note.', 'Third note.', 'After.']);
  f.hold(1);
  f.open();
  await f.clock.advance(10);
  f.omit(1); f.release();
  await f.clock.advance(10);
  expect(f.fetch.texts().filter(t => t === 'After.')).toHaveLength(1);
});
it('emits the final timed word on a delayed output (#396)', async () => {
  const f = fixture(['One two.']);
  f.audio.latencySeconds = 0.2;
  f.fetch.secondsPerChar = 0.125;
  f.fetch.timings = () => [{ start: 0, end: 0.6, charStart: 0, charEnd: 3 }, { start: 0.72, end: 0.98, charStart: 4, charEnd: 7 }];
  f.open(); f.s.setSpeed(2);
  await f.clock.advance(565);
  expect(f.events.of('ActiveWordChange')).toHaveLength(2);
  await f.clock.advance(200);
  expect(f.s.completed).toBe(true);
});
it('does not delay the next source or publish stale words after Stop (#396)', async () => {
  const f = fixture(['One two.', 'More text.']);
  f.audio.latencySeconds = 0.2;
  f.fetch.secondsPerChar = 0.125;
  f.fetch.timings = () => [{ start: 0, end: 0.6, charStart: 0, charEnd: 3 }, { start: 0.72, end: 0.98, charStart: 4, charEnd: 7 }];
  f.open(); f.s.setSpeed(2);
  await f.clock.advance(565);
  expect(f.audio.current?.at).toBe(0.5);
  expect(f.events.of('ActiveWordChange')).toEqual(['One two.', 'One two.']);
  expect(f.events.of('ActiveSegmentChange')).toEqual(['One two.']);
  f.s.end();
  await f.clock.advance(500);
  expect(f.events.of('ActiveWordChange')).toHaveLength(2);
  expect(f.events.of('ActiveSegmentChange')).toEqual(['One two.']);
});

describe('completion on delayed output (#482)', () => {
  function delayed(latency = 0.2) {
    const f = fixture(['One two.', 'Six ten.']);
    f.audio.latencySeconds = latency;
    f.fetch.secondsPerChar = 0.125;
    f.fetch.timings = () => [{ start: 0, end: 0.6, charStart: 0, charEnd: 3 }, { start: 0.72, end: 0.98, charStart: 4, charEnd: 7 }];
    f.open();
    f.s.setSpeed(2);
    return f;
  }

  it.each([0, 500])('settles completion once if Pause interrupts the last tail and Play follows after %i ms', async wait => {
    const f = delayed();
    await f.clock.advance(1075);
    expect(f.audio.started.map(s => s.at)).toEqual([0, 0.5]);
    expect(f.events.of('ActiveWordChange').at(-1)).toBe('Six ten.');
    expect(f.s.completed).toBe(false);
    f.s.setPaused(true);
    await f.clock.advance(wait);
    expect(f.events.of('Complete')).toHaveLength(1);
    expect(f.s.remainingTime().status).toBe('finished');
    f.s.setPaused(false);
    await f.clock.advance(250);
    expect(f.audio.current).toMatchObject({ clip: { name: 'A:One two.' }, offset: 0 });
    expect(f.events.of('Complete')).toHaveLength(1);
    expect(f.fetch.texts()).toEqual(['One two.', 'Six ten.']);
  });

  it.each(['Stop', 'Skip', 'new run'])('discards the old completion on %s', async action => {
    const f = delayed();
    await f.clock.advance(1075);
    if (action === 'Stop') f.s.end();
    else if (action === 'Skip') f.s.skipBack('sentence');
    else f.open(1);
    await f.clock.advance(250);
    expect(f.events.of('Complete')).toEqual([]);
    if (action === 'new run') expect(f.s.position).toBe(1);
  });

  it('resumes a pause before render end and completes normally at zero latency', async () => {
    const f = delayed(0);
    await f.clock.advance(900);
    f.s.setPaused(true);
    expect(f.events.of('Complete')).toEqual([]);
    f.s.setPaused(false);
    await f.clock.advance(1);
    expect(f.audio.current?.offset).toBeCloseTo(0.8);
    await f.clock.advance(100);
    expect(f.events.of('Complete')).toHaveLength(1);
  });
});

it('shows the filtered Play target before audio without publishing a Position (#408)', async () => {
  const f = fixture(['Saved.', 'Footnote.', 'Read here.']);
  f.fetch.hold = true;
  f.hold(1);
  f.open(1);
  expect(f.s.waitingSegment).toBeNull();
  f.omit(1);
  f.release();
  await f.clock.advance(1);
  expect(f.s.waitingSegment?.text).toBe('Read here.');
  expect(f.events.of('ActiveSegmentChange')).toEqual([]);
  f.s.setPaused(true);
  f.fetch.respond('Read here.');
  await f.clock.advance(1);
  expect(f.s.waitingSegment?.text).toBe('Read here.');
  f.s.setPaused(false);
  await f.clock.advance(1);
  expect(f.s.waitingSegment).toBeNull();
  expect(f.audio.current?.clip.name).toBe('A:Read here.');
});

it('shows the Skip landing during debounce and ignores late audio after close (#408)', async () => {
  const f = fixture(['First.', 'Second.', 'Last.']);
  f.fetch.hold = true;
  f.open();
  f.s.skipAhead('sentence');
  expect(f.s.waitingSegment?.text).toBe('Second.');
  expect(f.events.of('ActiveSegmentChanging')).toEqual(['Second.']);
  f.fetch.respond('First.');
  await f.clock.advance(599);
  expect(f.s.waitingSegment?.text).toBe('Second.');
  expect(f.fetch.texts()).toEqual(['First.']);
  await f.clock.advance(2);
  f.s.end();
  f.fetch.respond('Second.');
  await f.clock.advance(1);
  expect(f.s.waitingSegment).toBeNull();
  expect(f.audio.current).toBeUndefined();
});

it('retargets the display on late PDF evidence without starting another request (#408)', async () => {
  const f = fixture(['Late note.', 'Body.']);
  f.fetch.hold = true;
  f.open();
  expect(f.s.waitingSegment?.text).toBe('Late note.');
  f.hold(1);
  f.omit(0);
  expect(f.s.waitingSegment).toBeNull();
  f.s.setPaused(true);
  f.release();
  await f.clock.advance(1);
  expect(f.s.waitingSegment?.text).toBe('Body.');
  expect(f.fetch.texts()).toEqual(['Late note.']);
  expect(f.events.of('ActiveSegmentChange')).toEqual([]);
});

it('keeps a failed waiting sentence through Retry and restores normal highlighting on start (#408)', async () => {
  const f = fixture(['Try here.']);
  f.fetch.hold = true;
  f.open();
  f.fetch.respond('Try here.', { error: 'network' });
  await f.clock.advance(1);
  expect(f.s.waitingSegment?.text).toBe('Try here.');
  f.s.retry();
  expect(f.s.waitingSegment?.text).toBe('Try here.');
  f.fetch.respond('Try here.');
  await f.clock.advance(1);
  expect(f.audio.current?.clip.name).toBe('A:Try here.');
  expect(f.s.waitingSegment).toBeNull();
});

it.each(['Second.', '¶Second.'])('leaves Prefetch and the gap on the spoken sentence before %s (#408)', async next => {
  const clock = new VirtualClock(), audio = new FakeAudio(clock), fetch = new FakeFetch(), events = new EventLog();
  const s = new EngineSession<FakeClip>({ clock, audio, fetch: fetch.fetch, emit: events.emit,
    pauses: () => ({ sentence: { enabled: true, ms: 400 }, paragraph: { enabled: true, ms: 700 } }) });
  s.bind({ segments: segments('First.', next), voice: voice('A'), backwardStopIndex: 0, forwardStopIndex: null });
  fetch.hold = true;
  s.setPaused(false);
  fetch.respond('First.');
  await clock.advance(1);
  expect(fetch.texts()).toEqual(['First.', 'Second.']);
  expect(s.waitingSegment).toBeNull();
  const gap = next.startsWith('¶') ? 700 : 400;
  await clock.advance(300 + gap - 2);
  expect(s.inGap).toBe(true);
  expect(s.waitingSegment).toBeNull();
  await clock.advance(2);
  expect(s.waitingSegment?.text).toBe('Second.');
  expect(events.of('ActiveSegmentChange')).toEqual(['First.', 'null']);
  expect(s.noticeCounts.shown).toBe(0);
});

it('shows a Handoff landing only after foreground playback reaches it (#408)', async () => {
  const f = fixture(['First.', 'Second.', 'Third.']);
  f.fetch.hold = true;
  f.open();
  f.fetch.respond('First.');
  await f.clock.advance(10);
  f.pick();
  await f.clock.advance(200);
  expect(f.s.waitingSegment).toBeNull();
  await f.clock.advance(200);
  expect(f.s.waitingSegment?.text).toBe('Second.');
  f.s.skipAhead('sentence');
  expect(f.s.waitingSegment?.text).toBe('Third.');
  f.fetch.respond('Second.');
  await f.clock.advance(100);
  expect(f.s.waitingSegment?.text).toBe('Third.');
});

it('keeps the waiting sentence while a decoded source is suspended (#408)', async () => {
  const f = fixture(['First.']);
  f.audio.isRunning = false;
  f.open();
  await f.clock.advance(10);
  expect(f.s.isPlaying).toBe(true);
  expect(f.s.waitingSegment?.text).toBe('First.');
  f.audio.isRunning = true;
  f.s.outputChanged();
  expect(f.s.waitingSegment).toBeNull();
});

it.each([
  { tail: false, fails: true }, { tail: false, fails: false }, { tail: true, fails: true },
])('rechecks a PDF note after a held lookup settles (tail $tail, failure $fails, #588)', async ({ tail, fails }) => {
  const f = fixture(tail ? ['First.', 'Note.'] : ['First.', 'Note.', 'Next.'], 3);
  f.open();
  f.fetch.hold = true;
  await f.clock.advance(100);
  if (!tail) f.fetch.respond('Next.');
  f.pick();
  await f.clock.advance(150);
  f.fetch.respond('First.');
  if (!tail) f.fetch.respond('Next.');
  await f.clock.advance(80);
  expect(f.s.position).toBe(1);
  expect(f.s.buffering).toBe(true);
  f.omit(1);
  f.fetch.hold = false;
  f.fetch.respond('Note.', fails ? { error: 'network' } : undefined);
  f.fetch.respond('Note.');
  await f.clock.advance(100);
  if (tail) expect(f.s.completed).toBe(true);
  else expect(f.audio.current?.clip.name).toBe('B:Next.');
  expect(f.events.of('Error')).toEqual([]);
});

it.each(['elapsed', 'Skip', 'Stop'])('keeps the audible Voice’s final word over a sentence Handoff until %s (#624)', async until => {
  const f = fixture(['One two three.', 'Four five.']);
  f.audio.latencySeconds = 0.3;
  const words = [
    { start: 0, end: 0.2, charStart: 0, charEnd: 3 },
    { start: 0.25, end: 0.45, charStart: 4, charEnd: 7 },
    { start: 0.5, end: 0.7, charStart: 8, charEnd: 13 },
  ];
  f.fetch.answer = (seg, v) => ({
    audio: { name: v.id, duration: 0.7 },
    timestamps: v.id === 'A' ? words : [{ start: 0, end: 86400, charStart: 0, charEnd: seg.text.length }],
  });
  f.open();
  const first = f.s.currentSegment!;
  await f.clock.advance(480);
  f.pick();
  await f.clock.advance(370);
  expect(f.audio.current?.clip.name).toBe('B');
  expect(f.audio.current?.at).toBeCloseTo(0.7);
  expect(f.s.activeTimestampIndex).toBe(2);
  expect(f.s.getTimestampsForSegment(first)?.[2]).toEqual(words[2]);
  if (until === 'Skip') f.s.skipBack('sentence');
  if (until === 'Stop') f.s.end();
  await f.clock.advance(200);
  expect(f.s.getTimestampsForSegment(first)?.[2]).toBeUndefined();
});
