import type { FlatSettings } from '../core/settings-backup';
import { favoriteIds, favoritesLimitList, parseFavoriteVoices, type FavoriteListings } from './favorites';
import { decodeVoiceId } from './voice-catalog';
import { sectionOf } from '../core/settings-sync';
import { SWITCH_IDS } from '../core/settings';
import { isPlayerOpen } from './player-stop';
import { isOpenRouterFishModel, openRouterChoice } from '../core/providers/openrouter';
import { fishVoiceIds } from '../core/providers/fish';

// Direct playback controls remain usable. These keys are checked when a
// restore or background sync would change playback as a side effect.
const PLAYBACK_SETTINGS = new Set([
  'readAloud.prefetchCustom', 'readAloud.prefetchSentences', 'readAloud.prefetchRequests', 'cacheAudio', 'readAloud.volume',
  'readAloud.globalSpeed', 'readAloud.speedPercent',
  'readAloud.sentenceDelayEnabled', 'readAloud.sentenceDelayMs',
  'readAloud.paragraphDelayEnabled', 'readAloud.paragraphDelayMs',
]);

export interface ReadingSession {
  title: string;
  /** The reader it runs in, for the guard to close exactly the tabs it listed (issue #160). */
  reader?: unknown;
  uncertain?: boolean;
  documentType?: string;
  /** The playing voice and any prepared replacement, including paused playback. */
  voices: { id: string; provider: string }[];
}

/**
 * Turning a provider or a Zotero tier on only adds voices to a player's
 * list, which refreshes without touching the reading (issue #160).
 */
function turnsOn(key: string, value: unknown): boolean {
  return value === true && key === `${sectionOf(key)}.enabled` && (SWITCH_IDS as readonly string[]).includes(sectionOf(key));
}

/** Does this All models Fish reference lack another enabled source? */
export function unlistedFishReference(voiceId: string, manualVoices: string, listed?: (id: string, speaker: string) => boolean): boolean {
  const choice = openRouterChoice(voiceId);
  if (!choice?.voice || !isOpenRouterFishModel(choice.model) || !/^[a-f0-9]{32}$/i.test(choice.voice)) return false;
  const speaker = choice.voice.toLowerCase();
  return !fishVoiceIds(manualVoices).includes(speaker) && !listed?.(voiceId, speaker);
}

/** The proposed batch is inspected before any preference is written. */
export function affectedReading(current: FlatSettings, changes: FlatSettings, sessions: readonly ReadingSession[]): string[] {
  return affectedSessions(current, changes, sessions).map(session => session.title);
}

// The live catalog can expose a surviving ordinary Model pair under the
// reader's saved ID. The correspondence is specific to that listing (#654).
type SessionListings = FavoriteListings & { restoredPair?: { saved: string; ordinary: string } };

function affectedSessions<S extends ReadingSession>(current: FlatSettings, changes: FlatSettings, sessions: readonly S[],
  listings?: (reader: unknown) => SessionListings | null, publicReference?: (id: string) => boolean): S[] {
  const changed = Object.keys(changes).filter(key => changes[key] !== current[key]);
  const next = { ...current, ...changes };
  const allModels = !current['openrouter.model'];
  const providerKeys = changed.filter(key => (allModels || key !== 'openrouter.includeOwn') &&
    (SWITCH_IDS as readonly string[]).includes(sectionOf(key)));
  const protectedProviders = new Set(providerKeys.filter(key => !turnsOn(key, changes[key])).map(sectionOf));
  const fishKeyChanged = allModels && changed.includes('fish.apiKey') && current['openrouter.includeOwn'] === true &&
    !!String(current['fish.apiKey'] ?? '').trim();
  const needsFishKey = (id: string) => {
    const decoded = decodeVoiceId(id);
    if (decoded?.provider !== 'openrouter') return false;
    const manual = current['openrouter.includeManual'] ? String(current['openrouter.voices'] ?? '') : '';
    return unlistedFishReference(decoded.voiceId, manual, publicReference);
  };
  const playbackChanged = changed.some(key => PLAYBACK_SETTINGS.has(key));
  const epubReadingChanged = changed.some(key => key === 'readAloud.skipEpubFootnoteMarkers'
    || key === 'readAloud.skipEpubFootnotes' || key === 'readAloud.skipEpubCitationMarkers'
    || key === 'readAloud.skipEpubTables' || key === 'readAloud.skipEpubFigures');
  const pdfReadingChanged = changed.some(key => key === 'readAloud.skipPdfFootnoteMarkers'
    || key === 'readAloud.skipPdfFootnotes' || key === 'readAloud.skipPdfTables' || key === 'readAloud.skipPdfFigures');
  const favoritesEdited = changed.some(key => key === 'readAloud.favoritesOnly' || key === 'readAloud.favoriteVoices');
  const favorites = new Set(next['readAloud.favoritesOnly'] === true && favoritesEdited
    ? parseFavoriteVoices(next['readAloud.favoriteVoices']) : []);
  return sessions.filter(session => {
    if ((epubReadingChanged && session.documentType === 'epub') || (pdfReadingChanged && session.documentType === 'pdf')) return true;
    if (playbackChanged || (session.uncertain && protectedProviders.size > 0)) return true;
    if (session.voices.some(voice => protectedProviders.has(voice.provider))) return true;
    if (fishKeyChanged && session.voices.some(voice => needsFishKey(voice.id))) return true;
    if (!favorites.size || !session.voices.some(voice => !favorites.has(voice.id))) return false;
    // A simultaneous provider edit can invalidate what this catalog knows.
    const catalog = providerKeys.length ? null : listings?.(session.reader);
    if (!catalog) return true;
    // Use the same IDs for both the fallback decision and the protected
    // voices. A tagged favorite can trim the list to one ordinary row (#657).
    const marked = favoriteIds([...favorites]);
    const pair = catalog.restoredPair;
    if (pair && marked.delete(pair.ordinary)) marked.add(pair.saved);
    if (!favoritesLimitList(marked, catalog)) return false;
    return session.voices.some(({ id }) =>
      !favorites.has(id) && !(marked.has(id) && catalog.published.some(row => row.id === id)));
  });
}

export function createReadingImpact(deps: {
  values(): FlatSettings;
  readers(): readonly any[];
  pending(reader: any): readonly string[];
  listings?(reader: unknown): SessionListings | null;
  publicReference?(id: string): boolean;
  title(reader: any): string;
}) {
  function protectedVoices(reader: any): string[] {
    const m = reader?._internalReader?._readAloudManager;
    return [...new Set([m?._voice?.id, m?.selectedVoiceID, ...deps.pending(reader)]
      .filter((id): id is string => typeof id === 'string' && !!id))];
  }
  function sessions(): ReadingSession[] {
    const out: ReadingSession[] = [];
    for (const reader of deps.readers()) {
      if (!isPlayerOpen(reader)) continue;
      const m = reader._internalReader?._readAloudManager;
      const ids = protectedVoices(reader);
      const voices = ids.map(id => {
        const decoded = decodeVoiceId(id);
        if (decoded) return { id, provider: decoded.provider };
        let tier = m?._voice?.id === id ? m._voice.tier : null;
        for (let i = 0; !tier && i < (m?._allVoices?.length ?? 0); i++) if (m._allVoices[i].id === id) tier = m._allVoices[i].tier;
        return { id, provider: tier === 'standard' || tier === 'premium' ? 'zotero-' + tier : '' };
      });
      out.push({ title: deps.title(reader), reader, voices, documentType: reader._internalReader?._type, uncertain: !voices.length || voices.some(v => !v.provider) });
    }
    return out;
  }
  const affected = (changes: FlatSettings) => affectedSessions(deps.values(), changes, sessions(), deps.listings, deps.publicReference);
  return {
    sessions,
    protectedVoices,
    affectedTabs: (changes: FlatSettings) => affected(changes).map(session => session.title),
    affectedSessions: affected,
  };
}
