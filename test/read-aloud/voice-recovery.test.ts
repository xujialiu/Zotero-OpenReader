import { describe, expect, it, vi } from 'vitest';
import { createRemoteInterface, type NativeRemoteInterface } from '../../src/read-aloud/remote-interface';
import { SynthesisError } from '../../src/core/providers/errors';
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
