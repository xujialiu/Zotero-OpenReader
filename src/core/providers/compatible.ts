import { SynthesisError } from './errors';
import { compatibleSpeakerId, compatibleSpeakerName, compatibleVoicePrefix, officialAddress } from './compatible-voice';
import { createOpenAICompatibleProvider } from './openai-compatible';
import type { TTSProvider } from './types';

/**
 * The OpenAI Compatible section (issue #113): any server that speaks
 * OpenAI's API at the address typed — Chatterbox-TTS-Server, a hosted
 * service such as Groq or SiliconFlow, a proxy or mirror of OpenAI. The
 * key may stay empty (a server that wanted one answers 401), gateway
 * headers go out with every request, and the voices are the server's own
 * where it publishes them, OpenAI's documented ones where it does not —
 * which is what a proxy of OpenAI needs.
 */

/** The section's name, the player's entry and the errors' prefix; the same in every language, like Kokoro-FastAPI. */
export const COMPATIBLE_LABEL = 'OpenAI Compatible';

export const OPENAI_DEFAULT_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
] as const;

export type CompatibleConfig = {
  baseURL: string;
  apiKey: string;
  model: string;
  /** Comma-separated voice ids to offer; empty means the server's list, else OpenAI's documented voices. */
  voices?: string;
  /** Sent with every request: a gateway's token, or a header the server wants instead of a bearer. */
  headers?: Record<string, string>;
};

export function createCompatibleProvider(cfg: CompatibleConfig, deps: { fetch: typeof fetch }): TTSProvider {
  const provider = createOpenAICompatibleProvider(
    {
      id: 'compatible',
      label: COMPATIBLE_LABEL,
      baseURL: cfg.baseURL,
      apiKey: cfg.apiKey,
      headers: cfg.headers,
      model: cfg.model,
      voices: cfg.voices,
      keyRequired: false,
      route: 'speech',
      defaultVoices: OPENAI_DEFAULT_VOICES,
    },
    deps,
  );
  if (cfg.baseURL.trim()) return provider;
  // No address yet: every call says so instead of fetching a bare path
  const noAddress = () => Promise.reject(new SynthesisError('network', `${COMPATIBLE_LABEL}: no server address`));
  return { ...provider, listVoices: noAddress, listModels: noAddress, listModelOptions: noAddress, checkConnection: noAddress, checkSynthesis: noAddress, synthesize: noAddress };
}

/** A stale catalog (including an open preview) cannot speak on a new server. */
export function createCompatibleCatalogProvider(cfg: CompatibleConfig & { officialKey: boolean }, deps: { fetch: typeof fetch }): TTSProvider {
  if (cfg.officialKey && cfg.apiKey && !officialAddress(cfg.baseURL)) {
    const blocked = () => Promise.reject(new SynthesisError('auth', 'Clear the transferred OpenAI key before changing servers.'));
    return { id: 'compatible', capabilities: { wordTimestamps: false }, listVoices: blocked, listModels: blocked, listModelOptions: blocked,
      checkConnection: blocked, checkSynthesis: blocked, synthesize: blocked };
  }
  const server = createCompatibleProvider(cfg, deps);
  const prefix = compatibleVoicePrefix(cfg.baseURL);
  const raw = (voice: string) => {
    if (!voice.startsWith(prefix)) throw new SynthesisError('unknown', 'Choose a voice on the current OpenAI Compatible server.');
    const id = voice.slice(prefix.length);
    const name = compatibleSpeakerName(id);
    if (compatibleSpeakerId(name) !== id) throw new SynthesisError('unknown', 'Choose a voice on the current Model.');
    return name;
  };
  return {
    ...server,
    async listVoices(options) {
      return (await server.listVoices(options)).map(v => ({ ...v, id: prefix + compatibleSpeakerId(v.id) }));
    },
    async checkSynthesis(voice, signal) { return server.checkSynthesis!(raw(voice), signal); },
    async synthesize(text, options) { return server.synthesize(text, { ...options, voice: raw(options.voice) }); },
  };
}
