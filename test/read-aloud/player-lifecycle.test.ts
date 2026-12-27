import { expect, it, vi } from 'vitest';
import { EngineSession } from '../../src/core/engine/session';
import { createVoicePick } from '../../src/read-aloud/engine/voice-pick';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { createReadingStart } from '../../src/read-aloud/reading-start';
import { createReadAloudShortcuts } from '../../src/ui/read-aloud-shortcuts';
import { DEFAULTS } from '../../src/core/settings';
import { FakeAudio, FakeFetch, VirtualClock, segments, voice } from '../core/engine/harness';

function fixture(active = true) {
  const clock = new VirtualClock(), audio = new FakeAudio(clock), fetch = new FakeFetch();
  const pauses = { enabled: true, ms: 800 };
  const session = new EngineSession({ clock, audio, fetch: fetch.fetch, emit() {},
    prefetch: () => ({ requests: 1, sentences: 5 }), pauses: () => ({ sentence: pauses, paragraph: pauses }) });
  const list = segments('First sentence.', 'Second sentence.', 'Third sentence.', 'Fourth sentence.');
  const catalog = ['A', 'B', 'C', 'D'].map(id => ({ id, label: id, tier: id === 'D' ? 'other' : 'local', language: 'en-US', segmentGranularity: 'sentence' }));
  const bind = (id: string, index: number) => session.bind({ voice: voice(id), segments: list, backwardStopIndex: index, forwardStopIndex: null });
  const manager = {
    active, paused: !active, allVoices: catalog, voicesForLanguage: catalog.slice(0, 3), selectedVoiceID: 'A', segmentGranularity: 'sentence', segments: list,
    setSpeed() {},
    pause() { this.paused = true; session.setPaused(true); },
    play() { this.paused = false; session.setPaused(false); },
    selectVoice(id: string) {
      this.selectedVoiceID = id;
      if (this.active) { bind(id, 0); session.setPaused(this.paused); }
    },
  };
  if (active) { bind('A', 0); session.setPaused(false); }
  const reader = { _internalReader: { _readAloudManager: manager } };
  let loading = false;
  const pick = createVoicePick({ engine: { session: () => session, bound: () => !session.ended, voiceOf: (v: any) => voice(v.id) } as any,
    favorites: () => ['B'], catalogLoading: () => loading, notice() {}, error(e) { throw e; } });
  pick.attach(reader);
  const choose = (tier = 'other') => pick.choose(reader, { tier, locale: 'en-US' });
  return { reader, manager, pick, session, clock, audio, fetch, choose, loading(value: boolean) { loading = value; } };
}

it('retries a catalog failure without changing playback (#315)', async () => {
  const retry = vi.fn(), retryCatalog = vi.fn();
  const reader = { _internalReader: { _readAloudManager: { active: true, paused: true, retry, error: '' } } };
  const controller = createPlayerController({ retryCatalog, catalogStatus: () => ({ error: 'offline', retry: 'catalog' }), labels: () => ({}),
    prefs: { get() {} }, followMode: () => 'M', message: () => 'failure' } as any);
  await controller.command(reader, 'retry');
  expect(retryCatalog).toHaveBeenCalledWith(reader);
  expect(retry).not.toHaveBeenCalled();
  reader._internalReader._readAloudManager.error = 'network';
  await controller.command(reader, 'retry');
  expect(retry).toHaveBeenCalledOnce();
});

function starting() {
  const startReadAloudAtPosition = vi.fn(), clearSelection = vi.fn();
  const v = { id: 'system::A', lang: 'en' };
  const manager = { selectedVoiceID: v.id, _voice: {}, targetPosition: 1, consumeTargetPosition: vi.fn() };
  const reader = { _internalReader: { startReadAloudAtPosition, _lastView: { clearSelection, getSelectionPosition: () => 2 },
    _readAloudManager: manager, _captureReadAloudStart: () => 2 } };
  let draft = false, ready = false;
  const start = createReadingStart({ clock: new VirtualClock(), readers: () => [reader], ownsCatalog: () => true,
    choice: () => v, needsVoice: () => draft, catalog: () => ready ? { offered: [v] } as any : null, error(e) { throw e; }, report() {} });
  start.attach(reader);
  return { reader, start, v, clearSelection, startReadAloudAtPosition, draft() { draft = true; }, publish() { ready = true; start.catalogChanged(reader); } };
}
it('guards the native context menu with an unfinished choice (#318)', () => {
  const t = starting();
  t.draft();
  t.reader._internalReader.startReadAloudAtPosition();
  t.publish();
  expect(t.startReadAloudAtPosition).not.toHaveBeenCalled();
  expect(t.start.mayActivate(t.reader, t.v)).toBe(false);
});
it('allows Stop while the Position lookup has no open popup (#323)', () => {
  const t = starting();
  t.start.prepare(t.reader);
  const token = t.start.token(t.reader);
  expect(t.start.hasPending()).toBe(true);
  t.start.cancelAll();
  expect(t.start.current(t.reader, token)).toBe(false);
  expect(t.start.hasPending()).toBe(false);
});
it.each([true, false])('a native start cancels an earlier pull in the same tab, ready Voice %s (#485)', async ready => {
  const t = starting();
  if (ready) t.publish();
  t.start.prepare(t.reader);
  const token = t.start.token(t.reader);
  const ir = t.reader._internalReader;
  const pull = Promise.resolve(8).then(index => {
    if (t.start.current(t.reader, token)) t.start.continueAt(t.reader, () => ir.startReadAloudAtPosition(index));
  });
  ir.startReadAloudAtPosition(4);
  await pull;
  if (!ready) t.publish();
  expect(t.startReadAloudAtPosition.mock.calls).toEqual([[4]]);
  expect(t.start.current(t.reader, token)).toBe(false);
  expect(t.start.mayActivate(t.reader, t.v)).toBe(true);
});

it('keeps the same reservation when delivering the requested Position and a paused Jump (#485)', () => {
  const t = starting();
  t.publish();
  t.start.prepare(t.reader);
  const token = t.start.token(t.reader);
  const ir = t.reader._internalReader;
  t.start.continueAt(t.reader, () => ir.startReadAloudAtPosition(8));
  expect(t.start.current(t.reader, token)).toBe(true);
  expect(t.start.mayActivate(t.reader, t.v)).toBe(true);
  Object.assign(ir._readAloudManager, { active: true, paused: true });
  t.start.continueAt(t.reader, () => ir.startReadAloudAtPosition(9));
  expect(t.start.current(t.reader, token)).toBe(true);
  expect(t.startReadAloudAtPosition.mock.calls).toEqual([[8], [9]]);
});
it('consumes a changed selection on delayed activation to prevent a second native start (#386)', () => {
  const t = starting();
  t.reader._internalReader.startReadAloudAtPosition();
  t.publish();
  expect(t.start.mayActivate(t.reader, t.v)).toBe(true);
  expect(t.clearSelection).toHaveBeenCalledOnce();
  expect(t.reader._internalReader._captureReadAloudStart()).toBe(1);
});
it.each([[1, 'C'], [-1, 'B']] as const)('steps from A through favorites-first B A C (#335) %i', (dir, id) => {
  const f = fixture();
  f.pick.step(f.reader, dir);
  expect(f.pick.pendingVoice(f.reader)).toBe(id);
});
it.each([[1, 'B'], [-1, 'C']] as const)('selects the visible end of an idle draft (#356, #335) %i', (dir, id) => {
  const f = fixture(false);
  f.choose('local');
  const keys = createReadAloudShortcuts({ getManager: () => f.manager, getBindings: () => DEFAULTS.shortcuts,
    prefs: { get: () => undefined, set() {} }, switchVoice: f.pick.step, hasVoiceDraft: reader => !!f.pick.draft(reader) });
  const pressed = keys.handleKeyDown({ key: dir === 1 ? '>' : '<', code: dir === 1 ? 'Period' : 'Comma',
    ctrlKey: false, altKey: false, metaKey: false, shiftKey: true, preventDefault() {}, stopPropagation() {} }, () => f.reader);
  expect(pressed).toBe(true);
  expect(f.manager.selectedVoiceID).toBe(id);
  expect(f.fetch.requests).toEqual([]);
});
it('holds a draft through an intermediate catalog (#357)', () => {
  const f = fixture();
  f.choose();
  f.loading(true);
  const removed = f.manager.allVoices.pop()!;
  expect(f.pick.draft(f.reader)?.tier).toBe('other');
  f.manager.allVoices.push(removed);
  f.loading(false);
  expect(f.pick.draft(f.reader)?.tier).toBe('other');
});
it('restarts at zero when explicitly choosing the original Voice from a draft (#358)', async () => {
  const f = fixture();
  await f.clock.advance(400);
  f.choose(); f.choose('local'); f.manager.selectVoice('A');
  f.manager.play();
  await f.clock.advance(1);
  expect(f.audio.current?.offset).toBe(0);
});
it('does not refill the old queue after a Provider choice (#361)', async () => {
  const f = fixture();
  f.fetch.hold = true;
  await f.clock.advance(10);
  f.choose();
  f.fetch.respond('Second sentence.');
  await f.clock.advance(10);
  expect(f.fetch.texts()).toEqual(['First sentence.', 'Second sentence.']);
});
it('starts Prefetch on a fresh Voice even while the previous Voice is outstanding (#476)', async () => {
  const f = fixture();
  f.fetch.hold = true;
  await f.clock.advance(10);
  f.choose(); f.choose('local'); f.manager.selectVoice('B');
  expect(f.fetch.of('B')).toEqual([]);
  f.manager.play();
  f.fetch.respond('First sentence.');
  await f.clock.advance(1);
  expect(f.fetch.of('B')).toEqual(['First sentence.', 'Second sentence.']);
  // The oldest matching response belongs to A and cannot release B's slot.
  f.fetch.respond('Second sentence.');
  await f.clock.advance(1);
  expect(f.fetch.of('B')).toHaveLength(2);
  expect(f.session.prefetchReport?.open).toBe(1);
  f.fetch.respond('Second sentence.');
  await f.clock.advance(1);
  expect(f.fetch.of('B')).toEqual(['First sentence.', 'Second sentence.', 'Third sentence.']);
});
it.each(['A', 'D'])('holds edited speech through a Provider draft until Play with %s (#423)', async id => {
  const f = fixture();
  await f.clock.advance(200);
  const before = f.fetch.requests.length;
  f.choose();
  f.session.refreshText(new Set([0, 1]), { pending: null, stage: 'none', prepared: [], last: null, wordDecision: null, audioReady: [] });
  await f.clock.advance(500);
  expect(f.manager.paused).toBe(true);
  expect(f.fetch.requests).toHaveLength(before);
  if (id === 'A') f.choose('local');
  f.manager.selectVoice(id);
  await f.clock.advance(500);
  expect(f.fetch.requests).toHaveLength(before);
  f.manager.play();
  await f.clock.advance(1);
  expect(f.audio.current).toMatchObject({ offset: 0, clip: { name: id + ':First sentence.' } });
  expect(f.fetch.requests.slice(before, before + 2)).toMatchObject([
    { voice: id, text: 'First sentence.' }, { voice: id, text: 'Second sentence.' },
  ]);
});
it('keeps the upcoming sentence when a choice is made during the gap (#358)', async () => {
  const f = fixture();
  await f.clock.advance(850);
  expect(f.session.inGap).toBe(true);
  f.choose();
  f.manager.selectVoice('D');
  f.manager.play();
  await f.clock.advance(1);
  expect(f.audio.current?.clip.name).toBe('D:Second sentence.');
});
