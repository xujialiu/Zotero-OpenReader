import { SynthesisError } from './errors';
import { compatibleVoicePrefix } from './compatible-voice';
import { ALL_MODELS } from './model-list';
import type { ListVoicesOptions, ProviderId, TTSProvider, VoiceInfo } from './types';

type Target = { model: string; voice: string };
type Setup = { model: string; baseURL?: string };
type Catalog = { settings: string; targets?: Map<string, Target>; revision: number };
const sessions = new WeakMap<typeof fetch, Map<ProviderId, Catalog>>();

/** Resolve only catalog IDs offered by the current setup. Parsing a stored
 * @model/ ID alone would allow a removed pair to get a cache hit. */
export function listedModelVoice(fetch: typeof globalThis.fetch, provider: ProviderId, config: Setup, voice: string): Target | undefined {
  const catalog = sessions.get(fetch)?.get(provider);
  if (!catalog?.targets || catalog.settings !== JSON.stringify(config)) return;
  const target = catalog.targets.get(voice);
  if (!target) throw new Error('Choose an available Model and voice.');
  return target;
}

/** These Providers publish one shared speaker library. Only All models
 * expands it. Concrete selections retain their existing voice identities. */
export function withModelVoices(
  config: Setup, make: (model: string) => TTSProvider, fetch: typeof globalThis.fetch,
  models?: (signal?: AbortSignal) => Promise<string[]>,
): TTSProvider {
  const base = make(config.model);
  const settings = JSON.stringify(config);
  const byProvider = sessions.get(fetch) ?? new Map<ProviderId, Catalog>();
  sessions.set(fetch, byProvider);
  const previous = byProvider.get(base.id);
  const catalog: Catalog = previous?.settings === settings ? previous : { settings, revision: 0 };
  byProvider.set(base.id, catalog);

  if (config.model !== ALL_MODELS) {
    return {
      ...base,
      async listVoices(options) {
        const revision = ++catalog.revision;
        const voices = await base.listVoices(options);
        if (revision === catalog.revision && !options?.signal?.aborted) {
          catalog.targets = new Map(voices.map(v => [v.id, { model: config.model, voice: v.id }]));
        }
        return voices;
      },
      async synthesize(text, options) {
        // A pending preview may still carry an All models voice after a filter change.
        const scoped = /^(?:@[a-f0-9]{24}:)?@model\//.test(options.voice);
        if (scoped) {
          // A compatible server can itself use arbitrary voice IDs, even one
          // with a similar prefix. Only a genuinely published raw ID is valid.
          const voices = await base.listVoices({ signal: options.signal });
          if (!voices.some(v => v.id === options.voice)) throw new SynthesisError('unknown', 'Choose a voice for the selected Model.');
        }
        return base.synthesize(text, options);
      },
    };
  }
  const serverPrefix = base.id === 'compatible' ? compatibleVoicePrefix(config.baseURL ?? '') : '';

  async function loadCatalog(options: ListVoicesOptions = {}) {
    const revision = ++catalog.revision;
    const [ids, speakers] = await Promise.all([
      models ? models(options.signal) : base.listModelOptions!(options.signal).then(list => list.filter(m => m.speech).map(m => m.id)),
      base.listVoices(options),
    ]);
    if (!ids.length) throw new SynthesisError('unknown', 'No speech Models were listed. Choose a specific Model in Settings.');
    const voices: VoiceInfo[] = [];
    const targets = new Map<string, Target>();
    for (const model of ids) {
      if (model === ALL_MODELS) continue;
      for (const speaker of speakers) {
        // Preserve the server prefix used by Compatible backup and sync.
        const id = serverPrefix + '@model/' + encodeURIComponent(model) + '/' + speaker.id.slice(serverPrefix.length);
        targets.set(id, { model, voice: speaker.id });
        voices.push({ ...speaker, id, label: model + ' · ' + speaker.label });
      }
    }
    if (revision === catalog.revision && !options.signal?.aborted) catalog.targets = targets;
    return { voices, targets };
  }

  return {
    ...base,
    async listVoices(options) { return (await loadCatalog(options)).voices; },
    async synthesize(text, options) {
      if (!options.voice.startsWith(serverPrefix + '@model/') || options.signal?.aborted) {
        throw new SynthesisError('unknown', 'Choose an available Model and voice.');
      }
      const targets = catalog.targets ?? (await loadCatalog({ signal: options.signal })).targets;
      const target = targets.get(options.voice);
      if (!target || options.signal?.aborted) throw new SynthesisError('unknown', 'Choose an available Model and voice.');
      return make(target.model).synthesize(text, { ...options, voice: target.voice });
    },
    // All models does not authorize a billable probe on an arbitrary Model.
    checkSynthesis: undefined,
  };
}
