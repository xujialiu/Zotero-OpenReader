import { describe, expect, it, vi } from 'vitest';
import {
  createZoteroVoiceService,
  parseZoteroVoices,
  type ZoteroTTSClient,
} from '../../src/read-aloud/zotero-voices';

const RESPONSE = {
  standard: [
    {
      voices: { 'std-ava': { label: 'Ava' }, 'std-andrew': { label: 'Andrew' } },
      locales: { 'en-US': ['std-ava', 'std-andrew'], 'de-DE': ['std-ava'] },
      segmentGranularity: 'sentence',
      cacheVersion: '7',
      creditsPerMinute: 1,
    },
  ],
  premium: [
    {
      voices: { 'prm-aria': { label: 'Aria' } },
      locales: { 'en-US': { default: ['prm-aria'], other: [] }, 'fr-FR': { default: ['prm-aria'] } },
      segmentGranularity: 'sentence',
      cacheVersion: '7',
    },
  ],
};

describe('parseZoteroVoices', () => {
  it('flattens one entry per voice and locale, with the tier and the label', () => {
    expect(parseZoteroVoices(RESPONSE)).toEqual([
      { id: 'std-ava', label: 'Ava', locale: 'en-US', tier: 'standard', creditsPerMinute: 1 },
      { id: 'std-andrew', label: 'Andrew', locale: 'en-US', tier: 'standard', creditsPerMinute: 1 },
      { id: 'std-ava', label: 'Ava', locale: 'de-DE', tier: 'standard', creditsPerMinute: 1 },
      { id: 'prm-aria', label: 'Aria', locale: 'en-US', tier: 'premium' },
      { id: 'prm-aria', label: 'Aria', locale: 'fr-FR', tier: 'premium' },
    ]);
  });

  it('reads the { default, other } locale form, and tolerates either half missing', () => {
    const parsed = parseZoteroVoices({
      premium: [
        {
          voices: { a: { label: 'A' }, b: { label: 'B' } },
          locales: { 'en-US': { other: ['a'] }, 'de-DE': { default: ['b'] } },
        },
      ],
    });
    expect(parsed.map((v) => `${v.id}:${v.locale}`)).toEqual(['a:en-US', 'b:de-DE']);
  });

  it('ignores tiers that are not Zotero’s own cloud tiers', () => {
    const withLocal = { ...RESPONSE, local: [{ voices: { x: { label: 'X' } }, locales: { 'en-US': ['x'] } }] };
    expect(parseZoteroVoices(withLocal).some((v) => v.id === 'x')).toBe(false);
  });

  it('drops ids the config does not describe', () => {
    const parsed = parseZoteroVoices({
      standard: [{ voices: { a: { label: 'A' } }, locales: { 'en-US': ['a', 'gone'] } }],
    });
    expect(parsed.map((v) => v.id)).toEqual(['a']);
  });

  it('falls back to the id when a voice has no label', () => {
    const parsed = parseZoteroVoices({ standard: [{ voices: { a: {} }, locales: { 'en-US': ['a'] } }] });
    expect(parsed[0].label).toBe('a');
  });

  it('lists a voice once per locale, however often the config repeats it', () => {
    const parsed = parseZoteroVoices({
      standard: [{ voices: { a: { label: 'A' } }, locales: { 'en-US': { default: ['a'], other: ['a'] } } }],
    });
    expect(parsed).toHaveLength(1);
  });

  // What a minute of the voice costs, for the settings' Unlimited (issue
  // #159): Premium's voices come at 10 and 30, so the price is the config's
  it('keeps each voice’s price per minute where the config gives a number', () => {
    const parsed = parseZoteroVoices({
      premium: [
        { creditsPerMinute: 10, voices: { a: { label: 'A' } }, locales: { 'en-US': ['a'] } },
        { creditsPerMinute: 30, voices: { b: { label: 'B' } }, locales: { 'en-US': ['b'] } },
        { creditsPerMinute: 'ten', voices: { c: { label: 'C' } }, locales: { 'en-US': ['c'] } },
      ],
    });
    expect(parsed.map((v) => [v.id, v.creditsPerMinute])).toEqual([
      ['a', 10],
      ['b', 30],
      ['c', undefined],
    ]);
    expect('creditsPerMinute' in parsed[2]).toBe(false);
  });

  it('survives a response of any other shape instead of throwing', () => {
    expect(parseZoteroVoices(undefined)).toEqual([]);
    expect(parseZoteroVoices('nope')).toEqual([]);
    expect(parseZoteroVoices({ standard: 'nope' })).toEqual([]);
    expect(parseZoteroVoices({ standard: [null, {}, { locales: 3 }] })).toEqual([]);
  });
});

function fakeClient(overrides: Partial<ZoteroTTSClient> = {}): ZoteroTTSClient {
  return {
    getReadAloudVoices: vi.fn(async () => ({ voices: RESPONSE })),
    getReadAloudAudio: vi.fn(async () => ({ audio: new Blob(['zotero-audio'], { type: 'audio/mpeg' }) })),
    ...overrides,
  };
}

describe('createZoteroVoiceService', () => {
  it('lists the voices Zotero’s own client returns', async () => {
    const client = fakeClient();
    const service = createZoteroVoiceService({ client: async () => client });
    const voices = await service.listVoices();
    expect(voices).toHaveLength(5);
    expect(voices[0]).toEqual({ id: 'std-ava', label: 'Ava', locale: 'en-US', tier: 'standard', creditsPerMinute: 1 });
  });

  it('has no voices when Zotero offers no client', async () => {
    const service = createZoteroVoiceService({ client: async () => null });
    expect(await service.listVoices()).toEqual([]);
  });

  it('reports the error Zotero’s client returns instead of an empty list', async () => {
    const client = fakeClient({ getReadAloudVoices: async () => ({ error: 'network' }) });
    const service = createZoteroVoiceService({ client: async () => client });
    await expect(service.listVoices()).rejects.toThrow(/network/);
  });

  it('gives up on a listing that never answers', async () => {
    const client = fakeClient({ getReadAloudVoices: () => new Promise(() => {}) });
    const service = createZoteroVoiceService({ client: async () => client, timeoutMs: 5 });
    await expect(service.listVoices()).rejects.toThrow(/did not answer/i);
  });

  it('reads the account’s credits per tier, null where Zotero gives no figure (issue #111)', async () => {
    const client = { ...fakeClient(), getReadAloudCreditsRemaining: vi.fn(async () => ({ standardCreditsRemaining: 1234, premiumCreditsRemaining: null })) };
    const service = createZoteroVoiceService({ client: async () => client });
    expect(await service.credits()).toEqual({ standard: 1234, premium: null });
    expect(await createZoteroVoiceService({ client: async () => null }).credits()).toEqual({ standard: null, premium: null });
    // A client from before the call, or one answering nonsense
    expect(await createZoteroVoiceService({ client: async () => fakeClient() }).credits()).toEqual({ standard: null, premium: null });
    const odd = { ...fakeClient(), getReadAloudCreditsRemaining: vi.fn(async () => ({ standardCreditsRemaining: 'many' })) };
    expect(await createZoteroVoiceService({ client: async () => odd }).credits()).toEqual({ standard: null, premium: null });
  });

  it('samples a voice through Zotero’s own sample endpoint', async () => {
    const client = fakeClient();
    const service = createZoteroVoiceService({ client: async () => client });
    const audio = await service.sample('std-ava');
    expect(client.getReadAloudAudio).toHaveBeenCalledWith('sample', 'std-ava');
    expect(await audio.text()).toBe('zotero-audio');
  });

  it('moves the audio into the plugin’s own compartment', async () => {
    const adoptAudio = vi.fn(async () => new Blob(['adopted'], { type: 'audio/mpeg' }));
    const service = createZoteroVoiceService({ client: async () => fakeClient(), adoptAudio });
    expect(await (await service.sample('std-ava')).text()).toBe('adopted');
    expect(adoptAudio).toHaveBeenCalledOnce();
  });

  it('reports a sample that failed or came back without audio', async () => {
    const failing = createZoteroVoiceService({
      client: async () => fakeClient({ getReadAloudAudio: async () => ({ audio: null, error: 'quota-exceeded' }) }),
    });
    await expect(failing.sample('std-ava')).rejects.toThrow(/quota-exceeded/);
    const empty = createZoteroVoiceService({ client: async () => fakeClient({ getReadAloudAudio: async () => ({}) }) });
    await expect(empty.sample('std-ava')).rejects.toThrow(/no audio/i);
  });

  it('says so when there is no client to sample with', async () => {
    const service = createZoteroVoiceService({ client: async () => null });
    await expect(service.sample('std-ava')).rejects.toThrow(/Zotero/);
  });
});

describe('Zotero account deadlines (#440)', () => {
  it('times out all three lookups and sends nothing when the client finally arrives', async () => {
    vi.useFakeTimers();
    try {
      const client = fakeClient({ getReadAloudCreditsRemaining: vi.fn() });
      let release!: (value: ZoteroTTSClient) => void;
      const pending = new Promise<ZoteroTTSClient>(resolve => { release = resolve; });
      const service = createZoteroVoiceService({ client: () => pending, timeoutMs: 20 });
      const errors: string[] = [];
      const results = Promise.all([service.listVoices(), service.credits(), service.sample('std-ava')]
        .map(call => call.catch(error => { errors.push(error.message); })));
      await vi.advanceTimersByTimeAsync(21);
      const failed = errors.length;
      release(client);
      await results;
      expect(failed).toBe(3);
      expect(errors.every(message => message.includes('did not answer'))).toBe(true);
      expect(client.getReadAloudVoices).not.toHaveBeenCalled();
      expect(client.getReadAloudCreditsRemaining).not.toHaveBeenCalled();
      expect(client.getReadAloudAudio).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('uses one deadline for acquisition, native reply and sample conversion', async () => {
    vi.useFakeTimers();
    try {
      const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
      const client = fakeClient({ getReadAloudVoices: async () => { await wait(12); return { voices: RESPONSE }; } });
      const service = createZoteroVoiceService({
        timeoutMs: 20, client: async () => { await wait(12); return client; },
        adoptAudio: async () => { await wait(12); return new Blob(['sample']); },
      });
      const calls = Promise.allSettled([service.listVoices(), service.sample('std-ava'), service.credits()]);
      await vi.advanceTimersByTimeAsync(30);
      const [list, sample, credits] = await calls;
      expect(list.status).toBe('rejected');
      expect(sample.status).toBe('rejected');
      expect(credits).toEqual({ status: 'fulfilled', value: { standard: null, premium: null } });
    } finally { vi.useRealTimers(); }
  });
});
