import { probeWav } from './probe-wav';
import { describe, expect, it, vi } from 'vitest';
import { createSystemProvider, listSystemVoiceRecords, platformName, systemUnavailableReason } from '../../../../src/core/providers/system';
import type { SpeechBackend } from '../../../../src/core/providers/system/backend';
import type { SystemRequestBody, SystemResponse } from '../../../../src/core/providers/system/protocol';
import { collectCatalog } from '../../../../src/read-aloud/catalog';
import { createRemoteInterface } from '../../../../src/read-aloud/remote-interface';
import type { VoiceCatalogSnapshot } from '../../../../src/read-aloud/voice-catalog';
import { listBrowserVoices } from '../../../../src/ui/voice-browser-rows';

const NEVER_ABORTS = { aborted: false, addEventListener() {}, removeEventListener() {} } as unknown as AbortSignal;

const VOICES = [
  { id: 'onecore/MSTTS_V110_enUS_MarkM', name: 'Microsoft Mark', desc: 'Microsoft Mark - English (United States)', lang: 'en-US' },
  { id: 'sapi5/TTS_MS_ZH-CN_HUIHUI_11.0', name: 'Microsoft Huihui Desktop', desc: 'Microsoft Huihui Desktop - Chinese (Simplified)', lang: 'zh-CN' },
];

/** What the macOS backend reports: the identifier as the id, the display name twice, Gecko's tag. */
const MAC_VOICES = [
  { id: 'osx/com.apple.voice.compact.en-US.Samantha', name: 'Samantha', desc: 'Samantha', lang: 'en-US' },
  { id: 'osx/com.apple.voice.compact.kn-IN.Alpana', name: 'Soumya', desc: 'Soumya', lang: 'kn-IN' },
];

/** The backend replaced by a table of answers, so the provider is tested without a process. */
function fakeBackend(answer: (request: SystemRequestBody) => Partial<SystemResponse> | Promise<Partial<SystemResponse>>, platform: 'win' | 'mac' = 'win') {
  const sent: SystemRequestBody[] = [];
  const backend: SpeechBackend = {
    platform,
    wordTimestamps: platform === 'win',
    send: async (request) => {
      sent.push(request);
      return { id: sent.length, ok: true, ...(await answer(request)) } as SystemResponse;
    },
    stop: () => {},
    reset: () => {},
    state: () => ({ running: true, starts: 1, sent: sent.length, queued: 0, lastError: null }),
  };
  return { backend, sent };
}

/** A WAV as say lays it out: fmt, a FLLR filler, then a data chunk of `dataBytes` samples' worth. */
function sayWav(dataBytes: number): Uint8Array {
  const filler = 4044;
  const out = new Uint8Array(12 + 8 + 16 + 8 + filler + 8 + dataBytes);
  const view = new DataView(out.buffer);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, out.length - 8, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  ascii(36, 'FLLR');
  view.setUint32(40, filler, true);
  ascii(44 + filler, 'data');
  view.setUint32(48 + filler, dataBytes, true);
  return out;
}

function setup(
  options: {
    answer?: (r: SystemRequestBody) => any;
    bytes?: Uint8Array;
    backend?: SpeechBackend | null;
    platform?: 'win' | 'mac';
  } = {},
) {
  const files: string[] = [];
  const removed: string[] = [];
  const fake = fakeBackend(options.answer ?? (() => ({ voices: options.platform === 'mac' ? MAC_VOICES : VOICES })), options.platform);
  const provider = createSystemProvider({
    backend: options.backend === undefined ? fake.backend : options.backend,
    unsupportedReason: options.backend === null ? 'no helper on this platform' : undefined,
    tempFile: async () => {
      files.push(`C:\\tmp\\zotero-tts-abc-${files.length}.wav`);
      return files[files.length - 1];
    },
    readFile: async () => options.bytes ?? probeWav(),
    removeFile: async (path) => {
      removed.push(path);
    },
    debug: vi.fn(),
  });
  return { provider, files, removed, sent: fake.sent };
}

const TEXT = 'Read Aloud gives Zotero a voice, and this plugin gives it more.';
/** The marks Microsoft Mark actually returned for that sentence (WinRT word track, 2026-08-29). */
const MARKS = [
  { t: 101, c: 0, n: 4 },
  { t: 316, c: 5, n: 5 },
  { t: 641, c: 11, n: 5 },
  { t: 931, c: 17, n: 6 },
  { t: 3146, c: 58, n: 4 },
];

describe('createSystemProvider', () => {
  it('publishes the installed voices as catalog entries', async () => {
    const t = setup();
    await expect(t.provider.listVoices()).resolves.toEqual([
      { id: 'onecore/MSTTS_V110_enUS_MarkM', label: 'Mark', locale: 'en-US' },
      { id: 'sapi5/TTS_MS_ZH-CN_HUIHUI_11.0', label: 'Huihui Desktop', locale: 'zh-CN' },
    ]);
    expect(t.sent).toEqual([{ op: 'voices' }]);
    expect(t.provider.id).toBe('system');
    expect(t.provider.capabilities.wordTimestamps).toBe(true);
  });

  it('reports an empty list as a failure, with whatever the helper said about either API', async () => {
    const t = setup({ answer: () => ({ voices: [], notes: ['System.Speech: assembly not found'] }) });
    await expect(t.provider.listVoices()).rejects.toThrow(/Windows reported no installed voices: System.Speech: assembly not found/);
  });

  it('synthesizes through the helper, hands back the WAV, and removes the temp file', async () => {
    const t = setup({ answer: () => ({ ms: 4190, words: MARKS }) });
    const result = await t.provider.synthesize(TEXT, { voice: 'onecore/MSTTS_V110_enUS_MarkM', signal: NEVER_ABORTS });
    expect(t.sent).toEqual([{ op: 'speak', voice: 'onecore/MSTTS_V110_enUS_MarkM', text: TEXT, file: t.files[0] }]);
    expect(result.audio.type).toBe('audio/wav');
    expect(result.audio.size).toBe((await probeWav()).length);
    expect(t.removed).toEqual(t.files);
  });

  it('turns the engine’s word marks into timestamps that slice their own words', async () => {
    const t = setup({ answer: () => ({ ms: 4190, words: MARKS }) });
    const result = await t.provider.synthesize(TEXT, { voice: 'onecore/MSTTS_V110_enUS_MarkM', signal: NEVER_ABORTS });
    expect(result.timestamps?.map((s) => TEXT.slice(s.charStart, s.charEnd))).toEqual(['Read', 'Aloud', 'gives', 'Zotero', 'more']);
    expect(result.note).toBeUndefined();
  });

  it('falls back to sentence highlighting, saying why, when the marks do not fit the audio', async () => {
    // System.Speech at its default rate: marks 22050/16000 too late
    const late = [{ t: 137, c: 0, n: 4 }, { t: 4767, c: 58, n: 4 }];
    const t = setup({ answer: () => ({ ms: 4559, words: late }) });
    const result = await t.provider.synthesize(TEXT, { voice: 'sapi5/TTS_MS_EN-US_DAVID_11.0', signal: NEVER_ABORTS });
    expect(result.timestamps).toBeUndefined();
    expect(result.note).toMatch(/2 word marks that do not fit 4559 ms/);
    // The audio is still delivered; only the word highlight is given up
    expect(result.audio.size).toBe((await probeWav()).length);
  });

  it('says so plainly when the engine reported no marks at all', async () => {
    const t = setup({ answer: () => ({ ms: 1000, words: [] }) });
    const result = await t.provider.synthesize(TEXT, { voice: 'onecore/X', signal: NEVER_ABORTS });
    expect(result.note).toBe('the engine reported no word marks');
  });

  it('preserves audio and the explicit reason when the helper cannot verify a voice format', async () => {
    const timingNote = 'the SAPI voice audio format could not be verified; using sentence highlighting';
    const t = setup({ answer: () => ({ ms: 1000, words: [], timingNote }) });
    const result = await t.provider.synthesize(TEXT, { voice: 'sapi5/X', signal: NEVER_ABORTS });
    expect(result.audio.size).toBe((await probeWav()).length);
    expect(result.timestamps).toBeUndefined();
    expect(result.note).toBe(timingNote);
    await expect(t.provider.checkWordTimestamps!('sapi5/X')).resolves.toEqual({ ok: false, detail: timingNote });
    expect(t.removed).toEqual(t.files);
  });

  it('removes the temp file even when the helper failed, so a broken sentence leaks nothing', async () => {
    const t = setup({
      answer: () => {
        throw new Error('no such voice');
      },
    });
    await expect(t.provider.synthesize(TEXT, { voice: 'onecore/X', signal: NEVER_ABORTS })).rejects.toThrow(/no such voice/);
    expect(t.removed).toEqual(t.files);
  });

  it('refuses an empty audio file rather than handing the player nothing to decode', async () => {
    const t = setup({ answer: () => ({ ms: 100, words: [] }), bytes: new Uint8Array(0) });
    await expect(t.provider.synthesize(TEXT, { voice: 'onecore/X', signal: NEVER_ABORTS })).rejects.toThrow(/Windows speech helper wrote an empty audio file/);
  });

  // say writes a header with a data chunk of zero bytes for text it cannot
  // voice, and Zotero's decoder rejects that with an EncodingError (measured
  // 2026-09-06) — a decode failure is a silent stop (issue #42), where empty
  // audio is the short pause the remote interface already plays
  it('hands a WAV with no samples on as empty audio, which the player turns into a pause', async () => {
    const t = setup({ answer: () => ({}), bytes: sayWav(0), platform: 'mac' });
    const result = await t.provider.synthesize('   ', { voice: 'osx/com.apple.voice.compact.en-US.Samantha', signal: NEVER_ABORTS });
    expect(result.audio.size).toBe(0);
    // And one with samples, however few, goes through as it is
    const some = setup({ answer: () => ({}), bytes: sayWav(512), platform: 'mac' });
    const played = await some.provider.synthesize('***', { voice: 'osx/com.apple.voice.compact.en-US.Samantha', signal: NEVER_ABORTS });
    expect(played.audio.size).toBe(sayWav(512).length);
  });

  it('refuses a voice id that is not one of ours before spending a request on it', async () => {
    const t = setup();
    await expect(t.provider.synthesize(TEXT, { voice: 'af_bella', signal: NEVER_ABORTS })).rejects.toThrow(/Not a system voice id/);
    expect(t.sent).toEqual([]);
  });

  describe('the pane’s checks', () => {
    it('proves the configuration by listing, since there is nothing else to be wrong', async () => {
      const t = setup();
      await expect(t.provider.checkConnection!()).resolves.toBeUndefined();
      expect(t.sent).toEqual([{ op: 'voices' }]);
    });

    it('proves word timestamps with one real synthesis of the voice about to be offered', async () => {
      const t = setup({ answer: () => ({ ms: 900, words: [{ t: 40, c: 0, n: 4 }, { t: 400, c: 5, n: 5 }] }) });
      await expect(t.provider.checkWordTimestamps!('onecore/X')).resolves.toEqual({ ok: true });
      expect(t.sent[0]).toMatchObject({ op: 'speak', text: 'Read aloud.' });
    });

    it('reports a voice whose marks do not fit its audio, which is the trap worth catching', async () => {
      const t = setup({ answer: () => ({ ms: 300, words: [{ t: 40, c: 0, n: 4 }, { t: 400, c: 5, n: 5 }] }) });
      await expect(t.provider.checkWordTimestamps!('sapi5/X')).resolves.toEqual({
        ok: false,
        detail: "the engine's 2 word marks do not fit 300 ms of audio",
      });
    });

    it('has no synthesis probe of its own on Windows: the marks probe already is one', () => {
      expect(setup().provider.checkSynthesis).toBeUndefined();
    });
  });

  // Issue #23: the macOS backend has no word marks, and the provider says so
  // rather than probing for them or handing Zotero an empty timeline
  describe('on macOS, where the backend has no word marks', () => {
    const SAMANTHA = 'osx/com.apple.voice.compact.en-US.Samantha';
    const mac = (answer: (r: SystemRequestBody) => any = (r) => (r.op === 'voices' ? { voices: MAC_VOICES } : {})) => setup({ platform: 'mac', answer });

    it('publishes the voices with sentence-level highlighting declared', async () => {
      const t = mac();
      expect(t.provider.capabilities.wordTimestamps).toBe(false);
      await expect(t.provider.listVoices()).resolves.toEqual([
        { id: SAMANTHA, label: 'Samantha', locale: 'en-US' },
        { id: 'osx/com.apple.voice.compact.kn-IN.Alpana', label: 'Soumya', locale: 'kn-IN' },
      ]);
    });

    it('hands the audio over with a note instead of a timeline', async () => {
      const t = mac();
      const result = await t.provider.synthesize(TEXT, { voice: SAMANTHA, signal: NEVER_ABORTS });
      expect(t.sent).toEqual([{ op: 'speak', voice: SAMANTHA, text: TEXT, file: t.files[0] }]);
      expect(result.audio.size).toBe((await probeWav()).length);
      expect(result.timestamps).toBeUndefined();
      expect(result.note).toBe('macOS voices come without word timings');
      expect(t.removed).toEqual(t.files);
    });

    it('answers the word-timestamp check from the pane without spending a synthesis', async () => {
      const t = mac();
      await expect(t.provider.checkWordTimestamps!(SAMANTHA)).resolves.toEqual({
        ok: false,
        detail: 'macOS voices have none, so the sentence is highlighted',
      });
      expect(t.sent).toEqual([]);
    });

    it('proves synthesis with one probe instead, which is what catches a broken say in the pane', async () => {
      const t = mac();
      await expect(t.provider.checkSynthesis!(SAMANTHA)).resolves.toBeUndefined();
      expect(t.sent).toEqual([{ op: 'speak', voice: SAMANTHA, text: 'Read aloud.', file: t.files[0] }]);
      expect(t.removed).toEqual(t.files);
    });

    it('lets the probe fail with what say said', async () => {
      const t = mac((r) => {
        if (r.op === 'speak') throw new Error('macOS has no voice "com.apple.voice.nosuch"');
        return { voices: MAC_VOICES };
      });
      await expect(t.provider.checkSynthesis!('osx/com.apple.voice.nosuch')).rejects.toThrow(/has no voice/);
    });

    it('names macOS in an empty listing', async () => {
      const t = mac(() => ({ voices: [] }));
      await expect(t.provider.listVoices()).rejects.toThrow(/^macOS reported no installed voices$/);
    });
  });

  describe('on a platform with no helper', () => {
    it('says so, from every call, instead of failing obscurely', async () => {
      const t = setup({ backend: null });
      await expect(t.provider.listVoices()).rejects.toThrow(/no helper on this platform/);
      await expect(t.provider.synthesize('x', { voice: 'onecore/X', signal: NEVER_ABORTS })).rejects.toThrow(/no helper on this platform/);
      await expect(t.provider.checkConnection!()).rejects.toThrow(/no helper on this platform/);
      expect(t.provider.checkSynthesis).toBeUndefined();
    });
  });
});

describe('partial Windows voice lists (#687)', () => {
  it.each([
    { api: 'Windows.Media', missing: VOICES[0], available: VOICES[1] },
    { api: 'System.Speech', missing: VOICES[1], available: VOICES[0] },
  ])('keeps Only favorites in effect when $api fails', async ({ api, missing, available }) => {
    const favorite = 'system::' + missing.id;
    const other = 'system::' + available.id;
    let favorites: string[] | null = [favorite];
    let reply = { voices: [available], notes: [api + ': enumeration failed'] };
    const { provider } = setup({ answer: () => reply });
    const getProvider = () => provider;
    const remote = createRemoteInterface({
      getProvider,
      cacheVersion: () => '',
      catalogProviders: () => ['system'],
      getFavoriteVoices: () => favorites,
      listCatalog: onListed => collectCatalog(['system'], getProvider, undefined, { onListed }),
    });
    async function discover() {
      let result!: VoiceCatalogSnapshot;
      await remote.discoverVoices(snapshot => { result = snapshot; });
      return {
        state: result.sources.system,
        unresolved: result.unresolvedFavorites,
        offered: result.offered.map(v => v.id),
        published: result.published.map(v => v.id),
      };
    }

    expect(await discover()).toEqual({ state: 'failed', unresolved: ['system'], offered: [], published: [other] });
    favorites = [other];
    expect((await discover()).offered).toEqual([other]);
    favorites = null;
    expect((await discover()).offered).toEqual([other]);

    // The same rows without a failure confirm absence and allow the fallback.
    favorites = [favorite];
    reply = { voices: [available], notes: [] };
    expect(await discover()).toMatchObject({ state: 'ready', offered: [other] });
    reply = { voices: VOICES, notes: [] };
    expect((await discover()).offered).toEqual([favorite]);
  });

  it('keeps the available System voices and names the correct Provider for each warning', async () => {
    const { provider } = setup({ answer: () => ({ voices: [VOICES[0]], notes: ['System.Speech: enumeration failed'] }) });
    const { voices, problems } = await listBrowserVoices({
      listCatalog: async () => [
        ...await collectCatalog(['system'], () => provider),
        { provider: 'fish', voices: [], notices: [{ kind: 'stale', detail: 'offline' }] },
      ],
    });
    expect(voices.map(v => v.id)).toEqual([VOICES[0].id]);
    expect(problems).toEqual([
      'Some System voices could not be listed. You can still use the voices shown.',
      'Fish Audio’s voice list may be out of date: offline',
    ]);
  });
});

describe('platformName', () => {
  it('names the platform the way the messages do', () => {
    expect(platformName({ platform: 'win' })).toBe('Windows');
    expect(platformName({ platform: 'mac' })).toBe('macOS');
  });
});

describe('listSystemVoiceRecords', () => {
  it('keeps the descriptions the catalog drops, which is what the id mapping needs', async () => {
    const fake = fakeBackend(() => ({ voices: VOICES }));
    const records = await listSystemVoiceRecords({
      backend: fake.backend,
      tempFile: async () => '',
      readFile: async () => new Uint8Array(),
      removeFile: async () => {},
    });
    expect(records.map((r) => r.desc)).toEqual(['Microsoft Mark - English (United States)', 'Microsoft Huihui Desktop - Chinese (Simplified)']);
  });
});

// Issue #38: a tab upgraded over kept calling the stopped instance, whose
// daemon was released — and daemonOf's default blamed the platform, on a
// Windows that had run system voices a minute earlier. The reason the
// wiring hands over must say which of the two actually happened.
describe('systemUnavailableReason', () => {
  it('says the instance stopped once a running daemon was shut down', () => {
    expect(systemUnavailableReason({ stopped: true, platformReason: null })).toBe(
      'System voices are unavailable: this plugin instance has been stopped, likely replaced by an update. Reopen the tab to use the new build.',
    );
    // A stop outranks a platform message: a daemon ran, so the platform was fine
    expect(systemUnavailableReason({ stopped: true, platformReason: 'no helper on this platform' })).toMatch(/has been stopped/);
  });

  it('passes the platform reason through while nothing ever ran', () => {
    expect(systemUnavailableReason({ stopped: false, platformReason: 'no helper on this platform' })).toBe('no helper on this platform');
  });

  it('is silent while a daemon is expected to be there', () => {
    expect(systemUnavailableReason({ stopped: false, platformReason: null })).toBeUndefined();
  });
});

it.each(['win', 'mac'] as const)('cancels pending path allocation before %s starts a new helper (#369)', async platform => {
  const { createDaemon } = await import('../../../../src/core/providers/system/daemon');
  const { createMacBackend } = await import('../../../../src/core/providers/system/mac');
  const launch = vi.fn(async (): Promise<never> => { throw Error('unexpected launch'); });
  const backend = platform === 'win' ? createDaemon({ spawn: launch, timeoutMs: 20 }) : createMacBackend({ run: launch, timeoutMs: 20 });
  const removeFile = vi.fn(async () => {});
  const provider = createSystemProvider({ backend, tempFile: async () => 'stub', removeFile, readFile: vi.fn() });
  const result = provider.synthesize('Read aloud.', { voice: platform === 'win' ? VOICES[0].id : MAC_VOICES[0].id, signal: NEVER_ABORTS });
  backend.stop();
  await expect(result).rejects.toThrow(/stopped/);
  expect(launch).not.toHaveBeenCalled();
  expect(removeFile).toHaveBeenCalledWith('stub');
});
