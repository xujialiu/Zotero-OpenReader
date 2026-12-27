import { describe, expect, it, vi } from 'vitest';
import { createRemoteInterface, type NativeRemoteInterface } from '../../src/read-aloud/remote-interface';
import { SynthesisError } from '../../src/core/providers/errors';
import { createSpeechifyProvider } from '../../src/core/providers/speechify';
import { findReplacements } from '../../src/core/replacements';

const deps = { listCatalog: async () => [], cacheVersion: () => '', getProvider: () => { throw Error('unexpected synthesis'); } };
const voice = { id: 'premium', cacheVersion: 7 };
const segment = { text: 'Full sentence.' };

it.each([['IL', 'interleukin levels'], ['interleukin levels', 'IL']])('measures the refused speech after replacing %s (#373)', async (text, readAs) => {
  const iface = createRemoteInterface({
    ...deps,
    replacements: input => findReplacements(input, [{ text, readAs, matchCase: true, mode: 'exact' }]),
    getProvider: () => ({
      id: 'compatible', capabilities: { wordTimestamps: false }, listVoices: async () => [],
      synthesize: async () => { throw new SynthesisError('unknown', 'HTTP 500'); },
    }),
  });
  const answer = await iface.getAudio({ text }, { id: 'compatible::demo' });
  if (readAs === 'IL') {
    expect(answer.audio?.type).toBe('audio/wav');
    expect(answer.timestamps).toMatchObject([{ charStart: 0, charEnd: text.length }]);
  } else expect(answer.error).toBe('unknown');
});

describe('Zotero voice failures', () => {
  it('bounds native audio and account calls even when the native promises never settle (#393)', async () => {
    vi.useFakeTimers();
    try {
      const pending = () => new Promise<never>(() => {});
      const iface = createRemoteInterface({ ...deps, synthesisTimeoutMs: 10, nativeTimeoutMs: 10,
        native: () => ({ getVoices: pending, getAudio: pending, getCreditsRemaining: pending, resetCredits: pending }) });
      const results: unknown[] = [];
      const calls = [iface.getAudio(segment, voice), iface.getCreditsRemaining(), iface.resetCredits()];
      calls.forEach((call, i) => void call.then(result => { results[i] = result; }));
      await vi.advanceTimersByTimeAsync(11);
      const empty = { standardCreditsRemaining: null, premiumCreditsRemaining: null };
      expect(results).toEqual([{ audio: null, error: 'network' }, empty, empty]);
    } finally { vi.useRealTimers(); }
  });

  it('bypasses only the native cache entry that would not decode on Retry (#391)', async () => {
    const cached = new Map<string, Blob>();
    let calls = 0;
    const native: NativeRemoteInterface = {
      getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn(),
      async getAudio(input, selected) {
        const key = JSON.stringify([input, selected.id, (selected as typeof voice).cacheVersion]);
        if (!cached.has(key)) cached.set(key, new Blob([String(++calls)]));
        return { audio: cached.get(key) };
      },
    };
    const iface = createRemoteInterface({ ...deps, native: () => native });
    const other = { text: 'Another sentence.' };
    const read = async (input = segment) => (await iface.getAudio(input, voice)).audio!.text();
    expect(await read(other)).toBe('1');
    expect(await read()).toBe('2');
    await iface.forget(segment, voice);
    expect(calls).toBe(2);
    expect(await read()).toBe('3');
    expect(await read()).toBe('3');
    await iface.forget(segment, voice);
    expect(await read()).toBe('4');
    expect(await read(other)).toBe('1');
    expect(voice.cacheVersion).toBe(7);
  });
});

it('keeps native no-store responses on the original version (#391)', async () => {
  const getAudio = vi.fn(async () => ({ audio: new Blob(['private']), noStore: true }));
  const iface = createRemoteInterface({ ...deps, native: () => ({
    getAudio, getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn(),
  }) });
  await iface.getAudio(segment, voice);
  await iface.forget(segment, voice);
  await iface.getAudio(segment, voice);
  expect(getAudio).toHaveBeenLastCalledWith(segment, voice);
});

describe('Zotero speech across account changes (#524)', () => {
  it.each([true, false])('separates old and new waiters with shared native audio %s', async shared => {
    for (const error of ['daily-limit-exceeded', 'quota-exceeded']) {
      let revision = 0, pending = new Map();
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const getAudio = vi.fn(async () => ({ audio: null, error })).mockImplementationOnce(async () => {
        await held;
        return { audio: null, error };
      });
      const make = () => createRemoteInterface({
        ...deps, nativeAccountRevision: () => revision,
        sharedNativeAudio: () => shared ? { pending, remote: { getAudio } } : null,
        native: () => ({ getAudio, getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn() }),
      });
      const a = make(), b = shared ? make() : a;
      const stop = new AbortController();
      const first = a.getAudio(segment, voice, { signal: stop.signal });
      const second = b.getAudio(segment, voice);
      expect(getAudio).toHaveBeenCalledOnce();
      stop.abort();
      revision++;
      pending = new Map();
      const fresh = b.getAudio(segment, voice);
      release();
      expect((await first).error).toBe('network');
      expect((await second).error).toBe('network');
      expect((await fresh).error).toBe(error);
      expect(getAudio).toHaveBeenCalledTimes(2);
    }
  });

  it('keeps the full speech deadline and retries under the new account', async () => {
    vi.useFakeTimers();
    try {
      let revision = 0;
      const getAudio = vi.fn(async () => ({ audio: new Blob(['retry']) }))
        .mockImplementationOnce(() => new Promise<never>(() => {}));
      const reader = createRemoteInterface({
        ...deps, nativeAccountRevision: () => revision,
        native: () => ({ getAudio, getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn() }),
      });
      const first = reader.getAudio(segment, voice);
      revision++;
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await first).error).toBe('network');
      expect(await (await reader.getAudio(segment, voice)).audio?.text()).toBe('retry');
      expect(getAudio).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});

describe('native speech pending in another reader (#439)', () => {
  function readers() {
    let pending = new Map();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const getAudio = vi.fn(async () => {
      await gate;
      return { audio: new Blob(['spoken']), timestamps: [{ start: 0, end: 1, charStart: 0, charEnd: 11 }], noStore: true };
    });
    const local = vi.fn(async () => ({ audio: new Blob(['local']) }));
    const reader = (timeout?: number) => createRemoteInterface({
      ...deps, synthesisTimeoutMs: timeout,
      native: () => ({ getAudio: local, getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn() }),
      sharedNativeAudio: () => ({ pending, remote: { getAudio } }),
      replacements: text => findReplacements(text, [{ text: 'IL', readAs: 'interleukin', mode: 'exact', matchCase: true }]),
    });
    return { reader, getAudio, local, release, changeAccount() { pending = new Map(); } };
  }

  it('shares only outstanding speech and restores each document’s own word offsets', async () => {
    const f = readers(), a = f.reader(), b = f.reader();
    const first = a.getAudio({ text: 'IL' }, voice);
    const second = b.getAudio({ text: 'interleukin' }, { ...voice });
    f.release();
    const [short, long] = await Promise.all([first, second]);
    expect(f.getAudio).toHaveBeenCalledOnce();
    expect(f.local).not.toHaveBeenCalled();
    expect(short.timestamps).toMatchObject([{ charEnd: 2 }]);
    expect(long.timestamps).toMatchObject([{ charEnd: 11 }]);
    expect(await long.audio?.text()).toBe('spoken');
    await b.getAudio({ text: 'IL' }, voice);
    expect(f.getAudio).toHaveBeenCalledTimes(2);
  });

  it('separates accounts, Voices, versions, Languages, text and samples', async () => {
    const f = readers(), a = f.reader(), b = f.reader();
    const first = a.getAudio(segment, voice);
    const requests = [
      b.getAudio(segment, { ...voice, id: 'other' }),
      b.getAudio(segment, { ...voice, cacheVersion: 8 }),
      b.getAudio(segment, { ...voice, locale: 'en' }),
      b.getAudio({ text: 'Other.' }, voice),
      b.getAudio('sample', voice),
    ];
    f.changeAccount();
    requests.push(b.getAudio(segment, voice));
    f.release();
    await Promise.all([first, ...requests]);
    expect(f.getAudio).toHaveBeenCalledTimes(6);
    expect(f.local).toHaveBeenCalledExactlyOnceWith('sample', voice);
  });

  it('leaves the second waiter running when the first cancels', async () => {
    const f = readers(), controller = new AbortController();
    const first = f.reader().getAudio(segment, voice, { signal: controller.signal });
    const second = f.reader().getAudio({ ...segment }, voice);
    controller.abort();
    f.release();
    expect((await first).error).toBe('network');
    expect(await (await second).audio?.text()).toBe('spoken');
    expect(f.getAudio).toHaveBeenCalledOnce();
  });

  it('releases a shared timeout or rejection for an explicit retry', async () => {
    vi.useFakeTimers();
    try {
      const f = readers(), a = f.reader(20), b = f.reader(20);
      const first = a.getAudio(segment, voice), second = b.getAudio(segment, voice);
      await vi.advanceTimersByTimeAsync(21);
      expect((await first).error).toBe('network');
      expect((await second).error).toBe('network');
      f.getAudio.mockRejectedValueOnce(new Error('unavailable'));
      expect((await b.getAudio(segment, voice)).error).toBe('unknown');
      f.release();
      expect(await (await a.getAudio(segment, voice)).audio?.text()).toBe('spoken');
      expect(f.getAudio).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });
});

it('keeps native calls local when no safe shared target is available (#439)', async () => {
  const getAudio = vi.fn(async () => ({ audio: new Blob(['local']) }));
  const reader = () => createRemoteInterface({
    ...deps, sharedNativeAudio: () => null,
    native: () => ({ getAudio, getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn() }),
  });
  const a = reader(), b = reader();
  await Promise.all([a.getAudio(segment, voice), a.getAudio(segment, voice), b.getAudio(segment, voice)]);
  expect(getAudio).toHaveBeenCalledTimes(2);
});

it('plays expanded Speechify text without submitting its trailing separator (#514)', async () => {
  const posts: string[] = [];
  const provider = createSpeechifyProvider({ apiKey: 'fixture' }, {
    wait: async () => {},
    fetch: async (_, init) => {
      const input = JSON.parse(String(init?.body)).input;
      posts.push(input);
      if (input === '* * *') return new Response(null, { status: 502 });
      return Response.json({ audio_format: 'pcm', audio_data: 'AQI=',
        speech_marks: { chunks: [{ value: 'interleukin', start_time: 0, end_time: 120 }] } });
    },
  });
  const remote = createRemoteInterface({
    ...deps, getProvider: () => provider,
    replacements: text => findReplacements(text, [{ text: 'IL', readAs: 'interleukin six', matchCase: true, mode: 'exact' }]),
  });
  const text = 'IL '.repeat(125) + '* * *';
  const answer = await remote.getAudio({ text }, { id: 'speechify::en-US/sam' });
  expect(posts).toEqual(['interleukin six '.repeat(125)]);
  expect(answer.speechText).toBe(posts[0] + '* * *');
  expect(answer.audio?.type).toBe('audio/wav');
  expect([...new Uint8Array(await answer.audio!.arrayBuffer()).slice(44)]).toEqual([1, 2]);
  expect(answer.timestamps).toEqual([{ start: 0, end: 0.12, charStart: 0, charEnd: 2 }]);
});
