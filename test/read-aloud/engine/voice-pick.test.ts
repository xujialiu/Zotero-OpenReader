import { describe, expect, it, vi } from 'vitest';
import type { WordTiming } from '../../../src/core/engine/types';
import { EngineSession } from '../../../src/core/engine/session';
import type { Engine } from '../../../src/read-aloud/engine';
import { createVoicePick } from '../../../src/read-aloud/engine/voice-pick';
import { EventLog, FakeAudio, FakeFetch, VirtualClock, type FakeAudioData, type FakeClip } from '../../core/engine/harness';

const TEXT = 'One two three.';
const WORDS: WordTiming[] = [
  { start: 0, end: 0.2, charStart: 0, charEnd: 3 },
  { start: 0.25, end: 0.45, charStart: 4, charEnd: 7 },
  { start: 0.5, end: 0.7, charStart: 8, charEnd: 13 },
];

/**
 * A manager as far as the voice pick and the Engine need one: the choice
 * fields, the voice resolution a pick runs, and a rebuild of the controller
 * that binds the session the way the Engine's `getController` does.
 */
function setup(options: { paused?: boolean; texts?: string[] } = {}) {
  const clock = new VirtualClock();
  const audio = new FakeAudio(clock);
  const fetch = new FakeFetch();
  const log = new EventLog();
  const session = new EngineSession<FakeClip>({
    clock,
    audio,
    fetch: fetch.fetch,
    held: fetch.held,
    pauses: () => ({ sentence: { enabled: true, ms: 0 }, paragraph: { enabled: true, ms: 0 } }),
    emit: log.emit,
  });
  fetch.answer = (segment, v) => ({
    audio: { name: `${v.id}:${segment.text}`, duration: segment.text.length * 0.05 } satisfies FakeAudioData,
    timestamps: segment.text === TEXT ? WORDS : null,
  });
  const segments = (options.texts ?? [TEXT, 'Four five.', 'Six seven.']).map((text) => ({ text }));
  const voices: any[] = ['a', 'b', 'c'].map((id) => ({ id, label: id.toUpperCase(), tier: 'local', language: 'en-US', segmentGranularity: 'sentence' }));
  // Other entries and languages, for the picks of issue #224: Premium in two Englishes, and a British voice of the reading entry
  const others: any[] = [
    ['d', 'premium', 'en-US'],
    ['g', 'premium', 'en-US'],
    ['e', 'premium', 'en-GB'],
    ['f', 'local', 'en-GB'],
  ].map(([id, tier, language]) => ({ id, label: id.toUpperCase(), tier, language, segmentGranularity: 'sentence' }));
  const all = [...voices, ...others];
  const voiceOf = (v: any) => ({ id: v.id, lang: v.language, sentenceDelay: 0, reader: v });
  const rebuilds: string[] = [];
  const manager: any = {
    active: true,
    paused: !!options.paused,
    speed: 1,
    _voiceID: 'a',
    _lang: 'en',
    _selectedTier: 'local',
    _region: 'US',
    allVoices: all,
    segments,
    segmentGranularity: 'sentence',
    get selectedVoiceID() {
      return this._voiceID;
    },
    get voicesForLanguage() {
      return voices;
    },
    selectVoice(id: string) {
      this._voiceID = id;
      this._applyVoice();
      this._persistCurrentVoice();
      this._stateChanged();
    },
    setLanguage(lang: string, { persist = false } = {}) {
      this._lang = lang;
      this._voiceID = lang === 'fr' ? 'b' : 'a';
      this._applyVoice();
      if (persist) this._persistCurrentVoice();
      this._stateChanged();
    },
    selectTier(tier: string) {
      this._selectedTier = tier;
      this._voiceID = tier === 'premium' ? 'c' : 'a';
      this._applyVoice();
      this._persistCurrentVoice();
      this._stateChanged();
    },
    _applyVoice() {
      const voice = all.find((v) => v.id === this._voiceID);
      rebuilds.push(`${voice.id}:${session.bind({ voice: voiceOf(voice), segments, backwardStopIndex: session.position, forwardStopIndex: null })}`);
      session.setPaused(this.paused);
    },
    _destroyController: vi.fn(),
    retry: vi.fn(),
    _persistCurrentVoice: vi.fn(),
    _stateChanged: vi.fn(),
    pause() {
      this.paused = true;
      session.setPaused(true);
    },
    play() {
      this.paused = false;
      session.setPaused(false);
    },
    skipBack(granularity = 'paragraph', accelerate = false) {
      session.skipBack(granularity, accelerate);
    },
    skipAhead(granularity = 'paragraph', accelerate = false) {
      session.skipAhead(granularity, accelerate);
    },
    // Zotero's: the same segments, a controller told where to start, playing (reader.js 82607-82628)
    jumpTo(index: number) {
      this.repositionTo(index);
    },
    repositionTo(index: number) {
      this.paused = false;
      const voice = all.find((v) => v.id === this._voiceID);
      rebuilds.push(`${voice.id}:${session.bind({ voice: voiceOf(voice), segments, backwardStopIndex: index, forwardStopIndex: null, jump: true })}`);
      session.setPaused(false);
    },
    setSpeed(rate: number) {
      this.speed = rate;
      session.setSpeed(rate);
    },
    deactivate() {
      this.active = false;
      session.end();
    },
  };
  const engine = { session: () => session, voiceOf, bound: () => !session.ended } as unknown as Engine;
  const reader = { _internalReader: { _readAloudManager: manager } };
  const notices: string[] = [];
  const pick = createVoicePick({
    engine,
    notice: (_reader, kind, label, reading) => notices.push(`${kind}:${label}${reading ? ` < ${reading}` : ''}`),
    error: (e) => {
      throw e;
    },
    newAbortController: () => new AbortController(),
  });
  session.bind({ voice: voiceOf(voices[0]), segments, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(manager.paused);
  pick.attach(reader);
  const playing = () => audio.started.map((s) => `${s.clip.name.split(':')[0]}@${Math.round(s.offset * 1000) / 1000}`);
  return { engine, clock, audio, fetch, session, manager, voices, reader, pick, notices, rebuilds, playing };
}

describe('voice pick', () => {
  it('prepares a picked voice while the old one reads on, and selects it for real only at the handoff', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('c');
    expect(t.manager.selectedVoiceID).toBe('a');
    expect(t.manager._persistCurrentVoice).not.toHaveBeenCalled();
    expect(t.pick.inspect(t.reader)?.pending).toBe('c');
    expect(t.pick.protectedVoices(t.reader)).toEqual(['a', 'c']);
    await t.clock.advance(200);
    expect(t.manager.selectedVoiceID).toBe('c');
    expect(t.manager._persistCurrentVoice).toHaveBeenCalledOnce();
    expect(t.rebuilds).toEqual(['c:carried-on']);
    expect(t.playing()).toEqual(['a@0', 'c@0.25']);
    expect(t.notices).toEqual(['preparing:C < A', 'selected:C']);
    expect(t.pick.protectedVoices(t.reader)).toEqual([]);
  });

  it.each(['locale', 'tier'])('leaves a %s pick to the manager: entry and language picks never reach the Handoff (issue #224)', async (kind) => {
    const t = setup();
    await t.clock.advance(10);
    if (kind === 'locale') t.manager.setLanguage('fr', { persist: true });
    else t.manager.selectTier('premium');
    expect(t.manager.selectedVoiceID).toBe(kind === 'locale' ? 'b' : 'c');
    expect(t.session.handoff).toBe(null);
    expect(t.pick.pendingVoice(t.reader)).toBe(null);
    expect(t.notices).toEqual([]);
  });

  it('calls a pending switch off when the voice reading is picked again, without restarting it', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('b');
    await t.clock.advance(50);
    t.manager.selectVoice('a');
    expect(t.notices).toEqual(['preparing:B < A', 'cancelled:B', 'selected:A']);
    expect(t.rebuilds).toEqual(['a:carried-on']);
    await t.clock.advance(300);
    expect(t.playing()).toEqual(['a@0']);
    expect(t.fetch.requests.filter((r) => r.voice === 'b')).toHaveLength(0);
  });

  it('calls a pending switch off on a speed change, before it runs', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('c');
    t.manager.setSpeed(1.5);
    // The Player showed C: it goes back to A, and says so (issue #225)
    expect(t.notices).toEqual(['preparing:C < A', 'called-off:C']);
    expect(t.pick.pendingVoice(t.reader)).toBe(null);
    expect(t.session.handoff).toBe(null);
    expect(t.manager.selectedVoiceID).toBe('a');
    // The switch's shadows went with it: the manager's own methods are back
    expect(t.manager.skipAhead.name).toBe('skipAhead');
    expect(t.manager.pause.name).toBe('pause');
  });

  describe('a skip or a jump while a switch is pending keeps it (issue #163)', () => {
    const SIX = [TEXT, 'Four five.', 'Six seven.', 'Eight nine.', 'Ten eleven.', 'Twelve thirteen.'];

    /** A reads "Four five."; C is picked, and its audio is still on its way. */
    async function pending(options: { paused?: boolean; texts?: string[] } = {}) {
      const t = setup({ texts: options.texts });
      await t.clock.advance(800);
      expect(t.session.position).toBe(1);
      if (options.paused) t.manager.pause();
      t.fetch.hold = true;
      t.manager.selectVoice('c');
      await t.clock.advance(300);
      expect(t.session.handoff?.pending).toBe(true);
      return t;
    }
    const asked = (t: ReturnType<typeof setup>, voice: string) => t.fetch.requests.filter((r) => r.voice === voice).length;

    it.each(['skipBack', 'jumpTo'] as const)('%s to a sentence the old voice has: the old voice reads it, and the new voice takes over within it', async (how) => {
      const t = await pending();
      const before = asked(t, 'a');
      if (how === 'skipBack') t.manager.skipBack('sentence');
      else t.manager.jumpTo(0);
      expect(t.manager.selectedVoiceID).toBe('a');
      expect(t.session.handoff?.pending).toBe(true);
      await t.clock.advance(how === 'skipBack' ? 600 : 0);
      expect(t.audio.current?.clip.name).toBe(`a:${TEXT}`);
      expect(t.audio.current?.offset).toBe(0);
      t.fetch.respond('Four five.');
      await t.clock.advance(25);
      t.fetch.respond(TEXT);
      await t.clock.advance(300);
      expect(t.manager.selectedVoiceID).toBe('c');
      expect(t.audio.started.at(-1)?.clip.name).toBe(`c:${TEXT}`);
      expect(t.pick.inspect(t.reader)?.last).toMatchObject({ kind: 'word', index: 0 });
      expect(t.notices).toEqual(['preparing:C < A', 'selected:C']);
      expect(asked(t, 'a')).toBe(before);
    });

    it.each(['skipAhead', 'jumpTo'] as const)('%s to a sentence the old voice lacks: the reading waits, and the new voice reads it from its start', async (how) => {
      const t = await pending({ texts: SIX });
      const before = asked(t, 'a');
      if (how === 'skipAhead') t.manager.skipAhead('sentence', true);
      else t.manager.jumpTo(5);
      await t.clock.advance(how === 'skipAhead' ? 600 : 0);
      expect(t.session.position).toBe(5);
      expect(t.audio.current).toBeUndefined();
      expect(t.manager.selectedVoiceID).toBe('a');
      expect(t.pick.inspect(t.reader)).toMatchObject({ stage: 'waiting', waitedAt: 5, oldRequests: 0 });
      t.fetch.respond('Four five.');
      await t.clock.advance(25);
      t.fetch.respond('Twelve thirteen.');
      await t.clock.advance(25);
      expect(t.manager.selectedVoiceID).toBe('c');
      expect(t.audio.current?.clip.name).toBe('c:Twelve thirteen.');
      expect(t.audio.current?.offset).toBe(0);
      expect(t.pick.inspect(t.reader)?.last).toMatchObject({ kind: 'sentence', index: 5 });
      expect(t.notices).toEqual(['preparing:C < A', 'selected:C']);
      expect(asked(t, 'a')).toBe(before);
    });

    it('while paused, a skip keeps the switch, and Play reads the sentence landed on in the new voice once its audio is in', async () => {
      const t = await pending({ paused: true });
      t.manager.skipBack('sentence');
      expect(t.manager.selectedVoiceID).toBe('a');
      await t.clock.advance(600);
      t.fetch.respond('Four five.');
      await t.clock.advance(25);
      t.fetch.respond(TEXT);
      await t.clock.advance(25);
      expect(t.notices).toEqual(['preparing:C < A', 'ready:C']);
      t.manager.play();
      await t.clock.advance(0);
      expect(t.audio.current?.clip.name).toBe(`c:${TEXT}`);
      expect(t.audio.current?.offset).toBe(0);
      expect(t.manager.selectedVoiceID).toBe('c');
      expect(t.notices).toEqual(['preparing:C < A', 'ready:C', 'selected:C']);
    });
  });

  it('plays the new voice from the paused word on Play', async () => {
    const t = setup();
    await t.clock.advance(100);
    t.manager.pause();
    t.manager.selectVoice('c');
    await t.clock.advance(150);
    expect(t.notices).toEqual(['preparing:C < A', 'ready:C']);
    t.manager.play();
    await t.clock.advance(0);
    expect(t.playing()).toEqual(['a@0', 'c@0.25']);
    expect(t.manager.selectedVoiceID).toBe('c');
  });

  it.each(['next', 'return', 'same Voice'])('distinguishes a prepared Skip landing from a word resume (%s, #483)', async action => {
    const t = setup();
    await t.clock.advance(100);
    t.manager.pause();
    if (action !== 'same Voice') t.manager.selectVoice('c');
    await t.clock.advance(200);
    t.manager.skipAhead('sentence');
    await t.clock.advance(100);
    if (action !== 'next') t.manager.skipBack('sentence');
    await t.clock.advance(700);
    expect(t.audio.current).toBeUndefined();
    expect(t.playing()).toEqual(['a@0']);
    const target = action === 'next' ? 'Four five.' : TEXT;
    const selected = action === 'same Voice' ? 'a' : 'c';
    t.manager.play();
    await t.clock.advance(1);
    expect(t.playing()).toEqual(['a@0', selected === 'a' ? 'a@0.1' : 'c@0']);
    expect(t.audio.current?.clip.name).toBe(selected + ':' + target);
    expect(t.fetch.of(selected).filter(text => text === target)).toHaveLength(1);
  });

  it('steps through the list from the pending target, and cancels on coming back to the voice reading', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.pick.step(t.reader, 1);
    expect(t.pick.inspect(t.reader)?.pending).toBe('b');
    t.pick.step(t.reader, 1);
    expect(t.pick.inspect(t.reader)?.pending).toBe('c');
    t.pick.step(t.reader, 1);
    expect(t.session.handoff).toBe(null);
    expect(t.notices.at(-1)).toBe('selected:A');
    expect(t.manager.selectedVoiceID).toBe('a');
  });

  it('keeps the current word on reselecting A but fetches the edit on a fresh visit (#479)', async () => {
    const t = setup();
    await t.clock.advance(100);
    t.manager.selectVoice('b');
    t.session.refreshText(new Set([0]), { pending: null, stage: 'none', prepared: [], last: null, wordDecision: null, audioReady: [] });
    t.manager.selectVoice('a');
    await t.clock.advance(180);
    expect(t.session.activeTimestampIndex).toBe(1);
    expect(t.playing()).toEqual(['a@0']);
    const answer = t.fetch.answer;
    t.fetch.answer = (seg, v) => seg.text === TEXT ? { audio: { name: 'a:revised', duration: 2 } } : answer(seg, v);
    t.manager.skipAhead('sentence');
    t.manager.skipBack('sentence');
    await t.clock.advance(601);
    expect(t.audio.current?.clip.name).toBe('a:revised');
    expect(t.fetch.of('a').filter(text => text === TEXT)).toHaveLength(2);
  });

  it('ignores voice shortcuts while the player is inactive', () => {
    const t = setup();
    t.manager.active = false;
    t.manager._applyVoice = vi.fn();
    t.pick.step(t.reader, 1);
    expect(t.notices).toEqual([]);
  });

  it('keeps a stranded selection paused and reports a failed rebuild', () => {
    const t = setup();
    t.session.end();
    t.manager._applyVoice = vi.fn();
    t.manager.selectVoice('b');
    expect(t.manager.paused).toBe(true);
    expect(t.notices).toEqual(['failed:B']);
    expect(t.pick.inspect(t.reader)?.recoveries).toBeUndefined();
  });

  it('does not commit a voice or use native playback when Engine attachment fails', () => {
    const t = setup();
    t.session.end();
    t.engine.session = () => null;
    t.engine.attach = vi.fn(() => false);
    t.manager.selectVoice('b');
    expect(t.engine.attach).toHaveBeenCalledWith(t.reader);
    expect(t.manager.selectedVoiceID).toBe('a');
    expect(t.manager.paused).toBe(true);
    expect(t.manager._persistCurrentVoice).not.toHaveBeenCalled();
    expect(t.notices).toEqual(['unavailable:B']);
  });

  it.each(['missing-target', 'missing-segments'])('does not recover with %s', kind => {
    const t = setup({ paused: true });
    t.session.end();
    if (kind === 'missing-segments') t.manager.segments = [];
    t.manager.selectVoice(kind === 'missing-target' ? 'absent' : 'b');
    expect(t.manager.selectedVoiceID).toBe('a');
    expect(t.manager._persistCurrentVoice).not.toHaveBeenCalled();
    expect(t.notices.at(-1)).toMatch(/^unavailable:/);
  });

  it('defers the memory’s own restore only inside a selection it is propagating', async () => {
    const t = setup();
    expect(t.pick.defer(t.reader, 'b', () => t.manager.selectVoice('b'))).toBe(false);
    await t.clock.advance(10);
    t.pick.detach(t.reader);
    const native = t.manager.selectVoice;
    let deferred = null as boolean | null;
    t.manager.selectVoice = function (this: any, id: string) {
      Reflect.apply(native, this, [id]);
      deferred = t.pick.defer(t.reader, 'c', () => {});
    };
    t.pick.attach(t.reader);
    t.pick.step(t.reader, 1);
    await t.clock.advance(200);
    expect(deferred).toBe(true);
  });

  it('detach calls the switch off and takes every shadow off the manager', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('c');
    t.pick.detach(t.reader);
    expect(t.session.handoff).toBe(null);
    // The manager's own methods are back: a shadow is an anonymous function
    for (const name of ['selectVoice', 'selectTier', 'setLanguage', 'pause', 'play', 'skipAhead', 'setSpeed', 'deactivate']) {
      expect(t.manager[name].name, name).toBe(name);
    }
  });
});

describe('the voice a pending switch is to, on the Player (issue #225)', () => {
  it('is the picked voice until the new voice takes over, then the manager’s', async () => {
    const t = setup();
    await t.clock.advance(10);
    expect(t.pick.pendingVoice(t.reader)).toBe(null);
    t.manager.selectVoice('c');
    expect(t.pick.pendingVoice(t.reader)).toBe('c');
    expect(t.manager.selectedVoiceID).toBe('a');
    await t.clock.advance(200);
    expect(t.manager.selectedVoiceID).toBe('c');
    expect(t.pick.pendingVoice(t.reader)).toBe(null);
  });

  it('a newer pick takes the place of the pending one without a called-off notice', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('b');
    t.manager.selectVoice('c');
    expect(t.pick.pendingVoice(t.reader)).toBe('c');
    expect(t.notices).toEqual(['preparing:B < A', 'cancelled:B', 'preparing:C < A']);
  });

  it('Stop calls the switch off with a notice', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('c');
    t.manager.deactivate();
    expect(t.pick.pendingVoice(t.reader)).toBe(null);
    expect(t.notices).toEqual(['preparing:C < A', 'called-off:C']);
  });

  it('a failed switch takes the picked voice away again', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.fetch.hold = true;
    t.manager.selectVoice('c');
    await t.clock.advance(130_000);
    expect(t.pick.pendingVoice(t.reader)).toBe(null);
    expect(t.notices.at(-1)).toBe('failed:C');
    expect(t.manager.selectedVoiceID).toBe('a');
  });

  it('a detach calls the switch off quietly', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('c');
    t.pick.detach(t.reader);
    expect(t.notices).toEqual(['preparing:C < A', 'cancelled:C']);
  });
});

describe('an entry or language pick picks no voice (issue #224)', () => {
  const asked = (t: ReturnType<typeof setup>, voice: string) => t.fetch.requests.filter((r) => r.voice === voice).length;

  it('pauses a reading, keeps the manager’s voice, memory and controller, and asks for nothing', async () => {
    const t = setup();
    await t.clock.advance(10);
    expect(t.pick.choose(t.reader, { tier: 'premium', locale: 'en-GB' })).toBe(true);
    expect(t.manager.paused).toBe(true);
    expect(t.session.paused).toBe(true);
    expect(t.manager.selectedVoiceID).toBe('a');
    expect(t.manager._selectedTier).toBe('local');
    expect(t.manager._persistCurrentVoice).not.toHaveBeenCalled();
    expect(t.rebuilds).toEqual([]);
    expect(t.pick.draft(t.reader)).toEqual({ tier: 'premium', locale: 'en-GB' });
    expect(t.pick.inspect(t.reader)?.draft).toEqual({ tier: 'premium', locale: 'en-GB' });
    expect(t.notices).toEqual(['paused:']);
    await t.clock.advance(300);
    expect(asked(t, 'e')).toBe(0);
  });

  it('calls a pending switch off without a called-off notice', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.manager.selectVoice('c');
    t.pick.choose(t.reader, { tier: 'local', locale: 'en-GB' });
    expect(t.session.handoff).toBe(null);
    expect(t.pick.pendingVoice(t.reader)).toBe(null);
    expect(t.notices).toEqual(['preparing:C < A', 'cancelled:C', 'paused:']);
    // The switch's own play and pause shadows went with it
    expect(t.manager.pause.name).toBe('pause');
  });

  it('while paused, says nothing and pauses nothing', async () => {
    const t = setup({ paused: true });
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-US' });
    expect(t.manager.paused).toBe(true);
    expect(t.notices).toEqual([]);
  });

  it('refuses Play, Retry and a jump with a notice, and lets a skip move the place, still paused', async () => {
    const t = setup();
    await t.clock.advance(10);
    const retry = t.manager.retry;
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-GB' });
    t.manager.play();
    expect(t.manager.paused).toBe(true);
    t.manager.retry();
    expect(retry).not.toHaveBeenCalled();
    t.manager.jumpTo(2);
    expect(t.session.position).toBe(0);
    expect(t.manager.paused).toBe(true);
    expect(t.notices).toEqual(['paused:', 'choose:', 'choose:', 'choose:']);
    expect(t.pick.needsVoice(t.reader)).toBe(true);
    t.manager.skipAhead('sentence');
    await t.clock.advance(600);
    expect(t.session.position).toBe(1);
    expect(t.manager.paused).toBe(true);
    expect(t.session.paused).toBe(true);
  });

  it('commits a voice of the draft as a fresh selection: nothing asked before Play, and Play reads the sentence from its start', async () => {
    const t = setup();
    await t.clock.advance(100);
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-GB' });
    t.manager.selectVoice('e');
    expect(t.pick.draft(t.reader)).toBe(null);
    expect(t.pick.needsVoice(t.reader)).toBe(false);
    expect(t.manager.selectedVoiceID).toBe('e');
    expect(t.manager._selectedTier).toBe('premium');
    expect(t.manager._lang).toBe('en');
    expect(t.manager._region).toBe('GB');
    expect(t.manager._persistCurrentVoice).toHaveBeenCalledOnce();
    expect(t.rebuilds).toEqual(['e:started']);
    expect(t.manager.paused).toBe(true);
    expect(t.session.handoff).toBe(null);
    expect(t.notices).toEqual(['paused:', 'selected:E']);
    // The draft's shadows are gone: the manager plays again
    expect(t.manager.play.name).toBe('play');
    await t.clock.advance(300);
    expect(asked(t, 'e')).toBe(0);
    t.manager.play();
    await t.clock.advance(0);
    expect(t.audio.current?.clip.name).toBe(`e:${TEXT}`);
    expect(t.audio.current?.offset).toBe(0);
  });

  it('refuses a voice outside the draft’s list', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-GB' });
    t.manager.selectVoice('d');
    expect(t.manager.selectedVoiceID).toBe('a');
    expect(t.pick.draft(t.reader)).toEqual({ tier: 'premium', locale: 'en-GB' });
    expect(t.notices.at(-1)).toBe('unavailable:');
  });

  it.each([[1, 'd'], [-1, 'g']] as const)('the voice key %i picks the %s end of the draft’s list, and the reading stays paused', async (direction, voice) => {
    const t = setup();
    await t.clock.advance(10);
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-US' });
    t.pick.step(t.reader, direction);
    expect(t.manager.selectedVoiceID).toBe(voice);
    expect(t.pick.draft(t.reader)).toBe(null);
    expect(t.manager.paused).toBe(true);
  });

  it('with no language chosen, a voice key only asks for a voice', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.pick.choose(t.reader, { tier: 'premium', locale: null });
    t.pick.step(t.reader, 1);
    expect(t.manager.selectedVoiceID).toBe('a');
    expect(t.pick.draft(t.reader)).toEqual({ tier: 'premium', locale: null });
    expect(t.notices.at(-1)).toBe('choose:');
  });

  it('a second pick replaces the draft', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.pick.choose(t.reader, { tier: 'premium', locale: null });
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-US' });
    expect(t.pick.draft(t.reader)).toEqual({ tier: 'premium', locale: 'en-US' });
    expect(t.notices).toEqual(['paused:']);
  });

  it('Stop drops the draft and every shadow it put on the manager', async () => {
    const t = setup();
    await t.clock.advance(10);
    const names = ['play', 'retry', 'jumpTo', 'repositionTo'];
    const before = names.map((name) => t.manager[name]);
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-GB' });
    expect(names.map((name) => t.manager[name] === before[names.indexOf(name)])).toEqual(names.map(() => false));
    t.manager.deactivate();
    expect(t.manager.active).toBe(false);
    expect(t.pick.draft(t.reader)).toBe(null);
    expect(names.map((name) => t.manager[name])).toEqual(before);
  });

  it('a draft whose entry has left the voice list is dropped', async () => {
    const t = setup();
    await t.clock.advance(10);
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-GB' });
    t.manager.allVoices = t.voices;
    expect(t.pick.draft(t.reader)).toBe(null);
    expect(t.manager.play.name).toBe('play');
  });

  it('an idle manager takes the voice through its own pick', () => {
    const t = setup();
    t.manager.active = false;
    t.pick.choose(t.reader, { tier: 'premium', locale: 'en-GB' });
    expect(t.notices).toEqual([]);
    t.manager.selectVoice('e');
    expect(t.manager.selectedVoiceID).toBe('e');
    expect(t.manager._selectedTier).toBe('premium');
    expect(t.manager._persistCurrentVoice).toHaveBeenCalledOnce();
    expect(t.pick.draft(t.reader)).toBe(null);
  });
});
