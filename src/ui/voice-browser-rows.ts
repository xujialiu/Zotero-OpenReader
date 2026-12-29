import { matchesListedId, ordinaryModelPair } from '../core/providers/model-voices';
import { displayVoiceId } from '../core/providers/compatible-voice';
import { readDefaultVoice } from '../core/document-voices';
import type { FlatSettings } from '../core/settings-backup';
import { t } from '../core/l10n';
import { MULTILINGUAL, type ProviderId, type VoiceListNotice } from '../core/providers/types';
import { clampSpeed, readPersistedSpeed } from '../core/read-aloud-speed';
import { sampleTextForLocale } from '../core/sample-text';
import { PREF_PREFIX, type PrefsBackend } from '../core/settings';
import type { CatalogEntry } from '../read-aloud/catalog';
import { setDefaultSpeed, type SpeedManagerLike } from '../read-aloud/default-speed';
import { regionOfLocale, setDefaultVoice } from '../read-aloud/default-voice';
import { favoriteIds, parseFavoriteVoices, serializeFavoriteVoices, toggleFavoriteVoice } from '../read-aloud/favorites';
import { languageNames } from '../read-aloud/language-dropdown';
import { isMultilingualVoiceId, memoryLangForLocale, readMemory, sameChoice, type VoiceChoice } from '../read-aloud/read-aloud-memory';
import { compareVoiceLabels, encodeVoiceId, isZoteroTier, matchesVoiceChoice, providerTierLabel, tierForProvider, zoteroTierLabel, type TierEntry } from '../read-aloud/voice-catalog';
import { ZOTERO_TIERS, type ZoteroVoice } from '../read-aloud/zotero-voices';
import { refuseWhileReading, type AffectedTab } from './reading-guard';

/**
 * The voice browser of the settings pane: every voice Read Aloud can use, in
 * three columns — the provider (or Zotero's Standard / Premium), then its
 * languages, then that language's voices. The same three steps the reader's
 * own popup takes (Voice Mode → language → voice), so what is picked here
 * is found there. The first column is the popup's first dropdown (issue
 * #110, read-aloud/provider-tiers.ts): every enabled provider, `(0)` when
 * it lists nothing right now, and Zotero's two, sorted by displayed name;
 * the language column is the player's dropdown for the entry — the same
 * languages, named the same way (read-aloud/language-dropdown.ts).
 *
 * The plugin's voices are the enabled providers' (read-aloud/catalog.ts),
 * each under its provider's tier; Standard and Premium are Zotero's own
 * cloud voices (read-aloud/zotero-voices.ts). Each voice has a play button
 * for a short sample and a heart that marks it as a favorite
 * (read-aloud/favorites.ts). The plugin's voices are sampled by their
 * provider like any sentence, in the locale's own language
 * (core/sample-text.ts); Zotero's through Zotero's own sample endpoint,
 * which speaks a text of its own and costs no credits. Samples are kept
 * for the pane's lifetime, so replaying is free. One row is active at a
 * time: a click on another voice stops the sample playing at the click,
 * not when its own has arrived, and a sample still loading is dropped on
 * arrival — into the cache, never the player — while a click on the
 * loading row cancels it (issue #61). The plugin's voices are labeled here
 * exactly as the player labels them — their own names, the provider being
 * the entry they sit under; Zotero's own Local voices are the reader
 * iframe's and never reach this pane.
 *
 * A speed slider — 0.5×–3.0× by 0.05 — plays the samples at
 * the speed Read Aloud will read at, and releasing it makes its value that
 * speed: the default Read Aloud starts with, in every document and at once
 * in one that is playing (read-aloud/default-speed.ts) — while the "one
 * speed everywhere" switch is on; off, Zotero keeps a speed per document
 * language and the slider drives the samples only. Dragging (`input`)
 * drives the samples only; the commit is the `change` on release, the way
 * the popup's own slider persists on pointer-up. Audio is always
 * synthesized at the voice's natural pace (core/providers/types.ts): Read
 * Aloud time-stretches it on playback with the pitch kept, and so does the
 * sample player, so the cached sample serves every speed.
 *
 * The voice Read Aloud starts with — the one remembered across documents
 * (read-aloud/read-aloud-memory.ts), which is the popup's last pick — is
 * shown: the browser opens on its provider and language, its row is painted
 * like a selected column entry, both columns scrolled to the selection
 * (issue #33), and the status line names it by provider,
 * language and label with the global speed (`Default voice: Azure | English
 * (United States) | Brandon | Global speed: 1.7×`); a pick in any tab's popup while
 * the pane is open moves the highlight there (the pane observes the memory
 * pref). The memory is the source of truth; the browser is its view. The
 * line follows the Reading group's two "everywhere" switches: with the
 * voice's off it names the speed alone, with the speed's off the voice
 * alone, with both off neither (defaultVoiceLine).
 */

export const VOICE_BROWSER_IDS = {
  status: 'ztts-voices-status',
  tiers: 'ztts-voices-tiers',
  locales: 'ztts-voices-locales',
  voices: 'ztts-voices-list',
  speed: 'ztts-voices-speed',
  speedValue: 'ztts-voices-speed-value',
} as const;

/**
 * The speed Read Aloud will start with: the one kept across documents
 * (read-aloud/read-aloud-memory.ts — set by this slider, and learned from
 * every popup slider move and shortcut, whether or not the "same for every
 * document" switch applies it), else the one Zotero itself last persisted
 * for any language, else 1.
 */
export function startingSpeed(prefs: PrefsBackend): number {
  return clampSpeed(readMemory(prefs).speed ?? readPersistedSpeed(prefs, null));
}

/** Zotero's popup shows the speed as "1.0×"; so does the slider's label here. */
export const formatSpeed = (speed: number) => `${speed.toFixed(2).replace(/0$/, '')}×`;

export const GLYPHS = { play: '▶', stop: '■', loading: '…', favorite: '♥', notFavorite: '♡' } as const;

/**
 * A tier key as Zotero's manager files a voice under it (issue #110): a
 * provider's own — its id, the local engine's name (read-aloud/voice-catalog.ts
 * tierForProvider) — or Zotero's `standard` / `premium`.
 */
export type VoiceTier = string;

/** One entry of the first column: a tier key and the name it shows. */
export type TierColumn = TierEntry;

const FAVORITES_PREF = PREF_PREFIX + 'readAloud.favoriteVoices';
const XHTML = 'http://www.w3.org/1999/xhtml';

export interface SamplePlayer {
  /**
   * Starts the audio at `rate` times its natural pace, pitch kept; settles
   * once playback has started, and rejects when it cannot start — except
   * that a stop() during the start settles it with nothing to report, the
   * caller's own doing (issue #61). onDone fires once afterwards: with null
   * when the sample ends or is stopped, with the failure when playback
   * breaks off after it started (issue #48: an output device the element
   * cannot open, a stream it cannot finish).
   */
  play(audio: Blob, rate: number, onDone: (error: Error | null) => void): Promise<void>;
  /** Changes the pace of whatever is playing right now; nothing to do otherwise. */
  setRate(rate: number): void;
  stop(): void;
}

export interface VoiceBrowserDeps {
  prefs: PrefsBackend;
  /** The same catalog the Read Aloud interface publishes (read-aloud/catalog.ts listNamedCatalog). */
  listCatalog(): Promise<CatalogEntry[]>;
  /** A Model filter can exclude a voice even while the replacement list is pending. */
  sampleAllowed?(voice: BrowserVoice): boolean;
  /** One bounded synthesis of the sample text; rejects with a readable message. */
  synthesizeSample(provider: ProviderId, voiceId: string, text: string, shouldSubmit: () => boolean): Promise<Blob>;
  /**
   * The setup a sample is made with (core/settings.ts audioSetup), read at
   * every play: a sample kept from another Model or server is not found
   * again (issue #190). Omitted, samples are kept by voice and text alone.
   */
  sampleSetup?(provider: ProviderId): string;
  audioIdentity?(provider: ProviderId, voice: string): string;
  /** Zotero's own Standard and Premium voices; omitted where there is no Zotero to ask. */
  listZoteroVoices?(): Promise<ZoteroVoice[]>;
  /** One sample of Zotero's own, in the server's own words; required for Zotero's voices to be playable. */
  sampleZoteroVoice?(voiceId: string): Promise<Blob>;
  player: SamplePlayer;
  /**
   * The names of one entry's languages as the player's dropdown writes them
   * (read-aloud/language-dropdown.ts languageNames: "English (United
   * States)" beside "English (United Kingdom)", a lone en-US "English"), in
   * the pane's language; the app's default locale when omitted.
   */
  languageNames?(locales: readonly string[]): Map<string, string>;
  /** The ReadAloudManager of every open reader, looked up when the slider is released; omitted where there is no Zotero to ask. */
  readAloudManagers?(): SpeedManagerLike[];
  /**
   * The first column's entries, read at every listing: every enabled
   * provider — a column with `(0)` when it lists nothing right now — and
   * Zotero's two (read-aloud/catalog.ts providerTierColumns). Omitted, the
   * providers that listed and Zotero's two.
   */
  tierColumns?(): TierColumn[];
  /** The "one speed everywhere" switch, read when the slider is released and at every repaint of the status line; off, the slider drives the samples only. Omitted means on. */
  globalSpeed?(): boolean;
  /**
   * Whether to include the voice in a summary. The settings pane always
   * includes it; omitted means included.
   */
  sameVoice?(): boolean;
  /** Calls back whenever either "everywhere" switch flips (a pref observer each), and returns the way to stop; the status line repaints. */
  watchSwitches?(onChange: () => void): () => void;
  /** A reader that misbehaved while the speed was applied; the speed is stored regardless. */
  log?(e: unknown): void;
  /** Observe speed and voice separately so a default pick leaves a sample's rate alone (#627). */
  watchMemory?(onSpeed: () => void, onVoice: () => void): () => void;
  /**
   * The "offer only favorite voices" switch (`readAloud.favoritesOnly`),
   * read on every render: while it is on, only a favorite can be the
   * default — the popup would not offer another. Omitted means off.
   */
  favoritesOnly?(): boolean;
  /** Calls back whenever that switch flips (a pref observer), and returns the way to stop. */
  watchFavoritesOnly?(onChange: () => void): () => void;
  /** Hearts changed in a player or another settings window. */
  watchFavorites?(onChange: () => void): () => void;
  /**
   * The titles of the tabs Read Aloud is open in (ui/reading-guard.ts): a
   * favorite marked while only favorites are offered would not reach them,
   * so marking is refused while there are any. Omitted means never refused.
   */
  readingTabs?(): string[];
  affectedTabs?(changes: FlatSettings): string[];
  /** The affected tabs with the close of their players (ui/reading-guard.ts, issue #160). */
  affectedPlayers?(changes: FlatSettings): AffectedTab[];
  /** Tells the user why the marking was refused — a dialog. */
  warn?(message: string): void;
  /** Puts the guard's question — close the player there and go on? — and answers it (ui/reading-guard.ts, issue #160). */
  askToClose?(message: string): Promise<boolean>;
}

export type BrowserVoice = {
  /** null for Zotero's own voices: Zotero synthesizes those, and their ids are its own. */
  provider: ProviderId | null;
  id: string;
  /** The id Read Aloud knows the voice by: `provider::id` for the plugin's, Zotero's own for Zotero's. */
  encoded: string;
  label: string;
  tier: VoiceTier;
  locale: string;
};
/** One entry of the language column: a locale, its name in the player's dropdown (read-aloud/language-dropdown.ts) and its voices. */
type LanguageGroup = { language: string; name: string; voices: BrowserVoice[] };
export type TierGroup = { tier: VoiceTier; label: string; count: number; languages: LanguageGroup[] };

/** The local engine's name as a catalog entry carries it, for the local provider's tier key and label; nothing for the rest. */
const engineOf = (entry: Pick<CatalogEntry, 'provider' | 'name'>): string | undefined => (entry.provider === 'local' ? entry.name : undefined);

/**
 * Every voice the browser lists: the plugin's from the catalog it publishes,
 * each under its provider's tier, Zotero's from its own. A favorite is
 * keyed by the id Read Aloud itself uses — encoded `provider::voice` for
 * ours, Zotero's own id for Zotero's, which never decodes as one of ours.
 */
export function browserVoices(catalog: CatalogEntry[], zoteroVoices: readonly ZoteroVoice[] = []): BrowserVoice[] {
  const out: BrowserVoice[] = [];
  for (const entry of catalog) {
    const tier = tierForProvider(entry.provider, engineOf(entry));
    for (const voice of entry.voices) {
      out.push({ provider: entry.provider, id: voice.id, encoded: encodeVoiceId(entry.provider, voice.id), label: voice.label, tier, locale: voice.locale });
    }
  }
  for (const voice of zoteroVoices) {
    out.push({ provider: null, id: voice.id, encoded: voice.id, label: voice.label, tier: voice.tier, locale: voice.locale });
  }
  return out;
}

/**
 * The first column when the pane hands over none (tierColumns): the
 * providers that listed, named as their entries are, and Zotero's two.
 */
export function listedColumns(catalog: readonly Pick<CatalogEntry, 'provider' | 'name'>[]): TierColumn[] {
  return [
    ...catalog.map((entry) => ({
      tier: tierForProvider(entry.provider, engineOf(entry)),
      label: providerTierLabel(entry.provider, { localEngine: engineOf(entry) }),
    })),
    ...ZOTERO_TIERS.map((tier) => ({ tier, label: zoteroTierLabel(tier) })),
  ];
}

/**
 * The columns as the browser shows them (issue #110): the entries given —
 * every enabled provider and Zotero's two, an empty one reading "(0)"
 * rather than disappearing — plus any tier a listed voice carries that
 * none of them names, so nothing listed is lost; sorted by displayed name
 * with the voice list's collation, Han by pinyin before Latin, like the
 * player's first dropdown. Each holds the player's language dropdown for
 * that entry (read-aloud/language-dropdown.ts: a voice is listed under its
 * own locale, so zh-CN, zh-HK and zh-TW are three languages, each named by
 * what tells it apart from the entry's others, issue #223), Multilingual
 * first and the rest by display name, each holding its voices by label.
 */
export function groupVoicesByTier(voices: BrowserVoice[], namesOf: (locales: readonly string[]) => Map<string, string>, columns: readonly TierColumn[]): TierGroup[] {
  const entries = new Map<string, string>();
  for (const column of columns) if (!entries.has(column.tier)) entries.set(column.tier, column.label);
  for (const voice of voices) if (!entries.has(voice.tier)) entries.set(voice.tier, zoteroTierLabel(voice.tier));
  const sorted = [...entries].sort(([tierA, a], [tierB, b]) => compareVoiceLabels(a, b) || (tierA < tierB ? -1 : tierA > tierB ? 1 : 0));
  return sorted.map(([tier, label]) => {
    const mine = voices.filter((voice) => voice.tier === tier);
    const byLanguage = new Map<string, BrowserVoice[]>();
    for (const voice of mine) {
      const list = byLanguage.get(voice.locale) ?? [];
      list.push(voice);
      byLanguage.set(voice.locale, list);
    }
    const names = namesOf([...byLanguage.keys()]);
    const languages = [...byLanguage.entries()]
      .map(([language, list]) => ({
        language,
        name: names.get(language) ?? language,
        voices: list.sort((a, b) => compareVoiceLabels(a.label, b.label)),
      }))
      .sort((a, b) => {
        const mul = Number(b.language === MULTILINGUAL) - Number(a.language === MULTILINGUAL);
        return mul || compareVoiceLabels(a.name, b.name);
      });
    return { tier, label, count: mine.length, languages };
  });
}

/** The name of a listed voice's entry in the first column: the column's, or Zotero's word for the tier, or the key itself. */
export function tierLabelOf(tiers: readonly TierGroup[], tier: string): string {
  return tiers.find((g) => g.tier === tier)?.label ?? zoteroTierLabel(tier);
}

/** The name of the language a listed voice sits under: its locale's in its tier's column, the tag itself for a voice not listed. */
export function languageNameOf(tiers: readonly TierGroup[], voice: BrowserVoice): string {
  return tiers.find((g) => g.tier === voice.tier)?.languages.find((l) => l.language === voice.locale)?.name ?? voice.locale;
}

/**
 * A new default keeps the exact Language of its row, even if it is the
 * only one for that ID. Older base-language records use the first matching
 * row, as the reader does. A voice that is global by its id (isMultilingualVoiceId —
 * a choice from before the catalog filed such voices under "Multiple
 * languages") is applied to every document whatever key it was remembered
 * under, so any row of it is the default then.
 */
export function defaultVoiceRows(voices: readonly BrowserVoice[], choice: VoiceChoice | null): BrowserVoice[] {
  if (!choice) return [];
  const ordinary = ordinaryModelPair(choice.id);
  const alias = ordinary && { ...choice, id: ordinary };
  const matches = voices.filter(voice => matchesVoiceChoice(choice, voice.encoded, voice.locale) ||
    (alias && matchesVoiceChoice(alias, voice.encoded, voice.locale)));
  const exact = matches.find(voice => voice.locale === choice.lang);
  if (exact) return [exact];
  const legacy = matches.find(voice => memoryLangForLocale(voice.locale) === choice.lang);
  if (legacy) return [legacy];
  return isMultilingualVoiceId(choice.id) ? matches : [];
}

/**
 * The status line's account of what Read Aloud starts with, in the order
 * the columns stand: `Default voice: <provider> | <language> | <label> |
 * Global speed: <speed>` — the voice by its row when one is listed, by its id when none
 * is (`<id> (not listed now)`: a provider switched off does not read as
 * "no default"), or `Zotero’s own choice per language` when none is
 * remembered. Each half answers to its "everywhere" switch: `speed` is
 * null while "one speed everywhere" is off, when Zotero keeps a speed per
 * document language and the slider only paces the samples, and the line
 * ends at the voice; `sameVoice` false is "one voice everywhere" off, when
 * the remembered voice is applied nowhere and the line is `Global speed:
 * <speed>`; both off, it says so.
 */
export function defaultVoiceLine(choice: VoiceChoice | null, home: BrowserVoice | null, tiers: readonly TierGroup[], speed: number | null, sameVoice = true): string {
  const voice = !sameVoice
    ? null
    : !choice
      ? t('ztts-zotero-own-choice')
      : home
        ? [tierLabelOf(tiers, home.tier), languageNameOf(tiers, home), home.label].join(' | ')
        : t('ztts-not-listed-now', { id: displayVoiceId(choice.id) });
  const pace = speed === null ? null : formatSpeed(speed);
  if (voice) return pace ? t('ztts-default-voice-speed', { voice, speed: pace }) : t('ztts-default-voice', { voice });
  if (pace) return t('ztts-default-speed', { speed: pace });
  return t('ztts-no-default');
}

const describeError = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A catalog notice is part of the listing result, so the browser and diagnostics explain the same limited or stale Fish list. */
function describeListNotice(notice: VoiceListNotice): string {
  if (notice.kind === 'limited') return t('ztts-fish-list-limited');
  const detail = notice.detail?.trim();
  return detail ? t('ztts-fish-list-stale', { detail }) : t('ztts-fish-list-stale-no-detail');
}

/**
 * One line of every column: a tier or language entry, and a voice row with
 * its glyph buttons and label, are this many ems of text with LINE_PADDING
 * above and below, so the three columns share one rhythm.
 *
 * All of them are native <button>s, and Zotero's own stylesheets size
 * those by bare type selectors that know no namespace, so an html:button
 * of ours is hit like a XUL one: Zotero's Windows `zotero-platform/win/
 * preferences.css` gives every button `height: 28px`. A button that
 * leaves its height to its line box measures 28px instead (2026-08-28,
 * Zotero 10.0.2-beta.1, pane font 13px: the column entries did, and the
 * voice labels too once they became buttons — their rows 34px apart
 * against the columns' 28px), and the glyphs (▶ ♡) fall back to a symbol
 * font whose line box is taller still. So every button states its whole
 * box inline — inline beats the sheets: height, the min/max that would
 * override it, box-sizing, margin — and every line of the three columns
 * measures LINE_BOX (25.5px at 13px).
 */
const LINE_HEIGHT = '1.5';
const LINE_PADDING = '3px';
/** A full line of a column, padding included: what every entry and every voice row measures. */
const LINE_BOX = `calc(${LINE_HEIGHT}em + 2 * ${LINE_PADDING})`;

/** Everything a button of the browser must say to look like plain text of a known height, whatever Zotero's sheets say. */
const BUTTON_RESET =
  'appearance: none; border: none; background: transparent; color: inherit; font: inherit; cursor: pointer;' +
  ` box-sizing: border-box; min-height: 0; max-height: none; line-height: ${LINE_HEIGHT}; margin: 0;`;
const ROW_BUTTON_STYLE =
  BUTTON_RESET + ` display: inline-flex; align-items: center; justify-content: center; height: ${LINE_HEIGHT}em; line-height: 1; padding: 0 2px;`;
const COLUMN_ENTRY_STYLE =
  BUTTON_RESET + ` display: block; width: 100%; height: ${LINE_BOX}; text-align: start; padding: ${LINE_PADDING} 8px; border-radius: 3px; white-space: nowrap;`;
const COLUMN_SELECTED_STYLE = COLUMN_ENTRY_STYLE + ' background: SelectedItem; color: SelectedItemText;';
const COLUMN_EMPTY_STYLE = COLUMN_ENTRY_STYLE + ' opacity: 0.5;';
const ROW_STYLE = `display: flex; align-items: center; gap: 6px; box-sizing: border-box; height: ${LINE_BOX}; padding: ${LINE_PADDING} 4px; border-radius: 3px;`;
/** The default voice's row: painted like a selected column entry. */
const ROW_DEFAULT_STYLE = ROW_STYLE + ' background: SelectedItem; color: SelectedItemText;';
/** The voice's name, a button like the column entries: a click makes the voice the default. */
const ROW_LABEL_STYLE =
  BUTTON_RESET + ` flex: 1; min-width: 0; height: ${LINE_HEIGHT}em; text-align: start; padding: 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`;
/** A row that cannot be the default while only favorites are offered. */
const ROW_LABEL_BLOCKED_STYLE = ROW_LABEL_STYLE + ' opacity: 0.5; cursor: default;';

/**
 * Both catalogs, each failing on its own: a provider that cannot list must
 * not hide Zotero's voices, and Zotero being unreachable (offline, no
 * account) must not hide the plugin's. What failed is reported beside what
 * did arrive, never instead of it — `problems`, worded as the status line
 * shows it. The pane lists through this, and so does
 * `diagnostics.defaultVoice()`, so the two see one listing (issue #32).
 */
export async function listBrowserVoices(
  deps: Pick<VoiceBrowserDeps, 'listCatalog' | 'listZoteroVoices' | 'tierColumns'>,
): Promise<{ voices: BrowserVoice[]; problems: string[]; columns: TierColumn[] }> {
  const problems: string[] = [];
  const failed = (ours: boolean) => (e: unknown) => {
    problems.push(ours ? t('ztts-plugin-voices-problem', { detail: describeError(e) }) : describeError(e));
    return [];
  };
  const [catalog, zoteroVoices] = await Promise.all([
    deps.listCatalog().catch(failed(true)),
    // Zotero's own failures already name Zotero (read-aloud/zotero-voices.ts)
    deps.listZoteroVoices?.().catch(failed(false)) ?? Promise.resolve([]),
  ]);
  for (const entry of catalog) {
    if (entry.failure) {
      const provider = providerTierLabel(entry.provider, { localEngine: engineOf(entry) });
      problems.push(t(entry.failure.reason === 'key' ? 'ztts-player-voice-list-key' : 'ztts-player-voice-list-unreachable', { provider }));
    }
    const notices = (entry as CatalogEntry & { notices?: VoiceListNotice[] }).notices ?? [];
    for (const notice of notices) problems.push(describeListNotice(notice));
  }
  // The pane's columns are the enabled providers and Zotero's tiers whose
  // switch is on; a provider that listed while the settings do not name it
  // (a switch flipped mid-listing) keeps its column all the same, so
  // nothing listed is lost — but a Zotero tier the pane left out is one
  // switched off (issue #111), hidden with its voices, and stays out.
  // Without the pane's columns (the diagnostic, the tests): the providers
  // that listed and Zotero's two.
  const paneColumns = deps.tierColumns?.();
  const columns = paneColumns ? [...paneColumns] : listedColumns(catalog);
  if (paneColumns) {
    const known = new Set(columns.map((column) => column.tier));
    for (const column of listedColumns(catalog)) if (!known.has(column.tier) && !isZoteroTier(column.tier)) columns.push(column);
  }
  return { voices: browserVoices(catalog, zoteroVoices), problems, columns };
}

/** What the status line is made of, as the pane holds it at a repaint. */
export interface StatusInput {
  /** The listing, and what failed to list (listBrowserVoices). */
  voices: readonly BrowserVoice[];
  problems: readonly string[];
  /** The remembered voice, and the listed row that is it (`defaultVoiceRows(…)[0]`), null for none. */
  choice: VoiceChoice | null;
  home: BrowserVoice | null;
  tiers: readonly TierGroup[];
  /** The speed Read Aloud starts with; null while "one speed everywhere" is off. */
  speed: number | null;
  /** The "one voice everywhere" switch. */
  sameVoice: boolean;
  /** The "offer only favorite voices" switch, and the favorites' ids. */
  favoritesOnly: boolean;
  favorites: readonly string[];
}

// Only a listed row can prove that two saved Model pair spellings coincide.
// An unavailable or ambiguous choice still requires the exact favorite (#656).
function markedDefault(choice: VoiceChoice, home: BrowserVoice | null, favorites: readonly string[]): boolean {
  return home ? favoriteIds(favorites).has(home.encoded) : favorites.includes(choice.id);
}

/**
 * The status line once voices are listed: the default voice and the speed
 * (defaultVoiceLine), with the not-a-favorite warning — a default that is
 * not a favorite is not offered while the switch is on, so Read Aloud
 * cannot start with it; about the voice the line names, so not while the
 * voice switch is off and it names none — and what failed to list beside
 * it, never instead of it. Nothing listed says why. The pane paints this,
 * and `diagnostics.defaultVoice()` reports it (issue #32).
 */
export function statusLine({ voices, problems, choice, home, tiers, speed, sameVoice, favoritesOnly, favorites }: StatusInput): string {
  // No column at all: every provider and both of Zotero's tiers are off (issue #111)
  if (!voices.length) return problems.length ? t('ztts-listing-failed', { problems: problems.join('; ') }) : tiers.length ? t('ztts-no-voices') : t('ztts-no-providers-on');
  let line = defaultVoiceLine(choice, home, tiers, speed, sameVoice);
  if (sameVoice && choice && favoritesOnly && !markedDefault(choice, home, favorites)) line = t('ztts-status-not-a-favorite', { line });
  if (problems.length) line = t('ztts-status-trouble', { line, problems: problems.join('; ') });
  return line;
}

/**
 * The scrollTop that shows `entry` in `view` — a column's viewport and one
 * of its entries, in the column's own coordinates (`offsetTop` from the
 * column, which is `position: relative` for that): the current one when
 * the entry is inside the viewport already, else the one that centers it,
 * no further up than the top. The column alone moves — `scrollIntoView`
 * would scroll the pane around it too, and the settings window would jump
 * to the browser as it opens (issue #33).
 */
export function scrollTopToReveal(view: { scrollTop: number; clientHeight: number }, entry: { offsetTop: number; offsetHeight: number }): number {
  const inView = entry.offsetTop >= view.scrollTop && entry.offsetTop + entry.offsetHeight <= view.scrollTop + view.clientHeight;
  if (inView) return view.scrollTop;
  return Math.max(0, entry.offsetTop + entry.offsetHeight / 2 - view.clientHeight / 2);
}

export function initVoiceBrowserRows(
  doc: {
    getElementById(id: string): any;
    createElementNS(ns: string, tag: string): any;
  },
  deps: VoiceBrowserDeps,
): { load(): Promise<void>; invalidate(cancelPreview?: (voice: BrowserVoice) => boolean): void; refresh(): void;
  isFavorite(voice: VoiceChoice): boolean; labelOf(id: string): string | null; dispose(): void } {
  const namesOf = deps.languageNames ?? ((locales: readonly string[]) => languageNames(locales));
  /** The line under the columns, written as text: a description's `value` never wraps, and this line grows past the window (issue #31). */
  const status = (text: string) => {
    const line = doc.getElementById(VOICE_BROWSER_IDS.status);
    if (line) line.textContent = text;
  };

  let tiers: TierGroup[] = [];
  /** Every voice of the last listing, flat; null until one has arrived. */
  let listed: BrowserVoice[] | null = null;
  /** What failed to list last time, shown beside what did until the next listing. */
  let problems: string[] = [];
  let selectedTier: VoiceTier | null = null;
  /** The language column's entry: a locale, each its own language since issue #223 (read-aloud/language-dropdown.ts). */
  let selectedLanguage: string | null = null;
  let loading = false;
  let disposed = false;
  type Preview = { voice: BrowserVoice; key: string };
  let busy: Preview | null = null;
  let playing: Preview | null = null;
  /**
   * Bumped by every stop and cancel: a fetch or a playback start that comes
   * back to a different number has been overtaken by a click and is dropped
   * — into the cache, never the player, and never the status line (issue #61).
   */
  let request = 0;
  let speed = startingSpeed(deps.prefs);
  /** The remembered voice and the listed rows that are it (defaultVoiceRows); the first row is where the browser opens. */
  let choice = readDefaultVoice(deps.prefs);
  let defaults: BrowserVoice[] = [];
  /** The language column's selected entry and the default voice's row, as last rendered: what revealSelection scrolls to (issue #33). */
  let selectedLanguageEntry: any = null;
  let defaultRow: any = null;
  // A pending request and its eventual audio share one entry for this pane.
  const samples = new Map<string, Promise<Blob>>();
  const playButtons = new Map<string, any>();

  const readFavorites = () => parseFavoriteVoices(deps.prefs.get(FAVORITES_PREF));
  const favoritesOnly = () => deps.favoritesOnly?.() ?? false;
  const tierGroup = () => tiers.find((g) => g.tier === selectedTier) ?? null;
  const languageGroup = () => tierGroup()?.languages.find((l) => l.language === selectedLanguage) ?? null;

  const setPlayGlyph = (encoded: string, glyph: string) => {
    const button = playButtons.get(encoded);
    if (button) button.textContent = glyph;
  };

  /** Resets our state as well as the player: the fake of one must not be trusted to call back the other. */
  const stopPlayback = () => {
    request++;
    deps.player.stop();
    if (playing) {
      setPlayGlyph(playing.voice.encoded, GLYPHS.play);
      playing = null;
    }
  };

  /** The sample being fetched is no longer wanted: its row goes back to ▶, and its arrival is cached but not played. */
  const cancelLoading = () => {
    request++;
    if (busy) {
      setPlayGlyph(busy.voice.encoded, GLYPHS.play);
      busy = null;
    }
  };

  /** Where this voice's sample comes from, and the key it is kept under: the plugin synthesizes ours, Zotero serves its own. */
  function sampleSource(voice: BrowserVoice): { key: string; fetch(shouldSubmit: () => boolean): Promise<Blob> } {
    if (voice.provider) {
      const text = sampleTextForLocale(voice.locale);
      // Under the setup too: the same voice and text under another Model
      // is another sample (issue #190)
      const identity = deps.audioIdentity?.(voice.provider, voice.id) ?? [deps.sampleSetup?.(voice.provider), voice.encoded];
      return { key: JSON.stringify([identity, text]), fetch: shouldSubmit => deps.synthesizeSample(voice.provider!, voice.id, text, shouldSubmit) };
    }
    const sample = deps.sampleZoteroVoice;
    return {
      key: voice.encoded + '\nzotero-sample',
      fetch: () => (sample ? sample(voice.id) : Promise.reject(new Error(t('ztts-zotero-sample-unavailable')))),
    };
  }

  function matches(preview: Preview | null, voice: BrowserVoice): boolean {
    if (!preview || preview.voice.encoded !== voice.encoded) return false;
    try {
      return preview.key === sampleSource(voice).key;
    } catch {
      // A refreshed catalog can already reject the old pair (#429).
      // Retire that preview without interrupting publication of the new rows.
      return false;
    }
  }

  // Keep the audio cache separate from permission to play an old selection.
  function retireObsoletePreview(cancelPreview?: (voice: BrowserVoice) => boolean): void {
    const preview = busy ?? playing;
    if (!preview) return;
    const { voice } = preview;
    if (!cancelPreview?.(voice) &&
        matches(preview, voice) && deps.sampleAllowed?.(voice) !== false &&
        (!deps.tierColumns || deps.tierColumns().some(column => column.tier === voice.tier)) &&
        (!listed || listed.some(row => matches(preview, row)))) return;
    if (busy) cancelLoading();
    else stopPlayback();
  }

  async function onPlay(voice: BrowserVoice): Promise<void> {
    if (!listed?.includes(voice)) return;
    if (matches(playing, voice)) {
      stopPlayback();
      return;
    }
    if (matches(busy, voice)) {
      cancelLoading();
      return;
    }
    // A click supersedes what came before it: the sample playing stops now,
    // not once this one has arrived, and one still loading is dropped on
    // arrival (issue #61). At most one row is active at a time.
    stopPlayback();
    cancelLoading();
    const mine = request;
    setPlayGlyph(voice.encoded, GLYPHS.loading);
    try {
      const source = sampleSource(voice);
      const preview = { voice, key: source.key };
      busy = preview;
      let sample = samples.get(source.key);
      const discard = () => {
        if (samples.get(source.key) === sample) samples.delete(source.key);
      };
      if (!sample) {
        // A reselected sample can rejoin while it waits for metadata or
        // a queue slot. Once submitted, keep the result for replay (#290).
        sample = source.fetch(() => {
          if (busy?.key === source.key) return true;
          discard();
          return false;
        });
        samples.set(source.key, sample);
        void sample.catch(discard);
      }
      const audio = await sample;
      if (request !== mine) return;
      retireObsoletePreview();
      if (busy !== preview) return;
      busy = null;
      playing = preview;
      setPlayGlyph(voice.encoded, GLYPHS.stop);
      try {
        await deps.player.play(audio, speed, (error) => {
          if (isUnusableSampleError(error)) discard();
          if (request !== mine || playing !== preview) return;
          playing = null;
          setPlayGlyph(voice.encoded, GLYPHS.play);
          if (error) status(t('ztts-sample-stopped', { detail: error.message }));
        });
      } catch (error) {
        if (isUnusableSampleError(error)) discard();
        throw error;
      }
    } catch (e) {
      // Overtaken or stopped meanwhile: the row is already ▶, and the
      // failure is the click's own doing (a pause aborts the element's
      // play()) or nobody's news any more
      if (request !== mine) return;
      busy = null;
      playing = null;
      setPlayGlyph(voice.encoded, GLYPHS.play);
      status(t('ztts-sample-failed', { detail: describeError(e) }));
    }
  }

  /**
   * A heart toggled. While only favorites are offered, the default must be
   * one: unmarking it clears the default (the popup would not offer it),
   * and the status line says so until the next repaint; the other rows'
   * labels are repainted, since which of them can be picked just changed.
   */
  async function onHeart(voice: BrowserVoice, button: any): Promise<void> {
    if (!listed?.includes(voice)) return;
    // Evaluate the proposed list before writing it; unrelated favorites
    // may change while every current and prepared voice stays available.
    const removing = favoriteIds(readFavorites()).has(voice.encoded);
    let next: string[];
    for (;;) {
      const current = readFavorites();
      if (favoriteIds(current).has(voice.encoded) !== removing) return;
      next = toggleFavoriteVoice(current, voice.encoded);
      if (!favoritesOnly()) break;
      if (await refuseWhileReading(deps, { 'readAloud.favoriteVoices': serializeFavoriteVoices(next) })) return;
      if (!listed?.includes(voice)) return;
      if (serializeFavoriteVoices(current) === serializeFavoriteVoices(readFavorites())) break;
    }
    deps.prefs.set(FAVORITES_PREF, serializeFavoriteVoices(next));
    paintHeart(button, next.includes(voice.encoded));
    if (!favoritesOnly()) return;
    const unmarkedDefault = removing && matchesListedId(readDefaultVoice(deps.prefs)?.id ?? '', voice.encoded);
    if (unmarkedDefault) setDefault(null);
    renderVoices();
    if (unmarkedDefault) status(t('ztts-default-cleared', { label: voice.label }));
    else paintStatus();
  }

  /** A row sets the global default only; clicking it again clears that default. */
  function onPick(voice: BrowserVoice): void {
    if (!listed?.includes(voice)) return;
    if (defaults.includes(voice)) {
      setDefault(null);
      return;
    }
    if (favoritesOnly() && !favoriteIds(readFavorites()).has(voice.encoded)) return;
    setDefault({ id: voice.encoded, lang: voice.locale,
      region: regionOfLocale(voice.locale), tier: voice.tier });
  }

  /** The memory observer, where there is one, has followed the write already; followChoice is idempotent for the rest. */
  function setDefault(next: Parameters<typeof setDefaultVoice>[1]): void {
    setDefaultVoice(deps.prefs, next);
    followChoice();
    paintStatus();
  }

  function paintHeart(button: any, favorite: boolean): void {
    button.textContent = favorite ? GLYPHS.favorite : GLYPHS.notFavorite;
    button.setAttribute('style', ROW_BUTTON_STYLE + (favorite ? ' color: #e0245e;' : ''));
  }

  /** One entry of the tier or the language column: a full-width button that reads "Name (count)". */
  function columnEntry(text: string, state: 'selected' | 'empty' | 'normal', onClick: () => void): any {
    const button = doc.createElementNS(XHTML, 'button');
    button.textContent = text;
    button.setAttribute(
      'style',
      state === 'selected' ? COLUMN_SELECTED_STYLE : state === 'empty' ? COLUMN_EMPTY_STYLE : COLUMN_ENTRY_STYLE,
    );
    button.addEventListener('click', onClick);
    return button;
  }

  function renderTiers(): void {
    const column = doc.getElementById(VOICE_BROWSER_IDS.tiers);
    if (!column) return;
    column.replaceChildren(
      ...tiers.map((group) =>
        columnEntry(
          `${group.label} (${group.count})`,
          group.tier === selectedTier ? 'selected' : group.count ? 'normal' : 'empty',
          () => {
            selectedTier = group.tier;
            // Standard and Premium mostly speak the same languages: staying
            // on the current one makes comparing two tiers a single click.
            if (!group.languages.some((l) => l.language === selectedLanguage)) selectedLanguage = group.languages[0]?.language ?? null;
            browse();
          },
        ),
      ),
    );
  }

  function renderLanguages(): void {
    const column = doc.getElementById(VOICE_BROWSER_IDS.locales);
    if (!column) return;
    selectedLanguageEntry = null;
    column.replaceChildren(
      ...(tierGroup()?.languages ?? []).map((group) => {
        const selected = group.language === selectedLanguage;
        const entry = columnEntry(`${group.name} (${group.voices.length})`, selected ? 'selected' : 'normal', () => {
          selectedLanguage = group.language;
          renderLanguages();
          openVoices();
        });
        if (selected) selectedLanguageEntry = entry;
        return entry;
      }),
    );
  }

  function renderVoices(): void {
    const column = doc.getElementById(VOICE_BROWSER_IDS.voices);
    if (!column) return;
    playButtons.clear();
    defaultRow = null;
    const favorites = favoriteIds(readFavorites());
    const onlyFavorites = favoritesOnly();
    column.replaceChildren(
      ...(languageGroup()?.voices ?? []).map((voice) => {
        const isDefault = defaults.includes(voice);
        const row = doc.createElementNS(XHTML, 'div');
        row.setAttribute('style', isDefault ? ROW_DEFAULT_STYLE : ROW_STYLE);
        if (isDefault && !defaultRow) defaultRow = row;

        const play = doc.createElementNS(XHTML, 'button');
        play.textContent = matches(busy, voice) ? GLYPHS.loading : matches(playing, voice) ? GLYPHS.stop : GLYPHS.play;
        play.setAttribute('style', ROW_BUTTON_STYLE);
        play.setAttribute('title', voice.provider ? t('ztts-play-sample') : t('ztts-play-zotero-sample'));
        play.addEventListener('click', () => void onPlay(voice));
        playButtons.set(voice.encoded, play);
        row.appendChild(play);

        const heart = doc.createElementNS(XHTML, 'button');
        heart.setAttribute('title', t('ztts-favorite'));
        paintHeart(heart, favorites.has(voice.encoded));
        heart.addEventListener('click', () => onHeart(voice, heart));
        row.appendChild(heart);

        const label = doc.createElementNS(XHTML, 'button');
        label.textContent = voice.label;
        const blocked = !isDefault && onlyFavorites && !favorites.has(voice.encoded);
        label.setAttribute('style', blocked ? ROW_LABEL_BLOCKED_STYLE : ROW_LABEL_STYLE);
        label.setAttribute('title', isDefault ? t('ztts-row-default') : blocked ? t('ztts-row-blocked') : t('ztts-row-pick'));
        label.addEventListener('click', () => onPick(voice));
        row.appendChild(label);

        return row;
      }),
    );
  }

  /** The slider and its label show `speed`; a pane without the slider (an older markup) just has no speed control. */
  function paintSpeed(): void {
    const slider = doc.getElementById(VOICE_BROWSER_IDS.speed);
    if (slider) slider.value = String(speed);
    const label = doc.getElementById(VOICE_BROWSER_IDS.speedValue);
    if (label) label.textContent = formatSpeed(speed);
  }

  /**
   * The status line once voices are listed (statusLine): the speed is the
   * slider's value, which is the default while "one speed everywhere" is
   * on; the switches are read here and observed (watchSwitches,
   * watchFavoritesOnly), so a checkbox flipped repaints at once. Until the
   * first listing the line is load()'s own message, so this leaves it alone.
   */
  function paintStatus(): void {
    if (!listed) return;
    status(
      statusLine({
        voices: listed,
        problems,
        choice,
        home: defaults[0] ?? null,
        tiers,
        speed: (deps.globalSpeed?.() ?? true) ? speed : null,
        sameVoice: deps.sameVoice?.() ?? true,
        favoritesOnly: favoritesOnly(),
        favorites: readFavorites(),
      }),
    );
  }

  /** The "offer only favorite voices" switch flipped: which rows can be picked changed, and so may the warning. */
  function onFavoritesOnlyChange(): void {
    renderVoices();
    paintStatus();
  }

  /** A drag of the slider: the value it reports, kept on Zotero's range, applied to the sample playing right now. */
  function onSpeedInput(): void {
    const slider = doc.getElementById(VOICE_BROWSER_IDS.speed);
    speed = clampSpeed(Number(slider?.value));
    paintSpeed();
    paintStatus();
    deps.player.setRate(speed);
  }

  /** The slider released (or stepped by a key): its value is the default speed now, everywhere at once — unless the speed is Zotero's per language. */
  function onSpeedChange(): void {
    onSpeedInput();
    if (deps.globalSpeed?.() ?? true) setDefaultSpeed(deps.prefs, speed, deps.readAloudManagers?.() ?? [], deps.log);
  }

  /** Follow a stored speed change or a return to Global speed (#365). */
  function onStoredSpeedChange(): void {
    const nextSpeed = startingSpeed(deps.prefs);
    if (nextSpeed !== speed) {
      speed = nextSpeed;
      paintSpeed();
      deps.player.setRate(speed);
    }
    paintStatus();
  }

  /**
   * The remembered voice as it is now: when it changed, the highlight moves
   * to it and the columns open on its row, the way the first listing does —
   * the pane is the memory's view. Nothing listed is it (cleared, or not
   * listed now): the highlight goes and the columns stay where they are.
   */
  function followChoice(): void {
    const next = readDefaultVoice(deps.prefs);
    if (sameChoice(next, choice)) return;
    choice = next;
    defaults = defaultVoiceRows(listed ?? [], choice);
    // A default row in view (the row just clicked, say) keeps the columns
    // where they are; only a default elsewhere moves them
    const home = defaults.find((v) => v.tier === selectedTier && v.locale === selectedLanguage) ?? defaults[0];
    if (home) {
      selectedTier = home.tier;
      selectedLanguage = home.locale;
      render();
    } else {
      renderVoices();
    }
  }

  /** Scrolls a column to one of its entries unless it is in view already (scrollTopToReveal); a column not laid out measures 0 everywhere and stays. */
  function reveal(columnId: string, entry: any): void {
    const column = doc.getElementById(columnId);
    if (column && entry) column.scrollTop = scrollTopToReveal(column, entry);
  }

  /**
   * The selection in view (issue #33): the language column's selected
   * entry and the default voice's row, each scrolled to only when it is
   * outside its column. By render() — the first listing, a default that
   * moved elsewhere, a settings restore — never by the partial repaints:
   * a heart toggled or the favorites switch flipped must not scroll the
   * user away. A row clicked to become the default is in view, so its
   * list does not move under the pointer. The tier and language clicks
   * go through browse() and openVoices() instead: the language column
   * keeps its entry in view the same way, the voice column is a new list.
   */
  function revealSelection(): void {
    reveal(VOICE_BROWSER_IDS.locales, selectedLanguageEntry);
    reveal(VOICE_BROWSER_IDS.voices, defaultRow);
  }

  /**
   * The voice column as a new list — a tier or language just clicked: it
   * opens at its top, or centered on the default's row when the list holds
   * it (issue #33). The navigation clicks alone come here; the repaints in
   * place — a heart, the favorites switch, a row made the default — leave
   * the column where the user has it (renderVoices, revealSelection).
   */
  function openVoices(): void {
    renderVoices();
    const column = doc.getElementById(VOICE_BROWSER_IDS.voices);
    if (column) column.scrollTop = defaultRow ? scrollTopToReveal({ scrollTop: 0, clientHeight: column.clientHeight }, defaultRow) : 0;
  }

  /** A tier clicked: the tier column repainted, the language column keeping its selected entry in view, the voice column a new list. */
  function browse(): void {
    renderTiers();
    renderLanguages();
    reveal(VOICE_BROWSER_IDS.locales, selectedLanguageEntry);
    openVoices();
  }

  function render(): void {
    renderTiers();
    renderLanguages();
    renderVoices();
    revealSelection();
  }

  /**
   * After a settings restore: hearts from the pref, the speed and the
   * default voice from what is remembered now. The tier and language being
   * browsed stay — only the first listing opens on the default.
   */
  function refresh(): void {
    speed = startingSpeed(deps.prefs);
    choice = readDefaultVoice(deps.prefs);
    defaults = defaultVoiceRows(listed ?? [], choice);
    paintSpeed();
    paintStatus();
    render();
  }

  /**
   * Keep the selection where it was when the new listing still has it. The
   * first listing — and one that lost the entry being browsed, a provider
   * switched off — opens on the default voice's provider and language,
   * where its row is; without a listed default, on the first entry that
   * holds voices, else the first entry.
   */
  function reselect(): void {
    if (!selectedTier || !tiers.some((g) => g.tier === selectedTier && g.count)) {
      const home = defaults[0];
      selectedTier = home?.tier ?? tiers.find((g) => g.count)?.tier ?? tiers[0]?.tier ?? null;
      selectedLanguage = home ? home.locale : selectedLanguage;
    }
    const group = tierGroup();
    if (!group?.languages.some((l) => l.language === selectedLanguage)) selectedLanguage = group?.languages[0]?.language ?? null;
  }

  /** A listing asked for while one runs (a switch used twice in a row): run once more when it is done, so the last change is what the columns show. */
  let again = false;

  // The pref write precedes the sync report. Retire the old rows and
  // any result still on its way before the coalesced reload (#460).
  let revision = 0;
  function invalidate(cancelPreview?: (voice: BrowserVoice) => boolean): void {
    ++revision;
    retireObsoletePreview(cancelPreview);
    if (!listed) return;
    listed = null;
    tiers = [];
    defaults = [];
    render();
  }

  async function load(): Promise<void> {
    if (disposed) return;
    // A second Disable must withdraw preview demand before the next listing (#544).
    invalidate();
    if (loading) {
      again = true;
      return;
    }
    loading = true;
    const current = revision;
    status(t('ztts-listing-voices'));
    try {
      const listing = await listBrowserVoices(deps);
      if (again || disposed || current !== revision) return;
      listed = listing.voices;
      retireObsoletePreview();
      problems = listing.problems;
      tiers = groupVoicesByTier(listed, namesOf, listing.columns);
      defaults = defaultVoiceRows(listed, choice);
      reselect();
      render();
      paintStatus();
    } finally {
      loading = false;
      if (again) {
        again = false;
        await load();
      }
    }
  }

  doc.getElementById(VOICE_BROWSER_IDS.speed)?.addEventListener('input', onSpeedInput);
  doc.getElementById(VOICE_BROWSER_IDS.speed)?.addEventListener('change', onSpeedChange);
  paintSpeed();
  const unwatch = deps.watchMemory?.(onStoredSpeedChange, () => {
    followChoice();
    paintStatus();
  }) ?? null;
  const unwatchFavoritesOnly = deps.watchFavoritesOnly?.(onFavoritesOnlyChange) ?? null;
  const unwatchFavorites = deps.watchFavorites?.(onFavoritesOnlyChange) ?? null;
  // An "everywhere" switch flipped: the line names the voice, the speed, both or neither
  let global = deps.globalSpeed?.() ?? true;
  const unwatchSwitches = deps.watchSwitches?.(() => {
    const wasGlobal = global;
    global = deps.globalSpeed?.() ?? true;
    if (global && !wasGlobal) onStoredSpeedChange();
    else paintStatus();
  }) ?? null;

  /** The pane is closing: stop following the prefs, stop the sample, and let one still loading arrive to nobody. */
  function dispose(): void {
    disposed = true;
    listed = null;
    unwatch?.();
    unwatchFavoritesOnly?.();
    unwatchFavorites?.();
    unwatchSwitches?.();
    stopPlayback();
    cancelLoading();
    samples.clear();
  }

  /** The label a listed voice is shown under, by the id Read Aloud knows it by; null until listed, or for a voice not listed now. */
  const labelOf = (id: string): string | null => listed?.find((voice) => matchesListedId(id, voice.encoded))?.label ?? null;

  const isFavorite = (voice: VoiceChoice) => markedDefault(voice, defaultVoiceRows(listed ?? [], voice)[0] ?? null, readFavorites());
  return { load, invalidate, refresh, isFavorite, labelOf, dispose };
}

/**
 * The audio as a data: URL, so the pane's <audio> element never needs a
 * blob URL — URL.createObjectURL in the plugin sandbox is untested ground,
 * and a sample is small enough (a few seconds of speech) to inline.
 */
export async function blobToDataURL(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return `data:${blob.type || 'audio/mpeg'};base64,${btoa(binary)}`;
}

/** MediaError.code in plain words (1–4 are the four the spec defines). */
function mediaErrorWords(code: number): string {
  switch (code) {
    case 1:
      return t('ztts-media-aborted');
    case 2:
      return t('ztts-media-network');
    case 3:
      return t('ztts-media-decode');
    case 4:
      return t('ztts-media-format');
    default:
      return t('ztts-media-code', { code });
  }
}

/**
 * What an <audio> element's MediaError says, for the status line: the code
 * in plain words, the engine's own message kept in parentheses so a bug
 * report carries it — Gecko's `OnMediaSinkAudioError` (code 3) is an
 * output device it could not open, and looks like nothing else.
 */
export function describeMediaError(error: { code: number; message?: string } | null | undefined): string {
  if (!error) return t('ztts-media-unknown');
  const words = mediaErrorWords(error.code);
  // Read once: every read of MediaError.message puts a resistFingerprinting
  // warning on the error console, signed with the plugin's line
  const message = error.message;
  return message ? `${words} (${message})` : words;
}

class SampleMediaError extends Error {
  readonly unusableAudio: boolean;

  constructor(media: MediaError | null, startFailure?: string) {
    // Read the native message once, both for the status line and to recognize
    // Gecko's output-device failures, which also carry MEDIA_ERR_DECODE.
    const detail = media && { code: media.code, message: media.message };
    super(startFailure ?? describeMediaError(detail));
    this.unusableAudio = detail?.code === 4 || (detail?.code === 3 && !/MediaSink/i.test(detail.message));
  }
}

function isUnusableSampleError(error: unknown): boolean {
  if (error instanceof SampleMediaError) return error.unusableAudio;
  // play() may reject with a DOMException from the pane's realm.
  if (!error || typeof error !== 'object' || Object.prototype.toString.call(error) !== '[object DOMException]') return false;
  return 'name' in error && (error.name === 'EncodingError' || error.name === 'NotSupportedError');
}

/**
 * Plays one sample at a time through a fresh <audio> element of the pane's
 * own document. The speed is the element's playbackRate with preservesPitch
 * on — a time-stretch with the pitch kept, which is what Read Aloud does to
 * its own audio (the reader's stretchAudioBuffer; a plain rate change would
 * shift the pitch like a turntable, and that is not how reading sounds).
 * `volume` is the Read Aloud level in percent (issue #62), applied to each
 * element as a fraction of its full volume — an element cannot boost, so
 * anything above 100 plays at 100.
 */
export function createSamplePlayer(createAudio: () => HTMLAudioElement, volume?: () => number): SamplePlayer {
  let current: HTMLAudioElement | null = null;
  let done: ((error: Error | null) => void) | null = null;
  const finish = (error: Error | null) => {
    const cb = done;
    done = null;
    cb?.(error);
  };
  const stop = () => {
    const el = current;
    current = null;
    if (el) {
      try {
        el.pause();
        el.removeAttribute('src');
      } catch {
        // The pane may be tearing down; there is nothing to silence then
      }
    }
    finish(null);
  };
  /**
   * Both rates: setting `src` runs the element's load algorithm, whose step 7
   * puts playbackRate back to defaultPlaybackRate — a rate set before the
   * source is lost, and the sample plays at 1× (the first build did exactly
   * that). So the rate goes on after the source, and onto the default too,
   * which any later load would copy again.
   */
  const applyRate = (el: HTMLAudioElement, rate: number) => {
    el.defaultPlaybackRate = rate;
    el.playbackRate = rate;
  };
  const applyVolume = (el: HTMLAudioElement) => {
    if (!volume) return;
    const level = volume();
    if (!Number.isFinite(level)) return;
    el.volume = Math.min(1, Math.max(0, level / 100));
  };
  return {
    async play(audio, rate, onDone) {
      stop();
      const el = createAudio();
      applyVolume(el);
      current = el;
      done = onDone;
      let started = false;
      // A stopped element may still report; only the current one is heard
      el.addEventListener('ended', () => {
        if (el === current) finish(null);
      });
      // play() settles the moment playback starts, and a failure after
      // that rejects nothing: this event is its only word, and the element
      // keeps the reason in its MediaError (issue #48 was the event ending
      // the sample like a success). Before play() has settled, the failure
      // rejects play() itself, and the caller's catch has it.
      el.addEventListener('error', () => {
        if (el === current && started) finish(new SampleMediaError(el.error));
      });
      const url = await blobToDataURL(audio);
      // Stopped, or replaced, while the blob was read — a click on another
      // voice right after a cached start (issue #61): the caller's own
      // doing, and the abandoned element stays silent
      if (el !== current) return;
      el.src = url;
      el.preservesPitch = true;
      applyRate(el, rate);
      try {
        await el.play();
      } catch (e) {
        // Reported through the rejection; nothing is owed to the callback
        if (el !== current) return;
        done = null;
        throw el.error ? new SampleMediaError(el.error, describeError(e)) : e;
      }
      started = true;
    },
    setRate(rate) {
      if (current) applyRate(current, rate);
    },
    stop,
  };
}
