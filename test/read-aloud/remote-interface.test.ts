import { describe, expect, it, vi } from 'vitest';
import { createMemoryCache } from '../../src/core/memory-cache';
import { createFishSpeechProvider } from '../../src/core/providers/fishspeech';
import { audioSetup, DEFAULTS } from '../../src/core/settings';
import { ShortInputRefusal, SynthesisError } from '../../src/core/providers/errors';
import type { TTSProvider } from '../../src/core/providers/types';
import { createRemoteInterface, SAMPLE_TEXT, SILENT_PAUSE_MS, TINY_SEGMENT_CHARS, WHOLE_SEGMENT_END_SECONDS } from '../../src/read-aloud/remote-interface';
import { encodeVoiceId } from '../../src/read-aloud/voice-catalog';

function fakeProvider(overrides: Partial<TTSProvider> = {}): TTSProvider {
  return {
    id: 'compatible',
    capabilities: { wordTimestamps: false },
    listVoices: async () => [{ id: 'alloy', label: 'Alloy', locale: 'en-US' }],
    synthesize: async () => ({ audio: new Blob(['audio']) }),
    ...overrides,
  } as TTSProvider;
}

function deps(provider = fakeProvider()) {
  return {
    listCatalog: async () => [{ provider: 'compatible' as const, voices: await provider.listVoices() }],
    getProvider: () => provider,
    cacheVersion: () => 'v1',
  };
}

const voice = { id: encodeVoiceId('compatible', 'alloy') };

describe('speech requested from two readers (#302)', () => {
  it('joins a pending sentence and maps the shared timing to each document', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const synthesize = vi.fn(async () => {
      await gate;
      return { audio: new Blob(['audio']), timestamps: [{ start: 0, end: 1, charStart: 0, charEnd: 6 }] };
    });
    const cache = createMemoryCache({ maxBytes: 1024 });
    const shared = { ...deps(fakeProvider({ synthesize })), pendingAudio: new Map(), cache: () => cache };
    const first = createRemoteInterface({ ...shared, replacements: () => ({
      spans: [{ from: 0, to: 3, text: 'Doctor', row: 0 }],
    }) });
    const second = createRemoteInterface(shared);
    const submitted = vi.fn();
    const source = first.getAudio({ text: 'Dr. Smith' }, voice, { onRequest: submitted });
    await vi.waitFor(() => expect(synthesize).toHaveBeenCalledOnce());
    const target = second.getAudio({ text: 'Doctor Smith' }, voice, { onRequest: submitted });
    const held = second.getAudio({ text: 'Doctor Smith' }, voice, { held: true });
    release();
    const [a, b, c] = await Promise.all([source, target, held]);
    expect(synthesize).toHaveBeenCalledOnce();
    expect(submitted).toHaveBeenCalledTimes(2);
    expect(a.timestamps).toEqual([{ start: 0, end: 1, charStart: 0, charEnd: 3 }]);
    expect(b.timestamps).toEqual([{ start: 0, end: 1, charStart: 0, charEnd: 6 }]);
    expect(c.audio).toBe(b.audio);
    await second.getAudio({ text: 'Doctor Smith' }, voice);
    expect(synthesize).toHaveBeenCalledOnce();
  });

  it('releases failed requests for retry and separates distinct Models', async () => {
    let fail!: (reason: Error) => void;
    const failure = new Promise<never>((_, reject) => { fail = reject; });
    const synthesize = vi.fn(async () => ({ audio: new Blob(['audio']) }))
      .mockImplementationOnce(() => failure);
    const shared = { ...deps(fakeProvider({ synthesize })), pendingAudio: new Map() };
    const first = createRemoteInterface(shared);
    const second = createRemoteInterface(shared);
    const changed = createRemoteInterface({ ...shared, cacheVersion: () => 'another-model' });
    const segment = { text: 'An ordinary sentence.' };
    const a = first.getAudio(segment, voice);
    const b = second.getAudio(segment, voice);
    expect((await changed.getAudio(segment, voice)).audio).not.toBeNull();
    fail(new SynthesisError('network', 'offline'));
    expect((await a).error).toBe('network');
    expect((await b).error).toBe('network');
    expect((await second.getAudio(segment, voice)).audio).not.toBeNull();
    expect(synthesize).toHaveBeenCalledTimes(3);
  });
});

it('notifies startup listeners only when a shared cache miss reaches synthesis', async () => {
  let release!: () => void;
  const lookup = new Promise<void>(resolve => { release = resolve; });
  const cache = createMemoryCache({ maxBytes: 1024 });
  const synthesize = vi.fn(async () => ({ audio: new Blob(['audio']) }));
  const iface = createRemoteInterface({ ...deps(fakeProvider({ synthesize })), cache: () => ({
    match: async key => { await lookup; return cache.match(key); },
    put: (key, value) => cache.put(key, value),
  }) });
  const segment = { text: 'A shared first sentence.' };
  const submitted = vi.fn(() => expect(synthesize).toHaveBeenCalledOnce());
  const first = iface.getAudio(segment, voice, { onRequest: submitted });
  const second = iface.getAudio(segment, voice, { onRequest: submitted });
  await Promise.resolve();
  expect(submitted).not.toHaveBeenCalled();
  release();
  await Promise.all([first, second]);
  expect(submitted).toHaveBeenCalledTimes(2);
  await iface.getAudio(segment, voice, { onRequest: submitted });
  expect(submitted).toHaveBeenCalledTimes(2);
  expect(synthesize).toHaveBeenCalledOnce();
});

describe('voice preparation cancellation', () => {
  it('does not abort ordinary playback of the same voice and text', async () => {
    let preparation: AbortSignal | undefined;
    const calls: { signal: AbortSignal; finish(result: any): void }[] = [];
    const provider = fakeProvider({ synthesize: (_text, options) => new Promise(resolve => {
      calls.push({ signal: options.signal, finish: resolve });
    }) });
    const iface = createRemoteInterface({ ...deps(provider), newAbortController: () => new AbortController() });
    const ordinary = iface.getAudio({ text: 'An ordinary playback sentence.' }, voice);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const request = new AbortController(); preparation = request.signal;
    const pending = iface.getAudio({ text: 'An ordinary playback sentence.' }, voice, { signal: preparation });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    request.abort(); expect((await pending).audio).toBeNull();
    expect(calls[0].signal.aborted).toBe(false); expect(calls[1].signal.aborted).toBe(true);
    calls[0].finish({ audio: new Blob(['original']) }); expect((await ordinary).audio?.size).toBe(8);
    calls[1].finish({ audio: new Blob(['discarded']) });
  });
  it('aborts abandoned synthesis without caching its late result', async () => {
    const request = new AbortController();
    let synthesisSignal: AbortSignal | undefined;
    let finish!: (result: any) => void;
    const put = vi.fn(), synthesize = vi.fn((_text, options) => {
      synthesisSignal = options.signal;
      return new Promise<any>(resolve => { finish = resolve; });
    });
    const iface = createRemoteInterface({ ...deps(fakeProvider({ synthesize })),
      newAbortController: () => new AbortController(),
      cache: () => ({ match: async () => null, put }) });
    const result = iface.getAudio({ text: 'The sentence being prepared.' }, voice, { signal: request.signal });
    await vi.waitFor(() => expect(synthesize).toHaveBeenCalledOnce());
    request.abort();
    expect(synthesisSignal?.aborted).toBe(true);
    expect((await result).audio).toBeNull();
    finish({ audio: new Blob(['late audio']) }); await new Promise(resolve => setTimeout(resolve, 0));
    expect(put).not.toHaveBeenCalled(); expect(synthesize).toHaveBeenCalledOnce();
  });
});

describe('getVoices', () => {
  it('returns a catalog with null credits, so no quota UI appears', async () => {
    const result = await createRemoteInterface(deps()).getVoices();
    expect(result.standardCreditsRemaining).toBeNull();
    expect(result.premiumCreditsRemaining).toBeNull();
    expect(result.error).toBeUndefined();
    expect(result.voices!.local).toHaveLength(1);
    expect(result.voices!.standard).toBeUndefined();
  });

  // Our voices carry no marker at all (issue #9) and no provider prefix:
  // the provider is the entry the voice sits under in the player's first
  // dropdown (read-aloud/provider-tiers.ts, issue #110), and Zotero's own
  // Local voices are no longer listed beside them (system-voices.ts, issue #17)
  it('publishes the plugin’s voices under their own bare labels', async () => {
    const labelOf = (result: any) => (Object.values((result.voices!.local as any[])[0].voices)[0] as { label: string }).label;
    expect(labelOf(await createRemoteInterface(deps()).getVoices())).toBe('Alloy');
  });

  // The "offer only favorites" switch: the ids come from the voice browser's
  // hearts; with none marked (deps return null) everything is published.
  it('publishes only the favorite voices while the switch is on', async () => {
    const provider = fakeProvider({
      listVoices: async () => [
        { id: 'alloy', label: 'Alloy', locale: 'en-US' },
        { id: 'echo', label: 'Echo', locale: 'en-US' },
      ],
    });
    const favorite = encodeVoiceId('compatible', 'echo');
    const result = await createRemoteInterface({ ...deps(provider), getFavoriteVoices: () => [favorite] }).getVoices();
    const configs = result.voices!.local as { voices: Record<string, unknown> }[];
    expect(configs).toHaveLength(1);
    expect(Object.keys(configs[0].voices)).toEqual([favorite]);
    const all = await createRemoteInterface({ ...deps(provider), getFavoriteVoices: () => null }).getVoices();
    expect(all.voices!.local).toHaveLength(2);
  });

  it('reports an error field instead of throwing when listing fails', async () => {
    const failing = {
      ...deps(),
      listCatalog: async () => {
        throw new SynthesisError('network');
      },
    };
    const result = await createRemoteInterface(failing).getVoices();
    expect(result.error).toBe('network');
    expect(result.voices).toBeUndefined();
  });

  // Issue #35: memory-sync plans the remembered voice against the very list
  // a reader is about to receive — trimmed as it is — and names a voice the
  // favorites trimmed out from the untrimmed one beside it
  it('hands the final list to onVoicesListed right before returning it, with the untrimmed list beside it', async () => {
    const provider = fakeProvider({
      listVoices: async () => [
        { id: 'alloy', label: 'Alloy', locale: 'en-US' },
        { id: 'echo', label: 'Echo', locale: 'en-US' },
      ],
    });
    const alloy = encodeVoiceId('compatible', 'alloy');
    const echo = encodeVoiceId('compatible', 'echo');
    const onVoicesListed = vi.fn();
    await createRemoteInterface({ ...deps(provider), getFavoriteVoices: () => [echo], onVoicesListed }).getVoices();
    expect(onVoicesListed).toHaveBeenCalledTimes(1);
    expect(onVoicesListed).toHaveBeenCalledWith({
      offered: [{ id: echo, language: 'en-US', tier: 'local', label: 'Echo' }],
      published: [
        { id: alloy, language: 'en-US', tier: 'local', label: 'Alloy' },
        { id: echo, language: 'en-US', tier: 'local', label: 'Echo' },
      ],
      unlisted: [],
    });
  });

  // Issue #179: a document voice of a provider that could not list is not one that is gone
  it('names the providers whose voices could not be listed, the favorites trim notwithstanding', async () => {
    const onVoicesListed = vi.fn();
    const echo = encodeVoiceId('compatible', 'echo');
    await createRemoteInterface({
      ...deps(),
      listCatalog: async () => [
        { provider: 'compatible' as const, voices: [{ id: 'echo', label: 'Echo', locale: 'en-US' }] },
        { provider: 'compatible' as const, voices: [], failure: { reason: 'unreachable' as const, detail: 'fetch failed' } },
        { provider: 'azure' as const, voices: [], failure: { reason: 'key' as const, detail: 'HTTP 401' } },
        // Fish Audio with no list fetched this session answers with Default and a stale notice (fish.ts listVoices)
        { provider: 'fish' as const, voices: [{ id: 'mul/default', label: 'Default', locale: 'mul' }], notices: [{ kind: 'stale' as const, detail: 'cannot reach api.fish.audio' }] },
        { provider: 'speechify' as const, voices: [], notices: [{ kind: 'limited' as const }] },
      ],
      getFavoriteVoices: () => [echo],
      onVoicesListed,
    }).getVoices();
    expect(onVoicesListed.mock.calls[0][0].unlisted).toEqual([
      { provider: 'compatible', reason: 'unreachable' },
      { provider: 'azure', reason: 'key' },
      { provider: 'fish', reason: 'unreachable' },
    ]);
  });

  it('logs a hook that throws and returns the list all the same', async () => {
    const log = vi.fn();
    const result = await createRemoteInterface({
      ...deps(),
      log,
      onVoicesListed: () => {
        throw new Error('boom');
      },
    }).getVoices();
    expect(result.voices!.local).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('getAudio', () => {
  // The plugin sandbox's global whitelist has no AbortController — reaching
  // for it as a bare global threw "AbortController is not defined" on every
  // synthesis in a real Zotero, while getVoices (which never needed one)
  // worked. The signal must come from an injected factory, exactly as the
  // WebSocket constructor does.
  it('does not touch the AbortController global', async () => {
    const original = globalThis.AbortController;
    // @ts-expect-error — simulating the plugin sandbox, which lacks it
    delete globalThis.AbortController;
    try {
      const synthesize = vi.fn(async () => ({ audio: new Blob(['bytes']) }));
      const iface = createRemoteInterface(deps(fakeProvider({ synthesize })));
      const result = await iface.getAudio({ text: 'Hello' }, voice);
      expect(result.error).toBeUndefined();
      expect(await result.audio!.text()).toBe('bytes');
    } finally {
      globalThis.AbortController = original;
    }
  });

  // Providers build their Blob inside the plugin sandbox. In Zotero it must be
  // re-created in the chrome window BEFORE it is cached or returned, because a
  // sandbox-owned Blob reaching the Cache API's IO thread trips a Gecko release
  // assert and takes the whole process down. Pin that the adopter sees the
  // provider's Blob and that both the cache and the caller get the adopted one.
  it('routes the audio through adoptAudio before caching and before returning it', async () => {
    const original = new Blob(['from-provider']);
    const adopted = new Blob(['adopted']);
    const adoptAudio = vi.fn(() => adopted);
    const put = vi.fn(async () => {});
    const iface = createRemoteInterface({
      ...deps(fakeProvider({ synthesize: async () => ({ audio: original }) })),
      adoptAudio,
      cache: () => ({ match: async () => null, put }),
    });

    const result = await iface.getAudio({ text: 'Hello' }, voice);

    expect(adoptAudio).toHaveBeenCalledWith(original);
    expect(result.audio).toBe(adopted);
    expect((put as any).mock.calls[0][1].audio).toBe(adopted);
  });

  // The interface is built once per reader (src/index.ts startHijack), so a
  // cache handed over as a value would freeze the setting for every tab that
  // is already open.
  it('asks for the cache on every call, so the setting reaches an open reader', async () => {
    const put = vi.fn(async () => {});
    const cache = vi.fn(() => ({ match: async () => null, put }));
    const iface = createRemoteInterface({ ...deps(), cache });

    await iface.getAudio({ text: 'Hello' }, voice);
    expect(cache).toHaveBeenCalled();
    expect(put).toHaveBeenCalledTimes(1);

    // Switched off between the two calls: nothing is stored any more
    cache.mockReturnValue(undefined as any);
    await iface.getAudio({ text: 'A different sentence' }, voice);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('reuses Compatible audio after an unrelated setting changes and refreshes it for a new Compatible model', async () => {
    const settings = structuredClone(DEFAULTS);
    const provider = fakeProvider({ synthesize: vi.fn(async () => ({ audio: new Blob(['audio']) })) });
    const cache = createMemoryCache({ maxBytes: 1024 });
    const iface = createRemoteInterface({ ...deps(provider), cache: () => cache, cacheVersion: id => audioSetup(settings, id) });
    const read = () => iface.getAudio({ text: 'Read the same sentence.' }, voice);
    await read();
    settings.fishspeech.baseURL = 'http://new.example';
    await read();
    expect(provider.synthesize).toHaveBeenCalledTimes(1);
    settings['compatible'].model += '-changed';
    await read();
    expect(provider.synthesize).toHaveBeenCalledTimes(2);
  });

  it('reuses a Fish Speech sentence only on the server that made it (#222)', async () => {
    const settings = { ...DEFAULTS, fishspeech: { ...DEFAULTS.fishspeech, baseURL: 'http://a.test' } };
    const fetch = vi.fn(async (url: RequestInfo | URL) => new Response(new URL(String(url)).hostname));
    const cache = createMemoryCache({ maxBytes: 1024 });
    const iface = createRemoteInterface({
      ...deps(),
      getProvider: () => createFishSpeechProvider({ baseURL: settings.fishspeech.baseURL }, { fetch }),
      cacheVersion: provider => audioSetup(settings, provider),
      cache: () => cache,
    });
    const read = async () => {
      const result = await iface.getAudio({ text: 'Read the same sentence.' }, { id: encodeVoiceId('fishspeech', 'bella') });
      return result.audio?.text();
    };

    expect(await read()).toBe('a.test');
    expect(await read()).toBe('a.test');
    settings.mimo = { ...settings.mimo, model: 'unrelated' };
    expect(await read()).toBe('a.test');
    settings.fishspeech.baseURL = 'http://b.test';
    expect(await read()).toBe('b.test');
    expect(await read()).toBe('b.test');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['http://a.test/v1/tts', 'http://b.test/v1/tts']);
  });

  it('passes the signal from the injected factory to the provider', async () => {
    const controller = new AbortController();
    const synthesize = vi.fn(async () => ({ audio: new Blob(['x']) }));
    const iface = createRemoteInterface({
      ...deps(fakeProvider({ synthesize })),
      newAbortController: () => controller,
    });
    await iface.getAudio({ text: 'Hello' }, voice);
    expect((synthesize as any).mock.calls[0][1].signal).toBe(controller.signal);
  });

  it('synthesises the segment text with the decoded provider and voice', async () => {
    const synthesize = vi.fn(async () => ({ audio: new Blob(['bytes']) }));
    const iface = createRemoteInterface(deps(fakeProvider({ synthesize })));

    const result = await iface.getAudio({ text: 'Hello' }, voice);

    expect(synthesize).toHaveBeenCalledWith('Hello', expect.objectContaining({ voice: 'alloy' }));
    // Always at the voice's natural pace: Read Aloud's own slider stretches the audio on playback
    expect((synthesize as any).mock.calls[0][1]).not.toHaveProperty('speed');
    expect(await result.audio!.text()).toBe('bytes');
  });

  it('passes timestamps straight through without reshaping them', async () => {
    const timestamps = [{ start: 0, end: 1, charStart: 0, charEnd: 5 }];
    const iface = createRemoteInterface(
      deps(fakeProvider({ synthesize: async () => ({ audio: new Blob(['x']), timestamps }) })),
    );
    const result = await iface.getAudio({ text: 'Hello' }, voice);
    expect(result.timestamps).toBe(timestamps);
  });

  // In word mode Zotero highlights the active word and nothing else, and it
  // has no fallback of its own: a segment without timestamps shows no
  // highlight at all. One timestamp spanning the whole segment makes word
  // mode show the sentence — what sentence mode shows — without inventing
  // any per-word timing.
  describe('sentence fallback for voices without word timestamps', () => {
    const whole = (text: string) => [{ start: 0, end: WHOLE_SEGMENT_END_SECONDS, charStart: 0, charEnd: text.length }];

    it('supplies one timestamp spanning the whole segment', async () => {
      const iface = createRemoteInterface(deps(fakeProvider({ synthesize: async () => ({ audio: new Blob(['x']) }) })));
      const result = await iface.getAudio({ text: 'Hello world' }, voice);
      expect(result.timestamps).toEqual(whole('Hello world'));
    });

    it('treats an empty timestamp list the same as none', async () => {
      const iface = createRemoteInterface(
        deps(fakeProvider({ synthesize: async () => ({ audio: new Blob(['x']), timestamps: [] }) })),
      );
      const result = await iface.getAudio({ text: 'Hello' }, voice);
      expect(result.timestamps).toEqual(whole('Hello'));
    });

    it('applies to cache hits as well, without altering what is cached', async () => {
      const cached = { audio: new Blob(['cached']) };
      const iface = createRemoteInterface({
        ...deps(),
        cache: () => ({ match: async () => cached, put: async () => {} }),
      });
      const result = await iface.getAudio({ text: 'Hello' }, voice);
      expect(result.timestamps).toEqual(whole('Hello'));
      expect('timestamps' in cached).toBe(false);
    });

    it('outlasts any segment, so resuming mid-segment still highlights it', () => {
      // Zotero skips timestamps whose end is before the resume offset
      expect(WHOLE_SEGMENT_END_SECONDS).toBeGreaterThan(3600);
    });
  });

  it('reports what reached Zotero for each segment through the debug hook', async () => {
    const debug = vi.fn();
    const timestamps = [{ start: 0, end: 1, charStart: 0, charEnd: 5 }];
    const withWords = createRemoteInterface({
      ...deps(fakeProvider({ synthesize: async () => ({ audio: new Blob(['x']), timestamps }) })),
      debug,
    });
    await withWords.getAudio({ text: 'Hello' }, voice);
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/compatible.*1 word timestamp/));

    debug.mockClear();
    const without = createRemoteInterface({ ...deps(fakeProvider({ synthesize: async () => ({ audio: new Blob(['x']) }) })), debug });
    await without.getAudio({ text: 'Hello' }, voice);
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/compatible.*no word timestamps.*sentence/));
  });

  // Speechify names its model in the note (issue #79): the line with the words is where a live run reads the routing
  it('appends the provider\'s note to the line with the word timestamps too', async () => {
    const debug = vi.fn();
    const timestamps = [{ start: 0, end: 1, charStart: 0, charEnd: 5 }];
    const iface = createRemoteInterface({
      ...deps(fakeProvider({ synthesize: async () => ({ audio: new Blob(['x']), timestamps, note: 'simba-3.2' }) })),
      debug,
    });
    await iface.getAudio({ text: 'Hello' }, voice);
    expect(debug).toHaveBeenCalledWith('compatible: 1 word timestamp for 5 chars (simba-3.2)');
  });

  it('synthesises a fixed sample when asked for the sample segment', async () => {
    const synthesize = vi.fn(async () => ({ audio: new Blob(['x']) }));
    const iface = createRemoteInterface(deps(fakeProvider({ synthesize })));

    await iface.getAudio('sample', voice);

    expect(synthesize).toHaveBeenCalledOnce();
    expect((synthesize as any).mock.calls[0][0]).toBe(SAMPLE_TEXT);
  });

  it('resolves with error when cacheVersion throws', async () => {
    const iface = createRemoteInterface({
      ...deps(),
      cacheVersion: () => {
        throw new Error('cache error');
      },
    });
    const result = await iface.getAudio({ text: 'Hello' }, voice);
    expect(result.audio).toBeNull();
    expect(result.error).toBe('unknown');
  });

  it('resolves with error when cacheVersion throws', async () => {
    const iface = createRemoteInterface({
      ...deps(),
      cacheVersion: () => {
        throw new Error('version error');
      },
    });
    const result = await iface.getAudio({ text: 'Hello' }, voice);
    expect(result.audio).toBeNull();
    expect(result.error).toBe('unknown');
  });

  it('handles null voice argument gracefully', async () => {
    const iface = createRemoteInterface(deps());
    const result = await iface.getAudio({ text: 'Hello' }, null as any);
    expect(result.audio).toBeNull();
    expect(result.error).toBe('unknown');
  });

  it('uses JSON.stringify for cache keys to prevent collisions', async () => {
    const put = vi.fn(async () => {});
    const cacheVersion = 'v1';
    const provider = 'compatible' as const;

    // Request A: voiceId='alloy h', text='i'
    const iface1 = createRemoteInterface({
      listCatalog: async () => [{ provider, voices: [] }],
      getProvider: () => fakeProvider(),
      cacheVersion: () => cacheVersion,
      cache: () => ({ match: async () => null, put }),
    });
    await iface1.getAudio({ text: 'i' }, { id: encodeVoiceId(provider, 'alloy h') });
    const keyA = (put as any).mock.calls[0][0] as string;

    put.mockClear();

    // Request B: voiceId='alloy', text='h i'
    const iface2 = createRemoteInterface({
      listCatalog: async () => [{ provider, voices: [] }],
      getProvider: () => fakeProvider(),
      cacheVersion: () => cacheVersion,
      cache: () => ({ match: async () => null, put }),
    });
    await iface2.getAudio({ text: 'h i' }, { id: encodeVoiceId(provider, 'alloy') });
    const keyB = (put as any).mock.calls[0][0] as string;

    // Prove these inputs would have collided under the old space-joined scheme
    const oldSchemeKeyA = [cacheVersion, provider, 'alloy h', 'i'].join(' ');
    const oldSchemeKeyB = [cacheVersion, provider, 'alloy', 'h i'].join(' ');
    expect(oldSchemeKeyA).toBe(oldSchemeKeyB);

    // But they differ under JSON.stringify
    expect(keyA).not.toBe(keyB);
  });

  it('returns a Zotero error string rather than rejecting', async () => {
    const iface = createRemoteInterface(
      deps(
        fakeProvider({
          synthesize: async () => {
            throw new SynthesisError('local-server-down');
          },
        }),
      ),
    );
    const result = await iface.getAudio({ text: 'Hello' }, voice);
    expect(result.audio).toBeNull();
    expect(result.error).toBe('network');
  });

  it('rejects an unrecognized voice id without calling the provider', async () => {
    const synthesize = vi.fn();
    const iface = createRemoteInterface(deps(fakeProvider({ synthesize: synthesize as never })));
    const result = await iface.getAudio({ text: 'Hello' }, { id: 'bogus' });
    expect(result.audio).toBeNull();
    expect(result.error).toBe('unknown');
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('serves a cache hit without calling the provider', async () => {
    const cached = { audio: new Blob(['cached']) };
    const synthesize = vi.fn();
    const iface = createRemoteInterface({
      ...deps(fakeProvider({ synthesize: synthesize as never })),
      cache: () => ({ match: async () => cached, put: async () => {} }),
    });

    const result = await iface.getAudio({ text: 'Hello' }, voice);

    expect(await result.audio!.text()).toBe('cached');
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('stores a fresh result in the cache under a key that includes the voice, the text and the config version', async () => {
    const put = vi.fn(async () => {});
    const iface = createRemoteInterface({
      ...deps(),
      cache: () => ({ match: async () => null, put }),
    });

    await iface.getAudio({ text: 'Hello' }, voice);

    expect(put).toHaveBeenCalledOnce();
    const key = (put as any).mock.calls[0][0] as string;
    expect(key).toContain('alloy');
    expect(key).toContain('Hello');
    expect(key).toContain('v1');
  });
});

describe('credits', () => {
  it("reports null without Zotero's interface, because we do not meter anything", async () => {
    const iface = createRemoteInterface(deps());
    expect(await iface.getCreditsRemaining()).toEqual({
      standardCreditsRemaining: null,
      premiumCreditsRemaining: null,
    });
    expect(await iface.resetCredits()).toEqual({
      standardCreditsRemaining: null,
      premiumCreditsRemaining: null,
    });
  });
});

// A request that never settles would show in Zotero as a spinner that never
// stops; every one of ours is bounded and surfaces as an error instead
describe('timeouts', () => {
  it('turns a synthesis that never finishes into a network error and aborts the request', async () => {
    const controller = new AbortController();
    const synthesize = vi.fn(() => new Promise<never>(() => {}));
    const log = vi.fn();
    const iface = createRemoteInterface({
      ...deps(fakeProvider({ synthesize: synthesize as never })),
      newAbortController: () => controller,
      synthesisTimeoutMs: 20,
      log,
    });
    const result = await iface.getAudio({ text: 'Hello' }, voice);
    expect(result).toEqual({ audio: null, error: 'network' });
    expect(controller.signal.aborted).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ kind: 'network' }));
  });

  it('gives up on a plugin voice catalog that never arrives', async () => {
    const log = vi.fn();
    const iface = createRemoteInterface({
      ...deps(),
      listCatalog: () => new Promise(() => {}),
      catalogTimeoutMs: 20,
      log,
    });
    const result = await iface.getVoices();
    expect(result.error).toBe('network');
    expect(log).toHaveBeenCalled();
  });
});

// Zotero's own interface (ReaderInstance.prototype._getReadAloudRemoteInterface)
// is kept alongside ours: its Standard and Premium cloud voices, credits and
// audio stay exactly as they were, and the plugin's voices are added under
// the local tier. Every method of the fake resolves like the real one does.
describe("alongside Zotero's own interface", () => {
  const standardConfig = { voices: { s1: { label: 'Zotero standard' } }, locales: { 'en-US': ['s1'] } };

  function fakeNative(over: Partial<Record<'getVoices' | 'getAudio' | 'getCreditsRemaining' | 'resetCredits', any>> = {}) {
    return {
      getVoices: vi.fn(async () => ({
        voices: { standard: [standardConfig], premium: [] },
        standardCreditsRemaining: 120,
        premiumCreditsRemaining: 30,
        devMode: true,
      })),
      getAudio: vi.fn(async () => ({ audio: new Blob(['native']), timestamps: [{ start: 0, end: 1, charStart: 0, charEnd: 3 }] })),
      getCreditsRemaining: vi.fn(async () => ({ standardCreditsRemaining: 100, premiumCreditsRemaining: 20 })),
      resetCredits: vi.fn(async () => ({ standardCreditsRemaining: 999, premiumCreditsRemaining: 999 })),
      ...over,
    };
  }

  function withNative(native: ReturnType<typeof fakeNative> | null, extra: Record<string, unknown> = {}) {
    const log = vi.fn();
    const synthesize = vi.fn(async () => ({ audio: new Blob(['plugin']) }));
    const iface = createRemoteInterface({ ...deps(fakeProvider({ synthesize })), native: () => native, log, ...extra });
    return { iface, log, synthesize };
  }

  it('rejects a retired OpenAI voice left in a tab without falling through to Zotero (#306)', async () => {
    const native = fakeNative();
    const { iface, synthesize } = withNative(native);
    const result = await iface.getAudio({ text: 'Private document.' }, { id: 'openai-official::alloy' });
    expect(result.audio).toBeNull();
    expect(synthesize).not.toHaveBeenCalled();
    expect(native.getAudio).not.toHaveBeenCalled();
  });

  it('signals submission to a Zotero voice without waiting for its audio', async () => {
    let finish!: (value: { audio: Blob }) => void;
    const getAudio = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const { iface } = withNative(fakeNative({ getAudio }));
    const submitted = vi.fn();
    const result = iface.getAudio({ text: 'First sentence.' }, { id: 's1' }, { onRequest: submitted });
    expect(getAudio).toHaveBeenCalledOnce();
    expect(submitted).toHaveBeenCalledOnce();
    finish({ audio: new Blob(['native']) });
    await result;
  });

  it('hides the tiers switched off in the pane: neither offered nor published, credits untouched (issue #111)', async () => {
    const premiumConfig = { voices: { p1: { label: 'Zotero premium' } }, locales: { 'en-US': ['p1'] } };
    const listed = vi.fn();
    const native = fakeNative({
      getVoices: vi.fn(async () => ({ voices: { standard: [standardConfig], premium: [premiumConfig] }, standardCreditsRemaining: 120, premiumCreditsRemaining: 30 })),
    });
    const { iface } = withNative(native, { getHiddenTiers: () => ['standard'], onVoicesListed: listed });
    const result = await iface.getVoices();
    expect(result.voices!.standard).toBeUndefined();
    expect(result.voices!.premium).toEqual([premiumConfig]);
    expect(result.standardCreditsRemaining).toBe(120);
    const ids = (list: { id: string }[]) => list.map((v) => v.id);
    expect(ids(listed.mock.calls[0][0].offered)).not.toContain('s1');
    expect(ids(listed.mock.calls[0][0].published)).not.toContain('s1');
    expect(ids(listed.mock.calls[0][0].published)).toContain('p1');
    // Nothing hidden: Zotero's answer as it came
    const plain = await withNative(fakeNative(), { getHiddenTiers: () => [] }).iface.getVoices();
    expect(plain.voices!.standard).toEqual([standardConfig]);
  });

  // Zotero's player asks for its own voices only with an account signed in,
  // and they cannot play without one; the plugin's need none (issue #130)
  it('asks Zotero for nothing while no account is signed in: its tiers left out, the plugin’s voices listed, no credits', async () => {
    const native = fakeNative();
    const thunk = vi.fn(() => native);
    const debug = vi.fn();
    let signedIn = false;
    const iface = createRemoteInterface({ ...deps(), native: thunk, signedIn: () => signedIn, debug });
    const result = await iface.getVoices();
    expect(result.error).toBeUndefined();
    expect(result.voices!.standard).toBeUndefined();
    expect(result.voices!.premium).toBeUndefined();
    expect(result.voices!.local).toHaveLength(1);
    expect(result.standardCreditsRemaining).toBeNull();
    expect(result.premiumCreditsRemaining).toBeNull();
    expect(await iface.getCreditsRemaining()).toEqual({ standardCreditsRemaining: null, premiumCreditsRemaining: null });
    expect(await iface.resetCredits()).toEqual({ standardCreditsRemaining: null, premiumCreditsRemaining: null });
    // Not even built: building it opens Zotero's audio cache
    expect(thunk).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('no Zotero account'));
    // Signed in again, asked per call: Zotero's side as before
    signedIn = true;
    const again = await iface.getVoices();
    expect(again.voices!.standard).toEqual([standardConfig]);
    expect(native.getVoices).toHaveBeenCalledTimes(1);
  });

  it('takes a sign-in answer that throws for signed in, and records it', async () => {
    const native = fakeNative();
    const { iface, log } = withNative(native, {
      signedIn: () => {
        throw new Error('dead reader');
      },
    });
    const result = await iface.getVoices();
    expect(result.voices!.standard).toEqual([standardConfig]);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it("keeps Zotero's tiers and credits and adds the plugin voices under local", async () => {
    const native = fakeNative();
    const result = await withNative(native).iface.getVoices();
    expect(result.error).toBeUndefined();
    expect(result.voices!.standard).toEqual([standardConfig]);
    expect(result.voices!.premium).toEqual([]);
    expect(result.voices!.local).toHaveLength(1);
    expect(result.standardCreditsRemaining).toBe(120);
    expect(result.premiumCreditsRemaining).toBe(30);
    expect(result.devMode).toBe(true);
  });

  // "Offer only favorite voices" means only those, in every tier: a heart on
  // a Standard or Premium voice trims the popup exactly as one on a plugin
  // voice does, and a tier nobody marked comes up empty (Zotero's Voice Mode
  // then shows it disabled).
  const twoTiers = () =>
    fakeNative({
      getVoices: vi.fn(async () => ({
        voices: {
          standard: [{ voices: { s1: { label: 'One' }, s2: { label: 'Two' } }, locales: { 'en-US': ['s1', 's2'] } }],
          premium: [standardConfig],
        },
        standardCreditsRemaining: null,
        premiumCreditsRemaining: null,
      })),
    });

  it("trims Zotero's own tiers to the favorites while the switch is on", async () => {
    const result = await withNative(twoTiers(), { getFavoriteVoices: () => ['s2'] }).iface.getVoices();
    const standard = result.voices!.standard as { voices: Record<string, unknown>; locales: Record<string, string[]> }[];
    expect(Object.keys(standard[0].voices)).toEqual(['s2']);
    expect(standard[0].locales).toEqual({ 'en-US': ['s2'] });
    expect(result.voices!.premium).toEqual([]);
  });

  it("hands Zotero's own voices to onVoicesListed with the plugin's, trimmed and untrimmed alike", async () => {
    const onVoicesListed = vi.fn();
    await withNative(twoTiers(), { getFavoriteVoices: () => ['s2'], onVoicesListed }).iface.getVoices();
    const { offered, published } = onVoicesListed.mock.calls[0][0] as { offered: { id: string }[]; published: { id: string; tier: string }[] };
    expect(offered).toEqual([{ id: 's2', language: 'en-US', tier: 'standard', label: 'Two' }]);
    expect(published.map((v) => `${v.tier}:${v.id}`)).toEqual(['standard:s1', 'standard:s2', 'premium:s1', `local:${voice.id}`]);
  });

  // The same rule the other way round: a favorite of Zotero's leaves the
  // plugin's own tier empty, rather than offering all of it beside the one
  // marked cloud voice.
  it("empties the plugin's tier when only one of Zotero's voices is marked", async () => {
    const result = await withNative(twoTiers(), { getFavoriteVoices: () => ['s2'] }).iface.getVoices();
    // An empty tier is a missing key here: buildVoicesResponse publishes
    // nothing at all rather than an empty config list, which Zotero's
    // parseVoicesResponse reads the same way.
    expect(result.voices!.local ?? []).toEqual([]);
  });

  // Favorites outlive the voices they name (a provider switched off, an
  // account signed out). Trimming everything away would read as "the plugin
  // broke", so that one case offers the lot again.
  it('offers every tier again when not one favorite is listed any more', async () => {
    const result = await withNative(twoTiers(), { getFavoriteVoices: () => ['gone::forever'] }).iface.getVoices();
    expect(result.voices!.premium).toEqual([standardConfig]);
    expect((result.voices!.standard as unknown[])).toHaveLength(1);
    expect(result.voices!.local).toHaveLength(1);
  });

  it('appends to, rather than replaces, a local tier Zotero itself reports', async () => {
    const theirs = { voices: { l1: { label: 'theirs' } }, locales: { 'en-US': ['l1'] } };
    const native = fakeNative({ getVoices: vi.fn(async () => ({ voices: { local: [theirs] } })) });
    const result = await withNative(native).iface.getVoices();
    expect(result.voices!.local).toHaveLength(2);
    expect(result.voices!.local[0]).toEqual(theirs);
  });

  it("still lists the plugin voices when Zotero's side fails, and records why", async () => {
    const native = fakeNative({ getVoices: vi.fn(async () => { throw new Error('offline'); }) });
    const { iface, log } = withNative(native);
    const result = await iface.getVoices();
    expect(result.error).toBeUndefined();
    expect(result.voices!.local).toHaveLength(1);
    expect(result.voices!.standard).toBeUndefined();
    expect(result.standardCreditsRemaining).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('treats an error field from Zotero the same as a failure', async () => {
    const native = fakeNative({ getVoices: vi.fn(async () => ({ error: 'network', standardCreditsRemaining: null, premiumCreditsRemaining: null })) });
    const { iface, log } = withNative(native);
    const result = await iface.getVoices();
    expect(result.error).toBeUndefined();
    expect(result.voices!.local).toHaveLength(1);
    expect(log).toHaveBeenCalled();
  });

  // The real interface's promises never reject: an exception inside them
  // leaves the promise pending forever, which would freeze the popup
  it("gives up on Zotero's side after the timeout instead of hanging", async () => {
    const native = fakeNative({ getVoices: vi.fn(() => new Promise(() => {})) });
    const { iface, log } = withNative(native, { nativeTimeoutMs: 20 });
    const result = await iface.getVoices();
    expect(result.voices!.local).toHaveLength(1);
    expect(log).toHaveBeenCalled();
  });

  it("still lists Zotero's voices when the plugin catalog fails", async () => {
    const native = fakeNative();
    const log = vi.fn();
    const iface = createRemoteInterface({
      ...deps(),
      listCatalog: async () => {
        throw new SynthesisError('network');
      },
      native: () => native,
      log,
    });
    const result = await iface.getVoices();
    expect(result.error).toBeUndefined();
    expect(result.voices!.standard).toEqual([standardConfig]);
    expect(result.voices!.local).toBeUndefined();
    expect(result.standardCreditsRemaining).toBe(120);
    expect(log).toHaveBeenCalled();
  });

  it('reports an error only when both sides fail', async () => {
    const native = fakeNative({ getVoices: vi.fn(async () => { throw new Error('offline'); }) });
    const iface = createRemoteInterface({
      ...deps(),
      listCatalog: async () => {
        throw new SynthesisError('network');
      },
      native: () => native,
    });
    const result = await iface.getVoices();
    expect(result.error).toBe('network');
    expect(result.voices).toBeUndefined();
  });

  it("routes a voice that is not the plugin's to Zotero, untouched", async () => {
    const native = fakeNative();
    const { iface, synthesize } = withNative(native);
    const segment = { text: 'Hi' };
    const result = await iface.getAudio(segment, { id: 's1' });
    expect(native.getAudio).toHaveBeenCalledWith(segment, { id: 's1' });
    expect(await result.audio!.text()).toBe('native');
    expect(result.timestamps).toEqual([{ start: 0, end: 1, charStart: 0, charEnd: 3 }]);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('still synthesises plugin voices itself', async () => {
    const native = fakeNative();
    const { iface, synthesize } = withNative(native);
    const result = await iface.getAudio({ text: 'Hi' }, voice);
    expect(synthesize).toHaveBeenCalledOnce();
    expect(native.getAudio).not.toHaveBeenCalled();
    expect(await result.audio!.text()).toBe('plugin');
  });

  it("collapses a failure on Zotero's side into the unknown error", async () => {
    const native = fakeNative({ getAudio: vi.fn(async () => { throw new Error('offline'); }) });
    const { iface, log } = withNative(native);
    const result = await iface.getAudio({ text: 'Hi' }, { id: 's1' });
    expect(result).toEqual({ audio: null, error: 'unknown' });
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });

  it('passes credit calls through', async () => {
    const native = fakeNative();
    const { iface } = withNative(native);
    expect(await iface.getCreditsRemaining()).toEqual({ standardCreditsRemaining: 100, premiumCreditsRemaining: 20 });
    expect(await iface.resetCredits()).toEqual({ standardCreditsRemaining: 999, premiumCreditsRemaining: 999 });
  });

  it("obtains Zotero's interface lazily and only once", async () => {
    const native = fakeNative();
    const thunk = vi.fn(() => native);
    const iface = createRemoteInterface({ ...deps(), native: thunk });
    expect(thunk).not.toHaveBeenCalled();
    await iface.getVoices();
    await iface.getCreditsRemaining();
    await iface.getAudio({ text: 'Hi' }, { id: 's1' });
    expect(thunk).toHaveBeenCalledTimes(1);
  });

  it('behaves as before when there is no interface to wrap', async () => {
    const { iface } = withNative(null);
    const result = await iface.getVoices();
    expect(result.voices!.local).toHaveLength(1);
    expect(result.standardCreditsRemaining).toBeNull();
    expect(await iface.getAudio({ text: 'Hi' }, { id: 's1' })).toEqual({ audio: null, error: 'unknown' });
  });

  it('treats a thunk that throws as no interface, and records it', async () => {
    const log = vi.fn();
    const iface = createRemoteInterface({
      ...deps(),
      native: () => {
        throw new Error('no window');
      },
      log,
    });
    const result = await iface.getVoices();
    expect(result.voices!.local).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('onVoicesRequested', () => {
  it('runs synchronously at the start of getVoices, before the catalog is asked for', async () => {
    const order: string[] = [];
    const iface = createRemoteInterface({
      ...deps(),
      listCatalog: async () => {
        order.push('catalog');
        return [];
      },
      onVoicesRequested: () => {
        order.push('hook');
      },
    });
    const pending = iface.getVoices();
    expect(order[0]).toBe('hook');
    await pending;
    expect(order).toEqual(['hook', 'catalog']);
  });

  it('survives a hook that throws', async () => {
    const log = vi.fn();
    const iface = createRemoteInterface({
      ...deps(),
      log,
      onVoicesRequested: () => {
        throw new Error('boom');
      },
    });
    await expect(iface.getVoices()).resolves.toBeTruthy();
    expect(log).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('a voice list that lands after its tab closed (issue #165)', () => {
  it('is handed to no onVoicesListed: the reader it would be planned for is gone', async () => {
    let live = true;
    const onVoicesListed = vi.fn();
    const debug = vi.fn();
    const iface = createRemoteInterface({
      ...deps(),
      listCatalog: async () => {
        live = false; // the tab closes while the list is on its way
        return [];
      },
      isReaderLive: () => live,
      onVoicesListed,
      debug,
    });
    const result = await iface.getVoices();
    expect(onVoicesListed).not.toHaveBeenCalled();
    expect(result.voices).toBeTruthy();
    expect(debug.mock.calls.map(([m]) => String(m))).toContainEqual(expect.stringContaining('its reader is gone'));
  });

  it('is planned as before while the reader lives', async () => {
    const onVoicesListed = vi.fn();
    await createRemoteInterface({ ...deps(), isReaderLive: () => true, onVoicesListed }).getVoices();
    expect(onVoicesListed).toHaveBeenCalledTimes(1);
  });
});

describe('segments the page does not show', () => {
  // A LaTeX toolchain draws every equation's source into the text layer at
  // font size zero; on one arXiv paper that made five "sentences" of
  // 2305-4980 characters of base64, each 12.6 minutes of audio and ~145 MB
  // once decoded (read-aloud/invisible-text.ts)
  const point = (x: number, y: number) => [x, y, x, y];
  const line = (y: number) => [49, y, 300, y + 9];
  const invisible = { text: '<latexit sha1_base64="qQ">AAAB6Hic', sourcePosition: { pageIndex: 2, rects: Array.from({ length: 400 }, () => point(496.5, 367)) } };
  const visible = { text: 'A sentence a reader can see.', sourcePosition: { pageIndex: 2, rects: [line(500), line(512)] } };
  const whole = (text: string) => [{ start: 0, end: WHOLE_SEGMENT_END_SECONDS, charStart: 0, charEnd: text.length }];

  it('never asks a provider for it: a pause plays and nothing is synthesized', async () => {
    const synthesize = vi.fn();
    const debug = vi.fn();
    const put = vi.fn();
    const iface = createRemoteInterface({ ...deps(fakeProvider({ synthesize })), debug, cache: () => ({ match: async () => null, put }) });
    const result = await iface.getAudio(invisible, voice);
    expect(synthesize).not.toHaveBeenCalled();
    expect(result.error).toBeUndefined();
    expect(result.audio!.type).toBe('audio/wav');
    expect(result.audio!.size).toBe(44 + 2 * Math.round((8000 * SILENT_PAUSE_MS) / 1000));
    expect(put).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/not visible on the page/));
  });

  // The whole-segment stand-in every other path sends would be highlighted,
  // and its position is the segment's own: 4951 rectangles pushed into the
  // display list every frame (_pushHighlightedPosition, reader.js:44083),
  // which wedges the renderer. No timestamp leaves the primary highlight
  // null in word mode, exactly as Zotero's own Local voices leave it.
  it('sends no timestamp, so nothing is highlighted for text that is not there', async () => {
    const result = await createRemoteInterface(deps()).getAudio(invisible, voice);
    expect(result.timestamps).toBeUndefined();
    // A visible segment still gets the stand-in when its voice has no word timings
    const visibleResult = await createRemoteInterface(deps()).getAudio(visible, voice);
    expect(visibleResult.timestamps).toEqual(whole(visible.text));
  });

  it('speaks the visible segment beside it as usual', async () => {
    const synthesize = vi.fn(async () => ({ audio: new Blob(['audio']) }));
    const result = await createRemoteInterface(deps(fakeProvider({ synthesize }))).getAudio(visible, voice);
    expect(synthesize).toHaveBeenCalledOnce();
    expect(result.audio!.size).toBe(5);
  });

  it('hands the pause through adoptAudio like any other audio', async () => {
    const adopted = new Blob(['adopted'], { type: 'audio/wav' });
    const adoptAudio = vi.fn(() => adopted);
    const result = await createRemoteInterface({ ...deps(), adoptAudio }).getAudio(invisible, voice);
    expect(adoptAudio).toHaveBeenCalledOnce();
    expect(result.audio).toBe(adopted);
  });

  it('leaves the sample alone: it has no geometry and is always ours to speak', async () => {
    const synthesize = vi.fn(async () => ({ audio: new Blob(['audio']) }));
    await createRemoteInterface(deps(fakeProvider({ synthesize }))).getAudio('sample', voice);
    expect(synthesize).toHaveBeenCalledWith(SAMPLE_TEXT, expect.anything());
  });
});

describe('tiny segments the server refuses', () => {
  // Chatterbox-TTS-Server answers HTTP 500 for "1.", "No", "I." — its
  // alignment analyzer needs more tokens — while whole sentences are fine
  const refusing = () =>
    fakeProvider({
      synthesize: async () => {
        throw new ShortInputRefusal('http://tts/v1/audio/speech: HTTP 500');
      },
    });
  const whole = (text: string) => [{ start: 0, end: WHOLE_SEGMENT_END_SECONDS, charStart: 0, charEnd: text.length }];

  it('plays a short pause instead of stopping playback, and does not cache it', async () => {
    const debug = vi.fn();
    const put = vi.fn();
    const iface = createRemoteInterface({ ...deps(refusing()), debug, cache: () => ({ match: async () => null, put }) });
    const result = await iface.getAudio({ text: '1.' }, voice);
    expect(result.error).toBeUndefined();
    expect(result.audio).toBeInstanceOf(Blob);
    expect(result.audio!.type).toBe('audio/wav');
    expect(result.audio!.size).toBe(44 + 2 * Math.round((8000 * SILENT_PAUSE_MS) / 1000));
    expect(result.timestamps).toEqual(whole('1.'));
    expect(put).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/refused "1\."/));
  });

  it('hands the pause through adoptAudio like any other audio', async () => {
    const adopted = new Blob(['adopted'], { type: 'audio/wav' });
    const adoptAudio = vi.fn(() => adopted);
    const result = await createRemoteInterface({ ...deps(refusing()), adoptAudio }).getAudio({ text: ' No ' }, voice);
    expect(adoptAudio).toHaveBeenCalledOnce();
    expect(result.audio).toBe(adopted);
    expect(result.timestamps).toEqual(whole('No'));
  });

  it('still reports the failure for a segment with real text', async () => {
    const text = 'A'.repeat(TINY_SEGMENT_CHARS + 1);
    const result = await createRemoteInterface(deps(refusing())).getAudio({ text }, voice);
    expect(result.audio).toBeNull();
    expect(result.error).toBe('unknown');
  });

  it('does not hide a key, network or quota problem behind a pause', async () => {
    for (const kind of ['no-key', 'auth', 'network', 'local-server-down', 'quota', 'rate-limit'] as const) {
      const iface = createRemoteInterface(
        deps(
          fakeProvider({
            synthesize: async () => {
              throw new SynthesisError(kind);
            },
          }),
        ),
      );
      const result = await iface.getAudio({ text: '1.' }, voice);
      expect(result.audio, kind).toBeNull();
    }
  });
});

// Issue #42: Azure ends the turn cleanly with zero audio frames for
// asterisk-only scene separators ("****") — a success with nothing in it.
// Zotero cannot decode an empty blob, and its decode-failure path sets no
// error state, so playback pauses silently with no message and an inert
// Retry. An empty answer therefore plays as the same short pause a refused
// tiny segment gets.
describe('audio the server answers empty', () => {
  const empty = () => fakeProvider({ synthesize: async () => ({ audio: new Blob([], { type: 'audio/mpeg' }) }) });
  const whole = (text: string) => [{ start: 0, end: WHOLE_SEGMENT_END_SECONDS, charStart: 0, charEnd: text.length }];
  const pauseBytes = 44 + 2 * Math.round((8000 * SILENT_PAUSE_MS) / 1000);

  it('plays a short pause instead of handing Zotero an undecodable blob', async () => {
    const debug = vi.fn();
    const result = await createRemoteInterface({ ...deps(empty()), debug }).getAudio({ text: '****' }, voice);
    expect(result.error).toBeUndefined();
    expect(result.audio).toBeInstanceOf(Blob);
    expect(result.audio!.type).toBe('audio/wav');
    expect(result.audio!.size).toBe(pauseBytes);
    expect(result.timestamps).toEqual(whole('****'));
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/empty audio for 4 chars/));
  });

  it('still caches what the provider produced, and heals a cached empty entry on the way out', async () => {
    const put = vi.fn();
    await createRemoteInterface({ ...deps(empty()), cache: () => ({ match: async () => null, put }) }).getAudio(
      { text: '****' },
      voice,
    );
    expect(put).toHaveBeenCalledOnce();
    expect((put.mock.calls[0][1] as { audio: Blob }).audio.size).toBe(0);

    const synthesize = vi.fn();
    const debug = vi.fn();
    const hit = createRemoteInterface({
      ...deps(fakeProvider({ synthesize })),
      debug,
      cache: () => ({ match: async () => ({ audio: new Blob([], { type: 'audio/mpeg' }) }), put: vi.fn() }),
    });
    const result = await hit.getAudio({ text: '****' }, voice);
    expect(synthesize).not.toHaveBeenCalled();
    expect(result.audio!.size).toBe(pauseBytes);
    expect(result.timestamps).toEqual(whole('****'));
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/empty audio for 4 chars \(cached\)/));
  });

  it('substitutes at any length — an empty answer is unspeakable text, not a failure', async () => {
    const text = '*'.repeat(TINY_SEGMENT_CHARS + 2);
    const result = await createRemoteInterface(deps(empty())).getAudio({ text }, voice);
    expect(result.error).toBeUndefined();
    expect(result.audio!.size).toBe(pauseBytes);
    expect(result.timestamps).toEqual(whole(text));
  });

  it('hands the pause through adoptAudio like any other audio', async () => {
    const adoptAudio = vi.fn((blob: Blob) => blob);
    const result = await createRemoteInterface({ ...deps(empty()), adoptAudio }).getAudio({ text: '****' }, voice);
    expect(result.audio!.size).toBe(pauseBytes);
    expect(adoptAudio.mock.calls.map(([blob]) => (blob as Blob).size)).toContain(pauseBytes);
  });
});

function fakeCache() {
  const store = new Map<string, any>();
  return {
    store,
    match: vi.fn(async (k: string) => store.get(k) ?? null),
    put: vi.fn(async (k: string, v: any) => void store.set(k, v)),
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('one synthesis per sentence', () => {
  it('synthesizes each sentence once however many callers ask', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const synthesize = vi.fn(async (text: string) => {
      await gate;
      return { audio: new Blob([text]) };
    });
    const iface = createRemoteInterface({ ...deps(fakeProvider({ synthesize })), cache: () => fakeCache() });
    const [a, b] = [iface.getAudio({ text: 'Same sentence.' }, voice), iface.getAudio({ text: 'Same sentence.' }, voice)];
    release();
    await Promise.all([a, b]);
    expect(synthesize).toHaveBeenCalledTimes(1);
  });

  // The Engine prefetches, for every voice (issue #166): the interface asks only for what it is asked
  it('synthesizes only the sentence asked for, nothing ahead of it', async () => {
    const synthesize = vi.fn(async (text: string) => ({ audio: new Blob([text]) }));
    await createRemoteInterface({ ...deps(fakeProvider({ synthesize })), cache: () => fakeCache() }).getAudio({ text: 'Now playing sentence.' }, voice);
    await flush();
    expect(synthesize.mock.calls.map((c) => c[0])).toEqual(['Now playing sentence.']);
  });
});

describe('a reader closed while its audio is on the way (issue #165)', () => {
  // The Engine hands getAudio the reader's own segment and voice impl, objects
  // of the reader window; once the tab closes they are dead wrappers, whose
  // every property read throws. Comparisons and typeof do not.
  const DEAD = "can't access dead object";
  function readerObject<T extends object>(target: T, gone: () => boolean): T {
    return new Proxy(target, {
      get(t, key, receiver) {
        if (gone()) throw new TypeError(DEAD);
        return Reflect.get(t, key, receiver);
      },
      has(t, key) {
        if (gone()) throw new TypeError(DEAD);
        return Reflect.has(t, key);
      },
    });
  }
  const deadLogged = (log: ReturnType<typeof vi.fn>) =>
    log.mock.calls.filter(([e]) => String((e as Error)?.message ?? e).includes(DEAD));

  function closingDeps(synthesize: TTSProvider['synthesize']) {
    const log = vi.fn();
    const cache = fakeCache();
    return { d: { ...deps(fakeProvider({ synthesize })), cache: () => cache, log }, log };
  }

  // The reported entry: the voice's id read again for the warm chain once the
  // audio had come, after the tab had closed (bundle line 7439 of 1.16.4-beta2)
  it('touches neither the segment nor the voice once the synthesis has settled', async () => {
    let gone = false;
    const synthesize = vi.fn(async (text: string) => {
      gone = true; // the tab closes while the request is on its way
      return { audio: new Blob([text]) };
    });
    const { d, log } = closingDeps(synthesize);
    const iface = createRemoteInterface(d);
    const segment = readerObject({ text: 'The sentence being fetched.' }, () => gone);
    const reader = readerObject({ ...voice, locale: 'en-US' }, () => gone);
    const result = await iface.getAudio(segment, reader).catch((e: unknown) => ({ audio: null, rejected: e }));
    await flush();
    expect(deadLogged(log)).toEqual([]);
    expect(log).not.toHaveBeenCalled();
    expect(await result.audio!.text()).toBe('The sentence being fetched.');
  });

  // The tiny-segment check read the segment's text in the catch: getAudio
  // rejected, and the window wrapper logged the rejection as a dead object
  it('a failure that settles after the close is logged as itself, and answered', async () => {
    let gone = false;
    const synthesize = vi.fn(async () => {
      gone = true;
      throw new SynthesisError('quota', 'fish: quota exceeded');
    });
    const { d, log } = closingDeps(synthesize);
    const iface = createRemoteInterface(d);
    const segment = readerObject({ text: 'Tiny.' }, () => gone);
    const reader = readerObject({ ...voice }, () => gone);
    const result = await iface.getAudio(segment, reader).catch((e: unknown) => ({ audio: null, error: undefined, rejected: e }));
    await flush();
    expect(deadLogged(log)).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(result.audio).toBeNull();
    expect(result.error).toBeTruthy();
  });
});

describe('the fallback note of a provider reaches the debug output', () => {
  it('names the cause next to the missing timestamps', async () => {
    const debug = vi.fn();
    const iface = createRemoteInterface({
      ...deps(fakeProvider({ synthesize: async () => ({ audio: new Blob(['x']), note: '/dev/captioned_speech returned 404; fell back to /v1/audio/speech' }) })),
      debug,
    });
    await iface.getAudio({ text: 'Hello' }, voice);
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/no word timestamps for 5 chars \(.*captioned_speech returned 404.*\), highlighting the sentence/));
  });
});

describe('forget (issue #133)', () => {
  it('shares a decode rejection across readers without exposing functions to the reader window (#426)', async () => {
    const cache = createMemoryCache({ maxBytes: 1024 });
    const synthesize = vi.fn(async () => ({ audio: new Blob(['audio']) }));
    const shared = { ...deps(fakeProvider({ synthesize })), cache: () => cache };
    const a = createRemoteInterface(shared), b = createRemoteInterface(shared);
    const sentence = { text: 'A sentence shared by two readers.' };
    const initial = await a.getAudio(sentence, voice);
    expect(initial).not.toHaveProperty('discard');
    const held = await b.getAudio(sentence, voice, { held: true, withDiscard: true });
    expect(held.audio).toBe(initial.audio);
    held.discard!();
    expect((await a.getAudio(sentence, voice, { held: true })).error).toBe('not-held');
    expect(synthesize).toHaveBeenCalledOnce();
    const fresh = await a.getAudio(sentence, voice);
    expect(fresh.audio).not.toBe(initial.audio);
    held.discard!();
    expect((await b.getAudio(sentence, voice)).audio).toBe(fresh.audio);
    expect(synthesize).toHaveBeenCalledTimes(2);
  });

  it('drops the cached answer of a segment, so the next request reaches the provider again', async () => {
    const synthesize = vi.fn(async () => ({ audio: new Blob(['garbage']) }));
    const { createMemoryCache } = await import('../../src/core/memory-cache');
    const cache = createMemoryCache({ maxBytes: 1024 });
    const iface = createRemoteInterface({ ...deps(fakeProvider({ synthesize })), cache: () => cache, getStripAngleBrackets: () => true });
    const segment = { text: 'A sentence <with> brackets.' };
    await iface.getAudio(segment, voice);
    await iface.getAudio(segment, voice);
    expect(synthesize).toHaveBeenCalledTimes(1);
    await iface.forget(segment, voice);
    await iface.getAudio(segment, voice);
    expect(synthesize).toHaveBeenCalledTimes(2);
  });

  it('leaves a sample, a Zotero voice and a cache without delete alone', async () => {
    const iface = createRemoteInterface({ ...deps(), cache: () => ({ match: async () => null, put: async () => {} }) });
    await expect(iface.forget('sample', voice)).resolves.toBeUndefined();
    await expect(iface.forget({ text: 'Zotero speaks this.' }, { id: 'zotero-standard-1' })).resolves.toBeUndefined();
    await expect(iface.forget({ text: 'No delete here.' }, voice)).resolves.toBeUndefined();
  });
});

describe('audio already held, while a voice switch is pending (issue #163)', () => {
  const LONG_A = 'The first upcoming sentence, well over the tiny limit.';
  const PLAYING = 'Now playing sentence.';

  function heldDeps(synthesize: TTSProvider['synthesize'], extra: Record<string, unknown> = {}) {
    const cache = fakeCache();
    const d = {
      ...deps(fakeProvider({ synthesize })),
      cache: () => cache,
      ...extra,
    };
    return { d, cache };
  }

  it('answers from the cache without asking the provider', async () => {
    const synthesize = vi.fn(async (text: string) => ({ audio: new Blob([text]) }));
    const { d } = heldDeps(synthesize);
    const iface = createRemoteInterface(d);
    await iface.getAudio({ text: PLAYING }, voice);
    synthesize.mockClear();
    const result = await iface.getAudio({ text: PLAYING }, voice, { held: true });
    await flush();
    expect(result.audio).toBeInstanceOf(Blob);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('answers not-held without asking the provider when nothing is cached', async () => {
    const synthesize = vi.fn(async (text: string) => ({ audio: new Blob([text]) }));
    const log = vi.fn();
    const { d } = heldDeps(synthesize, { log });
    const result = await createRemoteInterface(d).getAudio({ text: PLAYING }, voice, { held: true });
    await flush();
    expect(result).toEqual({ audio: null, error: 'not-held' });
    expect(synthesize).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('joins a synthesis of the same audio already on its way, the prefetch’s included', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const synthesize = vi.fn(async (text: string) => {
      if (text === LONG_A) await gate;
      return { audio: new Blob([text]) };
    });
    const { d } = heldDeps(synthesize);
    const iface = createRemoteInterface(d);
    // The prefetch is synthesizing LONG_A
    const prefetch = iface.getAudio({ text: LONG_A }, voice);
    await flush();
    expect(synthesize.mock.calls.map((c) => c[0])).toEqual([LONG_A]);
    const held = iface.getAudio({ text: LONG_A }, voice, { held: true });
    release();
    await prefetch;
    const result = await held;
    expect(result.audio).toBeInstanceOf(Blob);
    expect(synthesize.mock.calls.filter((c) => c[0] === LONG_A)).toHaveLength(1);
  });

  it('answers not-held for a Zotero voice without calling Zotero', async () => {
    const native = { getAudio: vi.fn(async () => ({ audio: new Blob(['n']) })), getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn() };
    const iface = createRemoteInterface({ ...deps(), native: () => native } as any);
    const result = await iface.getAudio({ text: PLAYING }, { id: 'zotero-standard-voice' }, { held: true });
    expect(result).toEqual({ audio: null, error: 'not-held' });
    expect(native.getAudio).not.toHaveBeenCalled();
  });
});

describe('speech across a long Segment boundary', () => {
  it('applies a spanning replacement once, removes paired brackets, and returns piece-local offsets', async () => {
    const text = 'The [first second] marker ends.';
    const asked: string[] = [];
    const synthesize = vi.fn(async (value: string) => {
      asked.push(value);
      return { audio: new Blob(['audio']), timestamps: [{ start: 0, end: 1, charStart: 0, charEnd: value.length }] };
    });
    const iface = createRemoteInterface({ ...deps(fakeProvider({ synthesize })),
      replacements: async (value) => ({ spans: value === text ? [{ from: 5, to: 17, text: 'spoken', row: 0 }] : [] }) });
    const first = await iface.getAudio({ text: 'The [first', openReaderOriginal: text, openReaderOffset: 0 }, voice);
    const second = await iface.getAudio({ text: 'second] marker ends.', openReaderOriginal: text, openReaderOffset: 11 }, voice);
    expect(asked).toEqual(['The spoken', ' marker ends.']);
    expect(first.timestamps).toMatchObject([{ charStart: 0, charEnd: 10 }]);
    expect(second.timestamps).toMatchObject([{ charStart: 7, charEnd: 20 }]);
  });
});

it('skips invisible PDF text before asking a Zotero voice for audio (#319)', async () => {
  const getAudio = vi.fn(async () => ({ audio: new Blob(['native']) }));
  const iface = createRemoteInterface({ ...deps(), native: () => ({
    getAudio, getVoices: vi.fn(), getCreditsRemaining: vi.fn(), resetCredits: vi.fn(),
  }) });
  const native = { id: 'zotero-premium' };
  const text = 'a'.repeat(2000);
  const invisible = { text, sourcePosition: { rects: Array(400).fill([1, 2, 1, 2]) } };
  const pause = await iface.getAudio(invisible, native);
  expect(getAudio).not.toHaveBeenCalled();
  expect(pause.audio?.type).toBe('audio/wav');
  expect(pause.timestamps).toBeUndefined();
  const visible = { text, sourcePosition: { rects: [[1, 2, 3, 4]] } };
  await iface.getAudio(visible, native);
  await iface.getAudio('sample', native);
  expect(getAudio).toHaveBeenCalledTimes(2);
});
