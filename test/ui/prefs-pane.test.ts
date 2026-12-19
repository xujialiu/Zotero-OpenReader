import { describe, expect, it, vi } from 'vitest';
import { SynthesisError } from '../../src/core/providers/errors';
import type { TTSProvider } from '../../src/core/providers/types';
import { engineLabel, rankModelsForSpeech, registerPrefsPane, testConnection, unregisterPrefsPane } from '../../src/ui/prefs-pane';

describe('engineLabel', () => {
  it('names the configured engine from the registry, falling back to the id', () => {
    expect(engineLabel('kokoro')).toBe('Kokoro FastAPI');
    expect(engineLabel('piper')).toBe('piper');
  });
});

describe('rankModelsForSpeech', () => {
  it('puts speech-related models first, each group alphabetical', () => {
    expect(rankModelsForSpeech(['gpt-4o', 'whisper-1', 'tts-1-hd', 'gpt-4o-mini-tts', 'kokoro', 'babbage'])).toEqual([
      'gpt-4o-mini-tts',
      'kokoro',
      'tts-1-hd',
      'babbage',
      'gpt-4o',
      'whisper-1',
    ]);
  });
});

describe('testConnection', () => {
  const provider = (listVoices: () => Promise<any>) =>
    ({ id: 'local', capabilities: { wordTimestamps: true }, listVoices, synthesize: vi.fn() }) as unknown as TTSProvider;
  const oneVoice = async () => [{ id: 'a', label: 'a', locale: 'en-US' }];

  it('asks Fish for a fresh list when checking its connection instead of reporting an old cached count', async () => {
    const listVoices = vi.fn(async (options?: { refresh?: boolean }) => options?.refresh
      ? [{ id: 'new', label: 'Newly published voice', locale: 'en' }]
      : []);
    const fish = { ...provider(listVoices), id: 'fish' } as TTSProvider;
    const result = await testConnection(fish);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('1 voices available');
    expect(listVoices).toHaveBeenCalledWith({ refresh: true, signal: expect.any(AbortSignal) });
  });

  it('reports how many voices were found on success', async () => {
    const result = await testConnection(provider(oneVoice));
    expect(result.ok).toBe(true);
    expect(result.message).toContain('1');
    expect(result.models).toBeUndefined();
  });

  // The System provider and the speech helper write their local-server-down
  // detail for this line; the pane used to replace it with a sentence about
  // an address that section does not have (issue #47)
  it('shows the reason a local-server-down error carries, word for word', async () => {
    const reason = 'System voices need the Windows speech helper; this build has none for macOS or Linux yet.';
    const result = await testConnection(
      provider(async () => {
        throw new SynthesisError('local-server-down', reason);
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toBe(reason);
  });

  it('falls back to the generic sentence only for a local-server-down error with no detail', async () => {
    const result = await testConnection(
      provider(async () => {
        throw new SynthesisError('local-server-down');
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/not running/i);
    expect(result.message).not.toContain('local-server-down');
  });

  it('surfaces a missing key as its own message', async () => {
    const result = await testConnection(
      provider(async () => {
        throw new SynthesisError('no-key');
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/key/i);
  });

  it('never throws, so the button cannot break the pane', async () => {
    const result = await testConnection(
      provider(async () => {
        throw new Error('something odd');
      }),
    );
    expect(result.ok).toBe(false);
    expect(typeof result.message).toBe('string');
  });

  it("runs the provider's probe before listing voices, and reports a rejected key", async () => {
    const checkConnection = vi.fn(async () => {
      throw new SynthesisError('auth', 'the server rejected the API key (401)');
    });
    const listVoices = vi.fn(oneVoice);
    const result = await testConnection({ ...provider(listVoices), checkConnection } as TTSProvider);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/rejected/i);
    expect(listVoices).not.toHaveBeenCalled();
  });

  it('counts the voices only after the probe passes', async () => {
    const checkConnection = vi.fn(async () => {});
    const result = await testConnection({ ...provider(oneVoice), checkConnection } as TTSProvider);
    expect(checkConnection).toHaveBeenCalledOnce();
    expect(result).toEqual({ ok: true, models: undefined, message: 'Connected. 1 voices available.' });
  });

  // The server's model list doubles as the probe and as the source of the
  // suggestions under the Model field
  it('uses the model list as the probe and says whether the chosen model is listed', async () => {
    const listModels = vi.fn(async () => ['tts-1', 'gpt-4o-mini-tts']);
    const checkConnection = vi.fn(async () => {});
    const p = { ...provider(oneVoice), listModels, checkConnection } as TTSProvider;

    const available = await testConnection(p, { model: 'gpt-4o-mini-tts' });
    expect(available.ok).toBe(true);
    expect(available.models).toEqual(['tts-1', 'gpt-4o-mini-tts']);
    expect(available.message).toBe('Connected. Model gpt-4o-mini-tts available. 1 voices available.');
    expect(checkConnection).not.toHaveBeenCalled();

    const missing = await testConnection(p, { model: 'kokoro' });
    expect(missing.ok).toBe(true);
    expect(missing.message).toMatch(/"kokoro" is not listed/);
  });

  it('does not judge the model when the server lists none', async () => {
    const p = { ...provider(oneVoice), listModels: async () => [] } as TTSProvider;
    const result = await testConnection(p, { model: 'anything' });
    expect(result.message).toBe('Connected. 1 voices available.');
  });

  it('reports a rejected key from the model list', async () => {
    const p = {
      ...provider(oneVoice),
      listModels: async () => {
        throw new SynthesisError('auth', 'rejected (401)');
      },
    } as TTSProvider;
    const result = await testConnection(p, { model: 'tts-1' });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/rejected/i);
  });

  it('reports a server that never answers instead of waiting forever', async () => {
    const result = await testConnection(provider(() => new Promise(() => {})), { timeoutMs: 20 });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/cannot connect/i);
    expect(result.message).toMatch(/0 s/);
  });
});

describe('testConnection synthesis probe', () => {
  const provider = (checkSynthesis: (voice: string) => Promise<void>) =>
    ({
      id: 'azure',
      capabilities: { wordTimestamps: true },
      listVoices: async () => [{ id: 'a', label: 'a', locale: 'en-US' }],
      synthesize: vi.fn(),
      checkSynthesis,
    }) as unknown as TTSProvider;

  it('appends that synthesis works when the probe passes', async () => {
    const check = vi.fn(async () => {});
    const result = await testConnection(provider(check), { synthesisVoice: 'en-US-AvaNeural' });
    expect(result.ok).toBe(true);
    expect(result.message).toContain('Synthesis works');
    expect(check).toHaveBeenCalledWith('en-US-AvaNeural', expect.any(AbortSignal));
  });

  // The point of the probe: an exhausted quota must not read as a broken
  // connection — the connection is fine, the account cannot spend
  it('reports "Connected, but synthesis failed" when only synthesis is refused', async () => {
    const result = await testConnection(
      provider(async () => {
        throw new SynthesisError('quota', 'Azure refused to synthesize (403): the quota is likely used up');
      }),
      { synthesisVoice: 'v' },
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/^Connected, but synthesis failed/);
    expect(result.message).toMatch(/quota/i);
  });

  it('skips the probe without a voice, and without provider support', async () => {
    const check = vi.fn(async () => {});
    await testConnection(provider(check));
    expect(check).not.toHaveBeenCalled();

    const bare = {
      id: 'azure',
      capabilities: { wordTimestamps: true },
      listVoices: async () => [],
      synthesize: vi.fn(),
    } as unknown as TTSProvider;
    const result = await testConnection(bare, { synthesisVoice: 'v' });
    expect(result.ok).toBe(true);
    expect(result.message).not.toContain('Synthesis');
  });

  it('bounds the probe by the timeout instead of hanging', async () => {
    const result = await testConnection(
      provider(() => new Promise(() => {})),
      { synthesisVoice: 'v', timeoutMs: 10 },
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Connected, but synthesis failed/);
  });
});

describe('testConnection probeSynthesis', () => {
  it('probes with the first listed voice when no voice is configured', async () => {
    const check = vi.fn(async () => {});
    const provider = {
      id: 'compatible',
      capabilities: { wordTimestamps: false },
      listVoices: async () => [
        { id: 'Emily.wav', label: 'Emily.wav', locale: 'mul' },
        { id: 'Adrian.wav', label: 'Adrian.wav', locale: 'mul' },
      ],
      synthesize: vi.fn(),
      checkSynthesis: check,
    } as unknown as TTSProvider;
    const result = await testConnection(provider, { probeSynthesis: true });
    expect(check).toHaveBeenCalledWith('Emily.wav', expect.any(AbortSignal));
    expect(result.ok).toBe(true);
    expect(result.message).toContain('Synthesis works');
  });

  it('skips the probe when the server lists no voices at all', async () => {
    const check = vi.fn(async () => {});
    const provider = {
      id: 'compatible',
      capabilities: { wordTimestamps: false },
      listVoices: async () => [],
      synthesize: vi.fn(),
      checkSynthesis: check,
    } as unknown as TTSProvider;
    const result = await testConnection(provider, { probeSynthesis: true });
    expect(check).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
  });
});

describe('testConnection word-timestamp probe', () => {
  const provider = (checkWordTimestamps: (voice: string) => Promise<{ ok: boolean; detail?: string }>, voices = 2) =>
    ({
      id: 'local',
      capabilities: { wordTimestamps: true },
      listVoices: async () => [{ id: 'af_bella', label: 'Bella', locale: 'en-US' }, { id: 'af_heart', label: 'Heart', locale: 'en-US' }].slice(0, voices),
      synthesize: vi.fn(),
      checkWordTimestamps,
    }) as unknown as TTSProvider;

  it('appends that word timestamps are available, probing the first listed voice', async () => {
    const check = vi.fn(async () => ({ ok: true }));
    const result = await testConnection(provider(check));
    expect(check).toHaveBeenCalledWith('af_bella', expect.any(AbortSignal));
    expect(result.ok).toBe(true);
    expect(result.message).toBe('Connected. 2 voices available. Word timestamps available.');
  });

  it('carries the provider detail when word timestamps are missing, still connected', async () => {
    const result = await testConnection(
      provider(async () => ({ ok: false, detail: '/dev/captioned_speech returned 404 — those belong in OpenAI Compatible' })),
    );
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/^Connected\./);
    expect(result.message).toMatch(/No word timestamps: .*404.*OpenAI Compatible/);
  });

  it('reports a probe error as a failed check, not as a missing capability', async () => {
    const result = await testConnection(
      provider(async () => {
        throw new SynthesisError('auth', 'the server rejected the credentials (403)');
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/^Connected, but the word-timestamp check failed/);
    expect(result.message).toMatch(/403/);
  });

  it('skips the probe when the server lists no voices', async () => {
    const check = vi.fn(async () => ({ ok: true }));
    const result = await testConnection(provider(check, 0));
    expect(check).not.toHaveBeenCalled();
    expect(result.message).not.toContain('timestamps');
  });

  it('bounds the probe by the timeout instead of hanging', async () => {
    const result = await testConnection(
      provider(() => new Promise(() => {})),
      { timeoutMs: 10 },
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/word-timestamp check failed/);
  });
});

// Zotero inserts a registered stylesheet into the preferences window; the
// markup's ? icons are styled by it (ui/prefs-pane.ts registerPrefsPane).
// Scripts stay out: Zotero runs them before the markup exists.
describe('registerPrefsPane', () => {
  it('registers the markup with its stylesheet and no scripts', async () => {
    const register = vi.fn((_options: Record<string, unknown>) => Promise.resolve());
    (globalThis as any).Zotero = { PreferencePanes: { register } };
    try {
      await registerPrefsPane('jar:file:///zotero-tts.xpi!/', 'zotero-tts@xujialiu.top', '1.8.1');
    } finally {
      delete (globalThis as any).Zotero;
    }
    expect(register).toHaveBeenCalledTimes(1);
    const options = register.mock.calls[0][0];
    expect(options).toMatchObject({
      pluginID: 'zotero-tts@xujialiu.top',
      src: 'jar:file:///zotero-tts.xpi!/content/preferences.xhtml',
      stylesheets: ['jar:file:///zotero-tts.xpi!/content/preferences.css'],
    });
    expect(options).not.toHaveProperty('scripts');
  });
});

// Zotero removes a plugin's panes on shutdown through an observer that runs
// only after it has awaited the bootstrap's shutdown — later than the next
// instance's register, on a reload (issue #28). So shutdown removes the
// pane itself, and the observer then finds nothing to do.
describe('unregisterPrefsPane', () => {
  it('unregisters the pane by its id', () => {
    const unregister = vi.fn();
    (globalThis as any).Zotero = { PreferencePanes: { unregister } };
    try {
      unregisterPrefsPane();
    } finally {
      delete (globalThis as any).Zotero;
    }
    expect(unregister).toHaveBeenCalledWith('zotero-tts-pane');
  });

  it('is nothing to do on a Zotero without unregister', () => {
    (globalThis as any).Zotero = { PreferencePanes: {} };
    try {
      expect(() => unregisterPrefsPane()).not.toThrow();
    } finally {
      delete (globalThis as any).Zotero;
    }
  });
});
