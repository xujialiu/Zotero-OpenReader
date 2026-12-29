import { SynthesisError } from './errors';
import { compatibleVoicePrefix, distinctPairPrefix, modelQualified, reservedSpeaker, scopedVoice } from './compatible-voice';
import { ALL_MODELS } from './model-list';
import type { ListVoicesOptions, ProviderId, SynthesisOptions, TTSProvider, VoiceInfo, VoiceListNotice } from './types';

type Target = { model: string; voice: string };
type Setup = { model: string; baseURL?: string };
export type ModelCatalogScope = { current(): boolean };
type Catalog = {
  settings: string;
  scope: ModelCatalogScope;
  revision: number;
  published?: {
    revision: number;
    voices: VoiceInfo[];
    targets: Map<string, Target>;
    notices: VoiceListNotice[];
  };
};
const sessions = new WeakMap<typeof fetch, Map<ProviderId, Catalog>>();

const VOICE_LIMIT = 2048;
const MODEL_LIMIT = 2048;
// A typed MiMo speaker cannot contain a comma (parseVoiceIds), and
// generated pairs always have a nonempty encoded Model after @model/.
const MIMO_LITERAL = '@model//v,';
const MIMO_PAIR = '@model//p,';
const mimoPair = /^@model\/mimo-v[0-9]+(?:\.[0-9]+)*-tts\/[\s\S]+$/;
const MIMO_UNAVAILABLE = '@model/mimo;';
const mimoReserved = (name: string) => mimoPair.test(name) || name.startsWith(MIMO_LITERAL) ||
  name.startsWith(MIMO_PAIR) || name.startsWith(MIMO_UNAVAILABLE);

/** A legacy literal and a pair can have identical bytes. Keep an ambiguous
 * selection without activating either speaker. The separator cannot be
 * typed in a speaker, keeps the full length budget, and sorts after '-'
 * so the old spelling cannot win an equal-time Document voice tie. */
export function unavailableMiMoLiteral(id: string): string {
  if (!id.startsWith('mimo::') || id.length > VOICE_LIMIT || !mimoPair.test(id.slice('mimo::'.length))) return id;
  return id.replace('mimo::@model/mimo-', 'mimo::' + MIMO_UNAVAILABLE);
}

/** A tagged choice proves it was a pair. It can match a current ordinary
 * pair on that same server when the colliding literal has gone (#602).
 * Never map in reverse: an old ordinary ID could be the literal (#468). */
export function ordinaryModelPair(saved: string): string | undefined {
  if (/^compatible::@[a-f0-9]{24}~@model\/[^/]+\/[\s\S]+$/.test(saved)) return saved.replace('~', ':');
  if (saved.startsWith('mimo::' + MIMO_PAIR)) {
    const pair = saved.slice('mimo::'.length + MIMO_PAIR.length);
    if (mimoPair.test(pair)) return 'mimo::' + pair;
  }
  return undefined;
}

export function matchesListedId(saved: string, listed: string): boolean {
  return saved === listed || (!!listed && ordinaryModelPair(saved) === listed);
}

function pairTarget(targets: Map<string, Target>, provider: ProviderId, id: string): Target | undefined {
  const exact = targets.get(id);
  if (exact) return exact;
  const prefix = provider + '::';
  const ordinary = ordinaryModelPair(prefix + id);
  return ordinary ? targets.get(ordinary.slice(prefix.length)) : undefined;
}

/** The server and Model qualifiers each have their own budget. A literal
 * speaker still has the original limit including the Provider prefix. */
export function validVoiceId(id: string): boolean {
  const scope = scopedVoice.exec(id);
  let unscoped = id;
  if (id.length > VOICE_LIMIT && id.startsWith('mimo::' + MIMO_LITERAL)) {
    const name = id.slice('mimo::'.length + MIMO_LITERAL.length);
    return mimoReserved(name) && 'mimo::'.length + name.length <= VOICE_LIMIT;
  }
  if (id.startsWith('mimo::' + MIMO_PAIR)) unscoped = 'mimo::' + id.slice('mimo::'.length + MIMO_PAIR.length);
  if (scope) {
    const name = id.slice(scope[0].length);
    unscoped = 'compatible::' + name;
    if (scope[1] === '!') return reservedSpeaker(name) && unscoped.length <= VOICE_LIMIT;
    // Keep old long records readable, without treating an old escape as a
    // new selection. Neither old tag is ever emitted by the current catalog.
    if (scope[1] === ':' && unscoped.length > VOICE_LIMIT) {
      if (name.startsWith('@model//v/')) {
        const raw = name.slice('@model//v/'.length);
        return reservedSpeaker(raw) && 'compatible::'.length + raw.length <= VOICE_LIMIT;
      }
      if (name.startsWith('@model//p/')) unscoped = 'compatible::@model/' + name.slice('@model//p/'.length);
    }
  }
  if (unscoped.length <= VOICE_LIMIT && scope?.[1] !== '~') return !!id;
  if (unscoped.length > VOICE_LIMIT + MODEL_LIMIT + '@model//'.length) return false;
  const match = /^(compatible|mimo|fish)::@model\/([^/]+)\/([\s\S]+)$/.exec(unscoped);
  if (!match || (match[1] === 'compatible' && !scope) || match[2].length > MODEL_LIMIT) return false;
  try {
    return encodeURIComponent(decodeURIComponent(match[2])) === match[2] && match[1].length + 2 + match[3].length <= VOICE_LIMIT;
  } catch { return false; }
}

function catalogFor(fetch: typeof globalThis.fetch, provider: ProviderId, config: Setup): Catalog {
  const settings = JSON.stringify(config);
  const byProvider = sessions.get(fetch) ?? new Map<ProviderId, Catalog>();
  const previous = byProvider.get(provider);
  if (previous?.settings === settings) return previous;
  // Share an opaque scope, never the settings (which include credentials).
  // Returning to an earlier configuration still starts a fresh catalog.
  const catalog: Catalog = {
    settings, revision: 0,
    scope: { current: () => byProvider.get(provider) === catalog },
  };
  byProvider.set(provider, catalog);
  sessions.set(fetch, byProvider);
  return catalog;
}

/** A retained reader can resume before its first catalog arrives (#527).
 * Only a current listing can turn an aggregate ID into a speech target. */
export class ModelCatalogRequired extends SynthesisError {
  constructor(readonly scope: ModelCatalogScope) {
    super('unavailable-choice', 'The Model and voice have not been listed yet.');
  }
}

export function listedModelVoice(fetch: typeof globalThis.fetch, provider: ProviderId, config: Setup, voice: string): Target {
  const catalog = catalogFor(fetch, provider, config);
  if (!catalog.published) {
    // A concrete choice already supplies both parts of the eventual mapping.
    // Never infer a Model from the spelling of a saved speaker.
    if (config.model === ALL_MODELS || modelQualified(voice)) throw new ModelCatalogRequired(catalog.scope);
    return { model: config.model, voice };
  }
  const target = config.model === ALL_MODELS ? pairTarget(catalog.published.targets, provider, voice)
    : catalog.published.targets.get(voice);
  if (!target) throw new SynthesisError('unavailable-choice', 'Choose an available Model and voice.');
  return target;
}

function checkDemand(options: SynthesisOptions) {
  if (options.signal?.aborted || options.shouldSubmit?.() === false) throw new SynthesisError('network', 'Speech request canceled');
}

/** These Providers publish one shared speaker library. Only All models
 * expands it. Concrete selections retain their existing voice identities. */
export function withModelVoices(
  config: Setup, make: (model: string) => TTSProvider, fetch: typeof globalThis.fetch,
  models?: (signal?: AbortSignal) => Promise<string[]>,
): TTSProvider {
  const base = make(config.model);
  const serverPrefix = base.id === 'compatible' ? compatibleVoicePrefix(config.baseURL ?? '') : '';
  const pairPrefix = serverPrefix ? distinctPairPrefix(serverPrefix) : base.id === 'mimo' ? MIMO_PAIR : '';
  const speakerName = (speaker: VoiceInfo) => speaker.id.slice(serverPrefix.length);
  const fits = (speaker: VoiceInfo) => base.id.length + 2 + speakerName(speaker).length <= VOICE_LIMIT;
  const catalog = catalogFor(fetch, base.id, config);

  let notices: VoiceListNotice[] = [];
  const voiceListNotices = () => [...notices];

  // A newer request can fail or be canceled before this one succeeds.
  // Only a newer successful publication supersedes a usable mapping.
  function publish(revision: number, voices: VoiceInfo[], targets: Map<string, Target>, options?: ListVoicesOptions) {
    if (options?.signal?.aborted) throw new SynthesisError('network', 'Voice listing cancelled');
    // Test connection fetched its Models before this listing began. Its
    // suggestions and voice count belong to that check alone (#552).
    if (options?.modelOptions) return { voices, targets };
    if (!catalog.published || revision > catalog.published.revision) {
      catalog.published = { revision, voices, targets, notices: base.voiceListNotices?.() ?? [] };
    }
    notices = catalog.published.notices;
    return catalog.published;
  }

  if (config.model !== ALL_MODELS) {
    const concreteId = (name: string) => base.id === 'mimo' && mimoReserved(name) ? MIMO_LITERAL + name : name;
    async function resolveConcrete(id: string, signal?: AbortSignal): Promise<string> {
      // A pending preview may still carry an All models ID after a filter change.
      const raw = catalog.published
        ? catalog.published.targets.get(id)?.voice
        : (await base.listVoices({ signal })).find(v => fits(v) && concreteId(v.id) === id)?.id;
      if (!raw) throw new SynthesisError('unavailable-choice', 'Choose a voice for the selected Model.');
      return raw;
    }
    return {
      ...base, voiceListNotices,
      async listVoices(options) {
        const revision = ++catalog.revision;
        const targets = new Map<string, Target>();
        const voices = (await base.listVoices(options)).filter(fits).map(v => {
          const id = concreteId(v.id);
          targets.set(id, { model: config.model, voice: v.id });
          return id === v.id ? v : { ...v, id };
        });
        return publish(revision, voices, targets, options).voices;
      },
      checkSynthesis: base.id !== 'mimo' || !base.checkSynthesis ? base.checkSynthesis : async (id, signal) => {
        const voice = modelQualified(id) ? await resolveConcrete(id, signal) : id;
        return base.checkSynthesis!(voice, signal);
      },
      async synthesize(text, options) {
        const voice = modelQualified(options.voice) ? await resolveConcrete(options.voice, options.signal) : options.voice;
        checkDemand(options);
        return base.synthesize(text, { ...options, voice });
      },
    };
  }

  async function loadCatalog(options: ListVoicesOptions = {}) {
    const revision = ++catalog.revision;
    const [ids, speakers] = await Promise.all([
      models ? models(options.signal) : Promise.resolve(options.modelOptions ?? base.listModelOptions!(options.signal))
        .then(list => list.filter(m => m.speech).map(m => m.id)),
      base.listVoices(options),
    ]);
    if (!ids.length) throw new SynthesisError('unavailable-choice', 'No speech Models were listed. Choose a specific Model in Settings.');
    const voices: VoiceInfo[] = [];
    const targets = new Map<string, Target>();
    const literals = pairPrefix ? new Set(speakers.map(speakerName)) : undefined;
    for (const model of ids) {
      if (!model || model === ALL_MODELS || model.length > MODEL_LIMIT) continue;
      let encoded: string;
      try { encoded = encodeURIComponent(model); } catch { continue; }
      if (encoded.length > MODEL_LIMIT) continue;
      for (const speaker of speakers) {
        if (!fits(speaker)) continue;
        // Noncolliding pairs keep their existing ID. When a literal has
        // that ID, neither new choice may match the old ambiguous record.
        const pair = '@model/' + encoded + '/' + speakerName(speaker);
        const id = (literals?.has(pair) ? pairPrefix : serverPrefix) + pair;
        targets.set(id, { model, voice: speaker.id });
        voices.push({ ...speaker, id, label: model + ' · ' + speaker.label });
      }
    }
    return publish(revision, voices, targets, options);
  }

  return {
    ...base, voiceListNotices,
    async listVoices(options) { return (await loadCatalog(options)).voices; },
    async synthesize(text, options) {
      if (options.signal?.aborted) throw new SynthesisError('network', 'Speech request cancelled');
      if (!options.voice.startsWith(serverPrefix + '@model/') && !options.voice.startsWith(pairPrefix + '@model/')) {
        throw new SynthesisError('unavailable-choice', 'Choose an available Model and voice.');
      }
      const targets = catalog.published?.targets ?? (await loadCatalog({ signal: options.signal })).targets;
      const target = pairTarget(targets, base.id, options.voice);
      checkDemand(options);
      if (!target) throw new SynthesisError('unavailable-choice', 'Choose an available Model and voice.');
      return make(target.model).synthesize(text, { ...options, voice: target.voice });
    },
    // All models does not authorize a billable probe on an arbitrary Model.
    checkSynthesis: undefined,
  };
}
