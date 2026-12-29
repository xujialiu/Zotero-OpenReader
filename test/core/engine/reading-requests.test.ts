import { refusedSpeech } from '../providers/refused-speech';
import { deferredAzure } from '../providers/deferred-azure';
import { expect, it, vi } from 'vitest';
import { EngineSession } from '../../../src/core/engine/session';
import { EventLog, FakeAudio, VirtualClock, segments, voice, type FakeClip } from './harness';
import { findReplacements, type Replacement } from '../../../src/core/replacements';
import { prepareSegmentSpeech } from '../../../src/core/text-cleaning';
import { createRemoteInterface, type RemoteInterfaceDeps } from '../../../src/read-aloud/remote-interface';
import { createProvider } from '../../../src/core/providers/factory';
import { DEFAULTS } from '../../../src/core/settings';
import { createReplacementRefresh } from '../../../src/read-aloud/replacement-refresh';
import { createMemoryCache } from '../../../src/core/memory-cache';
import { createOpenAICompatibleProvider } from '../../../src/core/providers/openai-compatible';
import { createReplacementRunner, type WorkerLike } from '../../../src/read-aloud/replacement-runner';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

it.each([
  { distance: 1, failure: 'decode' },
  { distance: 10, failure: 'decode' },
  { distance: 20, failure: 'decode' },
  { distance: 10, failure: 'network' },
])('retries a failed Prefetch only at playback ($failure, $distance ahead, #421)', async ({ distance, failure }) => {
  const clock = new VirtualClock(), audio = new FakeAudio(clock);
  const cache = createMemoryCache({ maxBytes: 64 * 1024 * 1024 });
  const list = segments(...Array.from({ length: distance + 1 }, (_, i) => `Sentence number ${i}.`));
  const target = list[distance].text;
  const posts: number[] = [];
  let corrupt = failure === 'decode';
  const provider = createOpenAICompatibleProvider({
    id: 'compatible', label: 'Test', baseURL: 'https://speech.invalid', model: 'tts-1',
    apiKey: '', keyRequired: false, route: 'speech',
  }, {
    fetch: async (_, init) => {
      const { input } = JSON.parse(String(init?.body));
      if (input === target) {
        posts.push(clock.now());
        if (failure === 'network' && posts.length === 1) throw new Error('offline');
      }
      return new Response(input === target && corrupt ? 'corrupt' : input, { headers: { 'Content-Type': 'audio/mpeg' } });
    },
  });
  const remote = createRemoteInterface({
    cache: () => cache, cacheVersion: () => 'v1', getProvider: () => provider, listCatalog: async () => [],
  });
  audio.decode = async data => {
    const name = await (data as Blob).text();
    if (name === 'corrupt') throw new Error('EncodingError');
    return { name, duration: 1.2 };
  };
  const session = new EngineSession<FakeClip>({
    clock, audio, emit() {}, prefetch: () => ({ sentences: Math.max(10, distance), requests: 3 }),
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    fetch: async (seg, v, _, onRequest, hooks) => {
      const result = await remote.getAudio(seg, v, { onRequest, ...hooks, withDiscard: true });
      return result.audio ? { audio: result.audio, discard: result.discard } : { error: result.error };
    },
    discard: (seg, v) => { void remote.forget(seg, v); },
  });
  session.bind({ segments: list, voice: voice(), backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  const due = distance * 1200;
  await clock.advance(due + 10);
  expect(posts.map(Math.round)).toEqual([0, due]);
  if (corrupt) {
    expect(session.error).toBe('unknown');
    expect(audio.current).toBeUndefined();
    corrupt = false;
    session.retry();
    await clock.advance(1);
    expect(posts.map(Math.round)).toEqual([0, due, due + 10]);
  }
  expect(session.error).toBeNull();
  expect(audio.current?.clip.name).toBe(target);
});

function setup(texts: string[], native = false, shared: Pick<RemoteInterfaceDeps, 'cache' | 'pendingAudio'> = {}, timed = true) {
  const clock = new VirtualClock(), audio = new FakeAudio(clock), reader = {};
  let rules: Replacement[] = [];
  const calls: string[] = [];
  const submitted: number[] = [];
  const responses = new Map<Blob, string>();
  const delays = new Map<string, Promise<void>>();
  const preparing = new Map<string, Promise<void>>();
  const replacements = (text: string) => findReplacements(text, rules);
  const synthesize = async (text: string, { voice }: { voice: string }) => {
    const name = voice + ':' + text;
    calls.push(name);
    submitted.push(clock.now());
    await delays.get(name);
    const blob = new Blob([name]);
    responses.set(blob, name);
    return { audio: blob, timestamps: timed ? [...text.matchAll(/\w+/g)].map((m, i) => ({
      start: i * 0.4, end: i * 0.4 + 0.35, charStart: m.index, charEnd: m.index + m[0].length,
    })) : undefined };
  };
  const remote = createRemoteInterface({
    ...shared,
    replacements: async text => { await preparing.get(text); return replacements(text); },
    cacheVersion: () => '', getProvider: () => ({ synthesize } as any), listCatalog: async () => [],
    native: () => ({ getAudio: (segment: any, v: any) => synthesize(segment.text, { voice: v.id }) } as any),
  });
  audio.decode = async data => ({ name: responses.get(data as Blob) ?? 'silence', duration: responses.has(data as Blob) ? 4 : 0.4 });
  const current = voice(native ? 'premium' : 'compatible::A');
  const prefetch = { sentences: 5, requests: 2 };
  const events = new EventLog();
  const s = new EngineSession<FakeClip>({ clock, audio, emit: events.emit, prefetch: () => prefetch,
    fetch: (seg, v, signal, onRequest, hooks) => remote.getAudio(seg, v, { signal: signal as AbortSignal, onRequest, ...hooks, withDiscard: true }) as any,
    discard: (seg, v) => { void remote.forget(seg, v); },
    adoptPreparation: signal => remote.adoptPreparation?.(signal as AbortSignal),
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  const refresh = createReplacementRefresh({ session: () => s, speechText: (_, seg) => prepareSegmentSpeech(seg, replacements(seg.text).spans, {}) });
  const rule = (text?: string, readAs = '') => { rules = text ? [{ text, readAs, matchCase: true, mode: 'exact' }] : []; };
  const edit = (text?: string, readAs?: string) => { rule(text, readAs); return refresh.refresh(reader); };
  s.bind({ segments: segments(...texts), voice: current, backwardStopIndex: 0, forwardStopIndex: null });
  const pick = () => s.prepareHandoff({ target: voice('compatible::B'), abort: new AbortController(), commit: () => true, notice() {},
    report: { pending: 'B', stage: 'preparing', prepared: [], last: null, wordDecision: null, audioReady: [] } });
  return { s, clock, audio, events, calls, submitted, delays, preparing, edit, rule, pick, prefetch, play: () => s.setPaused(false) };
}

it.each([true, false])('keeps the corrected cache entry across a late reply (corrupt %s, #426)', async corrupt => {
  const cache = createMemoryCache({ maxBytes: 1024 });
  const f = setup(['Opening.', 'One IL here.'], false, { cache: () => cache });
  const first = gate(), decode = f.audio.decode;
  f.delays.set('A:One IL here.', first.wait);
  let rejectOld = corrupt;
  f.audio.decode = async data => {
    const clip = await decode(data);
    if (rejectOld && clip.name === 'A:One IL here.') throw new Error('EncodingError');
    return clip;
  };
  f.play(); await f.clock.advance(250);
  await f.edit('IL', 'NEW'); await f.clock.advance(200);
  expect(f.s.store?.cached(1)?.name).toBe('A:One NEW here.');
  first.release(); await f.clock.advance(50);
  const reopen = async () => {
    f.s.end();
    f.s.bind({ segments: segments('One IL here.'), voice: voice('compatible::A'), backwardStopIndex: 0, forwardStopIndex: null });
    f.play(); await f.clock.advance(10);
  };
  await reopen();
  expect(f.audio.current?.clip.name).toBe('A:One NEW here.');
  expect(f.calls.filter(c => c === 'A:One NEW here.')).toHaveLength(1);
  rejectOld = false;
  f.rule();
  await reopen();
  expect(f.calls.filter(c => c === 'A:One IL here.')).toHaveLength(corrupt ? 2 : 1);
  expect(f.audio.current?.clip.name).toBe('A:One IL here.');
});

it('keeps newer valid bytes at the same key when the first decode fails late (#426)', async () => {
  const cache = createMemoryCache({ maxBytes: 1024 });
  const f = setup(['First.'], false, { cache: () => cache });
  const pending = gate(), decode = f.audio.decode;
  f.audio.decode = async () => { await pending.wait; throw new Error('EncodingError'); };
  f.play(); await f.clock.advance(10);
  cache.clear();
  const other = setup(['First.'], false, { cache: () => cache });
  other.play(); await other.clock.advance(10);
  expect(other.calls).toEqual(['A:First.']);
  pending.release(); await f.clock.advance(10);
  expect(f.s.error).toBe('unknown');
  f.audio.decode = decode;
  f.s.retry(); await f.clock.advance(10);
  expect(f.calls).toEqual(['A:First.']);
  expect(f.s.error).toBeNull();
  expect(f.s.isPlaying).toBe(true);
});

async function failedPrefetch(requests = 2, texts = ['Opening.', 'Middle.', 'Final IL.']) {
  const f = setup(texts), failed = gate();
  f.prefetch.requests = requests;
  f.delays.set('A:Final IL.', failed.wait.then(() => { throw new Error('offline'); }));
  f.play();
  await f.clock.advance(250);
  failed.release();
  await f.clock.advance(100);
  f.delays.clear();
  expect(f.s.store?.inflight.size).toBe(0);
  expect(f.calls).toEqual(texts.map(text => 'A:' + text));
  return f;
}

it('prefetches changed speech before the next window after a failed Prefetch (#421)', async () => {
  const f = await failedPrefetch();
  await f.edit('IL', 'new');
  await f.clock.advance(4500);
  expect(f.submitted).toEqual([0, 0, 0, 350]);
  expect(f.audio.current?.clip.name).toBe('A:Middle.');
  expect(f.s.store?.cached(2)?.name).toBe('A:Final new.');
  await f.clock.advance(3200);
  expect(f.calls).toEqual(['A:Opening.', 'A:Middle.', 'A:Final IL.', 'A:Final new.']);
  expect(f.audio.current?.clip.name).toBe('A:Final new.');
});

it('keeps unchanged failed speech suppressed through unrelated and mapping-only edits (#421)', async () => {
  const f = await failedPrefetch();
  await f.edit('Unrelated', 'new');
  await f.edit('Final IL', 'Final IL');
  await f.edit();
  await f.clock.advance(8000);
  expect(f.submitted).toEqual([0, 0, 0, 8000]);
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
});

it('can remap the active word and reopen only a different failed sentence (#421, #491)', async () => {
  const f = setup(['Three IL.', 'Middle.', 'Final IL.']), failed = gate();
  f.rule('IL', 'interleukin');
  f.delays.set('A:Final interleukin.', failed.wait.then(() => { throw new Error('offline'); }));
  f.play(); await f.clock.advance(250);
  failed.release(); await f.clock.advance(100);
  const source = f.audio.current;
  await f.edit('Three IL', 'Three interleukin');
  await f.clock.advance(50);
  expect(f.calls).toEqual(['A:Three interleukin.', 'A:Middle.', 'A:Final interleukin.', 'A:Final IL.']);
  expect(f.s.timings).toMatchObject([{ charStart: 0, charEnd: 8 }, { charStart: 0, charEnd: 8 }]);
  expect(f.audio.current).toBe(source);
});

it('holds a second failed revision until foreground playback and explicit Retry (#421)', async () => {
  const f = await failedPrefetch(), failed = gate();
  f.delays.set('A:Final new.', failed.wait.then(() => { throw new Error('offline'); }));
  await f.edit('IL', 'new');
  await f.clock.advance(100);
  expect(f.calls.slice(3)).toEqual(['A:Final new.']);
  failed.release();
  await f.clock.advance(100);
  await f.edit('Final IL', 'Final new');
  await f.edit('IL', 'new');
  await f.clock.advance(7500);
  expect(f.submitted).toEqual([0, 0, 0, 350, 8000]);
  expect(f.s.error).toBeTruthy();
  f.delays.clear();
  f.s.retry();
  await f.clock.advance(1);
  expect(f.submitted).toEqual([0, 0, 0, 350, 8000, 8050]);
  expect(f.s.error).toBeNull();
  expect(f.audio.current?.clip.name).toBe('A:Final new.');
});

it('ignores an edit reversed before the asynchronous comparison completes (#421)', async () => {
  const f = await failedPrefetch();
  const superseded = f.edit('IL', 'new');
  await f.edit();
  await superseded;
  await f.clock.advance(8000);
  expect(f.submitted).toEqual([0, 0, 0, 8000]);
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
});

it('preserves the original failure if a revised request is reversed before submission (#421)', async () => {
  const f = await failedPrefetch(), pending = gate();
  f.preparing.set('Final IL.', pending.wait);
  await f.edit('IL', 'new');
  await f.clock.advance(50);
  await f.edit();
  pending.release();
  await f.clock.advance(8000);
  expect(f.submitted).toEqual([0, 0, 0, 8000]);
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
});

it.each([2, 3])('keeps failed speech suppressed through a text Handoff at width %i (#421)', async requests => {
  const f = await failedPrefetch(requests);
  expect(await f.edit('Opening', 'Introduction')).toBe('handoff');
  await f.clock.advance(4500);
  expect(f.s.handoff).toBeNull();
  expect(f.submitted).toEqual([0, 0, 0, 470]);
  expect(f.calls.filter(c => c === 'A:Final IL.')).toHaveLength(1);
  await f.clock.advance(3200);
  expect(f.submitted.at(-1)).toBe(8000);
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
});

it('does not promote a failed neighbor on later text Handoff polls (#421)', async () => {
  const f = await failedPrefetch(3, ['Opening.', 'Final IL.']);
  await f.edit('Opening', 'Introduction');
  await f.clock.advance(3649);
  expect(f.calls).toEqual(['A:Opening.', 'A:Final IL.', 'A:Introduction.']);
  await f.clock.advance(2);
  expect(f.submitted).toEqual([0, 0, 470, 4000]);
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
});

it.each(['Play', 'Retry'])('retries an inherited failure once at playback and once on explicit %s (#421)', async action => {
  const f = await failedPrefetch(3, ['Opening.', 'Final IL.']), failed = gate();
  f.delays.set('A:Final IL.', failed.wait.then(() => { throw new Error('offline'); }));
  await f.edit('Opening', 'Introduction');
  await f.clock.advance(3650);
  failed.release(); await f.clock.advance(50);
  expect(f.submitted).toEqual([0, 0, 470, 4000]);
  expect(f.s.error).toBeTruthy();
  f.delays.clear();
  if (action === 'Play') {
    f.s.clearFailures();
    f.play();
  } else f.s.retry();
  await f.clock.advance(1);
  expect(f.submitted).toEqual([0, 0, 470, 4000, 4050]);
  expect(f.s.error).toBeNull();
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
});

it('allows another Voice to prepare speech that failed on A (#421)', async () => {
  const f = await failedPrefetch(3);
  f.pick();
  await f.clock.advance(150);
  expect(f.calls.slice(3)).toEqual(['B:Opening.', 'B:Middle.', 'B:Final IL.']);
  await f.clock.advance(7600);
  expect(f.audio.current?.clip.name).toBe('B:Final IL.');
  expect(f.calls).toHaveLength(6);
});

it.each([false, true])('permits an explicit Skip to a failed sentence during a text Handoff (paused %s, #421)', async paused => {
  const f = await failedPrefetch(3);
  await f.edit('Opening', 'Introduction');
  await f.clock.advance(200);
  if (paused) f.s.setPaused(true);
  f.s.skipAhead('paragraph');
  await f.clock.advance(paused ? 30 : 599);
  if (paused) {
    expect(f.audio.current).toBeUndefined();
    f.play();
  } else expect(f.calls.filter(c => c === 'A:Final IL.')).toHaveLength(1);
  await f.clock.advance(50);
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
  expect(f.calls.filter(c => c === 'A:Final IL.')).toHaveLength(2);
  expect(f.submitted.at(-1)).toBeGreaterThanOrEqual(paused ? 550 : 1150);
});

it('allows revised text in the same Handoff that inherited the failed wording (#421)', async () => {
  const f = await failedPrefetch(3);
  await f.edit('Opening', 'Introduction');
  await f.clock.advance(200);
  await f.edit('IL', 'new');
  await f.clock.advance(50);
  expect(f.calls.filter(c => c.startsWith('A:Final'))).toEqual(['A:Final IL.', 'A:Final new.']);
});

it('retains a new speculative failure across the text Handoff and its next window (#421)', async () => {
  const f = await failedPrefetch(3), failed = gate();
  await f.edit('Opening', 'Introduction');
  await f.clock.advance(200);
  f.delays.set('A:Final new.', failed.wait.then(() => { throw new Error('offline'); }));
  await f.edit('IL', 'new');
  await f.clock.advance(50);
  failed.release(); await f.clock.advance(10);
  f.delays.clear();
  await f.clock.advance(4000);
  expect(f.calls.filter(c => c === 'A:Final new.')).toHaveLength(1);
  await f.clock.advance(3500);
  expect(f.submitted.at(-1)).toBe(8000);
  expect(f.audio.current?.clip.name).toBe('A:Final new.');
});

it('checks a failed Prefetch that settled during the text Handoff timer (#421)', async () => {
  const f = setup(['Opening.', 'Middle.', 'Final IL.']), failed = gate();
  f.prefetch.requests = 3;
  f.delays.set('A:Final IL.', failed.wait.then(() => { throw new Error('offline'); }));
  f.play(); await f.clock.advance(100);
  await f.edit('Opening', 'Introduction');
  await f.clock.advance(60);
  failed.release(); await f.clock.advance(1);
  f.delays.clear();
  await f.clock.advance(4500);
  expect(f.calls.filter(c => c === 'A:Final IL.')).toHaveLength(1);
  await f.clock.advance(3500);
  expect(f.submitted.at(-1)).toBe(8000);
  expect(f.audio.current?.clip.name).toBe('A:Final IL.');
});

it.each(['Stop', 'undo'])('keeps failed speech suppressed when %s precedes the text Handoff timer (#421)', async action => {
  const f = await failedPrefetch(3);
  await f.edit('Opening', 'Introduction');
  await f.clock.advance(100);
  if (action === 'Stop') f.s.end();
  else await f.edit();
  await f.clock.advance(4000);
  expect(f.calls.filter(c => c === 'A:Final IL.')).toHaveLength(1);
  if (action === 'Stop') expect(f.calls).toHaveLength(3);
});

it.each(['Stop', 'Skip'])('cancels revised Prefetch on %s while text is still being prepared (#421)', async action => {
  const f = await failedPrefetch(), pending = gate();
  f.preparing.set('Final IL.', pending.wait);
  await f.edit('IL', 'new');
  await f.clock.advance(10);
  expect(f.s.store?.inflight.has(2)).toBe(true);
  if (action === 'Stop') f.s.end();
  else f.s.skipAhead('sentence');
  pending.release();
  await f.clock.advance(599);
  expect(f.calls).toHaveLength(3);
  await f.clock.advance(400);
  expect(f.calls.slice(3)).toEqual(action === 'Stop' ? [] : ['A:Final new.']);
  expect(f.s.error).toBeNull();
});

it('keeps a delayed refresh from submitting after Stop (#421)', async () => {
  const f = await failedPrefetch();
  f.clock.setTimeout(() => { void f.edit('IL', 'new'); }, 50);
  await f.clock.advance(49);
  f.s.end();
  await f.clock.advance(8050);
  expect(f.calls).toHaveLength(3);
  expect(f.audio.current).toBeUndefined();
});

it.each(['early', 'late', 'reversed', 'failed'])('uses the active rule at an untimed sentence boundary (%s, #478)', async mode => {
  const f = setup(['One IL here.', 'Next IL again.', 'Last.'], false, {}, false);
  const next = gate(), decode = f.audio.decode;
  f.audio.decode = async data => {
    const clip = await decode(data);
    return { ...clip, duration: clip.name.includes('NEW') ? 2.4 : 1.2 };
  };
  if (mode !== 'early') f.delays.set('A:Next NEW again.', next.wait.then(() => {
    if (mode === 'failed') throw new Error('offline');
  }));
  f.play(); await f.clock.advance(200);
  await f.edit('IL', 'NEW');
  await f.clock.advance(1050);
  expect(f.audio.started[0].clip.name).toBe('A:One IL here.');
  if (mode !== 'early') {
    expect(f.audio.current).toBeUndefined();
    expect(f.s.buffering).toBe(true);
    if (mode === 'reversed') await f.edit();
    next.release(); await f.clock.advance(100);
  }
  if (mode === 'failed') {
    expect(f.s.error).toBeTruthy();
    const before = f.calls.length;
    f.delays.clear();
    f.s.retry(); await f.clock.advance(1);
    expect(f.calls.slice(before)).toEqual(['A:Next NEW again.']);
  } else expect(f.calls.filter(c => c === 'A:Next NEW again.')).toHaveLength(1);
  const original = mode === 'reversed';
  expect(f.audio.current?.clip).toEqual({
    name: original ? 'A:Next IL again.' : 'A:Next NEW again.', duration: original ? 1.2 : 2.4,
  });
  expect(f.calls.filter(c => c === 'A:Last.')).toHaveLength(1);
});

it.each(['speed', 'reselect', 'failure', 'takeover'])('revisits edited speech after a pending Voice pick ends by %s (#479)', async action => {
  const f = setup(['One IL here.', 'Next IL again.', 'Last.'], false, {}, false);
  f.play(); await f.clock.advance(200);
  const pick = f.pick()!;
  await f.clock.advance(250);
  const source = f.audio.current;
  const failed = gate();
  if (action === 'failure') f.delays.set('B:One NEW here.', failed.wait.then(() => { throw new Error('offline'); }));
  await f.edit('IL', 'NEW');
  expect(f.audio.current).toBe(source);
  if (action === 'speed') {
    f.s.setSpeed(1.1);
    expect(f.audio.current?.offset).toBeCloseTo(0.45);
  } else if (action === 'reselect') pick.cancel();
  else if (action === 'failure') {
    await f.clock.advance(100);
    failed.release();
    await f.clock.advance(1);
    expect(f.s.handoff).toBeNull();
  }
  expect(f.audio.current?.clip.name).toBe('A:One IL here.');
  await f.clock.advance(3800);
  const reading = action === 'takeover' ? 'B' : 'A';
  expect(f.audio.current?.clip.name).toBe(reading + ':Next NEW again.');
  f.s.skipBack('sentence');
  await f.clock.advance(601);
  expect(f.audio.current).toMatchObject({ offset: 0, clip: { name: reading + ':One NEW here.' } });
  expect(f.calls.filter(name => name === reading + ':One NEW here.')).toHaveLength(1);
  expect(f.calls.filter(name => name === reading + ':Last.')).toHaveLength(1);
});

it('keeps the original audio when a pending edit is reversed (#317)', async () => {
  const f = setup(['One IL two.', 'Three IL.']);
  f.play(); await f.clock.advance(100);
  await f.edit('IL', 'new');
  await f.clock.advance(150);
  await f.edit();
  await f.clock.advance(4000);
  expect(f.audio.current?.clip.name).toBe('A:Three IL.');
});
it('updates text prepared for a pending Voice (#317)', async () => {
  const f = setup(['Opening.', 'Three IL.']);
  f.play(); await f.clock.advance(100); f.pick(); await f.clock.advance(150);
  await f.edit('IL', 'new');
  await f.clock.advance(4000);
  expect(f.audio.current?.clip.name).toBe('B:Three new.');
});
it('keeps a matching native request through an unrelated edit (#320)', async () => {
  const f = setup(['Opening.', 'Pending.'], true), g = gate();
  f.delays.set('premium:Pending.', g.wait);
  f.play(); await f.clock.advance(150);
  await f.edit('Unrelated', 'new'); await f.clock.advance(20);
  g.release(); await f.clock.advance(1);
  expect(f.calls).toEqual(['premium:Opening.', 'premium:Pending.']);
});
it.each(['stop', 'switch'])('does not submit old speech after %s during preparation (#321)', async action => {
  const f = setup(['Opening.', 'Delayed.']), g = gate();
  f.preparing.set('Delayed.', g.wait);
  f.play(); await f.clock.advance(50);
  if (action === 'stop') f.s.end(); else f.pick();
  g.release(); await f.clock.advance(20);
  expect(f.calls).toEqual(['A:Opening.']);
});

it.each(['skip', 'pause and skip', 'jump', 'stop'])('checks the destination after worker preparation on %s (#424)', async action => {
  const clock = new VirtualClock(), audio = new FakeAudio(clock);
  const list = segments('First.', 'Second.', 'Third.', 'Fourth.', 'Last.');
  const jobs: string[] = [], posts: [number, string][] = [];
  const worker: WorkerLike = {
    onmessage: null, onerror: null, terminate() {},
    postMessage(message) {
      const { id, text } = message as { id: number; text: string };
      jobs.push(text);
      clock.setTimeout(() => worker.onmessage?.({ data: { type: 'done', id, spans: [] } }), 200);
    },
  };
  const runner = createReplacementRunner({
    createWorker: () => worker,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms), clearTimeout: handle => clock.clearTimeout(handle),
  });
  const provider = createOpenAICompatibleProvider({
    id: 'compatible', label: 'Test', baseURL: 'https://speech.invalid', model: 'tts-1',
    apiKey: '', keyRequired: false, route: 'speech',
  }, { fetch: async (_, init) => {
    const { input } = JSON.parse(String(init?.body));
    posts.push([clock.now(), input]);
    return new Response(input, { headers: { 'Content-Type': 'audio/mpeg' } });
  } });
  const remote = createRemoteInterface({
    cacheVersion: () => 'v1', getProvider: () => provider, listCatalog: async () => [],
    replacements: text => runner.run(text, [{ mode: 'regex', text: 'unused', readAs: '', matchCase: true }]),
  });
  audio.decode = async data => ({ name: await (data as Blob).text(), duration: 4 });
  const session = new EngineSession<FakeClip>({
    clock, audio, emit() {}, prefetch: () => ({ sentences: 10, requests: 3 }),
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    fetch: async (seg, v, _, onRequest, hooks) => {
      const result = await remote.getAudio(seg, v, { onRequest, ...hooks });
      return result.audio ? { audio: result.audio } : { error: result.error };
    },
  });
  const bind = { segments: list, voice: voice(), backwardStopIndex: 0, forwardStopIndex: null };
  session.bind(bind);
  session.setPaused(false);
  worker.onmessage?.({ data: { type: 'ready' } });
  await clock.advance(270);
  expect(runner.report().queued).toBe(3);
  if (action === 'stop') session.end();
  else if (action === 'jump') {
    session.bind({ ...bind, backwardStopIndex: 4, jump: true });
    session.setPaused(false);
  } else {
    if (action === 'pause and skip') session.setPaused(true);
    for (let i = 0; i < 4; i++) {
      session.skipAhead('sentence');
      await clock.advance(90);
    }
  }
  await clock.advance(800);
  expect(jobs.slice(0, 4)).toEqual(['First.', 'Second.', 'Third.', 'Fourth.']);
  if (action === 'pause and skip') {
    expect(posts).toEqual([[200, 'First.']]);
    session.setPaused(false);
    await clock.advance(201);
  }
  expect(posts.map(([, text]) => text)).toEqual(action === 'stop' ? ['First.'] : ['First.', 'Last.']);
  if (action !== 'stop') expect(audio.current?.clip.name).toBe('Last.');
  runner.dispose();
});

it.each([false, true])('checks both readers after Skip during a shared cache lookup (other reader %s, #424)', async other => {
  const g = gate();
  const shared = { pendingAudio: new Map(), cache: () => ({
    match: async () => { await g.wait; return null; }, put: async () => {},
  }) };
  const a = setup(['First.', 'Second.'], false, shared), b = setup(['First.'], false, shared);
  a.play(); await a.clock.advance(1);
  if (other) { b.play(); await b.clock.advance(1); }
  a.s.skipAhead('sentence');
  g.release();
  await a.clock.advance(10);
  expect([...a.calls, ...b.calls]).toEqual(other ? ['A:First.'] : []);
  if (other) expect(b.s.isPlaying).toBe(true);
  expect(a.s.error).toBeNull();
});

it.each([false, true])('reclaims a pending request on returning to its Segment (native %s, #424)', async native => {
  const f = setup(['First.', 'Second.'], native), g = gate();
  f.preparing.set('First.', g.wait);
  f.play();
  f.s.skipAhead('sentence');
  f.s.skipBack('sentence');
  await f.clock.advance(605);
  g.release();
  await f.clock.advance(1);
  expect(f.calls.filter(name => name.endsWith(':First.'))).toHaveLength(1);
  expect(f.audio.current?.clip.name).toMatch(/:First\.$/);
  expect(f.s.error).toBeNull();
});

it.each(['draft', 'skip'])('allows the first real Prefetch after a cancelled preparation settles (%s, #423, #424, #476)', async action => {
  const f = setup(['First.', 'Second.', 'Third.']), g = gate();
  f.preparing.set('Third.', g.wait);
  f.play(); await f.clock.advance(10);
  if (action === 'draft') {
    f.s.suspendPrefetch();
    f.s.setPaused(true);
  } else f.s.skipAhead('sentence');
  g.release(); await f.clock.advance(10);
  expect(f.calls).toEqual(['A:First.', 'A:Second.']);
  expect(f.s.store?.inflight.size).toBe(0);
  if (action === 'draft') {
    f.s.selectFromDraft(() => {
      f.s.bind({ segments: f.s.segments!, voice: f.s.voice!, backwardStopIndex: 0, forwardStopIndex: null });
      f.s.setPaused(true);
    });
    f.play();
  }
  await f.clock.advance(600);
  expect(f.calls).toEqual(['A:First.', 'A:Second.', 'A:Third.']);
  expect(f.s.store?.cached(2)?.name).toBe('A:Third.');
});

it('reuses pending preparation that is still in the new Prefetch window after Skip (#424)', async () => {
  const f = setup(['First.', 'Second.', 'Third.']), g = gate();
  f.preparing.set('Third.', g.wait);
  f.play(); await f.clock.advance(10);
  f.s.skipAhead('sentence');
  await f.clock.advance(601);
  expect(f.audio.current?.clip.name).toBe('A:Second.');
  g.release(); await f.clock.advance(1);
  expect(f.calls).toEqual(['A:First.', 'A:Second.', 'A:Third.']);
});

it('keeps previously submitted audio and allows Retry on the new foreground after Skip (#424)', async () => {
  const f = setup(['First.', 'Second.', 'Third.']), sent = gate(), preparing = gate(), fail = gate();
  f.delays.set('A:Second.', sent.wait);
  f.preparing.set('Third.', preparing.wait);
  f.play(); await f.clock.advance(10);
  f.s.skipAhead('sentence');
  f.s.skipAhead('sentence');
  sent.release(); preparing.release();
  await f.clock.advance(10);
  expect(f.calls).toEqual(['A:First.', 'A:Second.']);
  expect(f.s.store?.cached(1)?.name).toBe('A:Second.');
  f.delays.set('A:Third.', fail.wait.then(() => { throw new Error('offline'); }));
  await f.clock.advance(600);
  fail.release(); await f.clock.advance(1);
  expect(f.s.error).toBeTruthy();
  f.delays.clear();
  f.s.retry(); await f.clock.advance(1);
  expect(f.calls).toEqual(['A:First.', 'A:Second.', 'A:Third.', 'A:Third.']);
  expect(f.audio.current?.clip.name).toBe('A:Third.');
});
it('ignores obsolete speech after an edit and resume (#325)', async () => {
  const f = setup(['One IL two.']), g = gate();
  f.delays.set('A:One IL two.', g.wait);
  f.play(); await f.clock.advance(150);
  await f.edit('IL', 'new');
  f.s.setPaused(true); f.play(); await f.clock.advance(200);
  g.release(); await f.clock.advance(10);
  expect(f.audio.started.map(x => x.clip.name)).toEqual(['A:One new two.']);
});
it('remaps a stored word without synthesizing the same text twice (#326)', async () => {
  const f = setup(['Opening.', 'Three IL.']);
  f.rule('IL', 'interleukin');
  f.play(); await f.clock.advance(150);
  await f.edit('Three IL', 'Three interleukin');
  await f.clock.advance(4000);
  expect(f.calls).toHaveLength(2);
  expect(f.s.timings).toMatchObject([{ charStart: 0, charEnd: 8 }, { charStart: 0, charEnd: 8 }]);
});
it.each([32, 33])('keeps Provider timings with a replayed clip after %i Segments (#491)', async count => {
  const f = setup(['¶Three IL.', ...Array.from({ length: count - 1 }, (_, i) => (i === 26 ? '¶' : '') + 'Word ' + i + '.')]);
  f.rule('IL', 'interleukin');
  f.play(); await f.clock.advance(104100);
  expect(f.s.position).toBe(26);
  f.s.skipBack('paragraph'); await f.clock.advance(700);
  f.s.skipAhead('paragraph'); await f.clock.advance(700);
  f.s.skipAhead('paragraph'); await f.clock.advance(700);
  f.s.skipBack('paragraph'); f.s.skipBack('paragraph'); await f.clock.advance(700);
  expect(f.s.position).toBe(0);
  expect(f.s.store?.clips.size).toBe(32);
  expect(f.s.store?.timings.size).toBe(32);
  expect(f.s.timings).toMatchObject([{ charStart: 0, charEnd: 5 }, { charStart: 6, charEnd: 8 }]);
  await f.edit('Three IL', 'Three interleukin');
  expect(f.s.timings).toMatchObject([{ charStart: 0, charEnd: 8 }, { charStart: 0, charEnd: 8 }]);
  expect(f.calls.filter(c => c === 'A:Three interleukin.')).toHaveLength(1);
});

it('does not evict retained Provider timings before the next decode commits (#491)', async () => {
  const f = setup(['Three IL.', ...Array.from({ length: 32 }, (_, i) => 'Word ' + i + '.')]);
  const last = gate(), decode = f.audio.decode;
  f.audio.decode = async data => {
    const clip = await decode(data);
    if (clip.name === 'A:Word 31.') await last.wait;
    return clip;
  };
  f.rule('IL', 'interleukin');
  f.play(); await f.clock.advance(108100);
  const store = f.s.store!;
  expect(store.inflight.has(32)).toBe(true);
  expect(store.clips.has(0)).toBe(true);
  await f.edit('Three IL', 'Three interleukin');
  expect(store.timings.get(0)).toMatchObject([{ charStart: 0, charEnd: 8 }, { charStart: 0, charEnd: 8 }]);
  last.release(); await f.clock.advance(1);
  expect(store.clips.has(0)).toBe(false);
  expect(store.timings.has(0)).toBe(false);
  expect(store.timings.size).toBe(32);
});

it.each([false, true])('publishes the latest mapping only after successful decode (retry %s, #491)', async retry => {
  const f = setup(['Three IL.']), pending = gate(), decode = f.audio.decode;
  f.audio.decode = async data => {
    await pending.wait;
    if (retry) throw new Error('EncodingError');
    return decode(data);
  };
  f.rule('IL', 'interleukin');
  f.play(); await f.clock.advance(1);
  await f.edit('Three IL', 'Three interleukin');
  const store = f.s.store!;
  expect(store.timings.has(0)).toBe(false);
  pending.release(); await f.clock.advance(1);
  if (retry) {
    expect(f.s.error).toBe('unknown');
    expect(store.timings.has(0)).toBe(false);
    f.audio.decode = decode;
    f.s.retry(); await f.clock.advance(1);
  }
  expect(f.calls).toEqual(Array(retry ? 2 : 1).fill('A:Three interleukin.'));
  expect(f.s.timings).toMatchObject([{ charStart: 0, charEnd: 8 }, { charStart: 0, charEnd: 8 }]);
  f.s.end();
  expect(store.timings.size).toBe(0);
});

it('remaps original timings seeded into a text Handoff without asking for unchanged speech (#491)', async () => {
  const f = setup(['One IL here.', 'Three IL.']);
  f.rule('IL', 'interleukin');
  f.play(); await f.clock.advance(100);
  // Changing only the first sentence leaves the second one's speech intact.
  await f.edit('Three IL', 'Three interleukin');
  await f.clock.advance(1000);
  expect(f.s.handoff).toBeNull();
  await f.edit('IL', 'interleukin');
  await f.clock.advance(4000);
  expect(f.audio.current?.clip.name).toBe('A:Three interleukin.');
  expect(f.s.timings).toMatchObject([{ charStart: 0, charEnd: 5 }, { charStart: 6, charEnd: 8 }]);
  expect(f.calls.filter(c => c === 'A:Three interleukin.')).toHaveLength(1);
});

it('uses the prepared next word on Play after a paused edit (#359)', async () => {
  const f = setup(['One IL two.']);
  f.play(); await f.clock.advance(340); f.s.setPaused(true);
  await f.edit('IL', 'new');
  await f.clock.advance(500); f.play(); await f.clock.advance(10);
  expect(f.audio.current).toMatchObject({ offset: 0.4, clip: { name: 'A:One new two.' } });
});
it('sends edited text only after a draft is committed and played, including Retry (#423)', async () => {
  const f = setup(['One IL here.', 'Next IL again.']);
  f.play(); await f.clock.advance(200);
  f.s.suspendPrefetch();
  f.s.setPaused(true);
  await f.edit('IL', 'NEW');
  await f.clock.advance(500);
  expect(f.calls).toEqual(['A:One IL here.', 'A:Next IL again.']);
  f.s.selectFromDraft(() => {
    f.s.bind({ segments: f.s.segments!, voice: f.s.voice!, backwardStopIndex: 0, forwardStopIndex: null });
    f.s.setPaused(true);
  });
  await f.clock.advance(500);
  expect(f.calls).toHaveLength(2);
  const first = gate();
  f.delays.set('A:One NEW here.', first.wait.then(() => { throw new Error('offline'); }));
  f.play(); await f.clock.advance(1);
  first.release(); await f.clock.advance(1);
  expect(f.s.error).toBeTruthy();
  f.delays.clear();
  f.s.retry(); await f.clock.advance(1);
  expect(f.calls.slice(2)).toEqual(['A:One NEW here.', 'A:One NEW here.', 'A:Next NEW again.']);
  expect(f.audio.current).toMatchObject({ offset: 0, clip: { name: 'A:One NEW here.' } });
});
it.each([false, true])('counts and shares pending preparation after takeover (repeated %s, #374, #377)', async repeated => {
  const f = setup(['One two three.', 'Repeat.', repeated ? 'Repeat.' : 'Three.', 'Four.', 'Five.']);
  const g = gate();
  for (const text of ['Repeat.', 'Three.', 'Four.', 'Five.']) f.delays.set('B:' + text, g.wait);
  f.play(); await f.clock.advance(50); f.pick(); await f.clock.advance(600);
  const pending = f.calls.filter(name => name.startsWith('B:') && !name.includes('One'));
  g.release(); await f.clock.advance(1);
  expect(f.s.voice?.id).toBe('compatible::B');
  expect(pending.filter(x => x === 'B:Repeat.')).toHaveLength(1);
  expect(pending.length).toBeLessThanOrEqual(2);
});
it.each([false, true])('counts superseded speech through takeover until settlement (reject %s, #477)', async reject => {
  const f = setup(['One two three.', 'Next IL here.', 'Third.', 'Fourth.']);
  const stale = gate(), corrected = gate(), third = gate(), fourth = gate();
  let settled = 0;
  for (const [text, response] of [
    ['Next IL here.', stale], ['Next new here.', corrected], ['Third.', third], ['Fourth.', fourth],
  ] as const) {
    f.delays.set('B:' + text, response.wait.then(() => {
      settled++;
      if (response === stale && reject) throw new Error('obsolete');
    }));
  }
  f.play(); await f.clock.advance(210);
  f.pick(); await f.clock.advance(200);
  const future = () => f.calls.filter(c => c.startsWith('B:') && !c.startsWith('B:One')).map(c => c.slice(2));
  expect(future()).toEqual(['Next IL here.']);
  await f.edit('IL', 'new');
  await f.clock.advance(400);
  expect(f.s.voice?.id).toBe('compatible::B');
  expect(future()).toEqual(['Next IL here.', 'Next new here.']);
  expect(f.s.prefetchReport?.open).toBe(future().length - settled);
  stale.release(); await f.clock.advance(1);
  expect(future()).toEqual(['Next IL here.', 'Next new here.', 'Third.']);
  expect(f.s.store?.cached(1)).toBeUndefined();
  expect(f.s.prefetchReport?.open).toBe(future().length - settled);
  corrected.release(); await f.clock.advance(1);
  expect(future()).toEqual(['Next IL here.', 'Next new here.', 'Third.', 'Fourth.']);
  expect(f.s.store?.cached(1)?.name).toBe('B:Next new here.');
  expect(f.s.prefetchReport?.open).toBe(future().length - settled);
  third.release(); fourth.release(); await f.clock.advance(1);
  expect(f.s.prefetchReport?.open).toBe(0);
  await f.clock.advance(3300);
  expect(f.audio.current?.clip.name).toBe('B:Next new here.');
});

it('counts 400 ms of silent audio without using it for pace (#385)', async () => {
  const skip = 'This sentence is eight whole words long now.';
  const f = setup(['One two three four five six seven eight.', 'Nine ten eleven twelve thirteen fourteen fifteen sixteen.', skip,
    'Four.', 'Five.', 'Six.', 'Seven.']);
  f.rule(skip); f.play(); await f.clock.advance(1);
  expect(f.s.store!.remainingTime.calibration).toMatchObject({ samples: 2, audioSeconds: 8, ready: false });
  expect(f.s.remainingTime().status).toBe('estimating');
});
it('preserves an unchanged native request across a same-Voice edit of another sentence (#320)', async () => {
  const f = setup(['One IL two.', 'Pending.'], true), g = gate();
  f.delays.set('premium:Pending.', g.wait);
  f.play(); await f.clock.advance(50);
  await f.edit('IL', 'new'); await f.clock.advance(480);
  g.release(); await f.clock.advance(4500);
  expect(f.calls.filter(c => c === 'premium:Pending.')).toHaveLength(1);
  expect(f.audio.current?.clip.name).toBe('premium:Pending.');
});
it('remaps a native request still in flight without resubmitting it (#326)', async () => {
  const f = setup(['Opening.', 'Three IL.'], true), g = gate();
  f.rule('IL', 'interleukin');
  f.delays.set('premium:Three interleukin.', g.wait);
  f.play(); await f.clock.advance(150);
  await f.edit('Three IL', 'Three interleukin');
  g.release(); await f.clock.advance(4000);
  expect(f.calls).toHaveLength(2);
  expect(f.s.timings).toMatchObject([{ charStart: 0, charEnd: 8 }, { charStart: 0, charEnd: 8 }]);
});
it('does not restart obsolete audio on a later Skip after cancelling an edit (#317)', async () => {
  const f = setup(['One IL two.', 'Three IL.']);
  f.play(); await f.clock.advance(100);
  await f.edit('IL', 'new');
  f.s.setSpeed(1.5);
  await f.clock.advance(3000);
  f.s.skipBack('sentence');
  await f.clock.advance(700);
  expect(f.audio.current?.clip.name).toBe('A:One new two.');
});
it('does not play obsolete speech when an old request fails after an edit (#325)', async () => {
  const f = setup(['One IL two.']), g = gate();
  f.delays.set('A:One IL two.', g.wait.then(() => { throw new Error('obsolete'); }));
  f.play(); await f.clock.advance(150);
  await f.edit('IL', 'new');
  await f.clock.advance(200);
  g.release(); await f.clock.advance(10);
  expect(f.audio.current?.clip.name).toBe('A:One new two.');
  expect(f.s.error).toBeNull();
});
it('retries the current preparation if an obsolete Handoff answer fails (#317)', async () => {
  const f = setup(['One IL two.', 'Three IL.']), g = gate();
  f.delays.set('A:One old two.', g.wait.then(() => { throw new Error('obsolete'); }));
  f.play(); await f.clock.advance(40);
  await f.edit('IL', 'old');
  await f.clock.advance(150);
  await f.edit('IL', 'new');
  g.release();
  await f.clock.advance(500);
  expect(f.audio.current?.clip.name).toBe('A:One new two.');
});
it.each([true, false])('checks all waiting readers at submission after a cache lookup (#321, live %s)', async other => {
  const g = gate();
  let live = true, calls = 0;
  const shared = { pendingAudio: new Map(), listCatalog: async () => [], cacheVersion: () => 'v',
    cache: () => ({ match: async () => { await g.wait; return null; }, put: async () => {} }),
    getProvider: () => ({ synthesize: async () => { calls++; return { audio: new Blob(['1']) }; } } as any) };
  const request = (shouldSubmit: () => boolean) =>
    createRemoteInterface(shared).getAudio({ text: 'One two.' }, { id: 'compatible::A' }, { shouldSubmit });
  const a = request(() => live);
  const b = other ? request(() => true) : null;
  live = false;
  g.release();
  await Promise.all([a, b]);
  expect(calls).toBe(Number(other));
});
it.each(['stop', 'handoff', 'draft', 'shared', 'continue'])('rechecks OpenRouter speech after Fish discovery: %s (#427)', async action => {
  const clock = new VirtualClock(), audio = new FakeAudio(clock);
  audio.decode = async () => ({ name: 'speech', duration: 4 });
  const lookup = gate(), replacement = gate(), model = 'fish-audio/s3-pro', speaker = 'a'.repeat(32);
  const posts: string[] = [], cached: string[] = [];
  let lookups = 0;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/audio/speech/models')) return Response.json({ data: [{ id: model,
      output_modalities: [{ type: 'speech', supported_parameters: { response_format: { values: ['mp3'] } } }] }] });
    if (String(url).endsWith('/model/' + speaker)) {
      // A manual ID remains selectable after a metadata failure. Its next lookup is shared.
      if (++lookups === 1) throw Error('offline');
      await lookup.wait;
      return Response.json({ _id: speaker, title: 'Narrator', languages: ['en'], state: 'trained', type: 'tts' });
    }
    if (init?.method !== 'POST' || !String(url).endsWith('/audio/speech')) throw Error('Unexpected request');
    posts.push(JSON.parse(String(init.body)).input);
    return new Response('clip', { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  const settings = { ...DEFAULTS, openrouter: { ...DEFAULTS.openrouter, enabled: true, model, apiKey: 'fixture',
    includeManual: true, includeOfficial: false, voices: speaker } };
  const make = () => createProvider('openrouter', settings, { fetch, newRequestId: () => '', getWebSocket: () => WebSocket });
  const picked = (await make().listVoices()).find(v => v.id.endsWith(speaker))!;
  const current = voice('openrouter::' + picked.id, picked.locale);
  const shared: RemoteInterfaceDeps = { getProvider: make, listCatalog: async () => [], cacheVersion: () => 'v',
    pendingAudio: new Map(), cache: () => ({ match: async () => null, put: async key => { cached.push(key); } }) };
  const remote = createRemoteInterface(shared);
  const answers: Array<{ audio: Blob | null; error?: string }> = [];
  const session = new EngineSession<FakeClip>({ clock, audio, emit() {}, prefetch: () => ({ sentences: 5, requests: 2 }),
    fetch: async (seg, v, signal, onRequest, hooks) => {
      if (v !== current) { await replacement.wait; return { audio: null, error: 'network' }; }
      const result = await remote.getAudio(seg, v, { signal: signal as AbortSignal, onRequest, ...hooks });
      answers.push(result);
      return result.audio ? { audio: result.audio } : { audio: null, error: result.error };
    },
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
  });
  const texts = ['Hello!', 'The next sentence.'];
  session.bind({ segments: segments(...texts), voice: current, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(250);
  expect(lookups).toBe(2);
  expect(shared.pendingAudio?.size).toBe(2);
  expect(posts).toEqual([]);
  const other = action === 'shared' ? createRemoteInterface(shared).getAudio({ text: texts[0] }, current) : null;
  if (action === 'stop' || action === 'shared') session.end();
  if (action === 'draft') { session.setPaused(true); session.suspendPrefetch(); }
  if (action === 'handoff') session.prepareHandoff({ target: voice('compatible::B'), abort: new AbortController(),
    commit: () => true, notice() {}, report: { pending: 'B', stage: 'preparing', prepared: [], last: null, wordDecision: null, audioReady: [] } });
  lookup.release();
  await clock.advance(50);
  session.end();
  replacement.release();
  const expected = action === 'continue' ? texts : other ? [texts[0]] : [];
  expect(posts).toEqual(expected);
  expect(cached).toHaveLength(expected.length);
  expect(answers.filter(r => r.audio === null && r.error === 'network')).toHaveLength(2 - expected.length);
  if (other) expect((await other).audio?.size).toBe(4);
});

it('remaps the active word on an edit that reuses the current audio (#326)', async () => {
  const f = setup(['Three IL.']);
  f.rule('IL', 'interleukin');
  f.play(); await f.clock.advance(100);
  await f.edit('Three IL', 'Three interleukin');
  expect(f.calls).toEqual(['A:Three interleukin.']);
  expect(f.s.getTimestampsForSegment(f.s.currentSegment)).toMatchObject([{ charStart: 0, charEnd: 8 }, { charStart: 0, charEnd: 8 }]);
  expect(f.audio.started).toHaveLength(1);
});

it('waits for the actual Replacement decision, passing over silence without another speech request (#408)', async () => {
  const f = setup(['Omit.', 'Body.']);
  const text = gate(), body = gate();
  f.rule('Omit.');
  f.preparing.set('Omit.', text.wait);
  f.delays.set('A:Body.', body.wait);
  f.play();
  expect(f.s.waitingSegment).toBeNull();
  text.release();
  await f.clock.advance(1);
  expect(f.s.waitingSegment).toBeNull();
  await f.clock.advance(401);
  expect(f.s.waitingSegment?.text).toBe('Body.');
  expect(f.calls).toEqual(['A:Body.']);
  body.release();
  await f.clock.advance(1);
  expect(f.s.waitingSegment).toBeNull();
});

it.each(['stop', 'draft', 'shared', 'continue'])('checks Azure demand when connecting after %s (#508)', async action => {
  const clock = new VirtualClock(), audio = new FakeAudio(clock), wire = deferredAzure();
  audio.decode = async () => ({ name: 'speech', duration: 4 });
  const settings = { ...DEFAULTS, azure: { ...DEFAULTS.azure, apiKey: 'fixture' } };
  const cached: string[] = [];
  const shared: RemoteInterfaceDeps = {
    getProvider: () => createProvider('azure', settings, {
      fetch: async () => { throw Error('Unexpected HTTP request'); }, getWebSocket: wire.getWebSocket, newRequestId: () => 'request',
    }),
    listCatalog: async () => [], cacheVersion: () => '', pendingAudio: new Map(),
    cache: () => ({ match: async () => null, put: async key => { cached.push(key); } }),
  };
  const remote = createRemoteInterface(shared), current = voice('azure::en-US-AvaNeural');
  const answers: (string | undefined)[] = [];
  const session = new EngineSession<FakeClip>({
    clock, audio, emit() {}, prefetch: () => ({ sentences: 5, requests: 2 }),
    pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    fetch: async (segment, v, _, onRequest, hooks) => {
      const reply = await remote.getAudio(segment, v, { onRequest, ...hooks });
      answers.push(reply.error);
      return reply.audio ? { audio: reply.audio } : { error: reply.error };
    },
  });
  session.bind({ segments: segments('Hello!', 'Next sentence.'), voice: current, backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(250);
  expect(wire.sockets).toHaveLength(2);
  expect(wire.ssml).toEqual([]);
  const other = action === 'shared' ? createRemoteInterface(shared).getAudio({ text: 'Hello!' }, current) : null;
  if (other || action === 'stop') session.end();
  if (action === 'draft') { session.setPaused(true); session.suspendPrefetch(); }
  for (const socket of wire.sockets) { socket.onopen?.(); socket.reply(); }
  await clock.advance(1);
  session.end();
  const expected = action === 'continue' ? 2 : other ? 1 : 0;
  expect(wire.ssml).toHaveLength(expected);
  expect(cached).toHaveLength(expected);
  expect(answers.filter(error => error === 'network')).toHaveLength(2 - expected);
  if (other) {
    expect(wire.ssml[0]).toContain('Hello!');
    expect((await other).audio?.size).toBe(1);
  }
});

for (const [id, status] of [['fish', 429], ['fish', 503], ['speechify', 429], ['speechify', 503], ['cloudflare', 500]] as const) {
  it.each(['stop', 'shared', 'continue'])(id + ' retry after HTTP ' + status + ' and %s (#509)', async action => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const clock = new VirtualClock(), audio = new FakeAudio(clock), wire = refusedSpeech(id, status);
      const settings = structuredClone(DEFAULTS);
      settings.fish.apiKey = settings.speechify.apiKey = settings.cloudflare.apiToken = 'fixture';
      settings.fish.model = 's3-pro';
      settings.cloudflare.accountId = 'account';
      const v = voice({ fish: 'fish::mul/default', speechify: 'speechify::en-US/sam', cloudflare: 'cloudflare::@cf/myshell-ai/melotts/en' }[id]);
      const cached: string[] = [];
      const shared: RemoteInterfaceDeps = {
        getProvider: () => createProvider(id, settings, { fetch: wire.fetch, getWebSocket: () => WebSocket, newRequestId: () => '' }),
        listCatalog: async () => [], cacheVersion: () => '', pendingAudio: new Map(),
        cache: () => ({ match: async () => null, put: async key => { cached.push(key); } }),
      };
      const remote = createRemoteInterface(shared);
      audio.decode = async () => ({ name: 'speech', duration: 3 });
      const session = new EngineSession<FakeClip>({
        clock, audio, emit() {}, pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
        fetch: async (segment, selected, _, onRequest, hooks) => {
          const reply = await remote.getAudio(segment, selected, { onRequest, ...hooks });
          return reply.audio ? { audio: reply.audio } : { error: reply.error };
        },
      });
      const text = 'Opening sentence.';
      session.bind({ segments: segments(text), voice: v, backwardStopIndex: 0, forwardStopIndex: null });
      session.setPaused(false);
      await clock.advance(250);
      expect(wire.posts).toEqual([text]);
      const other = action === 'shared' ? createRemoteInterface(shared).getAudio({ text }, v) : null;
      if (action !== 'continue') session.end();
      await vi.advanceTimersByTimeAsync(1100);
      await clock.advance(1);
      session.end();
      if (other) expect((await other).audio?.size).toBe(1);
      expect(wire.posts).toEqual(action === 'stop' ? [text] : [text, text]);
      expect(cached).toHaveLength(action === 'stop' ? 0 : 1);
      expect(shared.pendingAudio?.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });
}

it('retries the original short sentence after a dropped JSON speech body (#511)', async () => {
  const clock = new VirtualClock(), audio = new FakeAudio(clock), requests: string[] = [];
  const provider = createProvider('local', DEFAULTS, {
    getWebSocket: () => WebSocket, newRequestId: () => '',
    fetch: async (_, init) => {
      const text = JSON.parse(String(init?.body)).input;
      requests.push(text);
      if (requests.length === 1) return new Response(new ReadableStream({ start(c) { c.error(new TypeError('offline')); } }));
      return Response.json({ audio: btoa(text) });
    },
  });
  const cache = createMemoryCache({ maxBytes: 65536 });
  const remote = createRemoteInterface({ listCatalog: async () => [], getProvider: () => provider, cache: () => cache, cacheVersion: () => '' });
  audio.decode = async data => ({ name: await (data as Blob).text(), duration: (data as Blob).size === 6444 ? 0.4 : 1 });
  const session = new EngineSession<FakeClip>({
    clock, audio, emit() {}, pauses: () => ({ sentence: { enabled: false, ms: 0 }, paragraph: { enabled: false, ms: 0 } }),
    fetch: async (segment, v, _, onRequest, hooks) => {
      const result = await remote.getAudio(segment, v, { onRequest, ...hooks });
      return result.audio ? { audio: result.audio } : { error: result.error };
    },
  });
  session.bind({ segments: segments('Hello!', 'The next sentence.'), voice: voice('local::af_bella'), backwardStopIndex: 0, forwardStopIndex: null });
  session.setPaused(false);
  await clock.advance(600);
  expect(session.error).toBe('network');
  expect(audio.started).toHaveLength(0);
  session.retry();
  await clock.advance(1);
  expect(session.error).toBeNull();
  expect(audio.current?.clip.name).toBe('Hello!');
  expect(requests.filter(text => text === 'Hello!')).toHaveLength(2);
  session.end();
});

it.each([
  { sentences: 20, requests: 3, native: false },
  { sentences: 17, requests: 3, native: false },
  { sentences: 20, requests: 1, native: true },
])('synthesizes each sentence once with no audio cache ($sentences ahead, native $native, #540)', async options => {
  const texts = Array.from({ length: 70 }, (_, i) => `Sentence number ${i}.`);
  const f = setup(texts, options.native);
  f.prefetch.sentences = options.sentences;
  f.prefetch.requests = options.requests;
  f.play();
  await f.clock.advance(281_000);
  const expected = texts.map(text => (options.native ? 'premium:' : 'A:') + text);
  expect(f.audio.started.map(source => source.clip.name)).toEqual(expected);
  expect(f.calls).toHaveLength(texts.length);
  expect(new Set(f.calls)).toEqual(new Set(expected));
});

it.each(['Skip', 'Skip and Stop', 'PDF Skip', 'Jump'])('drops unsent Voice preparation after %s (#543)', async action => {
  const f = setup(['First.', 'Second.', 'Third.', 'Fourth.', 'Last.'], false, {}, false);
  f.prefetch.sentences = 3;
  f.play();
  await f.clock.advance(100);
  const text = gate(), page = gate();
  f.preparing.set('First.', text.wait);
  f.preparing.set('Second.', text.wait);
  f.pick();
  await f.clock.advance(150);
  if (action === 'Jump') {
    f.s.bind({ segments: f.s.segments!, voice: f.s.voice!, backwardStopIndex: 4, forwardStopIndex: null, jump: true });
    f.play();
  } else {
    if (action === 'PDF Skip') {
      let checked = false;
      f.s.notePages = {
        prepare: () => checked ? undefined : page.wait.then(() => { checked = true; }),
        omitted: () => false, revision: () => 0,
      };
    }
    for (let i = 0; i < 4; i++) f.s.skipAhead('sentence');
  }
  text.release();
  await f.clock.advance(300);
  const sent = () => f.calls.filter(call => call.startsWith('B:'));
  if (action !== 'Jump') expect(sent()).toEqual([]);
  if (action === 'Skip and Stop') f.s.end();
  page.release();
  await f.clock.advance(1000);
  expect(sent()).toEqual(action === 'Skip and Stop' ? [] : ['B:Last.']);
  if (action !== 'Skip and Stop') expect(f.audio.current?.clip.name).toBe('B:Last.');
});

it('uses the new Voice request already submitted for the Skip landing (#543)', async () => {
  const f = setup(['First.', 'Second.'], false, {}, false), sent = gate();
  f.play();
  await f.clock.advance(100);
  f.delays.set('B:Second.', sent.wait);
  f.pick();
  await f.clock.advance(150);
  expect(f.calls).toContain('B:Second.');
  f.s.skipAhead('sentence');
  sent.release();
  await f.clock.advance(650);
  expect(f.calls.filter(call => call === 'B:Second.')).toHaveLength(1);
  expect(f.audio.current?.clip.name).toBe('B:Second.');
});

it.each([false, true])('only Play can reclaim Prefetch after choosing the original Voice (early Play %s, #549)', async early => {
  const f = setup(['First.', 'Second.', 'Third.']), text = gate();
  f.preparing.set('Third.', text.wait);
  f.play();
  await f.clock.advance(100);
  f.s.suspendPrefetch();
  f.s.setPaused(true);
  f.s.selectFromDraft(() => {
    f.s.bind({ segments: f.s.segments!, voice: f.s.voice!, backwardStopIndex: 0, forwardStopIndex: null });
    f.s.setPaused(true);
  });
  expect(f.calls).toEqual(['A:First.', 'A:Second.']);
  if (early) {
    f.play();
    await f.clock.advance(10);
  }
  text.release();
  await f.clock.advance(100);
  if (!early) {
    expect(f.calls).toEqual(['A:First.', 'A:Second.']);
    f.play();
    await f.clock.advance(10);
  }
  expect(f.audio.current).toMatchObject({ clip: { name: 'A:First.' }, offset: 0 });
  expect(f.calls).toEqual(['A:First.', 'A:Second.', 'A:Third.']);
});

it.each([
  { notes: 0, failure: 'decode' },
  { notes: 1, failure: 'decode' },
  { notes: 3, failure: 'network' },
])('bounds Handoff requests after $notes omitted sentences ($failure, #554)', async ({ notes, failure }) => {
  const f = setup(['First.', ...Array<string>(notes).fill('Note.'), 'Next.'], false, {}, false);
  f.s.notePages = { prepare: () => undefined, omitted: i => i > 0 && i <= notes, revision: () => 0 };
  const decode = f.audio.decode;
  f.audio.decode = async data => {
    const clip = await decode(data);
    if (failure === 'decode' && clip.name === 'B:Next.') throw new Error('undecodable');
    return clip;
  };
  f.play();
  await f.clock.advance(100);
  const failed = gate();
  if (failure === 'network') f.delays.set('B:Next.', failed.wait.then(() => { throw new Error('offline'); }));
  f.pick();
  await f.clock.advance(150);
  failed.release();
  await f.clock.advance(3000);
  expect(f.calls.filter(name => name === 'B:Next.')).toHaveLength(2);
  expect(f.s.handoff).toBeNull();
  await f.clock.advance(1000);
  expect(f.audio.current?.clip.name).toBe('A:Next.');
});

it.each([true, false])('keeps pending and decoded pieces after late PDF evidence (native %s, #565)', async native => {
  const texts = ['First', 'second', 'claim 1 done 2 now.'];
  const f = setup(texts, native), first = gate();
  const prefix = native ? 'premium:' : 'A:';
  const original = texts.join(' ');
  for (let i = 0; i < texts.length; i++) {
    Object.assign(f.s.segments![i], { openReaderOriginal: original, openReaderOffset: original.indexOf(texts[i]) });
  }
  let revision = 0;
  f.s.notePages = { prepare: () => undefined, omitted: () => false, revision: () => revision };
  f.s.bind({ segments: f.s.segments!, voice: f.s.voice!, backwardStopIndex: 0, forwardStopIndex: null, jump: true });
  f.delays.set(prefix + 'First', first.wait);
  f.play();
  await f.clock.advance(100);
  // A link on another page first identifies a marker while the opening is
  // pending. Later evidence changes the final piece after it has decoded.
  const update = (markers: number[]) => {
    revision++;
    for (let i = 0; i < texts.length; i++) Object.assign(f.s.segments![i], { openReaderFootnotes: { markers, notes: [] } });
    f.s.footnotesChanged(new Set([0, 1, 2]));
  };
  update([original.indexOf('1')]);
  first.release();
  await f.clock.advance(100);
  expect(f.calls).toContain(prefix + 'claim done 2 now.');
  update([original.indexOf('1'), original.indexOf('2')]);
  await f.clock.advance(12_000);
  expect(f.calls.filter(call => call === prefix + 'First')).toHaveLength(1);
  expect(f.calls.filter(call => call === prefix + 'second')).toHaveLength(1);
  expect(f.audio.started.map(source => source.clip.name)).toEqual(['First', 'second', 'claim done now.'].map(text => prefix + text));
});

it.each([true, false])('keeps a protected PDF marker in an outstanding request (native %s, #565)', async native => {
  const f = setup(['claim 1 done.'], native), sent = gate();
  const expected = (native ? 'premium:' : 'A:') + 'claim note one done.';
  f.rule('1', 'note one');
  f.delays.set(expected, sent.wait);
  let revision = 0;
  f.s.notePages = { prepare: () => undefined, omitted: () => false, revision: () => revision };
  f.s.bind({ segments: f.s.segments!, voice: f.s.voice!, backwardStopIndex: 0, forwardStopIndex: null, jump: true });
  f.play();
  await f.clock.advance(10);
  expect(f.calls).toEqual([expected]);
  revision++;
  Object.assign(f.s.segments![0], { openReaderFootnotes: { markers: [6], notes: [] } });
  f.s.footnotesChanged(new Set([0]));
  sent.release();
  await f.clock.advance(100);
  expect(f.calls).toEqual([expected]);
  expect(f.audio.current?.clip.name).toBe(expected);
  expect(Array.from(f.s.timings!).slice(1, 3).map(word => [word.charStart, word.charEnd])).toEqual([[6, 7], [6, 7]]);
});

it.each([false, true])('rechecks a pending Handoff against late PDF evidence (whole note %s, #565)', async whole => {
  const f = setup(['First.', 'claim 1 done.', 'Next.'], false, {}, false), sent = gate();
  const expected = 'B:claim note one done.';
  f.rule('1', 'note one');
  f.delays.set(expected, sent.wait);
  let revision = 0;
  f.s.notePages = { prepare: () => undefined, omitted: i => i === 1 && whole && revision > 0, revision: i => i === 1 ? revision : 0 };
  f.s.bind({ segments: f.s.segments!, voice: f.s.voice!, backwardStopIndex: 0, forwardStopIndex: null, jump: true });
  f.play();
  await f.clock.advance(100);
  f.pick();
  await f.clock.advance(200);
  expect(f.calls).toContain(expected);
  revision++;
  Object.assign(f.s.segments![1], { openReaderFootnotes: { markers: [6], notes: [] } });
  f.s.footnotesChanged(new Set([1]));
  sent.release();
  await f.clock.advance(4000);
  expect(f.calls.filter(name => name === expected)).toHaveLength(1);
  expect(f.audio.current?.clip.name).toBe(whole ? 'B:Next.' : expected);
});

it.each([false, true])('keeps a ready Handoff across a late failure only when Skip leaves the failed sentence (return %s, #583)', async back => {
  const f = setup(['First.', 'Second.'], false, {}, false), sent = gate();
  f.delays.set('B:First.', sent.wait.then(() => { throw new Error('offline'); }));
  f.play();
  await f.clock.advance(100);
  f.pick();
  await f.clock.advance(150);
  expect(f.calls).toContain('B:First.');
  expect(f.calls).toContain('B:Second.');
  f.s.skipAhead('sentence');
  if (back) f.s.skipBack('sentence');
  await f.clock.advance(20);
  sent.release();
  await f.clock.advance(600);
  expect(f.audio.current?.clip.name).toBe(back ? 'A:First.' : 'B:Second.');
  expect(f.calls.filter(name => name === 'B:Second.')).toHaveLength(1);
});

it.each([false, true])('distinguishes a withdrawn opening from a real failure while paused (submitted %s, #601)', async submitted => {
  const f = setup(['Opening.', 'Next.']), text = gate();
  if (submitted) f.delays.set('A:Opening.', text.wait.then(() => { throw new Error('offline'); }));
  else f.preparing.set('Opening.', text.wait);
  f.play();
  await f.clock.advance(30);
  if (!submitted) f.pick();
  await f.clock.advance(90);
  f.s.setPaused(true);
  text.release();
  await f.clock.advance(500);
  expect(f.audio.started).toHaveLength(0);
  expect(f.s.buffering).toBe(false);
  expect(f.events.of('Error')).toEqual(submitted ? ['Opening.'] : []);
  if (submitted) {
    expect(f.s.error).toBeTruthy();
    f.delays.clear();
    f.s.retry();
    f.s.setPaused(false);
    await f.clock.advance(1);
    expect(f.audio.current?.clip.name).toBe('A:Opening.');
  } else {
    expect(f.s.error).toBeNull();
    expect(f.calls).toEqual(['B:Opening.', 'B:Next.']);
    f.s.handoff!.play(f.play);
    await f.clock.advance(1);
    expect(f.audio.current?.clip.name).toBe('B:Opening.');
  }
});

// At 2× the source ends at 400 ms. With 300 ms of output latency the
// words are heard at 300 and 500 ms, even if the next source has started.
function delayedReplacement(latency: number, next = false) {
  const f = setup(next ? ['Three IL.', 'Next.'] : ['Three IL.']);
  const decode = f.audio.decode;
  f.audio.decode = async data => ({ ...await decode(data), duration: 0.8 });
  f.audio.latencySeconds = latency;
  f.s.setSpeed(2);
  f.rule('IL', 'interleukin');
  f.play();
  return { ...f, first: f.s.segments![0] };
}

it.each([
  { latency: 0, editAt: 150 },
  { latency: 0.3, editAt: 350 },
  { latency: 0.3, editAt: 425 },
  { latency: 0.3, editAt: 525 },
])('keeps the latest Replacement on the final word (latency $latency, edit at $editAt ms, #652)', async ({ latency, editAt }) => {
  const f = delayedReplacement(latency);
  const word = () => f.s.getTimestampsForSegment(f.first)?.[f.s.activeTimestampIndex!];
  await f.clock.advance(editAt);
  expect(word()?.charStart).toBe(editAt < 500 ? 0 : 6);
  await f.edit('Three IL', 'Three interleukin');
  expect(word()).toMatchObject({ charStart: 0, charEnd: 8 });
  await f.clock.advance((latency ? 550 : 350) - editAt);
  expect(word()).toMatchObject({ start: 0.4, charStart: 0, charEnd: 8 });
  await f.edit('IL', 'interleukin');
  expect(word()).toMatchObject({ start: 0.4, charStart: 6, charEnd: 8 });
  expect(f.calls).toEqual(['A:Three interleukin.']);
  expect(f.audio.started).toHaveLength(1);
  await f.clock.advance(500);
  expect(f.events.of('Complete')).toHaveLength(1);
});

it.each([false, true])('only remaps the clip still audible after the next source starts (Voice switch %s, #652)', async switchVoice => {
  const f = delayedReplacement(0.3, true);
  await f.clock.advance(150);
  if (switchVoice) f.pick();
  await f.clock.advance(275);
  expect(f.audio.current?.clip.name).toBe(switchVoice ? 'B:Next.' : 'A:Next.');
  expect(f.events.of('ActiveSegmentChange')).toEqual(['Three IL.']);
  await f.edit('Three IL', 'Three interleukin');
  await f.clock.advance(125);
  expect(f.s.getTimestampsForSegment(f.first)?.[1]).toMatchObject({
    start: 0.4, charStart: switchVoice ? 6 : 0, charEnd: 8,
  });
  expect(f.events.of('ActiveSegmentChange')).toEqual(['Three IL.']);
  expect(f.audio.started.map(source => source.at)).toEqual([0, 0.4]);
  expect(f.calls.filter(name => name === 'A:Three interleukin.')).toHaveLength(1);
  await f.clock.advance(200);
  expect(f.s.getTimestampsForSegment(f.first)?.[1]).toMatchObject({ charStart: 0, charEnd: 8 });
});
