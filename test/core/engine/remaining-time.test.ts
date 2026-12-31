import { describe, expect, it } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import { ClipStore } from '../../../src/core/engine/clips';
import { FakeAudio, FakeFetch, VirtualClock, voice } from './harness';
import { RemainingTime } from '../../../src/core/engine/remaining-time';

const pauses = { sentence: { enabled: true, ms: 1000 }, paragraph: { enabled: true, ms: 2000 } };
describe('estimated remaining reading time', () => {
  it('uses known audio, learns pace for unread text, includes each gap once and scales with speed', () => {
    const time = new RemainingTime([
      { text: 'One two three.' }, { text: 'Four five six.' }, { text: 'Seven eight nine.', anchor: 'paragraphStart' },
    ]);
    expect(time.seconds(0, 3, 1, pauses)).toBeNull();
    time.record(0, 6); time.record(1, 6); time.record(2, 6);
    expect(time.seconds(0, 3, 1, pauses)).toBe(21);
    expect(time.seconds(0, 3, 2, pauses, 2)).toBe(9.5);
    expect(time.seconds(1, 2, 1, pauses)).toBe(6);
  });
});


it('handles mixed scripts and does not rescan text during repeated position or speed updates', () => {
  let reads = 0;
  const segments = Array.from({ length: 10000 }, () => ({ get text() { reads++; return '中文测试文字 One two three four five six seven eight.'; } }));
  const time = new RemainingTime(segments);
  for (let i = 0; i < 3; i++) time.record(i, 4);
  expect(time.seconds(9999, 10000, 1, pauses)).toBeCloseTo(4);
  const initialReads = reads;
  for (let i = 0; i < 1000; i++) time.seconds(i, 10000, 2, pauses);
  expect(reads).toBe(initialReads);
});

it('keeps measured silence without learning it as speaking pace, and rejects invalid ranges', () => {
  const time = new RemainingTime([{ text: 'One two three.' }, { text: 'Four five six.' }]);
  time.record(0, 0.001);
  expect(time.seconds(1, 2, 1, pauses)).toBeNull();
  expect(time.calibration.ready).toBe(false);
  time.record(1, 1);
  expect(time.seconds(0, 2, 1, pauses)).toBeCloseTo(2.001);
  expect(time.seconds(-1, 2, 1, pauses)).toBeNull();
  expect(time.seconds(0, 3, 1, pauses)).toBeNull();
});


it('retains measured durations after decoded audio eviction without fetching for the estimate', async () => {
  const clock = new VirtualClock();
  const audio = new FakeAudio(clock);
  const fetch = new FakeFetch();
  const segments = Array.from({ length: 40 }, () => ({ text: 'One two three.' }));
  const store = new ClipStore({ segments, voice: voice(), clock, fetch: fetch.fetch, decode: audio.decode });
  await store.get(0);
  const time = store.remainingTime;
  for (let i = 1; i < 40; i++) await store.get(i);
  expect(store.cached(0)).toBeUndefined();
  expect(time.seconds(0, 1, 1, pauses)).toBeCloseTo(0.7);
  expect(fetch.requests).toHaveLength(40);
});

it('waits for measured representative audio instead of extrapolating titles and numbers', () => {
  const prose = 'One two three four five six seven eight nine.';
  const time = new RemainingTime([{ text: 'Contents' }, { text: '123456789' }, ...Array.from({ length: 5 }, () => ({ text: prose }))]);
  expect(time.seconds(0, 7, 1, pauses)).toBeNull();
  time.record(0, 2);
  time.record(1, 2);
  expect(time.seconds(0, 7, 1, pauses)).toBeNull();
  time.record(2, 3); time.record(3, 3);
  expect(time.seconds(0, 7, 1, pauses)).toBeNull();
  time.record(4, 3);
  expect(time.seconds(0, 7, 1, pauses)).toBe(25);
});

it('learns CJK pace and retains exact short ranges without inventing audio', () => {
  const time = new RemainingTime(Array.from({ length: 4 }, () => ({ text: '这是一个用来测试中文朗读速度的完整句子。' })));
  for (let i = 0; i < 3; i++) time.record(i, 4);
  expect(time.seconds(0, 4, 1, { sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } })).toBeCloseTo(16);
  const short = new RemainingTime([{ text: 'Title' }]);
  expect(short.seconds(0, 1, 1, pauses)).toBeNull();
  short.record(0, 2);
  expect(short.seconds(0, 1, 1, pauses)).toBe(2);
});

it('requires enough measured audio and resists a single slow outlier', () => {
  const time = new RemainingTime(Array.from({ length: 50 }, () => ({ text: 'One two three four five six seven eight nine.' })));
  for (let i = 0; i < 3; i++) time.record(i, 0.1);
  expect(time.seconds(20, 50, 1, pauses)).toBeNull();
  for (let i = 3; i < 19; i++) time.record(i, 3);
  const before = time.seconds(20, 50, 1, pauses)!;
  time.record(19, 300);
  expect(time.seconds(20, 50, 1, pauses)!).toBeLessThan(before * 1.05);
});

it('excludes confirmed PDF footnotes from both speech and boundary pauses', () => {
  const time = new RemainingTime([{ text: 'First.' }, { text: 'Note.', anchor: 'paragraphStart' }, { text: 'Last.' }], i => i === 1);
  time.record(0, 2);
  time.record(2, 4);
  expect(time.seconds(0, 3, 1, pauses)).toBe(7);
  expect(time.seconds(1, 3, 1, pauses)).toBe(4);
  expect(time.seconds(1, 2, 1, pauses)).toBe(0);
});

const prose = 'One two three four five six seven eight nine.';
const noPauses = { sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } };

it('keeps document and section estimates unchanged when unread words have decomposed accents (#681)', async () => {
  const clock = new VirtualClock(), fetch = new FakeFetch();
  const session = new EngineSession({ clock, audio: new FakeAudio(clock), fetch: fetch.fetch, pauses: () => noPauses, emit() {} });
  const sentence = 'Cet été, Élise prépare déjà son voyage à vélo.';
  const segments = Array.from({ length: 13 }, (_, i) => Object.freeze({ text: i < 3 ? sentence : sentence.normalize('NFD') }));
  session.bind({ voice: voice(), segments, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(true);
  fetch.answer = segment => ({ audio: { name: segment.text, duration: 4 } });
  for (let i = 0; i < 3; i++) await session.store!.get(i);
  const estimate = session.remainingTime({ title: 'Introduction', end: 12 });
  session.end();
  expect(estimate.seconds).toBeCloseTo(52);
  expect(estimate.sectionSeconds).toBeCloseTo(48);
  expect(fetch.requests).toHaveLength(3);
});

it.each([
  ['e\u0301te\u0301', 1],
  ['مَدْرَسَةٌ', 1],
  ['हिन्दी', 1],
  ["L’e\u0301te\u0301, c'est 5 mg. \u0301", 4],
] as const)('counts the words in %s without splitting at combining marks (#681)', (text, words) => {
  const time = new RemainingTime([{ text: prose }, { text: prose }, { text: prose }, { text }]);
  for (let i = 0; i < 3; i++) time.record(i, 4);
  expect(time.seconds(3, 4, 1, noPauses)).toBeCloseTo(words * 4 / 9);
});

it('requires eight words for calibration even when a short title contains many marks (#681)', () => {
  const sentence = { text: 'L’été arrive dans les trois semaines qui viennent.'.normalize('NFD') };
  const time = new RemainingTime([sentence, sentence, { text: 'مَدْرَسَةٌ جَمِيلَةٌ' }, sentence, { text: prose }]);
  for (let i = 0; i < 3; i++) time.record(i, 3);
  expect(time.seconds(0, 3, 1, noPauses)).toBe(9);
  expect(time.seconds(0, 5, 1, noPauses)).toBeNull();
  time.record(3, 2);
  expect(time.calibration).toMatchObject({ samples: 3, audioSeconds: 8, ready: true });
});

it('yields to timers while indexing a book, records audio in arrival order and does not request it', async () => {
  const clock = new VirtualClock();
  const audio = new FakeAudio(clock);
  const fetch = new FakeFetch();
  const count = 12000;
  let reads = 0;
  const segments = Array.from({ length: count }, () => ({
    get text() { reads++; return prose; },
    get sourcePosition(): never { throw new Error('Only the Highlight needs a source position'); },
  }));
  const store = new ClipStore({ segments, voice: voice(), clock, fetch: fetch.fetch, decode: audio.decode });
  const order = [count - 2, 1, count - 1, 0];
  const reference = new RemainingTime(order.map(() => ({ text: prose })));
  const measure = async (at: number) => {
    const duration = [3, 5, 7, 2][at];
    fetch.answer = () => ({ audio: { name: 'clip', duration } });
    await store.get(order[at]);
    reference.record(at, duration);
  };
  await measure(0);
  await measure(1);
  reads = 0;
  const model = store.remainingTime;
  for (let i = 0; i < 20; i++) expect(store.remainingTime).toBe(model);
  await Promise.resolve();
  expect(reads).toBeLessThan(count / 2);
  expect(clock.pending).toBe(1);
  let during = -1;
  clock.setTimeout(() => { during = reads; }, 0);
  await measure(2);
  await clock.advance(1000);
  expect(during).toBeGreaterThan(0);
  expect(during).toBeLessThan(count / 2);
  expect(model.calibration).toMatchObject({ samples: 3, ready: true });
  await measure(3);
  expect(model.calibration).toEqual(reference.calibration);
  expect(model.seconds(0, 2, 1, pauses)).toBeCloseTo(8);
  expect(model.seconds(count - 2, count, 2, pauses, 2)).toBeCloseTo(4.5);
  expect(model.seconds(2, count - 2, 1, noPauses)).toBeCloseTo((count - 4) * 3 * reference.calibration.factor!);
  expect(fetch.requests).toHaveLength(4);
  expect(clock.pending).toBe(0);
  store.close();
});

it('bounds long omitted runs, carries the nearest omitted opening and cancels stale work on rebase and close', async () => {
  const clock = new VirtualClock();
  const count = 10000;
  let checks = 0;
  let longest = 0;
  const segments = Array.from({ length: count }, (_, i) => ({
    text: prose, anchor: i === 1 ? 'paragraphStart' : null,
    position: { start: [1, 0, i], end: [1, 0, i + 1] },
  }));
  const store = new ClipStore({
    clock, segments, voice: voice(), fetch: new FakeFetch().fetch, decode: new FakeAudio(clock).decode,
    omitted: i => { checks++; return i > 0 && i < count - 1; },
  });
  const pulse = () => {
    longest = Math.max(longest, checks);
    checks = 0;
    if (clock.pending) clock.setTimeout(pulse, 0);
  };
  const model = store.remainingTime;
  model.record(0, 2);
  model.record(1, 7);
  model.record(count - 1, 5);
  expect(model.seconds(0, count, 1, pauses)).toBeNull();
  clock.setTimeout(pulse, 0);
  await clock.advance(1000);
  expect(longest).toBeLessThan(count / 2);
  expect(model.seconds(0, count, 1, pauses)).toBe(9);
  expect(model.seconds(1, count - 1, 1, pauses)).toBe(0);
  expect(model.calibration.samples).toBe(2);

  store.rebase(segments.slice());
  const obsolete = store.remainingTime;
  store.rebase(segments);
  expect(store.remainingTime).not.toBe(obsolete);
  expect(clock.pending).toBe(1);
  clock.setTimeout(() => store.close(), 0);
  await clock.advance(1000);
  expect(checks).toBeLessThan(count / 2);
  expect(clock.pending).toBe(0);
});

it('includes late PDF evidence and preserves selection bounds while a duration index is pending', async () => {
  const clock = new VirtualClock();
  const audio = new FakeAudio(clock);
  const fetch = new FakeFetch();
  const list = Array.from({ length: 8000 }, () => ({ text: prose }));
  const session = new EngineSession({ clock, audio, fetch: fetch.fetch, pauses: () => pauses, emit() {} });
  const omitted = new Set<number>();
  session.notePages = { omitted: i => omitted.has(i), revision: () => 0, prepare: () => undefined };
  session.bind({ segments: list, voice: voice(), backwardStopIndex: 1, forwardStopIndex: 5 });
  session.setPaused(true);
  fetch.answer = () => ({ audio: { name: 'measured', duration: 3 } });
  for (const i of [1, 2, 3, 4]) await session.store!.get(i);
  expect(session.remainingTime()).toEqual({ status: 'estimating', scope: 'selection', seconds: null });
  clock.setTimeout(() => {
    omitted.add(2);
    session.footnotesChanged(omitted);
    expect(session.remainingTime().status).toBe('estimating');
  }, 0);
  await clock.advance(1000);
  expect(session.remainingTime({ title: 'Book', end: 2 })).toEqual({ status: 'ready', scope: 'selection', seconds: 11 });
  expect(session.store!.remainingTime.calibration).toMatchObject({ samples: 3, audioSeconds: 9 });
  session.setSpeed(2);
  expect(session.remainingTime().seconds).toBeCloseTo(5.5);
  session.bind({ segments: list, voice: voice('new'), backwardStopIndex: 0, forwardStopIndex: null });
  expect(session.remainingTime().status).toBe('estimating');
  session.end();
  expect(clock.pending).toBe(0);
  expect(fetch.requests).toHaveLength(4);
});

it('uses the new PDF omissions in both voice estimates when a pending Handoff keeps the same sentences', () => {
  const clock = new VirtualClock();
  const list = Array.from({ length: 4 }, () => ({ text: prose }));
  const session = new EngineSession({ clock, audio: new FakeAudio(clock), fetch: new FakeFetch().fetch, pauses: () => pauses, emit() {} });
  const request = { voice: voice(), segments: list, backwardStopIndex: 0, forwardStopIndex: null };
  session.notePages = { omitted: i => i === 1, revision: () => 0, prepare: () => undefined };
  session.bind(request);
  session.setPaused(true);
  const handoff = session.prepareHandoff({
    target: voice('other'), commit() {}, notice() {},
    report: { pending: 'other', stage: 'preparing', prepared: [], last: null, wordDecision: null, audioReady: [] },
  })!;
  session.end({ park: true });
  session.notePages = { ...session.notePages, omitted: i => i === 2 };
  session.bind({ ...request, segments: list.slice(), backwardStopIndex: 1 });
  expect(session.handoff).toBe(handoff);
  for (const store of [session.store!, handoff.store]) {
    const estimate = store.remainingTime;
    estimate.record(1, 3);
    estimate.record(2, 7);
    expect(estimate.seconds(1, 3, 1, pauses)).toBe(3);
  }
  session.end();
});

it('counts measurements that arrive on both sides of a partly built Fenwick tree exactly once', async () => {
  const clock = new VirtualClock();
  const count = 12000;
  const segments = Array.from({ length: count }, () => ({ text: prose }));
  const store = new ClipStore({ clock, segments, voice: voice(), fetch: new FakeFetch().fetch, decode: new FakeAudio(clock).decode });
  const model = store.remainingTime;
  for (let i = 1; i <= 3; i++) model.record(i, 3);
  let added = false;
  const onTurn = () => {
    if (!clock.pending) return;
    if (!model.calibration.samples) {
      clock.setTimeout(onTurn, 0);
      return;
    }
    added = true;
    model.record(0, 1, true);
    model.record(count - 1, 2, true);
    model.record(1, 9);
  };
  clock.setTimeout(onTurn, 0);
  await clock.advance(1000);
  expect(added).toBe(true);
  expect(model.calibration).toMatchObject({ samples: 3, audioSeconds: 9, ready: true });
  expect(model.seconds(0, 4, 1, noPauses)).toBeCloseTo(10);
  expect(model.seconds(0, count, 1, noPauses)).toBeCloseTo(3 * count - 3);
  expect(model.seconds(count - 1, count, 1, noPauses)).toBe(2);
  store.close();
});
