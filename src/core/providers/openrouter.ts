import { t } from '../l10n';
import { withTimeout } from '../timeout';
import { pcm16ToWav } from '../wav';
import { SynthesisError } from './errors';
import { localeForKokoroVoice } from './local/kokoro';
import { MULTILINGUAL, type TTSProvider, type VoiceInfo } from './types';

const BASE = 'https://openrouter.ai/api/v1';
const MODEL = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i;
// These Models take a generative prompt or speaker direction in the input itself.
const PROMPT_MODELS = new Set(['bytedance-seed/seed-audio-1-0', 'bytedance-seed/seed-audio-1-5', 'qwen/qwen-audio-3.1-tts-next']);
// OpenRouter's speech request schema explicitly permits an omitted voice for
// these adapters. A missing published voice list alone tells us nothing.
const DEFAULT_VOICE_ADAPTERS = new Set(['fish-audio', 'assemblyai', 'heygen', 'speechify']);
const FORMATS = ['mp3', 'wav', 'opus', 'flac', 'pcm'] as const;
type Format = typeof FORMATS[number];
type SpeechOutput = {
  type: string;
  languages?: string[];
  supported_parameters?: { voice?: { values?: string[] }; response_format?: { values?: string[] } };
};
type Endpoint = { provider_slug?: string; output_modalities?: SpeechOutput[] };
type SpeechModel = Endpoint & { id: string; name?: string; endpoints?: Endpoint[] };
type Choice = { info: VoiceInfo; model: string; modelName: string; voice: string | null; format: Format; only?: string[] };
type Catalog = Map<string, Choice>;

// A provider instance is built per operation. Keep only public speech metadata
// here so generation can resolve the chosen voice without listing every Segment.
const catalogs = new WeakMap<typeof fetch, Catalog>();

export function openRouterChoice(id: string) {
  const boundary = id.indexOf('#');
  const model = id.slice(0, boundary);
  if (boundary < 0 || !MODEL.test(model)) return null;
  return { model, voice: id.slice(boundary + 1) || null };
}

function voiceLocale(model: string, voice: string | null, languages?: string[]): string {
  if (voice && model === 'hexgrad/kokoro-82m') return localeForKokoroVoice(voice);
  if (voice && model.startsWith('microsoft/mai-voice-')) {
    const locale = /^([a-z]{2,3}-[A-Z]{2})-/.exec(voice);
    if (locale) return locale[1];
  }
  if (voice && model.startsWith('deepgram/')) {
    const locale = /-([a-z]{2})(?:-([A-Z]{2}))?$/.exec(voice);
    if (locale) return locale[1] + (locale[2] ? '-' + locale[2] : '');
  }
  const single = languages?.length === 1 ? languages[0] : '';
  return /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(single) ? single : MULTILINGUAL;
}

function catalogOf(models: SpeechModel[]): Catalog {
  const result: Catalog = new Map();
  for (const model of models) {
    if (typeof model?.id !== 'string' || !MODEL.test(model.id) || PROMPT_MODELS.has(model.id)) continue;
    const endpoints = model.endpoints?.length ? model.endpoints : [model];
    const routes = new Map<string | null, { output: SpeechOutput; endpoint: Endpoint }[]>();
    for (const endpoint of endpoints) {
      const output = endpoint.output_modalities?.find(o => o.type === 'speech');
      if (!output) continue;
      const published = output.supported_parameters?.voice?.values;
      const voices: (string | null)[] = Array.isArray(published)
        ? published.filter(v => typeof v === 'string' && v.length > 0) : [];
      const adapter = (endpoint.provider_slug ?? model.id).split('/')[0];
      if (DEFAULT_VOICE_ADAPTERS.has(adapter)) voices.push(null);
      for (const voice of new Set(voices)) {
        const known = routes.get(voice) ?? [];
        known.push({ output, endpoint });
        routes.set(voice, known);
      }
    }
    for (const [voice, routesForVoice] of routes) {
      // Raw PCM needs a known sample rate. HeyGen documents 44.1 kHz mono.
      const format = FORMATS.find(f => (f !== 'pcm' || model.id.startsWith('heygen/heygen-voice-1')) &&
        routesForVoice.some(r => r.output.supported_parameters?.response_format?.values?.includes(f)));
      if (!format) continue;
      const matching = routesForVoice.filter(r => r.output.supported_parameters?.response_format?.values?.includes(format));
      const only = matching.length < endpoints.length ? matching.map(r => r.endpoint.provider_slug).filter((v): v is string => !!v) : undefined;
      if (only && !only.length) continue;
      const id = model.id + '#' + (voice ?? '');
      const info = { id, label: (model.name || model.id) + ' · ' + (voice ?? t('ztts-openrouter-default')),
        locale: voiceLocale(model.id, voice, model.output_modalities?.find(o => o.type === 'speech')?.languages) };
      result.set(id, { info, model: model.id, modelName: model.name || model.id, voice, format, only });
    }
  }
  return result;
}

const timeout = () => new SynthesisError('network', 'OpenRouter request timed out');

async function publicData(fetch: typeof globalThis.fetch, path: string, signal?: AbortSignal) {
  const read = async () => {
    const response = await fetch(BASE + path, { headers: {}, redirect: 'error', signal });
    if (!response.ok) throw new SynthesisError('network', 'OpenRouter returned HTTP ' + response.status);
    const data: unknown = (await response.json())?.data;
    if (!Array.isArray(data)) throw new SynthesisError('unknown', 'OpenRouter returned an invalid Model list');
    return data;
  };
  return withTimeout(read(), 15000, timeout);
}

async function loadCatalog(fetch: typeof globalThis.fetch, signal?: AbortSignal): Promise<Catalog> {
  const catalog = catalogOf(await publicData(fetch, '/audio/speech/models', signal));
  if (!catalog.size) throw new SynthesisError('unknown', 'OpenRouter returned no selectable speech voices');
  if (!signal?.aborted) catalogs.set(fetch, catalog);
  return catalog;
}

type Cost = 'free' | 'paid' | 'unknown';
function modelCost(pricing?: Record<string, unknown>): Cost {
  if (!pricing || pricing.prompt == null || pricing.completion == null) return 'unknown';
  const rates = Object.entries(pricing).filter(([key]) => key !== 'discount').map(([, value]) =>
    typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN);
  if (rates.some(rate => !Number.isFinite(rate) || rate < 0)) return 'unknown';
  return rates.every(rate => rate === 0) ? 'free' : 'paid';
}

export async function openRouterModels(fetch: typeof globalThis.fetch) {
  const [catalog, prices] = await Promise.all([loadCatalog(fetch),
    publicData(fetch, '/models?output_modalities=speech').catch(() => [])]);
  const costs = new Map<string, Cost>(prices.map(item => [item?.id, modelCost(item?.pricing)]));
  const names = new Map<string, string>();
  for (const choice of catalog.values()) names.set(choice.model, choice.modelName);
  return Array.from(names, ([id, name]) => ({
    id, name: name.replace(/ +\(free\)$/i, ''), cost: costs.get(id) ?? 'unknown',
  })).sort((a, b) => Number(b.cost === 'free') - Number(a.cost === 'free') || a.name.localeCompare(b.name));
}

export function createOpenRouterProvider(config: { apiKey: string; model?: string }, deps: { fetch: typeof fetch }): TTSProvider {
  function key(): string {
    const value = config.apiKey.trim();
    if (!value) throw new SynthesisError('no-key', 'OpenRouter API key is required');
    return value;
  }
  async function request(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await deps.fetch(BASE + path, { ...init, redirect: 'error' });
    } catch {
      throw new SynthesisError('network', 'Cannot reach OpenRouter');
    }
    if (response.ok) return response;
    const status = response.status;
    const kind = status === 401 || status === 403 ? 'auth' : status === 402 ? 'quota'
      : status === 429 ? 'rate-limit' : status >= 500 ? 'network' : 'unknown';
    throw new SynthesisError(kind, 'OpenRouter returned HTTP ' + status);
  }

  return {
    id: 'openrouter', capabilities: { wordTimestamps: false },
    async checkConnection(signal) {
      const headers = { Authorization: 'Bearer ' + key() };
      const data = await withTimeout(request('/key', { signal, headers }).then(r => r.json()), 15000, timeout);
      if (typeof data?.data?.label !== 'string') throw new SynthesisError('auth', 'OpenRouter could not verify the key');
    },
    async listVoices(options = {}) {
      key();
      const catalog = await loadCatalog(deps.fetch, options.signal);
      return Array.from(catalog.values()).filter(v => !config.model || v.model === config.model).map(v => v.info);
    },
    async synthesize(text, { voice, signal }) {
      const headers = { Authorization: 'Bearer ' + key(), 'Content-Type': 'application/json' };
      const catalog = catalogs.get(deps.fetch) ?? await loadCatalog(deps.fetch, signal);
      const selected = catalog.get(voice);
      if (!selected || (config.model && config.model !== selected.model)) throw new SynthesisError('unknown', 'OpenRouter no longer lists the selected voice');
      if (signal?.aborted) throw new SynthesisError('network', 'OpenRouter request cancelled');
      const body = { model: selected.model, input: text, response_format: selected.format,
        ...(selected.voice !== null && { voice: selected.voice }), ...(selected.only && { provider: { only: selected.only } }) };
      const receive = async () => {
        const response = await request('/audio/speech', { method: 'POST', signal, headers, body: JSON.stringify(body) });
        const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        if (type && !type.startsWith('audio/') && type !== 'application/octet-stream')
          throw new SynthesisError('decode-failed', 'OpenRouter returned ' + type + ' instead of speech');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!bytes.length || (selected.format === 'pcm' && bytes.length % 2))
          throw new SynthesisError('decode-failed', 'OpenRouter returned incomplete audio');
        if (selected.format === 'pcm') return pcm16ToWav(bytes, 44100);
        const mime = { mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', opus: 'audio/ogg' }[selected.format];
        return new Blob([bytes], { type: mime });
      };
      return { audio: await withTimeout(receive(), 60000, timeout) };
    },
  };
}
