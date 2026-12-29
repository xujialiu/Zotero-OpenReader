import { alignWords, describeAlignment } from '../../align';
import type { TimedWord } from '../../align';
import { normalizeBaseURL } from '../base-url';
import { ShortInputRefusal, SynthesisError } from '../errors';
import type { ListVoicesOptions, SynthesisOptions, SynthesisResult, TTSProvider, VoiceInfo } from '../types';

/** Kokoro voice ids encode language and gender via a prefix, e.g. af_bella = American Female. */
const LOCALE_BY_PREFIX: Record<string, string> = {
  a: 'en-US',
  b: 'en-GB',
  z: 'zh-CN',
  j: 'ja-JP',
  e: 'es-ES',
  f: 'fr-FR',
  h: 'hi-IN',
  i: 'it-IT',
  p: 'pt-BR',
};

export function localeForKokoroVoice(voiceId: string): string {
  const underscore = voiceId.indexOf('_');
  if (underscore < 1) return 'en-US';
  return LOCALE_BY_PREFIX[voiceId[0]] ?? 'en-US';
}

function base64ToBytes(b64: string): ArrayBuffer {
  let binary: string;
  try {
    binary = atob(b64);
  } catch (e) {
    throw new SynthesisError('decode-failed', `Kokoro audio is not valid base64: ${e}`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

type CaptionedResponse = {
  audio?: string;
  timestamps?: { word?: string; start_time?: number; end_time?: number }[];
};

function toTimedWords(raw: CaptionedResponse['timestamps']): TimedWord[] {
  if (!Array.isArray(raw)) return [];
  const words: TimedWord[] = [];
  for (const t of raw) {
    if (typeof t?.word !== 'string' || typeof t.start_time !== 'number' || typeof t.end_time !== 'number') {
      continue;
    }
    words.push({ text: t.word, start: t.start_time, end: t.end_time });
  }
  return words;
}

export type LocalEngineDeps = {
  fetch: typeof fetch;
  /**
   * Sent with every request. For a gateway in front of the server — a
   * Cloudflare Access service token (`CF-Access-Client-Id` /
   * `CF-Access-Client-Secret`), a reverse proxy with its own header — so
   * that the Local engine, and with it word-level highlighting, works from
   * another machine.
   */
  headers?: Record<string, string>;
};

function createKokoroProvider(rawBaseURL: string, deps: LocalEngineDeps): TTSProvider {
  // "http://localhost:8880/v1/" is what the OpenAI SDK docs teach; the paths
  // below already start with /v1 or /dev
  const baseURL = normalizeBaseURL(rawBaseURL);
  // A gateway answers 401/403 when the credentials are missing or wrong;
  // that is a different problem from the server being down, and the pane
  // says so ("rejected the API key") instead of sending the user to Docker.
  const statusError = (what: string, status: number): SynthesisError =>
    status === 401 || status === 403
      ? new SynthesisError('auth', `${what}: the server rejected the credentials (${status})`)
      : status === 429
        ? new SynthesisError('rate-limit', `${what}: rate limited (429)`)
        : new SynthesisError(status === 402 ? 'quota' : 'unknown', `${what} returned ${status}`);
  const call = async (path: string, init: RequestInit): Promise<Response> => {
    const headers = { ...(deps.headers ?? {}), ...((init.headers as Record<string, string> | undefined) ?? {}) };
    try {
      return await deps.fetch(baseURL + path, { ...init, headers });
    } catch (e) {
      // fetch throws outright when the local server isn't up. This must be
      // distinguished here, otherwise the user would just see a "network
      // error" and go check their own broadband (spec §8). The pane shows
      // this sentence as it is (issue #47), so it names the address that was
      // tried and asks the one question there is: Gecko's text is the same
      // for a refused port, a DNS failure and a TLS error.
      throw new SynthesisError('local-server-down', `Cannot reach Kokoro at ${baseURL}. Is the server running? (${e})`);
    }
  };

  return {
    id: 'local',
    capabilities: { wordTimestamps: true },

    async listVoices(options?: ListVoicesOptions): Promise<VoiceInfo[]> {
      const response = await call('/v1/audio/voices', { signal: options?.signal });
      if (!response.ok) {
        throw statusError('Kokoro voices', response.status);
      }
      let body: { voices?: unknown };
      try {
        body = (await response.json()) as { voices?: unknown };
      } catch (e) {
        throw new SynthesisError('decode-failed', `Kokoro voices response is not valid JSON: ${e}`);
      }
      // Older servers list plain ids; current Kokoro-FastAPI lists
      // `{ id, name }` objects. Accept both, or the list comes back empty.
      const entries = body?.voices;
      if (!Array.isArray(entries)) throw new SynthesisError('decode-failed', 'Kokoro returned no voices array');
      const voices: VoiceInfo[] = [];
      for (const entry of entries) {
        const id = typeof entry === 'string' ? entry : (entry as { id?: unknown })?.id;
        if (typeof id !== 'string' || !id.trim()) continue;
        const name = (entry as { name?: unknown })?.name;
        voices.push({ id, label: typeof name === 'string' && name ? name : id, locale: localeForKokoroVoice(id) });
      }
      if (entries.length && !voices.length) throw new SynthesisError('decode-failed', 'Kokoro returned no usable voice IDs');
      return voices;
    },

    async synthesize(text: string, o: SynthesisOptions): Promise<SynthesisResult> {
      const payload = {
        model: 'kokoro',
        input: text,
        voice: o.voice,
        response_format: 'mp3',
        return_timestamps: true,
        // Kokoro-FastAPI streams newline-delimited JSON chunks by default
        // (CaptionedSpeechRequest.stream defaults to true); one JSON object
        // with the whole audio and every timestamp is what is parsed below.
        stream: false,
      };
      const init: RequestInit = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: o.signal,
      };

      const captioned = await call('/dev/captioned_speech', init);
      if ([401, 402, 403, 429].includes(captioned.status)) {
        // The plain endpoint sits behind the same gateway; no point trying it
        throw statusError('Kokoro speech', captioned.status);
      }

      if (captioned.ok) {
        let body: CaptionedResponse;
        try {
          body = (await captioned.json()) as CaptionedResponse;
        } catch (e) {
          if ((e as Error)?.name !== 'SyntaxError') throw new SynthesisError('network', 'Kokoro captioned reply download failed');
          throw new SynthesisError('decode-failed', `Kokoro captioned response is not valid JSON: ${e}`);
        }
        if (typeof body.audio === 'string') {
          const audioBlob = new Blob([base64ToBytes(body.audio)], { type: 'audio/mpeg' });
          const words = toTimedWords(body.timestamps);
          if (!words.length) return { audio: audioBlob, note: 'the captioned reply came without word timestamps' };
          // The server speaks a rewritten text and returns its words (issue
          // #86); the aligner pairs what it can and bridges the rest, and
          // the debug line says how much of each
          const aligned = alignWords(words, text);
          if (!aligned.timestamps.length) return { audio: audioBlob, note: `none of the ${words.length} words the server returned is in the text` };
          const note = describeAlignment(aligned);
          return { audio: audioBlob, timestamps: aligned.timestamps, ...(note ? { note } : {}) };
        }
      }

      // Older versions or minimal deployments may not have
      // /dev/captioned_speech. Fall back to the plain endpoint, at the cost
      // of losing word-level timestamps — per spec §4.1, fall back to
      // sentence-level rather than estimating. The note says why, so the
      // debug output can tell a wrong server from a wordless voice.
      const note = captioned.ok
        ? 'the captioned reply had no audio; fell back to /v1/audio/speech'
        : `/dev/captioned_speech returned ${captioned.status}; fell back to /v1/audio/speech`;
      if (o.signal?.aborted || o.shouldSubmit?.() === false) {
        throw new SynthesisError('network', 'Kokoro fallback cancelled');
      }
      const plain = await call('/v1/audio/speech', init);
      if (!plain.ok) {
        if ([400, 422, 500].includes(plain.status) && ShortInputRefusal.matches(plain.status, await plain.text().catch(() => ''))) {
          throw new ShortInputRefusal(`Kokoro speech returned ${plain.status}: input too short`);
        }
        throw statusError('Kokoro speech', plain.status);
      }
      return { audio: await plain.blob(), note };
    },

    /**
     * Issue #1: any OpenAI-compatible server answers /v1/audio/voices and
     * /v1/audio/speech, so a wrong address "works" with the word timestamps
     * silently gone. This proves /dev/captioned_speech itself, so Test
     * connection can say so while the user is still in the pane.
     */
    async checkWordTimestamps(voice: string, signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }> {
      const input = 'Test.';
      const init: RequestInit = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ model: 'kokoro', input, voice, response_format: 'mp3', return_timestamps: true, stream: false }),
      };
      const notKokoro = 'this looks like a plain OpenAI-compatible server (those belong in OpenAI Compatible), or an old Kokoro-FastAPI';
      const captioned = await call('/dev/captioned_speech', init);
      if (captioned.status === 404 || captioned.status === 405) {
        return { ok: false, detail: `/dev/captioned_speech returned ${captioned.status} — ${notKokoro}` };
      }
      if (!captioned.ok) throw statusError('Kokoro speech', captioned.status);
      let reply: string;
      try {
        reply = await captioned.text();
      } catch {
        throw new SynthesisError('network', 'Kokoro captioned reply download failed');
      }
      let body: CaptionedResponse;
      try {
        body = JSON.parse(reply);
      } catch {
        // A plain server can send uncaptioned audio even on this route (#1).
        const type = captioned.headers.get('content-type') ?? '';
        if (reply && (/^(audio\/|application\/octet-stream)/i.test(type) || /^(RIFF|ID3|OggS)/.test(reply))) {
          return { ok: false, detail: `the reply to /dev/captioned_speech is not captioned JSON — ${notKokoro}` };
        }
        throw new SynthesisError('decode-failed', 'Kokoro captioned response is not valid JSON');
      }
      if (typeof body?.audio !== 'string' || !base64ToBytes(body.audio).byteLength) {
        throw new SynthesisError('decode-failed', 'Kokoro returned no audio for the speech check');
      }
      // Real Kokoro timings may start just before sample zero.
      const words = toTimedWords(body.timestamps).filter(({ start, end }) =>
        Number.isFinite(start) && Number.isFinite(end) && end > Math.max(0, start));
      return alignWords(words, input).timestamps.length
        ? { ok: true }
        : { ok: false, detail: 'the server answered /dev/captioned_speech without word timestamps' };
    },
  };
}

export const kokoroAdapter = {
  id: 'kokoro',
  label: 'Kokoro FastAPI',
  voiceName: 'Kokoro',
  site: { host: 'github.com/remsky/Kokoro-FastAPI', url: 'https://github.com/remsky/Kokoro-FastAPI' },
  defaultBaseURL: 'http://localhost:8880',
  capabilities: { wordTimestamps: true },
  create: createKokoroProvider,
};
