import { effectiveCompatibleModel } from './model-list';
import { withModelVoices } from './model-voices';
import type { Settings } from '../settings';
import { createAzureProvider } from './azure';
import { createCloudflareProvider } from './cloudflare';
import { createSpeechifyProvider } from './speechify';
import { createFishProvider, decodeFishVoice, publicFishVoiceLibrary, FishVoiceCache, loadFishModelList, type FishModelList, type FishVoiceCacheStats } from './fish';
import { createFishSpeechProvider } from './fishspeech';
import { SynthesisError } from './errors';
import { getLocalEngine } from './local/registry';
import { createOpenRouterProvider, openRouterPublishedVoice } from './openrouter';
import { createMiMoProvider } from './mimo';
import { createCompatibleCatalogProvider } from './compatible';
import { createSystemProvider, type SystemProviderDeps } from './system';
import { parseHeaderList } from '../headers';
import type { ProviderId, TTSProvider } from './types';

export type ProviderDeps = {
  fetch: typeof fetch;
  getWebSocket: () => typeof WebSocket;
  newRequestId: () => string;
  /** AbortController supplied by a chrome window; absent in the plugin sandbox. */
  newAbortController?: () => AbortController | null;
  /**
   * How to reach the operating system's voices: the session's helper
   * process and the temp-file plumbing around it (src/index.ts builds it
   * once and hands the same one to every provider it makes, since the
   * helper is per Zotero, not per request). Absent — in the tests, and on
   * a platform with no helper — the system provider still exists and every
   * call reports why it cannot work.
   */
  system?: SystemProviderDeps;
};

/** One Fish voice cache per fetch implementation, so tests can isolate sessions while the plugin reuses one in-memory session. */
const fishCaches = new WeakMap<object, FishVoiceCache>();

function fishCache(fetchImpl: typeof fetch): FishVoiceCache {
  const key = fetchImpl as unknown as object;
  let cache = fishCaches.get(key);
  if (!cache) {
    cache = new FishVoiceCache();
    fishCaches.set(key, cache);
  }
  return cache;
}

/** Check an All models preview against the sources still enabled while a new catalog loads (#653). */
export function listsOpenRouterReference(settings: Settings, fetch: typeof globalThis.fetch, voiceId: string, speaker: string): boolean {
  if (openRouterPublishedVoice(fetch, voiceId)) return true;
  const cache = fishCache(fetch);
  const listed = (source: 'official' | 'own', account: string) =>
    cache[source].get(account)?.value?.voices.some(voice => decodeFishVoice(voice.id)?.id.toLowerCase() === speaker);
  // OpenRouter uses anonymous official metadata, even with a personal key configured.
  const key = settings.fish.apiKey.trim();
  return !!((settings.openrouter.includeOfficial && listed('official', '')) ||
    (settings.openrouter.includeOwn && key && listed('own', key)));
}

/** Fish's model list for the pane's Model dropdown (issue #182), kept in the provider's session cache. */
export function fishModelList(fetchImpl: typeof fetch, force = false): Promise<FishModelList> {
  return loadFishModelList({ fetch: fetchImpl, cache: fishCache(fetchImpl), force });
}

/** Non-secret counters for the Fish voice-list diagnostic. No account or voice identifier leaves the cache. */
export function getFishVoiceCacheStats(fetchImpl: typeof fetch): FishVoiceCacheStats {
  return fishCaches.get(fetchImpl as unknown as object)?.stats() ?? { cacheHits: 0, loads: 0, cachedAccounts: 0 };
}

/** Build one provider from its section of the settings; enabled or not, the settings only say how to reach it. */
export function createProvider(id: ProviderId, settings: Settings, deps: ProviderDeps): TTSProvider {
  switch (id) {
    case 'mimo':
      return withModelVoices(settings.mimo, model => createMiMoProvider({ ...settings.mimo, model }, deps),
        deps.fetch);

    case 'openrouter': {
      const cfg = settings.openrouter;
      const fishDeps = { fetch: deps.fetch, cache: fishCache(deps.fetch), newAbortController: deps.newAbortController };
      const libraries = cfg.includeOfficial || cfg.includeManual ? [publicFishVoiceLibrary(cfg, fishDeps)] : [];
      // Older profiles can still use their personal library in All models.
      if (!cfg.model && cfg.includeOwn && settings.fish.apiKey.trim()) {
        libraries.push(createFishProvider({ ...settings.fish, voices: '', includeOfficial: false, includeOwn: true, includeManual: false }, fishDeps));
      }
      return createOpenRouterProvider(cfg, {
        fetch: deps.fetch, libraries,
        refreshPublicManual: ids => { fishDeps.cache.publicManualRefresh = new Set(ids); },
      });
    }

    case 'compatible':
      return withModelVoices({ ...settings.compatible, model: effectiveCompatibleModel(settings.compatible.model) },
        model => createCompatibleCatalogProvider({ ...settings.compatible, model, headers: parseHeaderList(settings.compatible.headers) }, deps),
        deps.fetch);

    case 'azure':
      return createAzureProvider(settings.azure, deps);

    case 'cloudflare':
      return createCloudflareProvider(settings.cloudflare, { fetch: deps.fetch });

    case 'speechify':
      return createSpeechifyProvider(settings.speechify, { fetch: deps.fetch });

    case 'fish':
      return withModelVoices(settings.fish,
        model => createFishProvider({ ...settings.fish, model }, { ...deps, cache: fishCache(deps.fetch) }),
        deps.fetch, async () => {
          const list = await fishModelList(deps.fetch);
          if (!list.ok) throw new SynthesisError('network', list.reason);
          return [...list.models.keys()];
        });

    case 'fishspeech':
      return createFishSpeechProvider({ baseURL: settings.fishspeech.baseURL, headers: parseHeaderList(settings.fishspeech.headers) }, { fetch: deps.fetch });

    case 'system':
      return createSystemProvider(
        deps.system ?? {
          backend: null,
          tempFile: () => Promise.resolve(''),
          readFile: () => Promise.reject(new Error('no speech helper')),
          removeFile: () => Promise.resolve(),
        },
      );

    case 'local': {
      const engine = getLocalEngine(settings.local.engine);
      if (!engine) {
        throw new SynthesisError('unknown', `Unknown local engine: ${settings.local.engine}`);
      }
      return engine.create(settings.local.baseURL, { fetch: deps.fetch, headers: parseHeaderList(settings.local.headers) });
    }
  }
}
