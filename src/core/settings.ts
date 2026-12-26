import { effectiveCompatibleModel } from './providers/model-list';
import { listedModelVoice } from './providers/model-voices';
import { normalizeBaseURL } from './providers/base-url';
import { DEFAULT_FISH_MODEL, PAID_FISH_MODEL } from './providers/fish';
import type { ProviderId } from './providers/types';
import type { ShortcutAction } from './shortcut-actions';
import { VOLUME_DEFAULT, VOLUME_MAX, VOLUME_MIN } from './read-aloud-volume';
import type { PrefetchSettings } from './engine/prefetch';

export const PROVIDER_IDS: readonly ProviderId[] = ['mimo', 'compatible', 'openrouter', 'azure', 'cloudflare', 'speechify', 'fish', 'fishspeech', 'local', 'system'];

/** Zotero's own two cloud tiers, as its voices response keys them. */
export type ZoteroTier = 'standard' | 'premium';

/**
 * Zotero's Standard and Premium, each behind a switch of its own (issue
 * #111): a section with one `enabled` field, so the pane's switch rows, the
 * restore check and the settings sync treat it as they treat a provider's.
 * Off, the tier is hidden from the player, the voice browser and the
 * language dropdown; Zotero's own memory of it is left alone.
 */
export const ZOTERO_SWITCH_IDS = ['zotero-standard', 'zotero-premium'] as const;
export type ZoteroSwitchId = (typeof ZOTERO_SWITCH_IDS)[number];
/** Every section with an `enabled` switch: the providers and Zotero's two tiers. */
export type SwitchId = ProviderId | ZoteroSwitchId;
export const SWITCH_IDS: readonly SwitchId[] = [...PROVIDER_IDS, ...ZOTERO_SWITCH_IDS];
export const isZoteroSwitch = (id: string): id is ZoteroSwitchId => (ZOTERO_SWITCH_IDS as readonly string[]).includes(id);
/** The tier a Zotero switch stands for. */
export const zoteroSwitchTier = (id: ZoteroSwitchId): ZoteroTier => (id === 'zotero-standard' ? 'standard' : 'premium');

/** The auto-scroll style: at every line of text (#157, the default), at every sentence, or only when outside the view. */
export type AutoScrollMode = 'line' | 'sentence' | 'outside';
export const autoScrollMode = (value: unknown): AutoScrollMode => value === 'outside' || value === 'sentence' ? value : 'line';
/**
 * The reading line (#155): a whole percentage from 0 to 100; anything but a
 * number reads as `fallback` — 50, the center, for the geometry left without
 * a line; the setting passes its own default, 30.
 */
export const readingLine = (value: unknown, fallback = 50): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : fallback;

export interface Settings {
  /** Xiaomi MiMo (core/providers/mimo.ts, issues #50, #113): its address is fixed too; `voices` empty offers MiMo's documented voices. */
  mimo: { enabled: boolean; apiKey: string; model: string; voices: string };
  /**
   * Any server that speaks OpenAI's API (core/providers/compatible.ts,
   * issue #113): Chatterbox-TTS-Server, a hosted service, a proxy of
   * OpenAI. The key may stay empty; `headers` are extra request headers,
   * `Name: value` pairs separated by `;` or newlines (core/headers.ts).
   */
  compatible: { enabled: boolean; officialKey: boolean; baseURL: string; apiKey: string; model: string; voices: string; headers: string };
  azure: { enabled: boolean; apiKey: string; region: string; voice: string };
  /**
   * Cloudflare Workers AI (core/providers/cloudflare.ts, issue #72): the
   * account id is part of every request's URL, the token its
   * Authorization header. No address and no model: every text-to-speech
   * model the account lists contributes its voices.
   */
  cloudflare: { enabled: boolean; accountId: string; apiToken: string };
  /**
   * Speechify (core/providers/speechify.ts, issue #79): one key, no
   * address and no model — the voice's language picks the model, and
   * every voice the key lists is offered.
   */
  speechify: { enabled: boolean; apiKey: string };
  openrouter: { enabled: boolean; apiKey: string; model: string; voices: string; includeOfficial: boolean; includeOwn: boolean; includeManual: boolean };
  /**
   * Fish Audio's cloud API (core/providers/fish.ts, issue #89): one key;
   * `model` is the model every request names (issue #182, which replaced
   * the `freeOnly` switch: migrateFishFreeOnly);
   * Each voice source is independent; disabling manual voices retains
   * the pasted ids and links in `voices`.
   */
  fish: { enabled: boolean; apiKey: string; model: string; voices: string; includeOfficial: boolean; includeOwn: boolean; includeManual: boolean };
  /** A Fish Speech server of the user's own (core/providers/fishspeech.ts, issue #89); `headers` as compatible.headers. */
  fishspeech: { enabled: boolean; baseURL: string; headers: string };
  /** `headers`: extra request headers for a gateway in front of the server, same format as compatible.headers. */
  local: { enabled: boolean; engine: string; baseURL: string; voice: string; headers: string };
  /**
   * The operating system's own voices, synthesized by the plugin through a
   * helper process (core/providers/system) so they are ordinary plugin
   * voices — browsable, sampleable, favoritable, cached, word-highlighted.
   * Nothing to configure: there is no key and no address, only the switch.
   * Windows only for now; elsewhere enabling it fails with a message.
   */
  system: { enabled: boolean };
  /** Zotero's own Standard and Premium voices (issue #111), each behind its own switch; see ZOTERO_SWITCH_IDS. */
  'zotero-standard': { enabled: boolean };
  'zotero-premium': { enabled: boolean };
  /**
   * The WebDAV folder the plugin syncs through (core/webdav.ts,
   * ui/webdav-rows.ts); the password is a plain pref like the API keys.
   * `syncPositions` carries the reading positions through the folder
   * (read-aloud/position-transport.ts, #40); `autoUploadSettings` keeps
   * this machine's settings file there fresh (core/settings-autoupload.ts,
   * #41). Both are switches, so they live here in DEFAULTS and ride
   * settings backup; the position data and the machine id never do.
   * `enabled` is the folder's own switch (issue #172, ADR 0015), run like
   * a provider's: the sync and the server backup use the folder only while
   * it is on — read them through webdavSwitchOn.
   */
  webdav: { enabled: boolean; url: string; username: string; password: string; syncPositions: boolean; autoUploadSettings: boolean; syncSettings: boolean };
  /** Keep synthesized audio in the in-memory LRU (core/memory-cache.ts), for hearing it again and reopening a document. */
  cacheAudio: boolean;
  /**
   * Keyboard shortcuts that drive Zotero's own Read Aloud — the playback
   * speed and volume, skipping by sentence or paragraph, the highlight level
   * (core/shortcut-actions.ts) — as text understood by core/shortcuts.ts
   * ("Shift+Z"). Empty disables one.
   */
  shortcuts: Record<ShortcutAction, string>;
  readAloud: {
    playerLayout: 'A' | 'B' | 'top';
    /** Place each new line of text, or each new sentence, at the reading line, or follow only clipped content. */
    autoScrollMode: AutoScrollMode;
    /** How far down the view, in percent, automatic following places a sentence: the share of the free space above it. */
    readingLine: number;
    /** Initial choice for new reader tabs; never overrides existing tab intent. */
    defaultAutoScroll: boolean;
    /** Expand each newly shown player once, leaving manual folding alone. */
    openExpanded: boolean;
    remainingTime: boolean;
    skipEpubFootnoteMarkers: boolean;
    skipEpubFootnotes: boolean;
    skipEpubTables: boolean;
    skipEpubFigures: boolean;
    skipPdfFootnoteMarkers: boolean;
    skipPdfFootnotes: boolean;
    skipPdfTables: boolean;
    skipPdfFigures: boolean;
    /** Remove configured enclosing brackets from speech text at the next reading session. */
    stripAngleBrackets: boolean;
    bracketPairs: string;
    globalReplacementsEnabled: boolean;
    documentReplacementsEnabled: boolean;
    /** The global replacements (issue #237), a JSON list read through core/replacements.ts; travels whole. */
    replacements: string;
    /** JSON voice choice copied once to newly opened documents. */
    defaultVoice: string;
    /** Retained for old backups; document voices replace this switch. */
    sameForAllDocuments: boolean;
    /** One speed for every document and every open tab (read-aloud/default-speed.ts); off, Zotero keeps a speed per document language. */
    globalSpeed: boolean;
    /**
     * The global speed, in hundredths (150 is 1.5×), 50–300: an int pref,
     * since Zotero.Prefs.set cannot put a fraction into one. A setting so
     * that the backup and the sync carry it (issue #82, ADR 0012); read and
     * written as a speed by read-aloud/read-aloud-memory.ts.
     */
    speedPercent: number;
    /**
     * Voices marked with the heart in the settings' voice browser: a JSON
     * array of encoded voice ids (read-aloud/favorites.ts). A string
     * because voice ids may contain any character, commas included.
     */
    favoriteVoices: string;
    /** Publish only the favorites; with none marked (or none listed), everything is offered. */
    favoritesOnly: boolean;
    /**
     * The pause before the next sentence, for every voice in the player
     * whatever its tier (read-aloud/pauses.ts, issue #44): `sentenceDelayMs`
     * is the pause at 1× speed and shrinks with the speed. Off, each voice
     * pauses as Zotero's catalog says — 300 ms on a few Premium voices,
     * none elsewhere — and that value does not follow the speed.
     */
    sentenceDelayEnabled: boolean;
    sentenceDelayMs: number;
    /** Added on top where the next sentence begins a paragraph; off, Zotero's own 200 ms, for every voice alike. */
    paragraphDelayEnabled: boolean;
    paragraphDelayMs: number;
    /**
     * How loud Read Aloud plays, in percent of Zotero's own output, for
     * every voice in the player and the samples (read-aloud/volume.ts,
     * issue #62): 100 leaves the audio as Zotero plays it. The volume keys
     * and the pane's field both write this one number.
     */
    volume: number;
    /**
     * Put back a page's first line that Zotero's document analysis threw
     * out of the reading order when a sentence runs onto it
     * (read-aloud/skipped-lines.ts, issue #87). Read when a document's
     * structure loads, so a change applies to documents opened after it.
     */
    restoreSkippedLines: boolean;
    /**
     * Join a paragraph Zotero's document analysis cut in the middle of a
     * sentence, so the sentence is read and highlighted as one
     * (read-aloud/paragraph-parts.ts, issue #104). Read when a document's
     * structure loads, like restoreSkippedLines.
     */
    joinSplitSentences: boolean;
    /**
     * Prefetch (issue #166, ADR 0013), for every voice: on, the two numbers
     * below; off, the defaults (`prefetchOf`). New names, so the old
     * `prefetch` / `prefetchEnabled`, which counted on top of Read Aloud's
     * three, are never read again and nothing resets these at an update.
     */
    prefetchCustom: boolean;
    /** Sentences after the one being read whose audio is fetched ahead, 3–20. */
    prefetchSentences: number;
    /** Prefetch requests open at once, 1–5. */
    prefetchRequests: number;
  };
  /** The colors of Zotero's Read Aloud highlights (read-aloud/highlight-style.ts); opacities in percent. */
  highlight: {
    wordColor: string;
    wordAlpha: number;
    sentenceColor: string;
    sentenceAlpha: number;
    /**
     * The two levels as switches, both on by default and never both off
     * (core/highlight-level.ts, issue #114): the sentence being spoken, and
     * the word inside it. Zotero's own level follows the Word switch
     * (core/highlight-pin.ts); the sentence under the word is the plugin's
     * own drawing.
     */
    sentence: boolean;
    word: boolean;
  };
}

export interface PrefsBackend {
  /** Full preference names below a branch; document voices are one small record per attachment. */
  keys?(prefix: string): string[];
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  /** Update a string default without replacing an explicit user value. */
  setDefault?(key: string, value: string): void;
  /** Remove a user value so the default applies again; optional because tests' fakes may omit it. */
  clear?(key: string): void;
  /**
   * Whether the pref holds a user value, as opposed to a default only.
   * Gecko keeps a default registered for the rest of the process even
   * after the prefs.js that declared it is gone (issue #113: the old
   * OpenAI section's defaults outlived an in-place upgrade), so a read
   * alone cannot tell "set by the user" from "left over"; optional because
   * tests' fakes may omit it.
   */
  has?(key: string): boolean;
}

export const PREF_PREFIX = 'extensions.zotero.zotero-tts.';
export const COMPATIBLE_MIGRATION = PREF_PREFIX + 'compatibleMigration';

/** The longest pause the pane accepts, in milliseconds; both pause settings are clamped to 0..this. */
export const MAX_PAUSE_MS = 5000;

/**
 * The prefetch's ranges (issue #166). 20 keeps the sentences fetched ahead
 * inside the 32 clips a reading keeps (core/engine/clips.ts), beside the one
 * playing and those just behind it: a clip dropped before it plays would be
 * fetched, and on a metered voice billed, again (ADR 0013).
 */
export const PREFETCH_SENTENCES_MIN = 3;
export const PREFETCH_SENTENCES_MAX = 20;
export const PREFETCH_REQUESTS_MIN = 1;
export const PREFETCH_REQUESTS_MAX = 5;

export const DEFAULTS: Settings = {
  mimo: { enabled: false, apiKey: '', model: 'mimo-v2.5-tts', voices: '' },
  compatible: { enabled: false, officialKey: false, baseURL: '', apiKey: '', model: '', voices: '', headers: '' },
  azure: { enabled: false, apiKey: '', region: 'eastasia', voice: 'zh-CN-XiaoxiaoNeural' },
  cloudflare: { enabled: false, accountId: '', apiToken: '' },
  openrouter: { enabled: false, apiKey: '', model: '', voices: '', includeOfficial: true, includeOwn: false, includeManual: false },
  speechify: { enabled: false, apiKey: '' },
  fish: { enabled: false, apiKey: '', model: DEFAULT_FISH_MODEL, voices: '', includeOfficial: true, includeOwn: false, includeManual: false },
  fishspeech: { enabled: false, baseURL: 'http://localhost:8080', headers: '' },
  local: { enabled: false, engine: 'kokoro', baseURL: 'http://localhost:8880', voice: 'af_bella', headers: '' },
  system: { enabled: false },
  'zotero-standard': { enabled: true },
  'zotero-premium': { enabled: true },
  webdav: { enabled: false, url: '', username: '', password: '', syncPositions: true, autoUploadSettings: false, syncSettings: false },
  cacheAudio: true,
  shortcuts: {
    speedReset: 'Shift+Z',
    speedDown: 'Shift+X',
    speedUp: 'Shift+C',
    // Taken only while a Read Aloud session is open: the reader uses these to
    // grow a text selection by a line and to resize a selected annotation
    volumeDown: 'Shift+ArrowDown',
    volumeUp: 'Shift+ArrowUp',
    // Bare arrows: taken only while a Read Aloud session is open, the reader pages with them otherwise
    previousSentence: 'ArrowLeft',
    nextSentence: 'ArrowRight',
    previousParagraph: 'Shift+ArrowLeft',
    nextParagraph: 'Shift+ArrowRight',
    // The one smart key (notes/shift_space_logic.md), consumed whenever Read
    // Aloud exists: session open, play/pause; idle, start from the selection,
    // else the stored position, else Zotero's default start
    startFromSelection: 'Shift+Space',
    // Taken only while a Read Aloud session is open
    returnToSpoken: 'Shift+Enter',
    goToReadingPosition: 'Shift+R',
    toggleFollowing: 'Shift+M',
    // The player's Options panel; taken only while the player is on screen
    toggleOptions: 'Shift+O',
    cyclePlayerLayout: 'Shift+P',
    // Every player in every window; taken only while one is open somewhere (issue #71)
    stopReading: 'Shift+S',
    // Zotero's own highlight level, word on / off (issue #67); taken on any
    // reader, idle included — the level is a setting, set before play too
    toggleWordHighlight: 'Shift+W',
    toggleAutoScroll: 'Shift+A',
    previousVoice: 'Shift+,',
    nextVoice: 'Shift+.',
    highlightSentence: 'Shift+H',
    underlineSentence: 'Shift+U',
  },
  readAloud: {
    playerLayout: 'top',
    autoScrollMode: 'line',
    readingLine: 30,
    defaultAutoScroll: true,
    defaultVoice: '',
    sameForAllDocuments: true,
    globalSpeed: true,
    speedPercent: 100,
    favoriteVoices: '',
    favoritesOnly: false,
    // On at 200 ms by the owner's decision (issue #44 set 0, changed
    // 2026-09-29): every voice pauses alike, the Premium voices' 300 ms
    // included. The paragraph default equals Zotero's own 200 ms at 1× and,
    // unlike Zotero's, shrinks with the speed.
    sentenceDelayEnabled: true,
    sentenceDelayMs: 200,
    paragraphDelayEnabled: true,
    paragraphDelayMs: 200,
    volume: VOLUME_DEFAULT,
    // On by the owner's decision (issue #87): a line put back is part of a
    // sentence, and the off state is for a page header read aloud
    restoreSkippedLines: true,
    // On by the owner's decision (issue #104): the off state is for a join
    // that swallowed a real paragraph break
    joinSplitSentences: true,
    openExpanded: true,
    remainingTime: true,
    skipEpubFootnoteMarkers: false,
    skipEpubFootnotes: false,
    skipEpubTables: false,
    skipEpubFigures: false,
    skipPdfFootnoteMarkers: false,
    skipPdfFootnotes: false,
    skipPdfTables: false,
    skipPdfFigures: false,
    stripAngleBrackets: true,
    bracketPairs: '<> []',
    globalReplacementsEnabled: true,
    documentReplacementsEnabled: true,
    replacements: '[]',
    prefetchCustom: true,
    prefetchSentences: 10,
    prefetchRequests: 3,
  },
  // A blue word (near Zotero's own #4072e5) on a yellow sentence, both at 70%, both levels
  // on; the reader still draws them at its own 0.4 (light) / 0.3 (dark).
  // Zotero's own is #4072e5 at 45% and 30%. Green at 100% until 1.8.1.
  highlight: { wordColor: '#3478f6', wordAlpha: 70, sentenceColor: '#ffff00', sentenceAlpha: 70, sentence: true, word: true },
};

function str(prefs: PrefsBackend, key: string, fallback: string): string {
  const v = prefs.get(PREF_PREFIX + key);
  return typeof v === 'string' ? v : fallback;
}

function num(prefs: PrefsBackend, key: string, fallback: number, min: number, max: number): number {
  const v = prefs.get(PREF_PREFIX + key);
  if (typeof v !== 'number' || Number.isNaN(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function bool(prefs: PrefsBackend, key: string, fallback: boolean): boolean {
  const v = prefs.get(PREF_PREFIX + key);
  return typeof v === 'boolean' ? v : fallback;
}

/** Read just these two preferences when preparing each Segment. */
export function replacementSwitches(prefs: PrefsBackend) {
  return {
    global: bool(prefs, 'readAloud.globalReplacementsEnabled', DEFAULTS.readAloud.globalReplacementsEnabled),
    document: bool(prefs, 'readAloud.documentReplacementsEnabled', DEFAULTS.readAloud.documentReplacementsEnabled),
  };
}

export function loadSettings(prefs: PrefsBackend): Settings {
  const migration = prefs.get(COMPATIBLE_MIGRATION);
  const replacements = replacementSwitches(prefs);
  return {
    mimo: {
      enabled: bool(prefs, 'mimo.enabled', DEFAULTS.mimo.enabled),
      apiKey: str(prefs, 'mimo.apiKey', DEFAULTS.mimo.apiKey),
      model: str(prefs, 'mimo.model', DEFAULTS.mimo.model),
      voices: str(prefs, 'mimo.voices', DEFAULTS.mimo.voices),
    },
    compatible: migration && migration !== 'done' ? { ...DEFAULTS.compatible } : {
      officialKey: bool(prefs, 'compatible.officialKey', false),
      enabled: bool(prefs, 'compatible.enabled', DEFAULTS.compatible.enabled),
      baseURL: str(prefs, 'compatible.baseURL', DEFAULTS.compatible.baseURL),
      apiKey: str(prefs, 'compatible.apiKey', DEFAULTS.compatible.apiKey),
      model: str(prefs, 'compatible.model', DEFAULTS.compatible.model),
      voices: str(prefs, 'compatible.voices', DEFAULTS.compatible.voices),
      headers: str(prefs, 'compatible.headers', DEFAULTS.compatible.headers),
    },
    azure: {
      enabled: bool(prefs, 'azure.enabled', DEFAULTS.azure.enabled),
      apiKey: str(prefs, 'azure.apiKey', DEFAULTS.azure.apiKey),
      region: str(prefs, 'azure.region', DEFAULTS.azure.region),
      voice: str(prefs, 'azure.voice', DEFAULTS.azure.voice),
    },
    cloudflare: {
      enabled: bool(prefs, 'cloudflare.enabled', DEFAULTS.cloudflare.enabled),
      accountId: str(prefs, 'cloudflare.accountId', DEFAULTS.cloudflare.accountId),
      apiToken: str(prefs, 'cloudflare.apiToken', DEFAULTS.cloudflare.apiToken),
    },
    openrouter: {
      enabled: bool(prefs, 'openrouter.enabled', DEFAULTS.openrouter.enabled),
      apiKey: str(prefs, 'openrouter.apiKey', DEFAULTS.openrouter.apiKey),
      model: str(prefs, 'openrouter.model', DEFAULTS.openrouter.model),
      voices: str(prefs, 'openrouter.voices', DEFAULTS.openrouter.voices),
      includeOfficial: bool(prefs, 'openrouter.includeOfficial', DEFAULTS.openrouter.includeOfficial),
      includeOwn: bool(prefs, 'openrouter.includeOwn', DEFAULTS.openrouter.includeOwn),
      includeManual: bool(prefs, 'openrouter.includeManual', DEFAULTS.openrouter.includeManual),
    },
    speechify: {
      enabled: bool(prefs, 'speechify.enabled', DEFAULTS.speechify.enabled),
      apiKey: str(prefs, 'speechify.apiKey', DEFAULTS.speechify.apiKey),
    },
    fish: {
      enabled: bool(prefs, 'fish.enabled', DEFAULTS.fish.enabled),
      apiKey: str(prefs, 'fish.apiKey', DEFAULTS.fish.apiKey),
      model: str(prefs, 'fish.model', DEFAULTS.fish.model),
      voices: str(prefs, 'fish.voices', DEFAULTS.fish.voices),
      includeOfficial: bool(prefs, 'fish.includeOfficial', DEFAULTS.fish.includeOfficial),
      includeOwn: bool(prefs, 'fish.includeOwn', DEFAULTS.fish.includeOwn),
      includeManual: bool(prefs, 'fish.includeManual', DEFAULTS.fish.includeManual),
    },
    fishspeech: {
      enabled: bool(prefs, 'fishspeech.enabled', DEFAULTS.fishspeech.enabled),
      baseURL: str(prefs, 'fishspeech.baseURL', DEFAULTS.fishspeech.baseURL),
      headers: str(prefs, 'fishspeech.headers', DEFAULTS.fishspeech.headers),
    },
    local: {
      enabled: bool(prefs, 'local.enabled', DEFAULTS.local.enabled),
      engine: str(prefs, 'local.engine', DEFAULTS.local.engine),
      baseURL: str(prefs, 'local.baseURL', DEFAULTS.local.baseURL),
      voice: str(prefs, 'local.voice', DEFAULTS.local.voice),
      headers: str(prefs, 'local.headers', DEFAULTS.local.headers),
    },
    system: {
      enabled: bool(prefs, 'system.enabled', DEFAULTS.system.enabled),
    },
    'zotero-standard': { enabled: bool(prefs, 'zotero-standard.enabled', DEFAULTS['zotero-standard'].enabled) },
    'zotero-premium': { enabled: bool(prefs, 'zotero-premium.enabled', DEFAULTS['zotero-premium'].enabled) },
    webdav: {
      enabled: bool(prefs, 'webdav.enabled', DEFAULTS.webdav.enabled),
      url: str(prefs, 'webdav.url', DEFAULTS.webdav.url),
      username: str(prefs, 'webdav.username', DEFAULTS.webdav.username),
      password: str(prefs, 'webdav.password', DEFAULTS.webdav.password),
      syncPositions: bool(prefs, 'webdav.syncPositions', DEFAULTS.webdav.syncPositions),
      autoUploadSettings: bool(prefs, 'webdav.autoUploadSettings', DEFAULTS.webdav.autoUploadSettings),
      syncSettings: bool(prefs, 'webdav.syncSettings', DEFAULTS.webdav.syncSettings),
    },
    cacheAudio: bool(prefs, 'cacheAudio', DEFAULTS.cacheAudio),
    shortcuts: {
      speedReset: str(prefs, 'shortcuts.speedReset', DEFAULTS.shortcuts.speedReset),
      speedDown: str(prefs, 'shortcuts.speedDown', DEFAULTS.shortcuts.speedDown),
      speedUp: str(prefs, 'shortcuts.speedUp', DEFAULTS.shortcuts.speedUp),
      volumeDown: str(prefs, 'shortcuts.volumeDown', DEFAULTS.shortcuts.volumeDown),
      volumeUp: str(prefs, 'shortcuts.volumeUp', DEFAULTS.shortcuts.volumeUp),
      previousSentence: str(prefs, 'shortcuts.previousSentence', DEFAULTS.shortcuts.previousSentence),
      nextSentence: str(prefs, 'shortcuts.nextSentence', DEFAULTS.shortcuts.nextSentence),
      previousParagraph: str(prefs, 'shortcuts.previousParagraph', DEFAULTS.shortcuts.previousParagraph),
      nextParagraph: str(prefs, 'shortcuts.nextParagraph', DEFAULTS.shortcuts.nextParagraph),
      startFromSelection: str(prefs, 'shortcuts.startFromSelection', DEFAULTS.shortcuts.startFromSelection),
      returnToSpoken: str(prefs, 'shortcuts.returnToSpoken', DEFAULTS.shortcuts.returnToSpoken),
      goToReadingPosition: str(prefs, 'shortcuts.goToReadingPosition', DEFAULTS.shortcuts.goToReadingPosition),
      toggleFollowing: str(prefs, 'shortcuts.toggleFollowing', DEFAULTS.shortcuts.toggleFollowing),
      toggleOptions: str(prefs, 'shortcuts.toggleOptions', DEFAULTS.shortcuts.toggleOptions),
      cyclePlayerLayout: str(prefs, 'shortcuts.cyclePlayerLayout', DEFAULTS.shortcuts.cyclePlayerLayout),
      stopReading: str(prefs, 'shortcuts.stopReading', DEFAULTS.shortcuts.stopReading),
      toggleWordHighlight: str(prefs, 'shortcuts.toggleWordHighlight', DEFAULTS.shortcuts.toggleWordHighlight),
      toggleAutoScroll: str(prefs, 'shortcuts.toggleAutoScroll', DEFAULTS.shortcuts.toggleAutoScroll),
      previousVoice: str(prefs, 'shortcuts.previousVoice', DEFAULTS.shortcuts.previousVoice),
      nextVoice: str(prefs, 'shortcuts.nextVoice', DEFAULTS.shortcuts.nextVoice),
      highlightSentence: str(prefs, 'shortcuts.highlightSentence', DEFAULTS.shortcuts.highlightSentence),
      underlineSentence: str(prefs, 'shortcuts.underlineSentence', DEFAULTS.shortcuts.underlineSentence),
    },
    readAloud: {
      playerLayout: playerLayout(prefs),
      autoScrollMode: autoScrollMode(prefs.get(PREF_PREFIX + 'readAloud.autoScrollMode')),
      readingLine: readingLine(prefs.get(PREF_PREFIX + 'readAloud.readingLine'), DEFAULTS.readAloud.readingLine),
      defaultAutoScroll: prefs.get(PREF_PREFIX + 'readAloud.defaultAutoScroll') !== false,
      defaultVoice: str(prefs, 'readAloud.defaultVoice', DEFAULTS.readAloud.defaultVoice),
      sameForAllDocuments: bool(prefs, 'readAloud.sameForAllDocuments', DEFAULTS.readAloud.sameForAllDocuments),
      globalSpeed: bool(prefs, 'readAloud.globalSpeed', DEFAULTS.readAloud.globalSpeed),
      speedPercent: num(prefs, 'readAloud.speedPercent', DEFAULTS.readAloud.speedPercent, 50, 300),
      favoriteVoices: str(prefs, 'readAloud.favoriteVoices', DEFAULTS.readAloud.favoriteVoices),
      favoritesOnly: bool(prefs, 'readAloud.favoritesOnly', DEFAULTS.readAloud.favoritesOnly),
      sentenceDelayEnabled: bool(prefs, 'readAloud.sentenceDelayEnabled', DEFAULTS.readAloud.sentenceDelayEnabled),
      sentenceDelayMs: num(prefs, 'readAloud.sentenceDelayMs', DEFAULTS.readAloud.sentenceDelayMs, 0, MAX_PAUSE_MS),
      paragraphDelayEnabled: bool(prefs, 'readAloud.paragraphDelayEnabled', DEFAULTS.readAloud.paragraphDelayEnabled),
      paragraphDelayMs: num(prefs, 'readAloud.paragraphDelayMs', DEFAULTS.readAloud.paragraphDelayMs, 0, MAX_PAUSE_MS),
      volume: num(prefs, 'readAloud.volume', DEFAULTS.readAloud.volume, VOLUME_MIN, VOLUME_MAX),
      restoreSkippedLines: bool(prefs, 'readAloud.restoreSkippedLines', DEFAULTS.readAloud.restoreSkippedLines),
      joinSplitSentences: bool(prefs, 'readAloud.joinSplitSentences', DEFAULTS.readAloud.joinSplitSentences),
      openExpanded: bool(prefs, 'readAloud.openExpanded', DEFAULTS.readAloud.openExpanded),
      skipEpubFootnoteMarkers: bool(prefs, 'readAloud.skipEpubFootnoteMarkers', DEFAULTS.readAloud.skipEpubFootnoteMarkers),
      skipEpubFootnotes: bool(prefs, 'readAloud.skipEpubFootnotes', DEFAULTS.readAloud.skipEpubFootnotes),
      skipEpubTables: bool(prefs, 'readAloud.skipEpubTables', DEFAULTS.readAloud.skipEpubTables),
      skipEpubFigures: bool(prefs, 'readAloud.skipEpubFigures', DEFAULTS.readAloud.skipEpubFigures),
      skipPdfFootnoteMarkers: bool(prefs, 'readAloud.skipPdfFootnoteMarkers', DEFAULTS.readAloud.skipPdfFootnoteMarkers),
      skipPdfFootnotes: bool(prefs, 'readAloud.skipPdfFootnotes', DEFAULTS.readAloud.skipPdfFootnotes),
      skipPdfTables: bool(prefs, 'readAloud.skipPdfTables', DEFAULTS.readAloud.skipPdfTables),
      skipPdfFigures: bool(prefs, 'readAloud.skipPdfFigures', DEFAULTS.readAloud.skipPdfFigures),
      remainingTime: bool(prefs, 'readAloud.remainingTime', DEFAULTS.readAloud.remainingTime),
      stripAngleBrackets: bool(prefs, 'readAloud.stripAngleBrackets', DEFAULTS.readAloud.stripAngleBrackets),
      bracketPairs: str(prefs, 'readAloud.bracketPairs', DEFAULTS.readAloud.bracketPairs),
      globalReplacementsEnabled: replacements.global,
      documentReplacementsEnabled: replacements.document,
      replacements: str(prefs, 'readAloud.replacements', DEFAULTS.readAloud.replacements),
      prefetchCustom: bool(prefs, 'readAloud.prefetchCustom', DEFAULTS.readAloud.prefetchCustom),
      prefetchSentences: num(prefs, 'readAloud.prefetchSentences', DEFAULTS.readAloud.prefetchSentences, PREFETCH_SENTENCES_MIN, PREFETCH_SENTENCES_MAX),
      prefetchRequests: num(prefs, 'readAloud.prefetchRequests', DEFAULTS.readAloud.prefetchRequests, PREFETCH_REQUESTS_MIN, PREFETCH_REQUESTS_MAX),
    },
    highlight: {
      wordColor: str(prefs, 'highlight.wordColor', DEFAULTS.highlight.wordColor),
      wordAlpha: num(prefs, 'highlight.wordAlpha', DEFAULTS.highlight.wordAlpha, 0, 100),
      sentenceColor: str(prefs, 'highlight.sentenceColor', DEFAULTS.highlight.sentenceColor),
      sentenceAlpha: num(prefs, 'highlight.sentenceAlpha', DEFAULTS.highlight.sentenceAlpha, 0, 100),
      sentence: bool(prefs, 'highlight.sentence', DEFAULTS.highlight.sentence),
      word: bool(prefs, 'highlight.word', DEFAULTS.highlight.word),
    },
  };
}

/**
 * The prefetch numbers in effect (issue #166): the user's while Custom
 * prefetch is on, the defaults otherwise. The Engine reads them at every
 * start, for every voice.
 */
export function prefetchOf(readAloud: Settings['readAloud']): PrefetchSettings {
  return readAloud.prefetchCustom
    ? { sentences: readAloud.prefetchSentences, requests: readAloud.prefetchRequests }
    : { sentences: DEFAULTS.readAloud.prefetchSentences, requests: DEFAULTS.readAloud.prefetchRequests };
}

/**
 * The settings that change what a voice sounds like: a Model, a server's
 * address, Azure's region, the local engine. Two pieces of audio made under
 * different setups are different audio, so both the reading cache
 * (`cacheVersion` in src/index.ts, behind the plugin version) and the voice
 * browser's samples (issue #190) are keyed with it; a field added here
 * reaches both.
 */
export function audioSetup(s: Settings, provider: ProviderId, model?: string): string {
  switch (provider) {
    case 'mimo':
    case 'fish':
      return model ?? s[provider].model;
    case 'compatible':
      return JSON.stringify([normalizeBaseURL(s.compatible.baseURL), model ?? effectiveCompatibleModel(s.compatible.model)]);
    case 'azure':
      return s.azure.region;
    case 'fishspeech':
      return normalizeBaseURL(s.fishspeech.baseURL);
    case 'local':
      return JSON.stringify([s.local.engine, normalizeBaseURL(s.local.baseURL)]);
    case 'system':
    case 'openrouter':
    case 'speechify':
    case 'cloudflare':
      return '';
  }
}

/** Reading and previews share an identity for the same speech parameters.
 * The catalog ID used for selection and synthesis stays untouched. */
export function audioIdentity(s: Settings, provider: ProviderId, voice: string, fetch: typeof globalThis.fetch): string {
  if (provider === 'compatible' || provider === 'mimo' || provider === 'fish') {
    const config = provider === 'compatible'
      ? { ...s.compatible, model: effectiveCompatibleModel(s.compatible.model) } : s[provider];
    const target = listedModelVoice(fetch, provider, config, voice);
    // A cold reader can reach synthesis before discovery (#302). Preserve
    // sharing between cold readers without admitting a cross-mode cache hit.
    if (!target) return JSON.stringify([provider, audioSetup(s, provider), voice, 'unlisted']);
    return JSON.stringify([provider, audioSetup(s, provider, target.model), target.voice]);
  }
  return JSON.stringify([provider, audioSetup(s, provider), voice]);
}

/** The providers whose voices are published, in catalog order. */
export function enabledProviders(s: Settings): ProviderId[] {
  return PROVIDER_IDS.filter((id) => s[id].enabled);
}

/** Zotero's own tiers whose switch is off (issue #111): hidden wherever the voices are listed. */
export function hiddenZoteroTiers(s: Settings): ZoteroTier[] {
  return ZOTERO_SWITCH_IDS.filter((id) => !s[id].enabled).map(zoteroSwitchTier);
}

export function saveSettings(prefs: PrefsBackend, s: Settings): void {
  for (const [k, v] of Object.entries(s.mimo)) prefs.set(PREF_PREFIX + 'mimo.' + k, v);
  for (const [k, v] of Object.entries(s.compatible)) prefs.set(PREF_PREFIX + 'compatible.' + k, v);
  for (const [k, v] of Object.entries(s.azure)) prefs.set(PREF_PREFIX + 'azure.' + k, v);
  for (const [k, v] of Object.entries(s.cloudflare)) prefs.set(PREF_PREFIX + 'cloudflare.' + k, v);
  for (const [k, v] of Object.entries(s.openrouter)) prefs.set(PREF_PREFIX + 'openrouter.' + k, v);
  for (const [k, v] of Object.entries(s.speechify)) prefs.set(PREF_PREFIX + 'speechify.' + k, v);
  for (const [k, v] of Object.entries(s.fish)) prefs.set(PREF_PREFIX + 'fish.' + k, v);
  for (const [k, v] of Object.entries(s.fishspeech)) prefs.set(PREF_PREFIX + 'fishspeech.' + k, v);
  for (const [k, v] of Object.entries(s.local)) prefs.set(PREF_PREFIX + 'local.' + k, v);
  for (const [k, v] of Object.entries(s.system)) prefs.set(PREF_PREFIX + 'system.' + k, v);
  for (const id of ZOTERO_SWITCH_IDS) prefs.set(PREF_PREFIX + id + '.enabled', s[id].enabled);
  for (const [k, v] of Object.entries(s.webdav)) prefs.set(PREF_PREFIX + 'webdav.' + k, v);
  prefs.set(PREF_PREFIX + 'cacheAudio', s.cacheAudio);
  for (const [k, v] of Object.entries(s.shortcuts)) prefs.set(PREF_PREFIX + 'shortcuts.' + k, v);
  for (const [k, v] of Object.entries(s.readAloud)) prefs.set(PREF_PREFIX + 'readAloud.' + k, v);
  for (const [k, v] of Object.entries(s.highlight)) prefs.set(PREF_PREFIX + 'highlight.' + k, v);
}

/**
 * Builds before 2026-08-22 had a single `provider` pref choosing one
 * provider. Turn a leftover value into the equivalent `enabled` flags — the
 * chosen provider on, the others off — and remove it, so the choice is
 * applied exactly once. Returns whether anything was migrated.
 */
export function migrateLegacyProviderPref(prefs: PrefsBackend): boolean {
  const legacyKey = PREF_PREFIX + 'provider';
  const legacy = prefs.get(legacyKey);
  if (typeof legacy !== 'string' || !(PROVIDER_IDS as readonly string[]).includes(legacy)) return false;
  for (const id of PROVIDER_IDS) prefs.set(PREF_PREFIX + id + '.enabled', id === legacy);
  if (prefs.clear) prefs.clear(legacyKey);
  else prefs.set(legacyKey, '');
  return true;
}

/** The Fish Audio switch issue #182 replaced, by its full pref name. */
export const FISH_FREE_ONLY_PREF = PREF_PREFIX + 'fish.freeOnly';

/** The model the free switch stood for: On the free one, Off the paid one (issue #182). */
export function fishModelOfFreeOnly(freeOnly: boolean): string {
  return freeOnly ? DEFAULT_FISH_MODEL : PAID_FISH_MODEL;
}

/**
 * Builds before issue #182 chose the Fish Audio model with a switch, on by
 * default. Its Off becomes the paid model, unless a model was already
 * chosen, and the switch's pref is cleared so this runs once. Only a user
 * value counts: Gecko keeps the old default registered after an in-place
 * upgrade (issue #113), and an On equal to that default was never stored.
 * Returns whether the paid model was written.
 */
export function migrateFishFreeOnly(prefs: PrefsBackend): boolean {
  const held = prefs.has ? prefs.has(FISH_FREE_ONLY_PREF) : prefs.get(FISH_FREE_ONLY_PREF) !== undefined;
  if (!held) return false;
  const freeOnly = prefs.get(FISH_FREE_ONLY_PREF);
  const modelKey = PREF_PREFIX + 'fish.model';
  const chosen = prefs.has ? prefs.has(modelKey) : prefs.get(modelKey) !== undefined;
  const paid = freeOnly === false && !chosen;
  if (paid) prefs.set(modelKey, fishModelOfFreeOnly(false));
  if (prefs.clear) prefs.clear(FISH_FREE_ONLY_PREF);
  else prefs.set(FISH_FREE_ONLY_PREF, undefined);
  return paid;
}

/** The WebDAV folder's switches that use it: the sync both ways and the server backup. */
export type WebDAVUseSwitch = 'syncPositions' | 'syncSettings' | 'autoUploadSettings';

/**
 * Whether the sync or the server backup may use the WebDAV folder: the
 * folder is on and so is that switch (issue #172). The switch's own value
 * is kept while the folder is off, so it applies again when the folder
 * comes back on.
 */
export function webdavSwitchOn(webdav: Settings['webdav'], key: WebDAVUseSwitch): boolean {
  return webdav.enabled && webdav[key];
}

/** The folder's switch, by its full pref name. */
export const WEBDAV_ENABLED_PREF = PREF_PREFIX + 'webdav.enabled';

/** The same pref, for Zotero.Prefs.registerObserver (names relative to extensions.zotero.). */
export const WEBDAV_FOLDER_OBSERVER = 'zotero-tts.webdav.enabled';

/**
 * The upgrade's marker for the folder's switch (issue #172): undeclared,
 * outside DEFAULTS like `globalSpeedMigrated`, so neither the backup nor
 * the sync carries it.
 */
export const WEBDAV_FOLDER_MIGRATED_PREF = PREF_PREFIX + 'webdav.enabledMigrated';

/**
 * Builds before issue #172 used the WebDAV folder whenever an address was
 * set. Such a profile gets the folder on, once, so no sync stops at the
 * update; one without an address keeps the default, off. The marker, not
 * the switch's own pref, says whether this has run: Gecko drops a user
 * value equal to the default, so after a Disable the switch reads as
 * never written. Returns whether the folder was turned on.
 */
export function migrateWebDAVFolderSwitch(prefs: PrefsBackend): boolean {
  if (prefs.get(WEBDAV_FOLDER_MIGRATED_PREF) === true) return false;
  const url = prefs.get(PREF_PREFIX + 'webdav.url');
  const inUse = typeof url === 'string' && url.trim() !== '';
  if (inUse) prefs.set(WEBDAV_ENABLED_PREF, true);
  prefs.set(WEBDAV_FOLDER_MIGRATED_PREF, true);
  return inUse;
}

/**
 * The marker for the reading positions switch's new default: undeclared,
 * outside DEFAULTS like WEBDAV_FOLDER_MIGRATED_PREF, so neither the backup
 * nor the sync carries it.
 */
export const SYNC_POSITIONS_MIGRATED_PREF = PREF_PREFIX + 'webdav.syncPositionsMigrated';

/**
 * The reading positions switch is on by default, so a WebDAV folder syncs
 * positions as soon as it is on; builds before had it off. Gecko held an
 * Off under that default as no user value, which the new default would
 * read as on: a profile that already has a folder address and no user
 * value for the switch gets Off written, once, so an existing choice
 * stays. One without an address takes the new default. Returns whether
 * Off was written.
 */
export function migrateSyncPositionsDefault(prefs: PrefsBackend): boolean {
  if (prefs.get(SYNC_POSITIONS_MIGRATED_PREF) === true) return false;
  const key = PREF_PREFIX + 'webdav.syncPositions';
  const url = prefs.get(PREF_PREFIX + 'webdav.url');
  const inUse = typeof url === 'string' && url.trim() !== '';
  const chosen = prefs.has ? prefs.has(key) : prefs.get(key) !== undefined;
  const keepOff = inUse && !chosen;
  if (keepOff) prefs.set(key, false);
  prefs.set(SYNC_POSITIONS_MIGRATED_PREF, true);
  return keepOff;
}

/** The only place that touches the Zotero global; deliberately isolated here so the rest of the code depends only on PrefsBackend. */
export function createZoteroPrefs(): PrefsBackend {
  return {
    keys: prefix => Services.prefs.getChildList(prefix),
    get: (key) => Zotero.Prefs.get(key, true),
    set: (key, value) => Zotero.Prefs.set(key, value as never, true),
    setDefault: (key, value) => Services.prefs.getDefaultBranch('').setStringPref(key, value),
    clear: (key) => Zotero.Prefs.clear(key, true),
    has: (key) => Zotero.Prefs.prefHasUserValue(key, true),
  };
}

/** A saved layout survives an upgrade; a retained Gecko default is not a choice. */
export function playerLayout(prefs: PrefsBackend): 'A' | 'B' | 'top' {
  const key = PREF_PREFIX + 'readAloud.playerLayout';
  const value = prefs.has?.(key) === false ? undefined : prefs.get(key);
  return value === 'A' || value === 'B' ? value : 'top';
}

export function setPlayerLayout(prefs: PrefsBackend, value: 'A' | 'B' | 'top'): void {
  const key = PREF_PREFIX + 'readAloud.playerLayout';
  // Gecko discards a user value equal to its default. Correct an old default
  // before saving A, otherwise that deliberate choice disappears on reload.
  prefs.setDefault?.(key, 'top');
  prefs.set(key, value);
}
