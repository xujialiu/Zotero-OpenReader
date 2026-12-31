import { alignWords } from '../align';
import { t } from '../l10n';
import { withTimeout } from '../timeout';
import { pcm16ToWav } from '../wav';
import { decodeFishVoice, fishVoiceIds, type FishVoiceLibrary } from './fish';
import { SynthesisError } from './errors';
import { localeForKokoroVoice } from './local/kokoro';
import { compareModels, freePricing, type ListedModel } from './model-list';
import { decodeBase64Audio } from './openai-compatible';
import { MULTILINGUAL, type ListVoicesOptions, type SynthesisResult, type TTSProvider, type VoiceInfo, type VoiceListNotice } from './types';

const BASE = 'https://openrouter.ai/api/v1';
const MODEL = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i;
// These Models take a generative prompt or speaker direction in the input itself.
const PROMPT_MODELS = new Set(['bytedance-seed/seed-audio-1-0', 'bytedance-seed/seed-audio-1-5', 'qwen/qwen-audio-3.1-tts-next']);
// OpenRouter's speech request schema explicitly permits an omitted voice for
// these adapters. A missing published voice list alone tells us nothing.
const DEFAULT_VOICE_ADAPTERS = new Set(['fish-audio', 'assemblyai', 'heygen', 'speechify']);
const FORMATS = ['mp3', 'wav', 'opus', 'flac', 'pcm'] as const;
const MIME = { mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', opus: 'audio/ogg', pcm: 'audio/pcm' };
type Format = typeof FORMATS[number];
type SpeechOutput = {
  type: string;
  languages?: string[];
  supported_parameters?: {
    voice?: { values?: string[] };
    response_format?: { values?: string[] };
    timestamp_granularities?: { values?: string[] };
  };
};
type Endpoint = { provider_slug?: string; output_modalities?: SpeechOutput[] };
type SpeechModel = Endpoint & { id: string; name?: string; endpoints?: Endpoint[] };
type Route = { format: Format; wordTimestamps: boolean; only?: string[] };
type SpeechRoute = { output: SpeechOutput; endpoint: Endpoint };
type Choice = Route & { info: VoiceInfo; model: string; modelName: string; voice: string | null; fishRoute?: Route };
export const isOpenRouterFishModel = (id: unknown) => typeof id === 'string' && MODEL.test(id) && id.startsWith('fish-audio/');
type Catalog = Map<string, Choice>;

// A provider instance is built per operation. Keep only public speech metadata
// here so generation can resolve the chosen voice without listing every Segment.
const catalogs = new WeakMap<typeof fetch, { revision: number; routes: Catalog }>();
let nextRevision = 0;
const publicSpeakers = new WeakMap<typeof fetch, Set<string>>();

/** A speaker in OpenRouter's own catalog is independent of the Fish source switches in All models. */
export function openRouterPublishedVoice(fetch: typeof globalThis.fetch, id: string): boolean {
  return !!catalogs.get(fetch)?.routes.has(id);
}

/** A published speaker or a public Fish reference needs no personal key. */
export function openRouterPublicReference(fetch: typeof globalThis.fetch, id: string): boolean {
  return openRouterPublishedVoice(fetch, id) || !!publicSpeakers.get(fetch)?.has(openRouterChoice(id)?.voice ?? '');
}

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

function routeFor(model: string, routes: SpeechRoute[], endpoints: Endpoint[]): Route | undefined {
  const timed = routes.filter(({ output }) => {
    const values = output.supported_parameters?.timestamp_granularities?.values;
    return Array.isArray(values) && values.includes('word');
  });
  for (const wordTimestamps of [true, false]) {
    const candidates = wordTimestamps ? timed : routes;
    if (!candidates.length) continue;
    for (const format of FORMATS) {
      // Only HeyGen documents the sample rate of its raw PCM.
      if (format === 'pcm' && !model.startsWith('heygen/heygen-voice-1')) continue;
      const matching = new Set<Endpoint>();
      for (const { output, endpoint } of candidates) {
        const formats = output.supported_parameters?.response_format?.values;
        if (Array.isArray(formats) && formats.includes(format)) matching.add(endpoint);
      }
      if (!matching.size) continue;
      if (matching.size === endpoints.length) return { format, wordTimestamps };
      // "only" cannot distinguish endpoints sharing the same slug.
      const only = new Set<string>();
      for (const e of matching) if (e.provider_slug) only.add(e.provider_slug);
      for (const e of endpoints) if (!matching.has(e) && e.provider_slug) only.delete(e.provider_slug);
      if (only.size) return { format, wordTimestamps, only: [...only] };
    }
  }
}

function catalogOf(models: SpeechModel[]): Catalog {
  const result: Catalog = new Map();
  for (const model of models) {
    if (typeof model?.id !== 'string' || !MODEL.test(model.id) || PROMPT_MODELS.has(model.id)) continue;
    const endpoints = model.endpoints?.length ? model.endpoints : [model];
    const routes = new Map<string | null, SpeechRoute[]>();
    for (const endpoint of endpoints) for (const output of endpoint.output_modalities ?? []) {
      if (output.type !== 'speech') continue;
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
      const route = routeFor(model.id, routesForVoice, endpoints);
      if (!route) continue;
      // Other adapters for this Model need not accept Fish Audio reference IDs.
      const fishRoute = voice === null && isOpenRouterFishModel(model.id)
        ? routeFor(model.id, routesForVoice.filter(r => (r.endpoint.provider_slug ?? model.id).split('/')[0] === 'fish-audio'), endpoints)
        : undefined;
      const id = model.id + '#' + (voice ?? '');
      const info = { id, label: voice ?? t('ztts-openrouter-default'),
        locale: voiceLocale(model.id, voice, model.output_modalities?.find(o => o.type === 'speech')?.languages) };
      result.set(id, { info, model: model.id, modelName: model.name || model.id, voice, ...route, fishRoute });
    }
  }
  return result;
}

const timeout = () => new SynthesisError('network', 'OpenRouter request timed out');

function wordTimings(words: unknown, text: string) {
  if (!Array.isArray(words) || !words.length) return;
  let previousStart = 0;
  for (const word of words) {
    // Zero-duration words occur in real replies. Never stretch them.
    if (typeof word?.text !== 'string' || !word.text.trim() ||
        !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
        word.start < previousStart || word.end < word.start) return;
    previousStart = word.start;
  }
  const { timestamps } = alignWords(words, text);
  if (timestamps.some(stamp => stamp.end > 0)) return timestamps;
}

const invalidSpeech = () => new SynthesisError('decode-failed', 'OpenRouter returned invalid speech');
const mediaType = (value: string) => value.split(';')[0].trim().toLowerCase();
function isAudio(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const type = mediaType(value);
  return type.startsWith('audio/') || type === 'application/octet-stream';
}

async function speechResult(response: Response, route: Route, text: string): Promise<SynthesisResult> {
  const type = response.headers.get('content-type');
  const mime = MIME[route.format];
  let decoded: Blob | undefined;
  let words: unknown;
  if (route.wordTimestamps && type && mediaType(type) === 'application/json') {
    // Parser errors can include excerpts of the speech response.
    const data = await response.json().catch(() => { throw invalidSpeech(); });
    if (typeof data?.audio !== 'string' || data.error || (data.media_type !== undefined && !isAudio(data.media_type)))
      throw invalidSpeech();
    try {
      decoded = decodeBase64Audio(data.audio, mime);
    } catch {
      throw invalidSpeech();
    }
    words = data.words;
  } else if (type && !isAudio(type)) {
    throw invalidSpeech();
  }
  let audio: Blob;
  if (route.format === 'pcm') {
    const bytes = new Uint8Array(await (decoded ?? response).arrayBuffer());
    if (!bytes.length || bytes.length % 2) throw invalidSpeech();
    audio = pcm16ToWav(bytes, 44100);
  } else {
    audio = decoded ?? new Blob([await response.arrayBuffer()], { type: mime });
    if (!audio.size) throw invalidSpeech();
  }
  const timestamps = wordTimings(words, text);
  return timestamps ? { audio, timestamps } : { audio };
}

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

async function readCatalog(fetch: typeof globalThis.fetch, signal?: AbortSignal): Promise<Catalog> {
  const catalog = catalogOf(await publicData(fetch, '/audio/speech/models', signal));
  if (!catalog.size) throw new SynthesisError('unknown', 'OpenRouter returned no selectable speech voices');
  return catalog;
}

/** Only voice discovery and cold synthesis publish routes. A later failure
 * leaves an earlier successful discovery eligible to publish. */
async function loadCatalog(fetch: typeof globalThis.fetch, signal?: AbortSignal): Promise<Catalog> {
  const revision = ++nextRevision;
  const routes = await readCatalog(fetch, signal);
  if (signal?.aborted) throw new SynthesisError('network', 'OpenRouter voice listing cancelled');
  const current = catalogs.get(fetch);
  if (current && current.revision > revision) return current.routes;
  catalogs.set(fetch, { revision, routes });
  return routes;
}

export async function openRouterModels(fetch: typeof globalThis.fetch): Promise<ListedModel[]> {
  const [catalog, prices] = await Promise.all([readCatalog(fetch),
    publicData(fetch, '/models?output_modalities=speech').catch(() => [])]);
  const costs = new Map(prices.map(item => [item?.id, freePricing(item?.pricing)]));
  const names = new Map<string, string>();
  for (const choice of catalog.values()) names.set(choice.model, choice.modelName);
  return Array.from(names, ([id, name]) => {
    // OpenRouter reserves :free for zero-cost variants. Human-readable
    // names containing “Free” do not carry the same guarantee.
    const free = costs.get(id) ?? (id.endsWith(':free') ? true : undefined);
    return { id, name: free === undefined ? name : name.replace(/ +\(free\)$/i, ''), free };
  }).sort(compareModels);
}

export function createOpenRouterProvider(config: { apiKey: string; model?: string; voices?: string; includeManual?: boolean; includeOfficial?: boolean }, deps: {
  fetch: typeof fetch;
  libraries?: FishVoiceLibrary[];
  refreshPublicManual?(ids: string[]): void;
}): TTSProvider {
  // A specific Fish Model uses the catalog for routing only. Its selectable
  // speakers come exclusively from the enabled Fish sources (#532).
  const fishSourcesOnly = isOpenRouterFishModel(config.model);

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

  let notices: VoiceListNotice[] = [];
  async function fishSpeakers(options: ListVoicesOptions) {
    const speakers = new Map<string, VoiceInfo>();
    const libraries = deps.libraries ?? [];
    const results = await Promise.allSettled(libraries.map(library => library.listVoices(options)));
    const warnings: VoiceListNotice[] = [];
    for (const [i, result] of results.entries()) {
      if (result.status === 'rejected') {
        warnings.push({ kind: 'stale', detail: 'Could not load Fish Audio voices' });
        continue;
      }
      warnings.push(...(libraries[i].voiceListNotices?.() ?? []));
      for (const info of result.value) {
        const speaker = decodeFishVoice(info.id)?.id;
        if (speaker && speaker !== 'default') speakers.set(speaker.toLowerCase(), info);
      }
    }
    if (options.signal?.aborted) throw new SynthesisError('network', 'OpenRouter voice listing cancelled');
    // The factory puts the anonymous library first when public discovery is on.
    // Keep that source separate even if a personal row replaced its label.
    if (!config.includeOfficial) publicSpeakers.delete(deps.fetch);
    else if (results[0]?.status === 'fulfilled') {
      const ids = results[0].value.map(v => decodeFishVoice(v.id)?.id.toLowerCase() ?? '');
      publicSpeakers.set(deps.fetch, new Set(ids.filter(Boolean)));
    }
    // A public metadata failure need not hide an ID the reader supplied.
    if (config.includeManual) for (const id of fishVoiceIds(config.voices ?? '')) {
      if (!speakers.has(id)) speakers.set(id, { id, label: id, locale: MULTILINGUAL });
    }
    notices = warnings;
    return speakers;
  }

  return {
    id: 'openrouter', capabilities: { wordTimestamps: true },
    async checkConnection(signal) {
      const headers = { Authorization: 'Bearer ' + key() };
      const data = await withTimeout(request('/key', { signal, headers }).then(r => r.json()), 15000, timeout);
      if (typeof data?.data?.label !== 'string') throw new SynthesisError('auth', 'OpenRouter could not verify the key');
      if (!signal?.aborted && config.includeManual && (!config.model || isOpenRouterFishModel(config.model))) {
        deps.refreshPublicManual?.(fishVoiceIds(config.voices ?? ''));
      }
    },
    async listVoices(options = {}) {
      key();
      notices = [];
      await loadCatalog(deps.fetch, options.signal);
      const choices = () => Array.from(catalogs.get(deps.fetch)!.routes.values())
        .filter(v => !config.model || v.model === config.model);
      const speakers = choices().some(v => v.fishRoute) ? await fishSpeakers(options) : [];
      const rows = new Map<string, VoiceInfo>();
      for (const choice of choices()) {
        const prefix = config.model ? '' : choice.modelName + ' · ';
        if (!fishSourcesOnly) rows.set(choice.info.id, { ...choice.info, label: prefix + choice.info.label });
        if (choice.fishRoute) for (const [speaker, info] of speakers) {
          const id = choice.model + '#' + speaker;
          rows.set(id, { id, label: prefix + info.label, locale: info.locale });
        }
      }
      return [...rows.values()];
    },
    voiceListNotices: () => [...notices],
    async synthesize(text, { voice, signal, shouldSubmit }) {
      const headers = { Authorization: 'Bearer ' + key(), 'Content-Type': 'application/json' };
      if (!catalogs.has(deps.fetch)) await loadCatalog(deps.fetch, signal);
      const catalog = catalogs.get(deps.fetch)!.routes;
      let selected = fishSourcesOnly ? undefined : catalog.get(voice);
      if (!selected) {
        const target = openRouterChoice(voice);
        const base = target && catalog.get(target.model + '#');
        if (target?.voice && base?.fishRoute && (!config.model || config.model === target.model) &&
            (await fishSpeakers({ signal })).has(target.voice)) {
          // A newer discovery may have retired the Model or changed which
          // endpoints and formats accept Fish references during the lookup.
          const current = catalogs.get(deps.fetch)!.routes.get(target.model + '#');
          if (current?.fishRoute) {
            selected = { ...current, ...current.fishRoute, only: current.fishRoute.only, voice: target.voice };
          }
        }
      }
      if (!selected || (config.model && config.model !== selected.model)) throw new SynthesisError('unavailable-choice', 'OpenRouter no longer lists the selected voice');
      const body = { model: selected.model, input: text, response_format: selected.format,
        ...(selected.wordTimestamps && { timestamp_granularities: ['word'] }),
        ...(selected.voice !== null && { voice: selected.voice }), ...(selected.only && { provider: { only: selected.only } }) };
      const receive = async () => {
        if (signal?.aborted || shouldSubmit?.() === false) throw new SynthesisError('network', 'OpenRouter request cancelled');
        const response = await request('/audio/speech', { method: 'POST', signal, headers, body: JSON.stringify(body) });
        return speechResult(response, selected, text);
      };
      return withTimeout(receive(), 60000, timeout);
    },
  };
}
