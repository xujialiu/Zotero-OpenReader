import { describe, expect, it, vi } from 'vitest';
import { createReadAloudMemorySync } from '../../../src/read-aloud/memory-sync';
import { createDocumentVoices, writeDefaultVoice, readDefaultVoice } from '../../../src/core/document-voices';
import type { PrefsBackend } from '../../../src/core/settings';
import { createVoicePick } from '../../../src/read-aloud/engine/voice-pick';
import { createFollowIntents } from '../../../src/read-aloud/follow-intent';
import { createFollowProgress } from '../../../src/read-aloud/follow-progress';
import { createEngine } from '../../../src/read-aloud/engine';
import { createPlayerController } from '../../../src/read-aloud/player-controller';
import { createPositionSync } from '../../../src/read-aloud/position-sync';
import { VirtualClock } from '../../core/engine/harness';
import { fakeAudio, FakeAudioContext, loadZoteroReadAloud, NativeController, readerWindow, voicesResponse } from './zotero';

const ALLOY = 'compatible::alloy';
const NOVA = 'compatible::nova';
const TEXTS = ['One two three.', 'Four five.', 'Six seven eight.', 'Nine ten.'];
const WORDS = [
  { start: 0, end: 0.2, charStart: 0, charEnd: 3 },
  { start: 0.25, end: 0.45, charStart: 4, charEnd: 7 },
  { start: 0.5, end: 0.7, charStart: 8, charEnd: 13 },
];

/**
 * One reader tab with Zotero 10.0.7's own manager, the Engine attached the
 * way the plugin attaches it, and a source answering every segment with
 * 0.05 s of audio per character.
 */
async function setup(options: {
  attachFirst?: boolean;
  beforeSkip?: (reader: unknown) => void;
  followSkip?: (reader: unknown) => void;
  published?: (segment: any) => void;
  voices?: Record<string, unknown[]>;
  fail?: (text: string) => string | null;
  credits?: { standard: number | null; premium: number | null };
  refused?: (reader: unknown, refusal: unknown) => void;
  texts?: string[];
  prefetch?: { sentences: number; requests: number };
  pdfPage?(pageNumber: number): Promise<{ getAnnotations(): Promise<unknown[]> }>;
  isDead?: (value: unknown) => boolean;
} = {}) {
  const clock = new VirtualClock();
  FakeAudioContext.made = [];
  const window = readerWindow(clock);
  const { ReadAloudManager } = loadZoteroReadAloud();
  const remote = {
    getVoices: async () => ({
      voices: options.voices ?? voicesResponse([ALLOY, NOVA]),
      standardCreditsRemaining: options.credits?.standard ?? 3,
      premiumCreditsRemaining: options.credits?.premium ?? 4,
    }),
    getAudio: vi.fn(),
    getCreditsRemaining: vi.fn(async () => ({ standardCreditsRemaining: 5, premiumCreditsRemaining: 7 })),
    resetCredits: vi.fn(async () => ({ standardCreditsRemaining: 9, premiumCreditsRemaining: null })),
  };
  let requested = 0;
  const manager = new ReadAloudManager({
    remoteInterface: remote,
    onStateChange: () => options.published?.(manager.activeSegment),
    onRequestSegments: () => requested++,
    onComputeRepositionIndex: (position: number) => position,
    onSetVoice: vi.fn(),
  });
  const reader = { _internalReader: { _readAloudManager: manager, _syncPersistedVoicesToManager() {} }, _iframeWindow: window };
  const source = {
    getAudio: vi.fn(async (segment: { text: string }, voice: { id: string }, _options?: { signal?: AbortSignal; held?: boolean }) => {
      // A lookup of audio the interface holds: none here, and no provider asked (issue #163)
      if (_options?.held) return { audio: null, error: 'not-held' };
      const error = options.fail?.(segment.text);
      if (error) return { audio: null, error };
      return { audio: fakeAudio(segment.text.length * 0.05), timestamps: segment.text === TEXTS[0] ? WORDS : undefined, voice: voice.id };
    }),
  };
  const notices: string[] = [];
  const errors: unknown[] = [];
  let volume = 100;
  const engine = createEngine({
    exportFunction: (fn) => fn,
    waiveXrays: (value) => value,
    isDead: options.isDead ?? (() => false),
    cloneInto: (value) => value,
    toLocal: (value) => new Float32Array(value),
    audioSource: () => source,
    isPluginVoice: (id) => id.includes('::'),
    pauses: () => ({ sentence: { enabled: true, ms: 0 }, paragraph: { enabled: true, ms: 200 } }),
    volume: () => volume,
    notice: (_reader, kind) => notices.push(kind),
    refused: options.refused,
    beforeSkip: options.beforeSkip,
    followSkip: options.followSkip,
    pdfChoices: () => ({ markers: true, notes: false }),
    ...(options.prefetch ? { prefetch: () => options.prefetch! } : {}),
    error: (e) => errors.push(e),
    clock,
  });
  const segments = (options.texts ?? TEXTS).map((text, i) => ({ text, anchor: i === 0 ? 'paragraphStart' : null }));
  if (options.pdfPage) {
    segments.forEach((s, pageIndex) => Object.assign(s, { sourcePosition: { pageIndex, rects: [[10, 0, 30, 8]] } }));
    const pdfDocument = { numPages: segments.length, getMetadata: async () => ({ hasStructTree: false }), getPage: options.pdfPage };
    Object.assign(reader._internalReader, {
      _type: 'pdf', _readAloudSegments: { segments }, _sdt: { mapper: {}, structure: { content: [] } },
      _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument } } },
    });
  }
  if (options.attachFirst) engine.attach(reader);
  await manager.loadVoices(true);
  manager.setLanguage('en');
  return {
    clock,
    window,
    manager,
    reader,
    remote,
    source,
    engine,
    segments,
    notices,
    errors,
    requested: () => requested,
    setVolume: (level: number) => (volume = level),
    /** Open the player as Zotero does: activate, then the segments the view computed. */
    open(index = 0, forwardStopIndex: number | null = null) {
      manager.activate();
      manager.setSegments(segments, index, forwardStopIndex);
    },
    context: () => FakeAudioContext.made.at(-1)!,
    sources: () => FakeAudioContext.made.flatMap((c) => c.sources),
  };
}

describe('the Engine behind Zotero 10.0.7’s manager', () => {
  it.each([
    { paused: true, sameVoice: false, detach: false },
    { paused: false, sameVoice: false, detach: false },
    { paused: false, sameVoice: true, detach: false },
    { paused: true, sameVoice: false, detach: true },
  ])('recovers a stranded player without reading until Play (#149): %j', async ({ paused, sameVoice, detach }) => {
    const t = await setup({ attachFirst: true });
    t.open(2);
    await t.clock.advance(20);
    if (paused) t.manager.pause();
    t.manager._destroyController();
    await Promise.resolve();
    expect(t.engine.session(t.reader)?.ended).toBe(true);
    if (detach) t.engine.detach(t.reader);
    if (!sameVoice) {
      t.manager._voiceID = null;
      t.manager._voice = null;
    }
    const target = sameVoice ? ALLOY : NOVA;
    const pickNotices: string[] = [];
    const pick = createVoicePick({
      engine: t.engine,
      notice: (_reader, kind) => pickNotices.push(kind),
      error: e => t.errors.push(e),
    });
    const values = new Map<string, unknown>();
    const prefs: PrefsBackend = { get: key => values.get(key), set: (key, value) => { values.set(key, value); } };
    writeDefaultVoice(prefs, { id: ALLOY, lang: 'en' });
    const documents = createDocumentVoices(prefs);
    documents.open('user/OTHERDOC');
    const other = documents.get('user/OTHERDOC');
    const memory = createReadAloudMemorySync({
      prefs, documentKey: () => 'user/THISBOOK',
      sameVoice: () => false, globalSpeed: () => false,
      registerObserver: () => null, unregisterObserver: () => {},
      readers: () => [t.reader], isVoicePreview: reader => pick.isPreviewing(reader),
      error: e => t.errors.push(e),
    });
    memory.attach(t.reader);
    pick.attach(t.reader);
    pickNotices.length = 0;
    t.source.getAudio.mockClear();
    t.manager.selectVoice(target);
    expect(t.manager.selectedVoiceID).toBe(target);
    expect(t.manager.paused).toBe(true);
    expect(t.engine.owns(t.manager._controller)).toBe(true);
    expect(t.engine.session(t.reader)?.ended).toBe(false);
    expect(t.engine.session(t.reader)?.position).toBe(2);
    expect(t.manager.activeSegment).toBe(t.segments[2]);
    await t.clock.advance(100);
    expect(t.source.getAudio).not.toHaveBeenCalled();
    expect(pickNotices).toEqual(['selected']);
    expect(pick.inspect(t.reader)?.recoveries).toBe(1);
    expect(documents.get('user/THISBOOK')).toMatchObject({ voice: { id: target, lang: 'en' }, manual: true });
    expect(documents.get('user/OTHERDOC')).toEqual(other);
    expect(readDefaultVoice(prefs)).toEqual({ id: ALLOY, lang: 'en' });
    t.manager.play();
    await t.clock.advance(0);
    expect(t.source.getAudio).toHaveBeenCalledWith(t.segments[2], expect.objectContaining({ id: target }), expect.objectContaining({ onRequest: expect.any(Function) }));
    expect(t.errors).toEqual([]);
    pick.dispose();
    memory.dispose();
    t.engine.dispose();
  });

  it('removes a native fallback if recovery cannot rebuild on the Engine (#149)', async () => {
    const t = await setup({ attachFirst: true });
    t.open(2);
    t.manager.pause();
    t.manager._destroyController();
    await Promise.resolve();
    const target = t.manager.allVoices.find((voice: any) => voice.id === NOVA);
    const fallback = new NativeController(target);
    target.getController = () => fallback;
    const notices: string[] = [];
    const pick = createVoicePick({ engine: t.engine, notice: (_r, kind) => notices.push(kind), error: e => t.errors.push(e) });
    pick.attach(t.reader);
    t.manager.selectVoice(NOVA);
    expect(notices.at(-1)).toBe('failed');
    expect(t.manager.paused).toBe(true);
    expect(t.manager._controller).toBe(null);
    expect(fallback.destroyed).toBe(true);
    pick.dispose();
    t.engine.dispose();
  });

  it('answers the first controller of a tab even when attached before the voice list landed', async () => {
    const t = await setup({ attachFirst: true });
    t.open(0);
    expect(t.engine.owns(t.manager._controller)).toBe(true);
    expect(t.engine.inspect(t.reader).hooks).toEqual({ getController: true, activeTimestamp: true, setSegments: true, repositionTo: true });
    await t.clock.advance(0);
    expect(t.source.getAudio).toHaveBeenCalledWith(t.segments[0], expect.objectContaining({ id: ALLOY }), expect.objectContaining({ onRequest: expect.any(Function) }));
    expect(t.manager.activeSegment).toBe(t.segments[0]);
    expect(t.sources()).toHaveLength(1);
    expect(t.errors).toEqual([]);
  });

  it('feeds the manager’s word highlight past its instanceof test', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(300);
    expect(t.manager._activeTimestampIndex).toBe(1);
    expect(t.manager.activeTimestamp).toEqual(WORDS[1]);
    // Read Aloud's own controller still goes through Zotero's getter
    t.manager._controller = new NativeController(null);
    expect(t.manager.activeTimestamp).toBe(null);
  });

  it.each(['moving', 'stalled'])('handles a device switch with a %s clock without querying the device delay (#691)', async clock => {
    const t = await setup({ attachFirst: true });
    // A native getter blocked the entire app. Record every access instead of blocking the runner.
    const query = vi.fn(() => 0);
    t.window.AudioContext = class extends FakeAudioContext {
      constructor() {
        super();
        Object.defineProperty(this, 'outputLatency', { get: query });
      }
      getOutputTimestamp = query;
    };
    t.open();
    await t.clock.advance(200);
    const stalled = clock === 'stalled';
    if (stalled) Object.defineProperty(t.context(), 'currentTime', { value: t.context().currentTime });
    t.window.navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    await t.clock.advance(51); // The next word is due before the 400 ms recovery check.
    expect(t.manager.activeTimestamp).toEqual(WORDS[stalled ? 0 : 1]);
    expect(t.engine.inspect(t.reader).audio?.latency).toBe(0);
    await t.clock.advance(450 + (stalled ? 400 : 0));
    expect(t.manager.activeSegment).toBe(t.segments[1]);
    expect(FakeAudioContext.made).toHaveLength(stalled ? 2 : 1);
    if (stalled) expect(t.context().sources[0].offset).toBeCloseTo(0.2);
    t.manager.pause();
    t.window.navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    t.manager.play();
    await t.clock.advance(410);
    expect(t.manager.paused).toBe(false);
    t.manager.deactivate();
    await t.clock.advance(0);
    expect(t.context().state).toBe('closed');
    expect(t.errors).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('keeps the manager’s state in step: buffering, the active segment, the end of the document', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.manager.activate();
    t.manager.setSegments(t.segments, 3, null);
    expect(t.manager.buffering).toBe(true);
    await t.clock.advance(0);
    expect(t.manager.buffering).toBe(false);
    expect(t.manager.activeSegment).toBe(t.segments[3]);
    await t.clock.advance(501);
    expect(t.manager.paused).toBe(true);
    expect(t.manager.activeSegment).toBe(null);
  });

  it('carries on through a voice list that lands mid-sentence: no restart, the word restated (#75)', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(300);
    const controller = t.manager._controller;
    await t.manager.loadVoices(true);
    expect(t.manager._controller).not.toBe(controller);
    expect(t.engine.owns(t.manager._controller)).toBe(true);
    // The rebuild dropped the manager's word; the Engine restated it a microtask later
    expect(t.manager._activeTimestampIndex).toBe(1);
    expect(t.manager.activeTimestamp).toEqual(WORDS[1]);
    expect(t.sources()).toHaveLength(1);
    expect(t.engine.inspect(t.reader).stats).toMatchObject({ controllers: 2, carriedOn: 1, started: 1 });
  });

  it('starts where told on a jump, and afresh on another voice', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(300);
    t.manager.repositionTo(2);
    await t.clock.advance(0);
    expect(t.manager.activeSegment).toBe(t.segments[2]);
    expect(t.sources().at(-1)!.offset).toBe(0);
    t.manager.selectVoice(NOVA);
    await t.clock.advance(0);
    expect(t.source.getAudio.mock.calls.at(-1)![1]).toMatchObject({ id: NOVA });
    expect(t.engine.inspect(t.reader).stats).toMatchObject({ started: 3, carriedOn: 0 });
  });

  it('keeps a pending switch across a jump: the old voice reads what it has there and asks for nothing new (#163)', async () => {
    const t = await setup({ attachFirst: true });
    const notices: string[] = [];
    const pick = createVoicePick({ engine: t.engine, notice: (_r, kind) => notices.push(kind), error: (e) => t.errors.push(e), newAbortController: () => new AbortController() });
    pick.attach(t.reader);
    const answer = t.source.getAudio.getMockImplementation()!;
    const held: (() => void)[] = [];
    t.source.getAudio.mockImplementation((segment, voice, options) =>
      voice.id === NOVA && !options?.held ? new Promise((resolve) => held.push(() => resolve(answer(segment, voice, options)))) : answer(segment, voice, options),
    );
    t.open(0);
    await t.clock.advance(10);
    const asked = () => t.source.getAudio.mock.calls.filter(([, voice, options]) => voice.id === ALLOY && !options?.held).length;
    // The first sentence and its read-ahead of three: the whole document
    expect(asked()).toBe(4);
    t.manager.selectVoice(NOVA);
    await t.clock.advance(200);
    expect(pick.inspect(t.reader)?.pending).toBe(NOVA);
    t.manager.repositionTo(2);
    await t.clock.advance(0);
    const session = t.engine.session(t.reader)!;
    expect(session.handoff?.pending).toBe(true);
    expect(t.manager.selectedVoiceID).toBe(ALLOY);
    expect(t.manager.activeSegment).toBe(t.segments[2]);
    expect(t.engine.inspect(t.reader).stats).toMatchObject({ started: 2, carriedOn: 0 });
    expect(asked()).toBe(4);
    expect(notices).toEqual(['preparing']);
    pick.dispose();
    t.engine.dispose();
  });

  it('keeps a pending switch across Zotero’s restart from a selection: clearSegments, then the same sentences rebuilt (#163)', async () => {
    const t = await setup({ attachFirst: true });
    const notices: string[] = [];
    const pick = createVoicePick({ engine: t.engine, notice: (_r, kind) => notices.push(kind), error: (e) => t.errors.push(e), newAbortController: () => new AbortController() });
    pick.attach(t.reader);
    const answer = t.source.getAudio.getMockImplementation()!;
    t.source.getAudio.mockImplementation((segment, voice, options) =>
      voice.id === NOVA && !options?.held ? new Promise(() => {}) : answer(segment, voice, options),
    );
    t.open(0);
    await t.clock.advance(10);
    const asked = () => t.source.getAudio.mock.calls.filter(([, voice, options]) => voice.id === ALLOY && !options?.held).length;
    expect(asked()).toBe(4);
    t.manager.pause();
    t.manager.selectVoice(NOVA);
    await t.clock.advance(200);
    expect(pick.inspect(t.reader)?.pending).toBe(NOVA);
    const handoff = t.engine.session(t.reader)!.handoff;
    const stats = { ...t.engine.inspect(t.reader).stats! };
    // Play with a selection target: Zotero clears the segments and rebuilds them from the selection (reader.js 83880-83885, 84048-84073)
    t.manager.play();
    t.manager.clearSegments();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.engine.session(t.reader)!.ended).toBe(true);
    const rebuilt = TEXTS.map((text, i) => ({ text, anchor: i === 0 ? 'paragraphStart' : null }));
    t.manager.setSegments(rebuilt, 2, null);
    await t.clock.advance(0);
    const session = t.engine.session(t.reader)!;
    expect(session.handoff).toBe(handoff);
    expect(session.handoff?.pending).toBe(true);
    expect(notices).toEqual(['preparing']);
    expect(t.manager.selectedVoiceID).toBe(ALLOY);
    expect(t.manager.activeSegment).toBe(rebuilt[2]);
    expect(session.isPlaying).toBe(true);
    expect(t.engine.inspect(t.reader).stats).toMatchObject({ started: stats.started + 1, ended: stats.ended + 1, fallbacks: 0 });
    expect(asked()).toBe(4);
    expect(t.errors).toEqual([]);
    pick.dispose();
    t.engine.dispose();
  });

  it('looks up no held audio for a pick while reading, and moves a disposed tab\'s volume (#163)', async () => {
    const t = await setup({ attachFirst: true });
    t.open(0);
    await t.clock.advance(10);
    t.manager.selectVoice(NOVA);
    await t.clock.advance(0);
    expect(t.engine.inspect(t.reader).session?.store).toMatchObject({ lookups: 0 });
    t.engine.dispose();
  });

  it('ends the session when the manager destroys its controller for good, and closes the tab’s output', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(100);
    t.manager.deactivate();
    await t.clock.advance(0);
    expect(t.engine.session(t.reader)?.ended).toBe(true);
    expect(t.context().state).toBe('closed');
    expect(t.sources()[0].stoppedAt).not.toBe(null);
    expect(t.engine.inspect(t.reader).stats?.ended).toBe(1);
  });

  it('pauses, resumes and changes speed through the manager', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(200);
    t.manager.pause();
    expect(t.sources()[0].stoppedAt).not.toBe(null);
    t.manager.play();
    await t.clock.advance(0);
    expect(t.sources().at(-1)!.offset).toBeCloseTo(0.2, 9);
    t.manager.setSpeed(2);
    const last = t.sources().at(-1)!;
    expect(last.buffer.length).toBe(Math.round(t.sources()[0].buffer.length / 2));
  });

  it('halts on a failed speed change and retries the interrupted sentence from decoded audio (#677)', async () => {
    const t = await setup({ attachFirst: true, texts: ['First.', TEXTS[0]] });
    const player = createPlayerController({
      prefs: { get() {}, set() {} }, labels: () => ({}), clone: (_, value) => value, message: key => key,
      start() {}, close() {}, togglePaused() {}, rememberSpeed() {}, follow() {}, navigate() {},
      followMode: () => 'M', manual() {}, anyReading: () => t.manager.active,
    });
    t.open();
    await t.clock.advance(400);
    expect(t.manager.activeSegment).toBe(t.segments[1]);
    const failure = new RangeError('Unable to allocate AudioBuffer');
    vi.spyOn(t.context(), 'createBuffer').mockImplementationOnce(() => { throw failure; });
    await player.command(t.reader, 'speed', 1.5);
    expect(t.sources()[1].stoppedAt).toBeCloseTo(0.4);
    await t.clock.advance(5000);
    expect(player.snapshot(t.reader)).toMatchObject({ playing: false, error: 'ztts-player-playback-error', retry: 'playback' });
    expect(t.manager.paused).toBe(true);
    expect(t.manager.error).toBe('unknown');
    expect(t.manager.activeSegment).toBe(t.segments[1]);
    expect(t.engine.session(t.reader)).toMatchObject({ waitsForPlay: true, isPlaying: false });
    expect(t.errors).toEqual([failure]);
    expect(t.notices).toEqual(['failed']);
    expect(t.sources().map(source => source.ended)).toEqual([true, true]);

    await player.command(t.reader, 'retry', 'playback');
    await t.clock.advance(100);
    expect(player.snapshot(t.reader)).toMatchObject({ playing: true, error: null, speed: 1.5 });
    expect(t.manager.activeSegment).toBe(t.segments[1]);
    expect(t.notices).toEqual(['failed', 'idle']);
    expect(t.sources()).toHaveLength(3);
    expect(t.sources()[2].buffer.length).toBe(Math.round(t.sources()[1].buffer.length / 1.5));
    expect(t.sources()[2].offset).toBe(0);
    await player.command(t.reader, 'speed', 2);
    expect(t.sources()[2].stoppedAt).toBe(t.sources()[3].at);
    expect(t.sources()[3].offset).toBeCloseTo(0.075);
    await t.clock.advance(1000);
    expect(t.engine.session(t.reader)?.completed).toBe(true);
    expect(t.source.getAudio).toHaveBeenCalledTimes(2);
    expect(t.sources().map(source => source.ended)).toEqual([true, true, true, true]);
    expect(t.clock.pending).toBe(0);
    t.engine.dispose();
    await t.clock.advance(0);
    expect(t.context().state).toBe('closed');
    expect(t.clock.pending).toBe(0);
  });

  it('resumes a paused reading through Zotero 10.0.7’s Play, which asks the controller to clear failures first (issue #238)', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(200);
    t.manager.pause();
    expect(() => t.manager.play()).not.toThrow();
    await t.clock.advance(0);
    expect(t.manager.paused).toBe(false);
    expect(t.engine.session(t.reader)?.paused).toBe(false);
    expect(t.sources()).toHaveLength(2);
    expect(t.sources()[1].offset).toBeCloseTo(0.2, 9);
  });

  it('asks again for a failed segment on Play, as Zotero 10.0.7’s manager expects (issue #238)', async () => {
    let fail = true;
    const t = await setup({ fail: () => (fail ? 'network' : null) });
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(0);
    expect(t.manager.error).toBe('network');
    expect(t.manager.paused).toBe(true);
    fail = false;
    t.manager.play();
    expect(t.manager.error).toBe(null);
    await t.clock.advance(0);
    expect(t.sources()).toHaveLength(1);
    expect(t.manager.paused).toBe(false);
  });

  it('reports a failed segment to the manager, and Retry asks again', async () => {
    let fail = true;
    const t = await setup({ fail: () => (fail ? 'network' : null) });
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(0);
    expect(t.manager.error).toBe('network');
    expect(t.manager.paused).toBe(true);
    fail = false;
    t.manager.retry();
    expect(t.manager.error).toBe(null);
    await t.clock.advance(0);
    expect(t.sources()).toHaveLength(1);
  });

  it('asks Zotero for credits for a Zotero voice only, as Read Aloud’s controller does', async () => {
    const t = await setup({ voices: { ...voicesResponse([ALLOY]), ...voicesResponse(['zotero-standard-1'], 'standard') } });
    t.engine.attach(t.reader);
    t.open(0);
    await t.manager.refreshCreditsRemaining();
    expect(t.remote.getCreditsRemaining).not.toHaveBeenCalled();
    t.manager.selectTier('standard');
    expect(t.manager.selectedVoiceID).toBe('zotero-standard-1');
    await t.manager.refreshCreditsRemaining();
    expect(t.remote.getCreditsRemaining).toHaveBeenCalledOnce();
    expect(t.manager._controller.voice.provider.standardCreditsRemaining).toBe(5);
    expect(t.manager.hasStandardMinutesRemaining).toBe(true);
    await t.manager.resetCredits();
    expect(t.manager._controller.voice.provider.standardCreditsRemaining).toBe(9);
    expect(t.manager._controller.voice.provider.premiumCreditsRemaining).toBe(7);
  });

  it.each(['destroy', 'retire', 'rebind', 'reset'])('ignores Credits after %s (#525)', async mode => {
    const t = await setup({ attachFirst: true, voices: voicesResponse(['premium'], 'premium') });
    t.manager.selectTier('premium');
    t.open();
    t.manager.pause();
    const old = t.manager._controller;
    const provider = old.voice.provider;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    t.remote.getCreditsRemaining.mockImplementationOnce(async () => {
      await held;
      return { standardCreditsRemaining: 0, premiumCreditsRemaining: mode === 'destroy' ? 0 : 2 };
    });
    t.remote.resetCredits.mockImplementationOnce(async () => {
      await held;
      return { standardCreditsRemaining: 7, premiumCreditsRemaining: null };
    });
    const pending = mode === 'reset' ? t.manager.resetCredits() : t.manager.refreshCreditsRemaining();
    if (mode === 'retire') t.engine.dispose();
    else if (mode === 'rebind') provider.remote = { ...t.remote };
    else {
      t.manager.setSegments(t.segments, 1, null);
      expect(t.manager._controller).not.toBe(old);
      expect(t.manager._controller.voice.provider).toBe(provider);
    }
    release();
    await pending;
    expect(provider).toMatchObject({ standardCreditsRemaining: 3, premiumCreditsRemaining: 4 });
    t.manager.deactivate();
    t.engine.dispose();
  });

  it('moves the volume of an open chain', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.setVolume(40);
    t.open(0);
    await t.clock.advance(0);
    expect(t.engine.inspect(t.reader).audio?.gain).toBe(0.4);
    t.engine.setVolume(70);
    expect(t.engine.inspect(t.reader).audio?.gain).toBe(0.7);
  });

  it('asks no provider for a tab whose window is gone, however much the prefetch has left (issues #116, #166)', async () => {
    const texts = Array.from({ length: 12 }, (_, i) => `Sentence number ${i}.`);
    let windowGone = false;
    const t = await setup({ texts, prefetch: { sentences: 10, requests: 1 }, isDead: (value) => windowGone && value === t.window });
    t.engine.attach(t.reader);
    const answer = t.source.getAudio.getMockImplementation()!;
    const held: (() => void)[] = [];
    t.source.getAudio.mockImplementation((segment, voice, options) =>
      segment.text === texts[0] ? answer(segment, voice, options) : new Promise((resolve) => held.push(() => resolve(answer(segment, voice, options)))),
    );
    t.open(0);
    await t.clock.advance(10);
    const asked = () => t.source.getAudio.mock.calls.filter(([, , options]) => !options?.held).length;
    expect(asked()).toBe(2);
    // The window goes without Zotero's close (a script's window.close(), issue #143): the session is not ended
    windowGone = true;
    held.shift()!();
    await t.clock.advance(10);
    expect(asked()).toBe(2);
  });

  it('prefetches by the pane\'s numbers, a Zotero voice as much as the plugin\'s (issue #166)', async () => {
    const texts = Array.from({ length: 12 }, (_, i) => `Sentence number ${i}.`);
    const voices = { ...voicesResponse([ALLOY]), ...voicesResponse(['zotero-standard-1'], 'standard') };
    const asked = (t: Awaited<ReturnType<typeof setup>>, id: string) =>
      t.source.getAudio.mock.calls.filter(([, voice, options]) => voice.id === id && !options?.held).map(([segment]) => segment.text);
    const t = await setup({ voices, texts, prefetch: { sentences: 6, requests: 3 } });
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(10);
    expect(asked(t, ALLOY)).toEqual(texts.slice(0, 7));
    expect(t.engine.inspect(t.reader).session).toMatchObject({ prefetch: { from: 1, sentences: 6, requests: 3 }, store: { signal: false } });
    t.manager.selectTier('standard');
    await t.clock.advance(10);
    expect(t.manager.selectedVoiceID).toBe('zotero-standard-1');
    expect(asked(t, 'zotero-standard-1')).toHaveLength(7);
    // Without the pane's numbers, Read Aloud's own three
    const plain = await setup({ voices, texts });
    plain.engine.attach(plain.reader);
    plain.open(0);
    await plain.clock.advance(10);
    expect(asked(plain, ALLOY)).toEqual(texts.slice(0, 4));
  });
});

describe('a voice switch while reading, through Zotero 10.0.7’s manager (issue #226)', () => {
  /** Ten sentences of 59 characters: 2.95 s each in the old voice, 3.54 s in the new. */
  const texts = Array.from({ length: 10 }, (_, i) => `Sentence ${i} has words that go on for a while xxxxxxxxxx end.`);
  const wordsOf = (text: string, slow: number) => {
    const out: { start: number; end: number; charStart: number; charEnd: number }[] = [];
    let at = 0;
    for (const m of text.matchAll(/\S+/g)) {
      const duration = m[0].length * 0.05 * slow;
      out.push({ start: at, end: at + duration, charStart: m.index!, charEnd: m.index! + m[0].length });
      at += duration + 0.05 * slow;
    }
    return out;
  };

  /** Read, pick the new voice at `pickAt`, read to the end: the playback notices shown after the new voice was heard. */
  async function switchWhileReading(options: { oldMs: number; newMs: number; timed: boolean; pickAt: number }) {
    const t = await setup({ texts, prefetch: { sentences: 5, requests: 2 } });
    t.source.getAudio.mockImplementation(async (segment: { text: string }, voice: { id: string }, o?: { held?: boolean }) => {
      if (o?.held) return { audio: null, error: 'not-held' };
      await new Promise<void>((resolve) => t.clock.setTimeout(resolve, voice.id === NOVA ? options.newMs : options.oldMs));
      const slow = voice.id === NOVA ? 1.2 : 1;
      return { audio: fakeAudio(segment.text.length * 0.05 * slow), timestamps: options.timed ? wordsOf(segment.text, slow) : undefined, voice: voice.id };
    });
    let heard: number | null = null;
    const pick = createVoicePick({
      engine: t.engine,
      notice: (_r, kind) => {
        if (kind === 'selected') heard = t.notices.length;
      },
      error: (e) => t.errors.push(e),
      newAbortController: () => new AbortController(),
    });
    t.engine.attach(t.reader);
    pick.attach(t.reader);
    t.open(0);
    await t.clock.advance(options.pickAt);
    t.manager.selectVoice(NOVA);
    await t.clock.advance(60_000);
    expect(heard).not.toBeNull();
    expect(t.engine.session(t.reader)?.voice?.id).toBe(NOVA);
    expect(t.errors).toEqual([]);
    const after = t.notices.slice(heard!);
    pick.dispose();
    t.engine.dispose();
    return after;
  }

  it('the sentence after a cut at a word does not wait for the new voice', async () => {
    // The new voice's audio for the sentence being read arrives 0.5 s before its end
    expect(await switchWhileReading({ oldMs: 1500, newMs: 1500, timed: true, pickAt: 5000 })).not.toContain('preparing');
  });

  it('the old voice\'s requests still on their way do not hold the new voice\'s prefetch back', async () => {
    expect(await switchWhileReading({ oldMs: 6000, newMs: 800, timed: false, pickAt: 12_000 })).not.toContain('preparing');
  });
});

describe('the Engine across a plugin update', () => {
  it.each([true, false])('recovers an older build with no controller, segments delivered: %s (#519)', async delivered => {
    const t = await setup();
    t.manager.activate();
    if (delivered) {
      t.manager.setSegments(t.segments, 2, null);
      t.manager._destroyController();
    }
    t.engine.attach(t.reader);
    if (!delivered) t.manager.setSegments(t.segments, 2, null);
    await t.clock.advance(0);
    expect(t.manager.paused).toBe(true);
    expect(t.source.getAudio).not.toHaveBeenCalled();
    expect(t.engine.owns(t.manager._controller)).toBe(true);
    t.manager.play();
    await t.clock.advance(0);
    expect(t.manager.activeSegment).toBe(t.segments[2]);
    t.manager.deactivate();
    t.engine.dispose();
  });

  it('takes over a reading Read Aloud’s own controller holds: paused at its segment, Play carries on there', async () => {
    const t = await setup();
    t.open(0);
    expect(t.manager._controller).toBeInstanceOf(NativeController);
    t.manager._activeSegment = t.segments[1];
    t.engine.attach(t.reader);
    expect(t.engine.owns(t.manager._controller)).toBe(true);
    expect(t.manager.paused).toBe(true);
    expect(t.engine.session(t.reader)?.position).toBe(1);
    expect(t.engine.inspect(t.reader).stats?.adopted).toBe(1);
    t.manager.play();
    await t.clock.advance(0);
    expect(t.manager.activeSegment).toBe(t.segments[1]);
    expect(t.sources()).toHaveLength(1);
  });

  it('at shutdown pauses at the segment, silences the tab, and puts Zotero’s methods back', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(100);
    const proto = Object.getPrototypeOf(t.manager._allVoices[0]);
    t.engine.dispose();
    expect(t.manager.paused).toBe(true);
    expect(t.sources()[0].stoppedAt).not.toBe(null);
    expect(Object.prototype.hasOwnProperty.call(proto, 'getController')).toBe(true);
    expect(t.engine.patchCounts()).toEqual({ total: 0, live: 0 });
    // The retired controller does nothing, Play included
    t.manager.play();
    await t.clock.advance(1000);
    expect(t.sources()).toHaveLength(1);
    // A successor takes it from there
    const next = createEngine({
      exportFunction: (fn) => fn,
      waiveXrays: (value) => value,
      isDead: () => false,
      cloneInto: (value) => value,
      toLocal: (value) => new Float32Array(value),
      audioSource: () => t.source,
      isPluginVoice: () => true,
      pauses: () => ({ sentence: { enabled: true, ms: 0 }, paragraph: { enabled: true, ms: 0 } }),
      volume: () => 100,
      notice: () => {},
      error: (e) => t.errors.push(e),
      clock: t.clock,
    });
    t.manager.pause();
    next.attach(t.reader);
    expect(next.owns(t.manager._controller)).toBe(true);
    t.manager.play();
    await t.clock.advance(0);
    expect(t.sources()).toHaveLength(2);
    expect(t.manager.activeSegment).toBe(t.segments[0]);
  });

  it('hands a paused reading back to Read Aloud’s own engine on a disable', async () => {
    const t = await setup();
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(100);
    t.engine.dispose({ handBack: true });
    expect(t.manager._controller).toBeInstanceOf(NativeController);
    expect(t.manager._controller.paused).toBe(true);
    expect(t.manager._controller.args[1]).toBe(0);
  });
});

it('publishes the document and nested section estimates through the real manager contract', async () => {
  const t = await setup({ attachFirst: true });
  t.segments.forEach((segment, i) => Object.assign(segment, { position: { start: [i, 0, 0], end: [i, 0, segment.text.length] } }));
  Object.assign(t.reader._internalReader, { _sdt: { structure: { catalog: { outline: [{ title: 'Part I', ref: [0], children: [{ title: 'Chapter 1', ref: [1] }] }, { title: 'Part II', ref: [2] }] } } } });
  t.open();
  await t.clock.advance(0);
  t.manager.pause();
  expect(t.engine.remainingTime(t.reader)).toMatchObject({ status: 'ready', scope: 'document', sectionTitle: 'Part I' });
  expect(t.engine.remainingTime(t.reader).sectionSeconds).toBeCloseTo(0.7);
  const before = t.source.getAudio.mock.calls.length;
  for (let i = 0; i < 20; i++) t.engine.remainingTime(t.reader);
  expect(t.source.getAudio).toHaveBeenCalledTimes(before);
  t.manager.repositionTo(1);
  await t.clock.advance(0);
  t.manager.pause();
  expect(t.engine.remainingTime(t.reader).sectionTitle).toBe('Chapter 1');
  expect(t.engine.remainingTime(t.reader).sectionSeconds).toBeCloseTo(0.5);
  t.manager.repositionTo(2);
  await t.clock.advance(0);
  expect(t.engine.remainingTime(t.reader).sectionTitle).toBe('Part II');
  t.engine.dispose();
});

it('reports the reading section and drops only the one before an unanchored outline entry (#156)', async () => {
  const t = await setup({ attachFirst: true });
  t.segments.forEach((segment, i) => Object.assign(segment, { position: { start: [i, 0, 0], end: [i, 0, segment.text.length] } }));
  Object.assign(t.reader._internalReader, { _sdt: { structure: { catalog: { outline: [
    { title: 'A', ref: [0] }, { title: 'Bookmark', source: 'native', target: { position: { pageIndex: 3 } } }, { title: 'C', ref: [2] },
  ] } } } });
  t.open();
  await t.clock.advance(0);
  t.manager.pause();
  expect(t.engine.inspect(t.reader).session?.readingSection).toBeNull();
  expect(t.engine.remainingTime(t.reader)).toMatchObject({ status: 'ready', scope: 'document' });
  expect(t.engine.remainingTime(t.reader).sectionTitle).toBeUndefined();
  t.manager.repositionTo(2);
  await t.clock.advance(0);
  t.manager.pause();
  expect(t.engine.inspect(t.reader).session?.readingSection).toEqual({ title: 'C', start: 2, end: 4 });
  expect(t.engine.remainingTime(t.reader).sectionTitle).toBe('C');
  t.engine.dispose();
});

it('keeps document time when a chapter adapter cannot read Zotero state, reporting the failure once', async () => {
  const t = await setup({ attachFirst: true });
  Object.defineProperty(t.reader._internalReader, '_sdt', { get() { throw new Error('outline unavailable'); } });
  t.open();
  await t.clock.advance(0);
  for (let i = 0; i < 3; i++) expect(t.engine.remainingTime(t.reader)).toMatchObject({ status: 'ready', scope: 'document' });
  expect(t.errors).toHaveLength(1);
  t.engine.dispose();
});

describe('a Zotero voice Zotero will not read for its account (issue #140)', () => {
  const PREMIUM = 'zotero-premium-1';
  /** Zotero's own voice list, priced per minute as Zotero prices it (Premium 10 or 30). */
  const priced = (ids: string[], tier: string, creditsPerMinute: number) =>
    Object.fromEntries(Object.entries(voicesResponse(ids, tier)).map(([key, configs]) => [key, configs.map((config) => ({ ...(config as object), creditsPerMinute }))]));
  const voices = () => ({ ...voicesResponse([ALLOY]), ...priced([PREMIUM], 'premium', 10) });

  it('does not ask Zotero for a voice with nothing left, and reports the refusal when playback fails', async () => {
    const refused = vi.fn();
    const t = await setup({ voices: voices(), credits: { standard: 3, premium: 0 }, refused });
    t.engine.attach(t.reader);
    t.manager.selectTier('premium');
    expect(t.manager.selectedVoiceID).toBe(PREMIUM);
    t.open(0);
    await t.clock.advance(0);
    expect(t.source.getAudio).not.toHaveBeenCalled();
    expect(t.manager.error).toBe('quota-exceeded');
    expect(refused).toHaveBeenCalledTimes(1);
    expect(refused).toHaveBeenCalledWith(t.reader, { code: 'quota-exceeded', tier: 'premium', minutes: 0 });
  });

  it('reports Zotero’s daily limit when playback reaches the refused sentence, not at its read-ahead', async () => {
    const refused = vi.fn();
    const t = await setup({ voices: voices(), fail: (text) => (text === TEXTS[1] ? 'daily-limit-exceeded' : null), refused });
    t.engine.attach(t.reader);
    t.manager.selectTier('premium');
    t.open(0);
    await t.clock.advance(0);
    expect(t.source.getAudio.mock.calls.map((call) => call[0].text)).toContain(TEXTS[1]);
    expect(refused).not.toHaveBeenCalled();
    await t.clock.advance(3000);
    expect(t.manager.error).toBe('daily-limit-exceeded');
    // 4 credits at 10 a minute
    expect(refused).toHaveBeenCalledWith(t.reader, { code: 'daily-limit-exceeded', tier: 'premium', minutes: 0.4 });
  });

  it('never reports a plugin voice’s limit, which is a provider’s own', async () => {
    const refused = vi.fn();
    const t = await setup({ voices: voices(), fail: () => 'quota-exceeded', refused });
    t.engine.attach(t.reader);
    t.open(0);
    await t.clock.advance(0);
    expect(t.manager.error).toBe('quota-exceeded');
    expect(refused).not.toHaveBeenCalled();
  });

  it('reports at once a voice being switched to, and the old voice reads on', async () => {
    const refused = vi.fn();
    const t = await setup({ voices: voices(), credits: { standard: 3, premium: 0 }, refused });
    t.engine.attach(t.reader);
    const pickNotices: string[] = [];
    const pick = createVoicePick({ engine: t.engine, notice: (_r, kind) => pickNotices.push(kind), error: (e) => t.errors.push(e) });
    pick.attach(t.reader);
    t.open(0);
    await t.clock.advance(0);
    expect(t.manager.selectedVoiceID).toBe(ALLOY);
    // A voice pick: since issue #224 an entry pick picks no voice and switches nothing
    t.manager.selectVoice(PREMIUM);
    // The switch prepares its voice after the pick's own short wait
    await t.clock.advance(1000);
    expect(pickNotices.at(-1)).toBe('failed');
    expect(refused).toHaveBeenCalledWith(t.reader, { code: 'quota-exceeded', tier: 'premium', minutes: 0 });
    expect(t.manager.error).toBe(null);
    expect(t.engine.session(t.reader)?.voice?.id).toBe(ALLOY);
    pick.dispose();
    t.engine.dispose();
  });
});


it('locates a paused Skip after the new Segment is published to the views', async () => {
  let displayed = '';
  const reads: string[] = [];
  const t = await setup({
    attachFirst: true,
    published: segment => { displayed = segment?.text ?? ''; },
    followSkip: () => { reads.push(displayed); },
  });
  t.open(0);
  await t.clock.advance(20);
  t.manager.pause();
  await Promise.resolve();
  t.manager.skipAhead('sentence');
  expect(reads).toEqual([]);
  await t.clock.advance(0);
  expect(reads).toEqual([TEXTS[1]]);
  t.engine.dispose();
});

it('allows a foreground Retry after the debounced switch and fallback both fail (#425)', async () => {
  const texts = Array.from({ length: 10 }, (_, i) => `A sentence for the pending switch, number ${i}.`);
  const target = texts[9];
  let failing = true;
  const t = await setup({ attachFirst: true, texts, fail: text => failing && text === target ? 'network' : null });
  const pick = createVoicePick({ engine: t.engine, notice() {}, error: e => t.errors.push(e) });
  pick.attach(t.reader);
  t.open();
  await t.clock.advance(50);
  t.manager.selectVoice(NOVA);
  await t.clock.advance(300);
  t.manager.skipAhead('paragraph');
  const requested = () => t.source.getAudio.mock.calls.filter(([s, , options]) => s.text === target && !options?.held)
    .map(([, v]) => v.id);
  await t.clock.advance(599);
  expect(requested()).toEqual([]);
  await t.clock.advance(35);
  expect(requested()).toEqual([NOVA, ALLOY]);
  expect(t.manager.error).toBe('network');
  failing = false;
  t.manager.retry();
  await t.clock.advance(1);
  expect(requested()).toEqual([NOVA, ALLOY, ALLOY]);
  expect(t.manager.error).toBeNull();
  expect(t.manager.activeSegment.text).toBe(target);
  t.manager.deactivate();
  pick.dispose();
  t.engine.dispose();
});

it('plays the paused Skip target once when Play precedes the debounce', async () => {
  const target = 'Second sentence is plenty long.';
  const t = await setup({ attachFirst: true, texts: ['First.', target] });
  t.open();
  await t.clock.advance(0);
  t.manager.pause();
  t.manager.skipAhead('sentence');
  await t.clock.advance(100);
  t.manager.play();
  await t.clock.advance(0);
  expect(t.manager.activeSegment?.text).toBe(target);
  expect(t.sources().map(source => source.at)).toEqual([0, 0.1]);
  await t.clock.advance(600);
  expect(t.sources().map(source => source.at)).toEqual([0, 0.1]);
  t.engine.dispose();
});

it.each(['next', 'deferred', 'return', 'clamped'])('clears the Player error only on leaving the failed Segment (%s, #475)', async action => {
  let fail = true, release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const t = await setup({
    attachFirst: true, texts: ['First.', 'Second.'],
    fail: () => fail ? 'network' : null,
    pdfPage: action === 'deferred' ? async page => {
      if (page === 2) await wait;
      return { getAnnotations: async () => [] };
    } : undefined,
  });
  const player = createPlayerController({
    labels: () => ({}), prefs: { get() {} }, followMode: () => 'M', message: () => 'failure',
    navigate: (_: unknown, direction: string) => direction === 'nextSentence'
      ? t.manager.skipAhead('sentence') : t.manager.skipBack('sentence'),
    togglePaused: () => t.manager.togglePaused(),
  } as any);
  t.open();
  await t.clock.advance(1);
  expect(player.snapshot(t.reader)).toMatchObject({ playing: false, error: 'failure' });
  fail = false;
  await player.command(t.reader, 'navigate', action === 'clamped' ? 'previousSentence' : 'nextSentence');
  if (action === 'deferred') {
    expect(t.manager.error).toBe('network');
    release();
  }
  await t.clock.advance(650);
  expect(t.engine.session(t.reader)?.waitsForPlay).toBe(true);
  expect(t.sources()).toHaveLength(0);
  expect(t.source.getAudio).toHaveBeenCalledTimes(1);
  if (action === 'clamped') {
    expect(t.manager.error).toBe('network');
    await player.command(t.reader, 'retry');
  } else {
    expect(player.snapshot(t.reader)).toMatchObject({ playing: false, error: null });
    expect(t.notices.at(-1)).toBe('idle');
    await player.command(t.reader, 'retry');
    expect(t.manager.paused).toBe(true);
    if (action === 'return') await player.command(t.reader, 'navigate', 'previousSentence');
    await player.command(t.reader, 'play');
  }
  await t.clock.advance(1);
  const target = action === 'return' || action === 'clamped' ? 0 : 1;
  expect(t.source.getAudio.mock.calls[1][0]).toBe(t.segments[target]);
  expect(t.manager.activeSegment).toBe(t.segments[target]);
  expect(t.sources()).toHaveLength(1);
  expect(player.snapshot(t.reader)).toMatchObject({ playing: true, error: null });
  t.engine.dispose();
});

it.each(['Complete', 'Error'])('keeps Skip silent after %s until the manager plays the target', async reason => {
  const t = await setup({
    attachFirst: true,
    texts: ['First.', 'Second sentence is plenty long.'],
    fail: text => reason === 'Error' && text === 'First.' ? 'network' : null,
  });
  t.open();
  await t.clock.advance(2500);
  expect(t.manager.paused).toBe(true);
  const starts = t.sources().length;
  const requests = t.source.getAudio.mock.calls.length;
  t.manager.skipAhead('sentence');
  await t.clock.advance(650);
  expect(t.manager.activeSegment).toBe(t.segments[1]);
  expect(t.sources()).toHaveLength(starts);
  expect(t.source.getAudio).toHaveBeenCalledTimes(requests);
  expect(t.engine.session(t.reader)?.waitsForPlay).toBe(true);
  t.manager.play();
  await t.clock.advance(0);
  expect(t.manager.error).toBeNull();
  expect(t.manager.activeSegment).toBe(t.segments[1]);
  expect(t.sources()).toHaveLength(starts + 1);
  t.engine.dispose();
});

it.each(['Pause', 'Complete', 'Error'])('plays only the deferred PDF Skip target after %s and Play', async reason => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const t = await setup({
    attachFirst: true,
    texts: [...TEXTS.slice(0, 3), 'Final sentence is plenty long.'],
    fail: text => reason === 'Error' && text === TEXTS[1] ? 'network' : null,
    pdfPage: async n => {
      if (n === 3) await wait;
      return { getAnnotations: async () => [] };
    },
  });
  // Completing a selection leaves the manager at index 1, on an inspected page.
  if (reason === 'Complete') t.open(0, 1);
  else t.open(1);
  await t.clock.advance(reason === 'Complete' ? 5000 : 0);
  if (reason === 'Pause') t.manager.pause();
  expect(t.manager.paused).toBe(true);
  const starts = t.sources().length;
  t.manager.skipAhead('sentence');
  t.manager.skipAhead('sentence');
  t.manager.play();
  await t.clock.advance(650);
  expect(t.sources()).toHaveLength(starts);
  release();
  await t.clock.advance(0);
  expect(t.manager.activeSegment).toBe(t.segments[3]);
  expect(t.sources()).toHaveLength(starts + 1);
  await t.clock.advance(610);
  expect(t.sources()).toHaveLength(starts + 1);
  t.engine.dispose();
});

it('does not disable Premium on a stale Prefetch refusal after takeover (#383)', async () => {
  const refused = vi.fn();
  const t = await setup({ attachFirst: true, voices: voicesResponse(['A', 'B'], 'premium'), refused });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const answer = t.source.getAudio.getMockImplementation()!;
  t.source.getAudio.mockImplementation(async (segment, voice, options) => {
    if (voice.id === 'A' && segment.text === TEXTS[1]) {
      await wait;
      return { audio: null, error: 'daily-limit-exceeded' };
    }
    return answer(segment, voice, options);
  });
  const pick = createVoicePick({ engine: t.engine, notice() {}, error(e) { throw e; } });
  pick.attach(t.reader);
  t.manager.selectTier('premium');
  t.manager.selectVoice('A');
  t.open();
  await t.clock.advance(40);
  t.manager.selectVoice('B');
  await t.clock.advance(485);
  expect(t.manager.selectedVoiceID).toBe('B');
  release();
  await t.clock.advance(0);
  expect(refused).not.toHaveBeenCalled();
  pick.dispose();
  t.manager.deactivate();
  t.engine.dispose();
});

it.each([true, false])('saves a paused Skip on close with the first clip held: %s (#484)', async held => {
  let sample: (() => void) | undefined;
  let saved = { value: TEXTS[0] };
  const t = await setup({ attachFirst: true, published(segment) {
    if (segment) saved = { value: segment.text };
    sample?.();
  } });
  const stops: unknown[] = [];
  const att = { lib: 1, key: 'BOOK0001' };
  const sync = createPositionSync({
    initial: [{ ...att, pos: saved, ts: 10 }], readers: () => [t.reader], attachmentOf: () => att,
    managerOf: () => t.manager, savedPositionOf: () => saved, now: () => 100,
    save() {}, retryWrites() {}, setTimeout() {}, clearTimeout() {}, error: e => t.errors.push(e),
    onPauseOrStop: () => { stops.push(sync.lookup(t.reader)); },
  });
  sample = sync.sample;
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  if (held) t.source.getAudio.mockImplementationOnce(async () => {
    await wait;
    return { audio: fakeAudio(1), timestamps: WORDS, voice: ALLOY };
  });
  t.open();
  await t.clock.advance(50);
  expect(t.manager.activeSegment).toBe(held ? null : t.segments[0]);
  t.manager.pause();
  await t.clock.advance(50);
  t.manager.skipAhead('sentence');
  await t.clock.advance(50);
  expect(t.manager.activeSegment).toBe(t.segments[1]);
  t.manager.deactivate();
  release();
  await t.clock.advance(1000);
  expect(stops).toEqual([{ value: TEXTS[0] }, { value: TEXTS[1] }]);
  expect(t.errors).toEqual([]);
});

it('projects a waiting sentence into view snapshots across Pause, Skip and Close (#408)', async () => {
  let saved: unknown = 'previous Position';
  const t = await setup({ published(segment) { if (segment) saved = segment; } });
  const shown: any[] = [];
  class ReaderViews {
    _composeReadAloudStateSnapshot() {
      return { active: t.manager.active, paused: t.manager.paused, popupOpen: t.manager.active,
        segments: t.manager.segments, activeSegment: t.manager.activeSegment, activeWordSourcePosition: null,
        highlightGranularity: 'word', segmentGranularity: 'sentence' };
    }
    _pushReadAloudToViews() { shown.push(this._composeReadAloudStateSnapshot()); }
  }
  Object.setPrototypeOf(t.reader._internalReader, ReaderViews.prototype);
  t.engine.attach(t.reader);
  let respond!: () => void;
  const hold = new Promise<void>(resolve => { respond = resolve; });
  t.source.getAudio.mockImplementationOnce(async () => {
    await hold;
    return { audio: fakeAudio(1), timestamps: WORDS, voice: ALLOY };
  });
  t.open(1);
  await t.clock.advance(0);
  expect(shown.at(-1)).toMatchObject({ openReaderWaiting: true, activeSegment: t.segments[1], highlightGranularity: 'sentence' });
  expect(saved).toBe('previous Position');
  expect(t.manager.activeSegment).toBeNull();
  t.manager.pause();
  const views = t.reader._internalReader as unknown as ReaderViews;
  expect(views._composeReadAloudStateSnapshot()).toMatchObject({ paused: true, openReaderWaiting: true });
  t.manager.skipAhead('sentence');
  await t.clock.advance(0);
  expect(saved).toBe(t.segments[2]);
  expect(shown.at(-1).activeSegment).toBe(t.segments[2]);
  t.manager.deactivate();
  respond();
  await t.clock.advance(1000);
  expect(views._composeReadAloudStateSnapshot()).toMatchObject({ activeSegment: null, popupOpen: false, highlightGranularity: 'word' });
  expect(t.sources()).toHaveLength(0);
});

it('identifies a wait within continuous speech without counting it as speech (#693)', async () => {
  const t = await setup();
  const waiting: any[] = [];
  class Views {
    _composeReadAloudStateSnapshot(): any {
      return { active: t.manager.active, paused: t.manager.paused, popupOpen: t.manager.active,
        segments: t.manager.segments, activeSegment: t.manager.activeSegment };
    }
    _pushReadAloudToViews() {
      const state = this._composeReadAloudStateSnapshot();
      if (state.openReaderWaiting) waiting.push(state);
    }
  }
  const views = Object.setPrototypeOf(t.reader._internalReader, Views.prototype) as Views;
  t.engine.attach(t.reader);
  t.open();
  await t.clock.advance(50);
  const run = views._composeReadAloudStateSnapshot().openReaderRun;
  expect(run).toBeTypeOf('number');
  await t.clock.advance(720);
  expect(waiting.at(-1)).toMatchObject({ activeSegment: t.segments[1], highlightGranularity: 'sentence',
    openReaderWaitingRun: run, openReaderRun: null });
  t.manager.skipAhead('sentence');
  await t.clock.advance(0);
  expect(waiting.at(-1).activeSegment).toBe(t.segments[2]);
  expect(waiting.at(-1).openReaderWaitingRun).not.toBe(run);
  t.manager.deactivate();
});

it('distinguishes continuous speech from a Skip or Jump in view snapshots (#664)', async () => {
  const t = await setup();
  class Views {
    _composeReadAloudStateSnapshot(): any {
      return { active: t.manager.active, paused: t.manager.paused, popupOpen: t.manager.active,
        segments: t.manager.segments, activeSegment: t.manager.activeSegment };
    }
  }
  const views = Object.setPrototypeOf(t.reader._internalReader, Views.prototype) as Views;
  t.engine.attach(t.reader);
  const run = () => views._composeReadAloudStateSnapshot().openReaderRun;
  t.open(); await t.clock.advance(50);
  const first = run();
  expect(first).toBeTypeOf('number');
  await t.clock.advance(720);
  expect(t.manager.activeSegment).toBe(t.segments[1]);
  expect(run()).toBe(first);
  t.manager.skipAhead('sentence');
  await t.clock.advance(650);
  const skipped = run();
  expect(skipped).toBeGreaterThan(first);
  t.manager.repositionTo(1);
  await t.clock.advance(50);
  expect(run()).toBeGreaterThan(skipped);
});

it('shares bounded estimate work across Player and diagnostic calls, and cancels it on close', async () => {
  const prose = 'One two three four five six seven eight nine ten eleven twelve.';
  const count = 12000;
  const t = await setup({ attachFirst: true, texts: Array(count).fill(prose) });
  let positions = 0, texts = 0, mapped = 0;
  const catalog = { outline: [{ title: 'First', ref: [0] }, { title: 'Next', ref: [count / 2] }] };
  Object.assign(t.reader._internalReader, { _sdt: { structure: { catalog } } });
  t.segments.forEach((segment, index) => Object.defineProperties(segment, {
    text: { get() { texts++; return prose; } },
    position: { get() { positions++; return { start: [index, 0, 0], end: [index, 0, prose.length] }; } },
    sourcePosition: { enumerable: true, get() { mapped++; return null; } },
  }));
  t.open();
  await t.clock.advance(0);
  t.manager.pause();
  const requests = t.source.getAudio.mock.calls.length;
  texts = positions = 0;
  const first = t.engine.inspect(t.reader).session!;
  expect(first.remainingTime).toMatchObject({ status: 'estimating', seconds: null });
  expect(first.readingSection).toBeNull();
  const pending = t.clock.pending;
  for (let i = 0; i < 20; i++) {
    t.engine.inspect(t.reader);
    t.engine.remainingTime(t.reader);
  }
  expect(t.clock.pending).toBe(pending);
  expect(texts + positions).toBeLessThan(count / 2);
  let progress = -1;
  t.clock.setTimeout(() => { progress = texts + positions; }, 0);
  await t.clock.advance(1000);
  expect(progress).toBeGreaterThan(0);
  expect(progress).toBeLessThan(count);
  expect(t.engine.remainingTime(t.reader)).toMatchObject({ status: 'ready', sectionTitle: 'First' });
  expect(t.engine.remainingTime(t.reader).sectionSeconds).toBeCloseTo(count / 2 * prose.length * 0.05);
  expect(t.source.getAudio).toHaveBeenCalledTimes(requests);
  expect(mapped).toBe(0);
  const reads = positions + texts;
  t.engine.inspect(t.reader);
  expect(positions + texts).toBe(reads);

  catalog.outline = [{ title: 'Superseded', ref: [0] }];
  expect(t.engine.inspect(t.reader).session?.readingSection).toBeNull();
  catalog.outline = [{ title: 'Replacement', ref: [0] }];
  expect(t.engine.remainingTime(t.reader).sectionTitle).toBeUndefined();
  await t.clock.advance(1000);
  expect(t.engine.remainingTime(t.reader).sectionTitle).toBe('Replacement');

  t.manager.setSegments(t.segments.slice(), 0, null);
  t.engine.inspect(t.reader);
  t.manager.deactivate();
  await Promise.resolve();
  const stopped = positions + texts;
  await t.clock.advance(1000);
  t.engine.inspect(t.reader);
  await t.clock.advance(1000);
  expect(positions + texts).toBe(stopped);
  expect(t.errors).toEqual([]);
  t.engine.dispose();
});

it('stops both estimate jobs when the reader window dies before its close hook', async () => {
  let dead: unknown;
  const t = await setup({ attachFirst: true, texts: Array(8000).fill('Text.'), isDead: value => value === dead });
  Object.assign(t.reader._internalReader, { _sdt: { structure: { catalog: { outline: [{ title: 'First', ref: [0] }] } } } });
  t.open();
  await t.clock.advance(0);
  t.manager.pause();
  let reads = 0;
  Object.defineProperties(t.segments[4000], {
    text: { get() { reads++; return 'Text.'; } },
    position: { get() { reads++; return { start: [4000, 0, 0] }; } },
  });
  t.segments.forEach((s, i) => { if (i !== 4000) Object.assign(s, { position: { start: [i, 0, 0] } }); });
  t.engine.inspect(t.reader);
  dead = t.window;
  await t.clock.advance(1000);
  expect(reads).toBe(0);
  expect(t.errors).toEqual([]);
  t.engine.dispose();
});

it('registers an active Skip before waiting for the destination and leaves a paused Skip for Play (#697)', async () => {
  const beforeSkip = vi.fn();
  const t = await setup({ attachFirst: true, beforeSkip });
  t.open();
  await t.clock.advance(50);
  t.manager.skipAhead('sentence');
  expect(beforeSkip).toHaveBeenCalledExactlyOnceWith(t.reader);
  t.manager.pause();
  t.manager.skipBack('sentence');
  expect(beforeSkip).toHaveBeenCalledOnce();
  t.engine.dispose();
});

it('checks speech on Retry and resume but not speed changes or a Handoff (#697)', async () => {
  let fail = true;
  const t = await setup({ fail: () => fail ? 'network' : null });
  const intents = createFollowIntents(() => false);
  const pane = intents.get(t.reader);
  const progress = createFollowProgress({ error: e => t.errors.push(e) });
  const visible = vi.fn(() => true);
  class Views {
    _composeReadAloudStateSnapshot(): any {
      return { active: t.manager.active, paused: t.manager.paused, popupOpen: t.manager.active,
        segments: t.manager.segments, activeSegment: t.manager.activeSegment };
    }
  }
  const views = Object.setPrototypeOf(t.reader._internalReader, Views.prototype) as Views;
  const observe = () => progress.observe(t.reader, pane, views._composeReadAloudStateSnapshot(), true, visible);
  t.engine.attach(t.reader);
  const pick = createVoicePick({ engine: t.engine, notice() {}, error: e => t.errors.push(e) });
  pick.attach(t.reader);
  try {
    t.open();
    await t.clock.advance(50);
    expect(t.manager.paused).toBe(true);
    expect(observe()).toBe(false);
    fail = false;
    t.manager.retry();
    await t.clock.advance(50);
    expect(observe()).toBe('start');
    intents.set(t.reader, false);
    t.manager.setSpeed(1.5);
    await t.clock.advance(50);
    expect(observe()).toBe(false);
    t.manager.selectVoice(NOVA);
    await t.clock.advance(700);
    expect(t.engine.session(t.reader)?.voice?.id).toBe(NOVA);
    expect(observe()).toBe(false);
    t.manager.pause();
    expect(observe()).toBe(false);
    t.manager.play();
    await t.clock.advance(50);
    expect(observe()).toBe('start');
    expect(visible).toHaveBeenCalledTimes(2);
  } finally {
    pick.dispose();
    t.engine.dispose();
  }
});
