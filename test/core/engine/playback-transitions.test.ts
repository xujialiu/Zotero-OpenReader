import { expect, it } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import { FakeAudio, FakeFetch, VirtualClock, EventLog, segments, voice, type FakeClip } from './harness';

const pauses = () => ({ sentence: { enabled: true, ms: 0 }, paragraph: { enabled: true, ms: 0 } });
function fixture(texts: string[]) {
  const clock = new VirtualClock(), audio = new FakeAudio(clock), fetch = new FakeFetch(), events = new EventLog();
  const s = new EngineSession<FakeClip>({ clock, audio, fetch: fetch.fetch, held: fetch.held, pauses, emit: events.emit });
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
