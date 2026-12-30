import { matchesListedId } from '../core/providers/model-voices';
import { readDefaultVoice, writeDefaultVoice } from '../core/document-voices';
import type { FollowMode } from './follow-intent';
import type { RemainingSnapshot } from '../core/engine/session';
import type { L10nArgs } from '../core/l10n';
import { setReaderSpeed } from '../ui/read-aloud-shortcuts';
import { remainingTimeLines, type RemainingTimeLine } from '../ui/remaining-time';
import type { FlatSettings } from '../core/settings-backup';
import { NAVIGATION_ACTIONS, type NavigationAction } from '../core/shortcut-actions';
import { PREF_PREFIX, type PrefsBackend } from '../core/settings';
import { VOLUME_PREF, clampVolume } from '../core/read-aloud-volume';
import { favoriteIds, parseFavoriteVoices, serializeFavoriteVoices, toggleFavoriteVoice } from './favorites';
import { baseLanguage, languageNames, voiceLanguages } from './language-dropdown';
import { openRouterChoice } from '../core/providers/openrouter';
import { compareVoiceLabels, decodeVoiceId } from './voice-catalog';
import { formatTimeLeft, isLowTime } from '../core/time-left';
import { entryVoices } from '../core/voice-switch';
import type { VoiceChoice } from './engine/voice-pick';

/** `time` and `low`: a Zotero voice's time left, rounded up, and whether it is under 3 minutes (issue #140). */
export interface PlayerOption { value: string; label: string; time?: string; low?: boolean; model?: string; speaker?: string }
export interface PlayerSnapshot {
  temporaryManual?: boolean;
  expandOnOpen: boolean; opened: boolean; active: boolean; playing: boolean; buffering: boolean;
  provider: string; locale: string; voice: string; speed: number; volume: number; automatic: boolean; followMode: FollowMode;
  /** An entry or language was picked and no voice yet (issue #224): Play waits, and the next list opens. */
  chooseVoice: boolean;
  openRouterModel?: string;
  providers: PlayerOption[]; locales: PlayerOption[]; voices: PlayerOption[]; favorites: string[];
  error: string | null;
  /** The operation a Retry in this snapshot would repeat (#504). */
  retry?: 'playback' | 'start' | 'catalog';
  /** Catalog readiness is not audio buffering. */
  waitingForVoice?: string | null;
  hasSavedVoice?: boolean;
  catalogLoading?: boolean;
  /** A replacement skipped on a sentence for taking too long (issue #237, ADR 0024): shown by the Player's ! after any error. */
  warning?: string | null;
  remaining?: RemainingTimeLine[];
}
export interface PlayerControllerDeps {
  prefs: PrefsBackend;
  labels(): Record<string, string>;
  clone(reader: any, value: unknown): any;
  start(reader: any): void;
  close(reader: any): void;
  togglePaused(reader: any): void;
  documentLanguage?(reader: any): string | null;
  preferredLanguages?(): readonly string[];
  rememberSpeed(speed: number): void;
  follow(reader: any): void;
  navigate(reader: any, action: NavigationAction): void;
  followMode(reader: any): FollowMode;
  temporaryManual?(reader: any): boolean;
  manual(reader: any): void;
  anyReading(): boolean;
  affectedTabs?(changes: FlatSettings): string[];
  message(key: string, args?: L10nArgs): string;
  remainingTime?(reader: any): RemainingSnapshot;
  /** The entry or language picked, which picks no voice (issue #224); false leaves the pick to the manager. */
  choose?(reader: any, choice: VoiceChoice): boolean;
  /** The entry and language picked with no voice chosen yet. */
  draft?(reader: any): VoiceChoice | null;
  /** Whether Play waits for a voice, said over the document when it does. */
  needsVoice?(reader: any): boolean;
  beforeVoiceChoice?(reader: any): void;
  hasSavedVoice?(reader: any): boolean;
  waitingForVoice?(reader: any): string | null;
  catalogLoading?(reader: any): boolean | undefined;
  /** Only the current catalog can prove a tagged pair is the same row Settings lists. */
  restoredPair?(reader: any): { saved: string; ordinary: string } | undefined;
  retryCatalog?(reader: any): Promise<void> | void;
  beforePlaybackRetry?(reader: any): void;
  catalogStatus?(reader: any, favorites: readonly string[]): { error: string; retry: 'catalog' | 'start' } | null;
  /** The voice a pending switch is to, shown in place of the one reading (issue #225). */
  pendingVoice?(reader: any): string | null;
  /** The replacements window for the reader's document (issue #237). */
  openReplacements?(reader: any): void;
  openModelPrice?(url: string): void;
  /** What the Player's ! says of a replacement skipped for taking too long, or null. */
  warning?(reader: any): string | null;
}

/** The reader engine is isolated here; the player consumes only JSON and commands. */
export function createPlayerController(deps: PlayerControllerDeps) {
  const managerOf = (reader: any): any => {
    try { const manager = reader?._internalReader?._readAloudManager; void manager?.active; return manager; }
    catch { return null; }
  };
  const popupOpen = (reader: any): boolean => {
    try { return !!reader?._internalReader?._state?.readAloudState?.popupOpen; }
    catch { return false; }
  };
  const pref = (key: string) => deps.prefs.get(PREF_PREFIX + 'readAloud.' + key);
  const write = (key: string, value: unknown) => deps.prefs.set(PREF_PREFIX + 'readAloud.' + key, value);
  /** A Zotero voice's minutes left: its own getter, credits over its price (reader.js 39256-39263); null for a plugin voice. */
  const minutesOf = (voice: any): number | null => {
    try {
      const minutes = voice?.minutesRemaining;
      return typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : null;
    } catch { return null; }
  };
  // Reader-compartment arrays must be walked by index, never with a sandbox callback.
  const voicesOf = (source: any): PlayerOption[] => {
    const rows: PlayerOption[] = [];
    const filter = deps.prefs.get(PREF_PREFIX + 'openrouter.model');
    for (let i = 0; i < (source?.length ?? 0); i++) {
      const voice = source[i];
      if (typeof voice?.id !== 'string') continue;
      const row: PlayerOption = { value: voice.id, label: String(voice.label ?? voice.name ?? voice.id) };
      if (row.value.startsWith('openrouter::')) {
        const choice = openRouterChoice(decodeVoiceId(row.value)!.voiceId);
        if (choice) {
          row.model = choice.model;
          // The catalog includes the Model name only under All models.
          const separator = row.label.indexOf(' · ');
          row.speaker = !filter && separator >= 0 ? row.label.slice(separator + 3) : row.label;
        }
      }
      const minutes = minutesOf(voice);
      const time = formatTimeLeft(minutes);
      if (time !== null) Object.assign(row, { time, low: isLowTime(minutes) });
      rows.push(row);
    }
    return rows.sort((a, b) => compareVoiceLabels(a.label, b.label));
  };
  /**
   * The ! of the Player. A Zotero voice's two account errors (issue #140)
   * are worded as Zotero's: its daily limit (`daily-limit-exceeded`,
   * syncAPIClient.js 717-721), and `quota-exceeded` with Zotero's Standard
   * or Premium selected — which a plugin provider's rate limit also reads
   * as, so only then. Used up or at the daily limit, the tier is switched
   * off and the player closed (read-aloud/zotero-refusals.ts); this is the
   * refusal with credits left, which keeps the player and Retry.
   */
  function errorOf(m: any, labels: Record<string, string>): string | null {
    if (!m?.error) return null;
    const tier = String(m?.selectedTier ?? '');
    const name = labels[tier] ?? tier;
    if (m.error === 'daily-limit-exceeded') return deps.message('ztts-player-daily-limit', { tier: name });
    if (m.error === 'quota-exceeded' && (tier === 'standard' || tier === 'premium')) return deps.message('ztts-player-zotero-short', { tier: name });
    return deps.message(m.error === 'quota-exceeded' ? 'ztts-player-quota-error' : 'ztts-player-playback-error');
  }
  /** The selected voice's own locale, which is what the language dropdown shows; null for none or a wildcard one. */
  function selectedLanguage(m: any): string | null {
    const voices = m?.voices;
    const id = m?.selectedVoiceID;
    const selected = m?._voice;
    if (selected && selected.id === id && selected.language && selected.language !== '*') return selected.language;
    for (let i = 0; i < (voices?.length ?? 0); i++) {
      if (voices[i]?.id !== id) continue;
      const language = voices[i].language;
      return typeof language === 'string' && language && language !== '*' ? language : null;
    }
    return null;
  }
  /** An entry's languages, each locale its own (issue #223), Multilingual first. */
  function localesOf(voices: any): PlayerOption[] {
    const locales = [...languageNames(voiceLanguages(voices))].map(([value, label]) => ({ value, label }));
    return locales.sort((a, b) => a.value === 'mul' ? -1 : b.value === 'mul' ? 1 : compareVoiceLabels(a.label, b.label));
  }
  function draftOf(reader: any): VoiceChoice | null {
    try { return deps.draft?.(reader) ?? null; }
    catch { return null; }
  }
  function snapshot(reader: any): PlayerSnapshot {
    const m = managerOf(reader);
    const labels = deps.labels();
    const providers: PlayerOption[] = [];
    if (m?.tiers) for (const tier of m.tiers) providers.push({ value: String(tier), label: labels[tier] ?? String(tier) });
    providers.sort((a, b) => compareVoiceLabels(a.label, b.label));
    // An entry or language picked with no voice (issue #224): the Player shows
    // the pick, the manager keeps the voice it had until one is chosen
    const draft = m ? draftOf(reader) : null;
    const provider = draft ? draft.tier : String(m?.selectedTier ?? '');
    // The entry's voices' languages, each locale its own (issue #223) — not the
    // manager's `languages`, which Zotero normalizes into one zh for zh-CN,
    // zh-HK and zh-TW (getSupportedLanguages, reader.js 39370)
    const locales = localesOf(draft ? entryVoices(m.allVoices, draft.tier) : m?.voices);
    // No voice selected, or a wildcard one: the language the manager was asked for
    const region = m?.currentVoiceRegion ?? m?.region;
    const full = m?.lang ? String(m.lang) + (region ? '-' + region : '') : '';
    const locale = draft ? draft.locale ?? ''
      : selectedLanguage(m) ?? (locales.some(v => v.value === full) ? full : locales.some(v => v.value === m?.lang) ? String(m.lang) : '');
    let pending: string | null = null;
    try { pending = draft || !m ? null : deps.pendingVoice?.(reader) ?? null; }
    catch { pending = null; }
    const followMode = m ? deps.followMode(reader) : 'M';
    const favorites = parseFavoriteVoices(pref('favoriteVoices'));
    const marked = favoriteIds(favorites);
    const restored = deps.restoredPair?.(reader);
    if (restored && marked.delete(restored.ordinary)) marked.add(restored.saved);
    const playbackError = errorOf(m, labels);
    const status = playbackError ? null : deps.catalogStatus?.(reader, pref('favoritesOnly') === true ? favorites : []);
    return {
      expandOnOpen: pref('openExpanded') === true,
      remaining: m && pref('remainingTime') !== false && deps.remainingTime ? remainingTimeLines(deps.remainingTime(reader), deps.message) : [],
      opened: popupOpen(reader) || !!m?.active,
      active: !!m?.active, playing: !!m?.active && !m?.paused, buffering: !!m?.buffering,
      provider, locale,
      // A voice being switched to is the Player's at once (issue #225)
      voice: draft ? '' : pending ?? String(m?.selectedVoiceID ?? ''),
      chooseVoice: !!draft, openRouterModel: String(deps.prefs.get(PREF_PREFIX + 'openrouter.model') ?? ''),
      speed: Number(m?.speed) || 1, volume: clampVolume(deps.prefs.get(VOLUME_PREF)),
      followMode, automatic: followMode === 'A', providers, locales,
      temporaryManual: !!m && followMode === 'M' && !!deps.temporaryManual?.(reader),
      // Without a tier the manager pools speakers across Providers (#455).
      voices: provider ? voicesOf(draft ? entryVoices(m.allVoices, draft.tier, draft.locale) : m.voicesForLanguage) : [],
      favorites: [...marked],
      error: playbackError ?? status?.error ?? null,
      retry: m?.active && playbackError ? 'playback' : !m?.active && status?.retry === 'start' ? 'start' : 'catalog',
      waitingForVoice: deps.waitingForVoice?.(reader),
      hasSavedVoice: deps.hasSavedVoice?.(reader),
      catalogLoading: deps.catalogLoading?.(reader),
      warning: deps.warning?.(reader) ?? null,
    };
  }
  async function command(reader: any, action: string, value?: unknown): Promise<void> {
    const m = managerOf(reader);
    if (!m) throw new Error(deps.message('ztts-player-unavailable'));
    // Closing must still stop speech when preparing the Player snapshot fails (#655).
    if (action === 'close') { deps.close(reader); return; }
    const state = snapshot(reader);
    const requireChoice = (options: PlayerOption[]): string => {
      if (typeof value !== 'string' || !options.some(v => v.value === value)) throw new Error(deps.message('ztts-player-unavailable-choice'));
      return value;
    };
    const number = (min: number, max: number): number => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(deps.message('ztts-player-invalid-value'));
      return value;
    };
    switch (action) {
      case 'open':
        if (deps.needsVoice?.(reader)) return;
        if (!m.active) deps.start(reader);
        else if (m.paused) deps.togglePaused(reader);
        return;
      case 'play':
        if (deps.needsVoice?.(reader)) return;
        if (m.active) deps.togglePaused(reader); else deps.start(reader);
        return;
      case 'model-price': {
        const choice = state.voices.find(v => v.value === value);
        if (!choice?.model) throw new Error(deps.message('ztts-player-unavailable-choice'));
        deps.openModelPrice?.('https://openrouter.ai/' + choice.model);
        return;
      }
      case 'replacements': deps.openReplacements?.(reader); return;
      case 'navigate': {
        const action = NAVIGATION_ACTIONS.find(action => action === value);
        if (!action) throw new Error(deps.message('ztts-player-invalid-value'));
        if (m.active) deps.navigate(reader, action);
        return;
      }
      case 'provider': {
        const tier = requireChoice(state.providers);
        // What is shown changes nothing (issue #224)
        if (tier === state.provider) return;
        deps.beforeVoiceChoice?.(reader);
        // The language stays where the new entry has exactly it, else none
        const keep = state.locale && voiceLanguages(entryVoices(m.allVoices, tier)).includes(state.locale) ? state.locale : null;
        if (deps.choose?.(reader, { tier, locale: keep })) return;
        await m.selectTier(tier);
        return;
      }
      case 'locale': {
        if (!state.provider) return;
        const language = requireChoice(state.locales), base = baseLanguage(language);
        if (language === state.locale) return;
        deps.beforeVoiceChoice?.(reader);
        if (deps.choose?.(reader, { tier: state.provider, locale: language })) return;
        await m.setLanguage(base, deps.clone(reader, { region: language.includes('-') ? language.slice(base.length + 1) : null, persist: true }));
        return;
      }
      case 'voice': {
        if (!state.provider) return;
        const voice = requireChoice(state.voices);
        deps.beforeVoiceChoice?.(reader);
        await m.selectVoice(voice);
        return;
      }
      case 'speed': {
        const speed = number(0.5, 3);
        const lang = deps.documentLanguage?.(reader) ?? m.lang;
        // Before detection, a Player slider has no language entry to update.
        setReaderSpeed(m, speed, deps.prefs, lang ? { lang, preferred: deps.preferredLanguages?.() ?? [] } : undefined);
        deps.rememberSpeed(speed);
        return;
      }
      case 'volume': deps.prefs.set(VOLUME_PREF, Math.round(number(0, 100))); return;
      case 'automatic':
        if (typeof value !== 'boolean') throw new Error(deps.message('ztts-player-invalid-value'));
        if (value) deps.follow(reader);
        else deps.manual(reader);
        return;
      case 'favorite': {
        const voice = requireChoice(voicesOf(m.allVoices));
        const restored = deps.restoredPair?.(reader);
        // Remove either spelling of this row, including a duplicate from
        // an earlier build. A new mark keeps the explicit choice (#654).
        const removing = state.favorites.includes(voice);
        const id = removing && restored?.saved === voice ? restored.ordinary : voice;
        const next = serializeFavoriteVoices(toggleFavoriteVoice(parseFavoriteVoices(pref('favoriteVoices')), id));
        const affected = deps.affectedTabs ? deps.affectedTabs({ 'readAloud.favoriteVoices': next }).length > 0
          : pref('favoritesOnly') === true && deps.anyReading();
        if (affected) throw new Error(deps.message('ztts-player-favorite-guard'));
        write('favoriteVoices', next);
        if (pref('favoritesOnly') === true && removing && matchesListedId(readDefaultVoice(deps.prefs)?.id ?? '', id)) {
          writeDefaultVoice(deps.prefs, null);
        }
        return;
      }
      case 'retry':
        // A click can race the next snapshot. Never turn an old listing
        // Retry into permission to start speech (or the reverse).
        if (value !== undefined && value !== state.retry) return;
        if (state.retry === 'playback') {
          // The manager retries the failed Segment without going through Play (#551).
          if (typeof m.retry !== 'function' || deps.needsVoice?.(reader)) return;
          deps.beforePlaybackRetry?.(reader);
          await m.retry();
        } else if (state.retry === 'start') deps.start(reader);
        else await deps.retryCatalog?.(reader);
        return;
      default: throw new Error(deps.message('ztts-player-invalid-value'));
    }
  }
  return { snapshot, command };
}
