import { freePricing, type ListedModel } from './model-list';
import { normalizeBaseURL } from './base-url';
import { ShortInputRefusal, SynthesisError } from './errors';
import { isSpeakable } from './speechify';
import { joinMp3, splitText } from './split-text';
import { MULTILINGUAL, type ListVoicesOptions, type ProviderId, type SynthesisOptions, type SynthesisResult, type TTSProvider, type VoiceInfo } from './types';

/**
 * The client the Xiaomi MiMo and OpenAI Compatible sections share
 * (issue #113): OpenAI's speech API as every server that speaks it has it —
 * `/v1/audio/speech` for the bytes, `/v1/models` as the cheapest
 * authenticated probe, `/v1/audio/voices` where a server publishes its
 * voices — plus the chat completions route that carries audio as base64,
 * which is all Xiaomi MiMo's TTS has (issue #50). What used to be read off
 * the hostname is said by the caller: whether a key is required, the route,
 * the voices the server documents, the name its errors carry.
 */

/**
 * How a server synthesizes: OpenAI's `/v1/audio/speech`, which answers with
 * the audio bytes, or a chat completion with an `audio` object, which
 * answers with base64 audio inside the JSON — the shape OpenAI gave its
 * audio chat models, and the only one Xiaomi MiMo's TTS has (issue #50:
 * its `/v1/audio/speech` is a 404 at the gateway).
 */
export type SynthesisRoute = 'speech' | 'chat';

export type OpenAICompatibleConfig = {
  /** The provider's id: the voice ids' prefix and the player's tier key. */
  id: ProviderId;
  /** What the errors call the server: "OpenAI speech: HTTP 502". */
  label: string;
  apiKey: string;
  baseURL: string;
  /**
   * Sent with every request, before the Authorization header. For gateways
   * that authenticate with their own headers — a Cloudflare Access service
   * token (`CF-Access-Client-Id` / `CF-Access-Client-Secret`), a reverse
   * proxy with a custom header — in front of a server that has no key.
   */
  headers?: Record<string, string>;
  model: string;
  /** Comma-separated voice ids to offer; empty means "ask the server, else `defaultVoices`, else nothing". */
  voices?: string;
  /**
   * Whether a request without a key is refused before it goes out — a
   * hosted service, which answers 401 otherwise. A compatible server may
   * have none (Kokoro-FastAPI, Chatterbox-TTS-Server) or sit behind a
   * gateway that wants other headers: with no key the request goes out
   * without Authorization, and a server that wanted one answers 401.
   */
  keyRequired: boolean;
  route: SynthesisRoute;
  /** The voices the server documents, for one that publishes no list; none when absent. */
  defaultVoices?: readonly string[];
};

/** "alloy, nova" or one per line → ['alloy', 'nova']. */
export function parseVoiceIds(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
}

/**
 * Read a voice list in the shapes OpenAI-compatible servers use — there is
 * no standard: Kokoro-FastAPI answers `{ voices: [{ id, name }] }`, others
 * `{ voices: ["id"] }`, `{ data: [...] }`, or a bare array. Returns [] when
 * nothing usable is found.
 */
export function parseVoiceList(body: unknown): { id: string; label: string }[] {
  const container = body as { voices?: unknown; data?: unknown } | unknown[] | null;
  const items = Array.isArray(container)
    ? container
    : Array.isArray(container?.voices)
      ? container.voices
      : Array.isArray(container?.data)
        ? container.data
        : [];
  const out: { id: string; label: string }[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      if (item) out.push({ id: item, label: item });
      continue;
    }
    const obj = item as { id?: unknown; voice_id?: unknown; name?: unknown } | null;
    const id = [obj?.id, obj?.voice_id, obj?.name].find((v) => typeof v === 'string' && v) as string | undefined;
    if (!id) continue;
    const name = typeof obj?.name === 'string' && obj.name ? obj.name : id;
    out.push({ id, label: name });
  }
  return out;
}

/** `{ data: [{ id }] }` as OpenAI answers, or `{ models: [...] }`, or a bare array. */
export function compatibleModels(body: unknown): ListedModel[] {
  const container = body as { data?: unknown; models?: unknown } | unknown[] | null;
  const items = Array.isArray(container)
    ? container
    : Array.isArray(container?.data)
      ? container.data
      : Array.isArray(container?.models)
        ? container.models
        : [];
  const out = new Map<string, ListedModel>();
  for (const item of items) {
    const id = typeof item === 'string' ? item : (item as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !id || out.has(id)) continue;
    const meta = item as { pricing?: unknown; output_modalities?: unknown; architecture?: { modality?: string; output_modalities?: unknown } };
    const modalities = meta?.output_modalities ?? meta?.architecture?.output_modalities;
    const speechName = /tts|text.to.speech|kokoro|chatterbox|fish.speech/i.test(id);
    const outputs = Array.isArray(modalities) ? modalities.map(m => typeof m === 'string' ? m : m?.type)
      : meta?.architecture?.modality?.split('->')[1]?.split('+');
    const speech = outputs ? outputs.includes('speech') || (speechName && outputs.includes('audio')) : speechName;
    out.set(id, { id, speech, free: freePricing(meta?.pricing) });
  }
  return [...out.values()];
}

export function parseModelList(body: unknown): string[] {
  return compatibleModels(body).map(m => m.id);
}

/** The longest `input` OpenAI's speech route takes, in characters (issue #201). */
export const SPEECH_INPUT_MAX = 4096;

/** The answers that mean "no voice list on this server" (OpenAI itself answers 404): the documented voices then. */
const NO_VOICE_LIST = new Set([404, 405, 501]);

/**
 * The speech route's reply as audio. A gateway that wants a browser login
 * redirects to its login page, which `fetch` follows to a 200 HTML page
 * (issue #199): a page or data type is not audio. No type, `audio/*` and
 * `application/octet-stream` are what servers send.
 */
async function speechAudio(response: Response, what: string): Promise<Blob> {
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (/^text\/|html|json|xml/.test(type)) {
    const page = /html/.test(type);
    throw new SynthesisError(
      'unknown',
      `${what}: the server answered with ${page ? `a web page (${type})` : type}, not audio${page ? '. Is a login page in front of it?' : ''}`,
    );
  }
  return response.blob();
}

function statusError(status: number, what: string): SynthesisError {
  if (status === 401 || status === 403) return new SynthesisError('auth', `${what}: the server rejected the API key (${status})`);
  if (status === 429) return new SynthesisError('rate-limit', `${what}: rate limited (429)`);
  return new SynthesisError('unknown', `${what}: HTTP ${status}`);
}

/**
 * What the server said, from an error body in OpenAI's shape — the longer
 * of `error.message` and `error.param`, since OpenAI puts the detail in the
 * message ("Invalid value: 'x'. Supported values are…", param "voice") and
 * MiMo in the param ("Unknown voice: x. Available voices: […]", message
 * "Param Incorrect"). Empty for anything else.
 */
export function serverReason(body: string): string {
  return refusalDetail(body).reason;
}

function refusalDetail(body: string): { reason: string; param?: string; detail?: string } {
  try {
    const reply = JSON.parse(body) as { error?: unknown; detail?: unknown } | null;
    const error = reply?.error;
    if (typeof error === 'string') return { reason: error.trim().slice(0, 300) };
    const fields = error as { message?: unknown; param?: unknown } | null;
    const texts = [fields?.message, fields?.param].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
    return {
      reason: texts.sort((a, b) => b.length - a.length)[0]?.trim().slice(0, 300) ?? '',
      param: typeof fields?.param === 'string' ? fields.param.trim().slice(0, 300) : undefined,
      detail: typeof reply?.detail === 'string' ? reply.detail : undefined,
    };
  } catch {
    return { reason: '' };
  }
}

/**
 * The typed error for a refused request. OpenAI reports an exhausted
 * balance as 429 with code "insufficient_quota" — the same status as rate
 * limiting, told apart only by the body. Any other refusal quotes the
 * server's reason after the status, when the body gives one: a wrong voice
 * id is the common case, and the server names the right ones.
 */
async function refusal(response: Response, what: string, id: ProviderId): Promise<SynthesisError> {
  const body = await response.text().catch(() => null);
  if (response.status === 402) return new SynthesisError('quota', `${what}: payment required (402)`);
  if (response.status === 429 && body && /insufficient_quota|exceeded your current quota/i.test(body)) {
    return new SynthesisError('quota', 'The server refused to synthesize: quota exceeded (insufficient_quota)');
  }
  const error = statusError(response.status, what);
  if (error.kind !== 'unknown') return error;
  if (body === null) return new SynthesisError('network', `${what}: reply download failed`);
  const { reason, param, detail } = refusalDetail(body);
  if (id === 'mimo' && response.status === 400 && param && /^Unknown voice:/i.test(param)) {
    return new SynthesisError('unavailable-choice', `${error.message} — ${param}`);
  }
  const message = reason ? `${error.message} — ${reason}` : error.message;
  // Only a completed empty body is a bare Chatterbox 500. A gateway can
  // explain a failure outside the OpenAI envelope (#640).
  const inputReason = reason || detail || body;
  const chatterbox = id === 'compatible' && response.status === 500 &&
    (!body.trim() || /alignment_stream_analyzer|Expected reduction dim 1 to have non-zero size/i.test(inputReason));
  if (chatterbox || ShortInputRefusal.matches(response.status, inputReason)) {
    return new ShortInputRefusal(message);
  }
  return reason ? new SynthesisError('unknown', message) : error;
}

/** The base64 audio of a chat completion reply, `choices[0].message.audio.data`; null when the reply carries none. */
export function chatAudioData(reply: unknown): string | null {
  const choices = (reply as { choices?: unknown } | null)?.choices;
  const first = (Array.isArray(choices) ? choices[0] : null) as { message?: { audio?: { data?: unknown } | null } | null } | null;
  const data = first?.message?.audio?.data;
  return typeof data === 'string' && data ? data : null;
}

/** Base64 to a Blob, byte for byte. `atob` is on the plugin sandbox's whitelist. */
export function decodeBase64Audio(data: string, type: string): Blob {
  const binary = atob(data.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

export function createOpenAICompatibleProvider(cfg: OpenAICompatibleConfig, deps: { fetch: typeof fetch }): TTSProvider {
  // Tolerates the SDK's `/v1` suffix and trailing slashes
  const base = () => normalizeBaseURL(cfg.baseURL);
  const authHeaders = (): Record<string, string> => ({
    ...(cfg.headers ?? {}),
    ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
  });
  const missingKey = () => cfg.keyRequired && !cfg.apiKey;
  const noKey = () => new SynthesisError('no-key', `${cfg.label} API key is not set`);

  async function get(path: string, signal?: AbortSignal): Promise<Response> {
    try {
      return await deps.fetch(`${base()}${path}`, { headers: authHeaders(), signal });
    } catch (e) {
      throw new SynthesisError('network', `Cannot reach ${base()}: ${e}`);
    }
  }

  /**
   * One synthesis on the configured route, the reply as audio. The speech
   * route answers with the bytes. The chat route answers with JSON: the
   * text goes as an `assistant` message with an `audio` object naming the
   * voice and format, and the mp3 comes back as base64 in
   * `choices[0].message.audio.data`; a reply without it — a chat model in
   * the Model field answers text — is an error here, at Test connection and
   * while reading alike, never a silent empty segment. The `note` names the
   * route in the debug output (read-aloud/remote-interface.ts).
   */
  async function speak(text: string, voice: string, signal?: AbortSignal): Promise<{ audio: Blob; note?: string }> {
    const chat = cfg.route === 'chat';
    const what = chat ? 'chat/completions audio' : `${cfg.label} speech`;
    const body = chat
      ? { model: cfg.model, messages: [{ role: 'assistant', content: text }], audio: { format: 'mp3', voice } }
      : { model: cfg.model, voice, input: text, response_format: 'mp3' };
    let response: Response;
    try {
      response = await deps.fetch(`${base()}${chat ? '/v1/chat/completions' : '/v1/audio/speech'}`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      throw new SynthesisError('network', String(e));
    }
    if (!response.ok) throw await refusal(response, what, cfg.id);
    if (!chat) return { audio: await speechAudio(response, what) };
    let reply: unknown;
    try {
      reply = await response.json();
    } catch (e) {
      if ((e as Error)?.name !== 'SyntaxError') throw new SynthesisError('network', `${what}: reply download failed`);
      throw new SynthesisError('unknown', `${what}: the reply was not JSON`);
    }
    const data = chatAudioData(reply);
    if (!data) throw new SynthesisError('unknown', `${what}: the reply carried no audio — is "${cfg.model}" a speech model?`);
    try {
      return { audio: decodeBase64Audio(data, 'audio/mpeg'), note: 'audio through /v1/chat/completions' };
    } catch (e) {
      throw new SynthesisError('unknown', `${what}: the audio was not valid base64 (${e})`);
    }
  }

  /**
   * A text over the speech route's cap in pieces, asked for at once and
   * joined into one clip (issue #201). OpenAI refuses an `input` over
   * 4,096 characters with a 400; Zotero can hand over a longer Segment.
   */
  async function speakInPieces(text: string, voice: string, signal?: AbortSignal): Promise<{ audio: Blob; note?: string }> {
    if (cfg.route === 'chat' || text.length <= SPEECH_INPUT_MAX) return speak(text, voice, signal);
    // A split can isolate a separator. Every piece with words must supply
    // audio, or the joined clip would cache an incomplete sentence (#605).
    const pieces = splitText(text, SPEECH_INPUT_MAX).filter(piece => isSpeakable(piece.text));
    const replies = await Promise.all(pieces.map((piece) => speak(piece.text, voice, signal)));
    if (replies.some(reply => !reply.audio.size)) {
      throw new SynthesisError('decode-failed', `${cfg.label}: a speech piece returned no audio`);
    }
    const bytes = await Promise.all(replies.map(async (reply) => new Uint8Array(await reply.audio.arrayBuffer())));
    return { audio: new Blob([joinMp3(bytes) as Uint8Array<ArrayBuffer>], { type: 'audio/mpeg' }), note: `${cfg.label} speech in ${pieces.length} pieces` };
  }

  const provider: TTSProvider = {
    id: cfg.id,
    // OpenAI's speech endpoint returns no timing information at all, and
    // neither does the chat route (MiMo's `transcript` is null, probed
    // 2026-09-06). Per spec §4.1, we don't estimate.
    capabilities: { wordTimestamps: false },

    /**
     * Voices, in order of trust: the ones the user typed; the ones the
     * server publishes on /v1/audio/voices (a common extension of
     * OpenAI-compatible servers — OpenAI itself answers 404); the ones the
     * caller documents for it (OpenAI's own list, MiMo's), when the server
     * says it has no list. A server that cannot be reached at all, or
     * answers the list with an error, is an error, not a reason to show
     * the documented names for it.
     */
    async listVoices(options?: ListVoicesOptions): Promise<VoiceInfo[]> {
      const custom = parseVoiceIds(cfg.voices ?? '');
      if (custom.length) return custom.map((id) => ({ id, label: id, locale: MULTILINGUAL }));

      const response = await get('/v1/audio/voices', options?.signal);
      if (response.ok) {
        let body: unknown = null;
        try {
          body = await response.json();
        } catch (error) {
          if ((error as Error)?.name !== 'SyntaxError') throw new SynthesisError('network', 'The voice list download failed');
          // Not JSON: the route exists but is something else; fall through
        }
        const published = parseVoiceList(body);
        if (published.length) return published.map((v) => ({ ...v, locale: MULTILINGUAL }));
      } else if (!NO_VOICE_LIST.has(response.status)) {
        // A server down behind a gateway answers with a status: it cannot be reached, it has not gone (issue #198)
        throw statusError(response.status, `${base()}/v1/audio/voices`);
      }
      return (cfg.defaultVoices ?? []).map((id) => ({ id, label: id, locale: MULTILINGUAL }));
    },

    /** The model ids the server offers; the cheapest authenticated request the API has, so also the connection probe. */
    async listModelOptions(signal?: AbortSignal): Promise<ListedModel[]> {
      if (missingKey()) throw noKey();
      const url = `${base()}/v1/models`;
      const response = await get('/v1/models', signal);
      // Not every OpenAI-compatible server has a model list (Chatterbox-TTS-
      // Server answers 404); that is "no models published", not a failure —
      // the voice list and the synthesis probe still prove the connection.
      if (cfg.id !== 'mimo' && (response.status === 404 || response.status === 405)) return [];
      if (!response.ok) throw statusError(response.status, url);
      if (cfg.id === 'mimo') {
        const reply = await response.json();
        if (!Array.isArray(reply?.data)) throw new SynthesisError('unknown', 'MiMo returned an invalid Model list');
        // The plain TTS series accepts preset voices. Design and clone Models
        // need additional input that a document and a preset voice cannot supply.
        return compatibleModels(reply).filter(m => /^mimo-v[0-9]+(?:\.[0-9]+)*-tts$/.test(m.id));
      }
      // A complete unsupported reply permits manual Model entry. A lost
      // download must stop the check before the speech probe (#623).
      let body: string;
      try {
        body = await response.text();
      } catch {
        throw new SynthesisError('network', 'The Model list download failed');
      }
      try {
        return compatibleModels(JSON.parse(body));
      } catch {
        return [];
      }
    },

    async listModels(signal?: AbortSignal) {
      return (await provider.listModelOptions!(signal)).map(m => m.id);
    },

    async checkConnection(signal?: AbortSignal): Promise<void> {
      await provider.listModels!(signal);
    },

    /**
     * A two-character request on the configured route, discarded.
     * listModels proves the key is accepted; only an actual synthesis
     * proves the account can spend, the voice is accepted and — on the
     * chat route — the model answers audio at all.
     */
    async checkSynthesis(voice: string, signal?: AbortSignal): Promise<void> {
      if (missingKey()) throw noKey();
      const { audio } = await speak('Hi', voice, signal);
      if (!audio.size) throw new SynthesisError('decode-failed', `${cfg.label}: the speech probe returned no audio`);
    },

    async synthesize(text: string, o: SynthesisOptions): Promise<SynthesisResult> {
      if (missingKey()) throw noKey();
      return speakInPieces(text, o.voice, o.signal);
    },
  };
  return provider;
}
