import { expect, it, onTestFinished } from 'vitest';
import { createMemoryCache } from '../../../src/core/memory-cache';
import { findReplacements, type Replacement } from '../../../src/core/replacements';
import { prepareSegmentSpeech } from '../../../src/core/text-cleaning';
import { createEngine } from '../../../src/read-aloud/engine';
import { createVoicePick } from '../../../src/read-aloud/engine/voice-pick';
import { createRemoteInterface } from '../../../src/read-aloud/remote-interface';
import { createReplacementRefresh } from '../../../src/read-aloud/replacement-refresh';
import { FakeAudioContext, loadZoteroReadAloud, readerWindow, voicesResponse } from '../../read-aloud/engine/zotero';
import { segments, VirtualClock } from './harness';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

const A = 'azure::A', B = 'azure::B';
const original = 'A:Three interleukin.';
const exact = (text: string, readAs: string): Replacement => ({ mode: 'exact', matchCase: true, text, readAs });

/** A previously synthesized sentence lies just beyond the current Prefetch window. */
async function skipToHeld({ stage = 'decode', timed = false, initial = exact('IL', 'interleukin') }: {
  stage?: 'lookup' | 'decode';
  timed?: boolean;
  initial?: Replacement;
} = {}) {
  const clock = new VirtualClock(), decode = gate(), nextVoice = gate();
  const cache = createMemoryCache({ maxBytes: 1024 });
  const list = segments('Opening.', 'Second.', 'Third.', 'Fourth.', 'Three IL.', 'Done.');
  const calls: string[] = [];
  let rule = initial;
  const replacements = (text: string) => findReplacements(text, [rule]);
  const remote = createRemoteInterface({
    replacements, cache: () => cache, cacheVersion: () => '', listCatalog: async () => [],
    getProvider: () => ({
      id: 'azure', capabilities: { wordTimestamps: timed }, listVoices: async () => [],
      async synthesize(text, { voice }) {
        // The fake decoder reads one number. Give every submission a unique duration.
        const duration = 4 + calls.push(voice + ':' + text);
        if (voice === 'B') await nextVoice.wait;
        const timestamps = timed && text === 'Three interleukin.' ? [
          { start: 0, end: 0.35, charStart: 0, charEnd: 5 },
          { start: 0.4, end: 0.75, charStart: 6, charEnd: 17 },
        ] : undefined;
        return { audio: new Blob([new Float64Array([duration])]), timestamps };
      },
    }),
  });
  await remote.getAudio(list[4], { id: A, locale: 'en-US' });

  FakeAudioContext.made = [];
  const { ReadAloudManager } = loadZoteroReadAloud();
  const manager = new ReadAloudManager({
    remoteInterface: { getVoices: async () => ({ voices: voicesResponse([A, B]) }) },
    onStateChange() {}, onRequestSegments() {}, onSetVoice() {},
  });
  const reader = { _internalReader: { _readAloudManager: manager }, _iframeWindow: readerWindow(clock) };
  const errors: unknown[] = [];
  const error = (e: unknown) => errors.push(e);
  const engine = createEngine({
    clock, error, audioSource: () => remote, isPluginVoice: id => id.includes('::'),
    exportFunction: fn => fn, waiveXrays: value => value, isDead: () => false, cloneInto: value => value,
    toLocal: value => new Float32Array(value), volume: () => 100, notice() {},
    prefetch: () => ({ sentences: 3, requests: 2 }),
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  const pick = createVoicePick({ engine, notice() {}, error, newAbortController: () => new AbortController() });
  onTestFinished(() => {
    decode.release();
    nextVoice.release();
    pick.dispose();
    engine.dispose();
  });
  engine.attach(reader);
  await manager.loadVoices(true);
  manager.setLanguage('en');
  pick.attach(reader);
  manager.activate();
  manager.setSegments(list, 0, null);
  await clock.advance(100);
  const session = engine.session(reader)!;
  const context = FakeAudioContext.made.at(-1)!;
  const match = cache.match.bind(cache);
  let hits = 0;
  cache.match = async key => {
    const value = await match(key);
    if (value && stage === 'lookup') {
      hits++;
      await decode.wait;
    }
    return value;
  };
  const decodeAudio = context.decodeAudioData.bind(context);
  let decoding = 0;
  context.decodeAudioData = async bytes => {
    if (new Float64Array(bytes)[0] === 5) {
      decoding++;
      await decode.wait;
    }
    return decodeAudio(bytes);
  };
  const refresh = createReplacementRefresh({
    session: () => session,
    speechText: (_, segment) => prepareSegmentSpeech(segment, replacements(segment.text).spans, {}),
  });
  manager.selectVoice(B);
  await clock.advance(300);
  for (let i = 0; i < 4; i++) manager.skipAhead('sentence');
  await clock.advance(700);
  expect(session.position).toBe(4);
  expect(stage === 'lookup' ? hits : decoding).toBe(1);
  expect(session.buffering).toBe(true);
  const edit = (text: string, readAs: string) => {
    rule = exact(text, readAs);
    return refresh.refresh(reader);
  };
  const played = () => context.sources.map(source => calls[source.buffer.duration - 5]);
  return { clock, decode, nextVoice, edit, played, calls, errors, session, manager, decodes: () => decoding };
}

it.each(['lookup', 'decode'] as const)('waits for corrected speech after editing a held cache hit during %s (#594)', async stage => {
  const f = await skipToHeld({ stage });
  await f.edit('Three IL', 'UPDATED');
  f.decode.release();
  await f.clock.advance(100);
  expect(f.played()).toEqual(['A:Opening.']);
  f.nextVoice.release();
  await f.clock.advance(500);
  expect(f.played()).toEqual(['A:Opening.', 'B:UPDATED.']);
  expect(f.calls.filter(call => call.includes('UPDATED') || call === original)).toEqual([original, 'B:UPDATED.']);
  expect(f.errors).toEqual([]);
});

it('keeps the original held decode when a Replacement leaves its speech unchanged (#594)', async () => {
  const f = await skipToHeld();
  expect(await f.edit('Three IL', 'Three interleukin')).toBe('none');
  f.decode.release();
  await f.clock.advance(100);
  expect(f.played()).toEqual(['A:Opening.', original]);
  expect(f.decodes()).toBe(1);
  expect(f.calls.filter(call => call === original)).toHaveLength(1);
});

it('cannot reuse an obsolete held result after skipping away during decode (#594)', async () => {
  const f = await skipToHeld();
  f.manager.skipBack('sentence');
  await f.clock.advance(700);
  await f.edit('Three IL', 'UPDATED');
  f.decode.release();
  await f.clock.advance(50);
  f.manager.skipAhead('sentence');
  await f.clock.advance(700);
  f.nextVoice.release();
  await f.clock.advance(500);
  expect(f.played()).toEqual(['A:Opening.', 'A:Fourth.', 'B:UPDATED.']);
  expect(f.errors).toEqual([]);
});

it.each(['playing', 'decoding'])('remaps held word timings while %s without repeating speech (#617)', async phase => {
  const f = await skipToHeld({ timed: true });
  if (phase === 'playing') {
    f.decode.release();
    await f.clock.advance(100);
    expect(f.manager.activeTimestamp).toMatchObject({ charStart: 0, charEnd: 5 });
  }
  await f.edit('Three IL', 'Three interleukin');
  f.decode.release();
  await f.clock.advance(100);
  expect(f.session.timings).toEqual([
    { start: 0, end: 0.35, charStart: 0, charEnd: 8 },
    { start: 0.4, end: 0.75, charStart: 0, charEnd: 8 },
  ]);
  expect(f.manager.activeTimestamp).toMatchObject({ charStart: 0, charEnd: 8 });
  await f.clock.advance(350);
  expect(f.manager.activeTimestamp).toMatchObject({ start: 0.4, charStart: 0, charEnd: 8 });
  await f.edit('IL', 'interleukin');
  expect(f.manager.activeTimestamp).toMatchObject({ start: 0.4, charStart: 6, charEnd: 8 });
  expect(f.played()).toEqual(['A:Opening.', original]);
  expect(f.calls.filter(call => call === original)).toHaveLength(1);
  expect(f.decodes()).toBe(1);
});

it('recovers distinct words when the original held Highlight covered the entire phrase (#617)', async () => {
  const f = await skipToHeld({ timed: true, initial: exact('Three IL', 'Three interleukin') });
  f.decode.release();
  await f.clock.advance(100);
  expect(f.manager.activeTimestamp).toMatchObject({ charStart: 0, charEnd: 8 });
  await f.edit('IL', 'interleukin');
  expect(f.session.timings).toMatchObject([{ charStart: 0, charEnd: 5 }, { charStart: 6, charEnd: 8 }]);
  expect(f.manager.activeTimestamp).toMatchObject({ charStart: 0, charEnd: 5 });
  expect(f.played()).toEqual(['A:Opening.', original]);
});

it('keeps the sentence Highlight when held speech has no word timings (#617)', async () => {
  const f = await skipToHeld();
  f.decode.release();
  await f.clock.advance(100);
  await f.edit('Three IL', 'Three interleukin');
  expect(f.session.timings).toMatchObject([{ charStart: 0, charEnd: 9 }]);
  expect(f.played()).toEqual(['A:Opening.', original]);
});
