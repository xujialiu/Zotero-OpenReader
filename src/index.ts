import { displayVoiceId } from './core/providers/compatible-voice';
import { openRouterPublicReference } from './core/providers/openrouter';
import { createDocumentVoices, documentVoiceSettings, isDocumentVoiceKey, readDefaultVoice, DOCUMENT_VOICE_CHANGED } from './core/document-voices';
import { createLiveVoiceList } from './read-aloud/live-voice-list';
import { catalogStatus, createReadingStart, type StartProblem } from './read-aloud/reading-start';
import { createReadingImpact } from './read-aloud/settings-impact';
import type { FlatSettings } from './core/settings-backup';
import { createPluginPlayer } from './ui/player';
import { createPlayerController } from './read-aloud/player-controller';
import { createTextSettings } from './read-aloud/text-settings';
import {
  createDocumentReplacements,
  DOCUMENT_REPLACEMENTS_CHANGED,
  documentReplacementSettings,
  GLOBAL_REPLACEMENTS_KEY,
  isDocumentReplacementsKey,
  readGlobalReplacements,
} from './core/document-replacements';
import { sameReplacement, type Replacement, type ReplacementRange } from './core/replacements';
import { replacementRange, snapshotSpeechSegment, type SpeechSegment, TEXT_CLEANING_RULES, type TextCleaningContext } from './core/text-cleaning';
import { createReplacementRunner, type ReplacementRunner, type RunResult, type WorkerLike } from './read-aloud/replacement-runner';
import { createReplacementRefresh, prepareEditedSpeech, type ReplacementRefresh } from './read-aloud/replacement-refresh';
import { openReplacementsDialog } from './ui/replacements-dialog';
import type { ReplacementScope } from './ui/replacements-model';
import { getChromeWebSocket, newRequestId } from './core/providers/azure';
import { createProvider, getFishVoiceCacheStats } from './core/providers/factory';
import type { SpeechBackend } from './core/providers/system/backend';
import { createDaemon, type DaemonProcess } from './core/providers/system/daemon';
import { encodeCommand, WINDOWS_DAEMON_SCRIPT, WINDOWS_POWERSHELL, windowsCommandArguments } from './core/providers/system/daemon-script.win';
import { createMacBackend, type MacProcess } from './core/providers/system/mac';
import { listSystemVoiceRecords, systemUnavailableReason, type SystemProviderDeps } from './core/providers/system';
import { zoteroVoiceId } from './core/providers/system/voices';
import { FTL_FILE, hasMessageSource, paneElementBlank, sentences, setMessageSource, t, type L10nArgs } from './core/l10n';
import { installOwnSource, OWN_SOURCE_NAME, unregisterOwnSource } from './core/l10n-source';
import { createMemoryCache } from './core/memory-cache';
import type { ProviderId } from './core/providers/types';
import { migrateCompatible, type MigrationReport } from './core/compatible-migration';
import { migrateMiMoChoices } from './core/mimo-migration';
import { COMPATIBLE_MIGRATION, audioIdentity, audioSetup, autoScrollMode, readingLine, createZoteroPrefs, DEFAULTS, enabledProviders, hiddenZoteroTiers, loadSettings, migrateFishFreeOnly, migrateLegacyProviderPref, migrateSyncPositionsDefault, migrateWebDAVFolderSwitch, PREF_PREFIX, prefetchOf, replacementSwitches, settleShortcutConflicts, WEBDAV_FOLDER_OBSERVER, webdavSwitchOn, ZOTERO_SWITCH_IDS } from './core/settings';
import { createBackup, flattenSettings, machineSettingsFilename, serializeBackup, SETTINGS_FILE_PATTERN } from './core/settings-backup';
import { createSettingsAutoUpload, createSettingsUploadQueue, type SettingsAutoUpload } from './core/settings-autoupload';
import { machineId } from './core/machine-id';
import { createSettingsSyncTransport, type SettingsSyncApplied, type SettingsSyncTransport } from './core/settings-sync-transport';
import {
  heldSections,
  editsPlayerList,
  KNOWN_DEFAULTS,
  parseSharedSettings,
  readSyncState,
  SHARED_SETTINGS_FILENAME,
  SYNC_SETTINGS_OBSERVER,
  SYNCABLE_KEYS,
  writeSyncState,
  type SyncState,
} from './core/settings-sync';
import { installHijack, nativeInterfaceOf } from './read-aloud';
import { createEpubUpgrade } from './read-aloud/epub-upgrade';
import { createEpubDocuments } from './read-aloud/epub-document';
import { installHtmlDocuments, type GetDocumentPack } from './read-aloud/html-document';
import { createPlayerStop, isPlayerOpen } from './read-aloud/player-stop';
import { forgetViewReadAloudState, readAloudViewKind, type ReadAloudViewKind } from './read-aloud/return-to-spoken';
import { redeliverInterfaces, restoreInterfaces } from './read-aloud/interface-redelivery';
import { createReadAloudMemorySync, type ReadAloudMemorySync } from './read-aloud/memory-sync';
import { createHighlightStyling, type HighlightStyling } from './read-aloud/highlight-style';
import { createFollowIntents } from './read-aloud/follow-intent';
import { createDOMFollow } from './read-aloud/dom-follow';
import { forEachReader, liveReaderValue, readerGone } from './read-aloud/reader-access';
import { createResumeGuard } from './read-aloud/resume-guard';
import { createSelectionStart } from './read-aloud/selection-start';
import { buildBatchedSegments } from './read-aloud/batched-segmentation';
import { createLazySourcePositions } from './read-aloud/lazy-source-positions';
import { createSegmentPreparation } from './read-aloud/segment-preparation';
import { createSentenceInView, type SentenceInView, type SentenceInViewDeps } from './read-aloud/sentence-in-view';
import { createSkippedLines, type SkippedLines } from './read-aloud/skipped-lines';
import { createSystemVoiceHiding, type SystemVoiceHiding } from './read-aloud/system-voices';
import { pauseSettingsOf } from './core/engine/gap';
import { createEngine, type Engine } from './read-aloud/engine';
import { createVoicePick, type VoicePick } from './read-aloud/engine/voice-pick';
import { createPlayerVoiceList } from './read-aloud/player-voice-list';
import { settleVolumePref, VOLUME_OBSERVER } from './core/read-aloud-volume';
import { HIGHLIGHT_LEVEL_PREF, readHighlightLevels, type HighlightLevels, type WordTiming } from './core/highlight-level';
import { createHighlightPin, type HighlightPin } from './core/highlight-pin';
import { createZoteroHighlightMenu, type ZoteroHighlightMenu } from './ui/zotero-highlight-menu';
import { createPositionSync, watchPositionChanges, ACTIVE_TICK_MS, IDLE_TICK_MS, type PositionSync } from './read-aloud/position-sync';
import { createPositionStore, type PositionStore, type StoredPosition } from './read-aloud/position-store';
import { createPositionTransport, entryHere, SYNC_POSITIONS_OBSERVER, withLibrariesOnce, type LibraryLookup, type PositionTransport } from './read-aloud/position-transport';
import { POSITIONS_FILENAMES } from './read-aloud/position-file';
import { withPositionFilenameMigration } from './read-aloud/position-file-copies';
import { createWebDAVClient, webDAVResourceURL, WebDAVError, type WebDAVDeps } from './core/webdav';
import { describePosition, resumeTarget, type PositionEntry } from './read-aloud/read-aloud-position';
import { createDocumentPositions, type DocumentPositions } from './read-aloud/document-positions';
import { createSharedTransport, type SharedTransport } from './read-aloud/xujialiu-positions-transport';
import { locatorPath, SHARED_POSITIONS_FILENAME, SHARED_POSITIONS_FILENAMES, type SharedItem } from './read-aloud/xujialiu-positions-file';
import { blockAtRef, captureShared, offsetInBlock, resolveSharedItem, sdtPositionAt, snapshotBlocks, walkSnapshot, type BlockSnapshot, type SharedCapture } from './read-aloud/sdt-anchor';
import { documentIdOf } from './core/document-id/identity';
import { pdfDocumentId, PDF_POSITION_FORMAT } from './core/document-id/pdf';
import { capturePdfPosition } from './read-aloud/pdf-position';
import { pdfSegment } from './read-aloud/pdf-position-reader';
import { bytesAsArchive } from './core/document-id/zip';
import { migrateGlobalSpeed, readMemory, SPEED_MIGRATED_PREF, SPEED_PERCENT_PREF } from './read-aloud/read-aloud-memory';
import { readReadAloudVoices, resolveVoiceLang } from './core/read-aloud-speed';
import { runStartupSteps, type StartupReport } from './core/startup-steps';
import { CATALOG_CAP_MS, listNamedCatalog, providerNaming, providerTierColumns, providerTierLabels, type CatalogEntry } from './read-aloud/catalog';
import { parseFavoriteVoices } from './read-aloud/favorites';
import { emptyCatalogReason } from './read-aloud/voice-availability';
import { askPaneQuestion } from './ui/reading-guard';
import { languageNames, voiceLanguages } from './read-aloud/language-dropdown';
import { decodeVoiceId, matchesVoiceChoice, pluginVoiceTier, providerTierLabel, zoteroTierLabel, type CatalogSource } from './read-aloud/voice-catalog';
import { createProviderTiers, type ProviderTiers } from './read-aloud/provider-tiers';
import { createWindowWrapper } from './read-aloud/window-interface';
import { ZOTERO_READ_ALOUD_URL, ZOTERO_TIERS, type ZoteroVoice } from './read-aloud/zotero-voices';
import {
  createRemoteInterface,
  type NativeRemoteInterface,
  type PendingAudio,
  type PendingNativeAudio,
  type RemoteInterface,
} from './read-aloud/remote-interface';
import { readingTabTitle, defaultMachineName, onPaneLoad, registerPrefsPane, runConnectionCheck, unregisterPrefsPane, zoteroVoiceService } from './ui/prefs-pane';
import { creditText, readZoteroCredits } from './ui/zotero-credit-rows';
import {
  createReadAloudShortcuts,
  deepActiveElement,
  isEditableTarget,
  isSpeaking,
  pickReader,
  type ReadAloudShortcuts,
} from './ui/read-aloud-shortcuts';
import { findOptionsButton, hasPlayer, isOptionsPanelOpen } from './ui/player-options';
import { removeSpeedToast, showSpeedToast, showToast, SPEED_TOAST_ID } from './ui/speed-toast';
import { removeReminder, showReminder } from './ui/zotero-reminder';
import { createZoteroRefusals } from './read-aloud/zotero-refusals';
import { createVoiceNotices } from './ui/voice-notice';
import { browserVoices, createSamplePlayer, defaultVoiceRows, groupVoicesByTier, languageNameOf, listBrowserVoices, startingSpeed, statusLine } from './ui/voice-browser-rows';
import { silentWav } from './core/silence';
import { withTimeout } from './core/timeout';

export interface StartupParams {
  id: string;
  version: string;
  rootURI: string;
}

let uninstallHijack: (() => void) | null = null;
const epubResumes = new WeakMap<object, (reader: any) => boolean>();
let epubUpgrade: ReturnType<typeof createEpubUpgrade> | null = null;
let epubDocuments: ReturnType<typeof createEpubDocuments> | null = null;
let htmlDocuments: ReturnType<typeof installHtmlDocuments> | null = null;
const htmlDocumentFailures = new Set<number>();
/** Which open readers carry this instance's override — shared by the push hook and the redelivery walk, so one uninstall clears both (issue #38). */
let hijackPatched = new WeakSet<object>();
/**
 * Stamped onto every interface this instance builds, under
 * `__zoteroTTSInstance`. The slot never holds the object itself — Zotero
 * clones its options into the reader iframe (xpcom/reader.js:648), and the
 * walks clone the same way — so the `interfaces` diagnostic matches this
 * stamp, which the clone carries and object identity does not (issue #38).
 */
const interfaceInstanceToken = 'instance-' + Math.random().toString(36).slice(2, 10);
let pluginVersion = '0.0.0';
let playerResources: any = null;
let playerResourceName = '';
let pluginPlayer: ReturnType<typeof createPluginPlayer> | null = null;
let readAloudShortcuts: ReadAloudShortcuts | null = null;
/**
 * Every player that is open, in every window (read-aloud/player-stop.ts):
 * what the stop key closes and the `players` diagnostic reports. The pane
 * builds its own for the reading guard (ui/prefs-pane.ts); neither holds
 * state.
 */
const playerStop = createPlayerStop<any>({ readers: () => Zotero.Reader._readers ?? [], log: (e) => Zotero.logError(e) });
let readerOpenedListener: ((event: any) => void) | null = null;
let readAloudMemory: ReadAloudMemorySync | null = null;
/** What startup() installed and what it could not (core/startup-steps.ts); null until it has run. */
let startupReport: StartupReport | null = null;
let starting: Promise<StartupReport> | null = null;
let stopping = false;
let positionSync: PositionSync | null = null;
let positionStore: PositionStore | null = null;
/** The WebDAV side of the bookmarks (#40); null while tracking is down. */
let positionTransport: PositionTransport | null = null;
/** The Positions File's side (docs/spec/SYNC-FORMAT.md, section 6): the Document Ids and the shared items this machine holds, and their transport. */
let documentPositions: DocumentPositions | null = null;
let sharedTransport: SharedTransport | null = null;
/** The observer tokens of the syncPositions checkbox and the WebDAV folder's switch, so turning either on syncs at once. */
let syncSwitchObservers: unknown[] = [];
/** Keeps this machine's settings file on the server fresh (#41, core/settings-autoupload.ts). */
let settingsAutoUpload: SettingsAutoUpload | null = null;
const settingsUploads = createSettingsUploadQueue();
/** Carries the settings both ways over the folder (#68, core/settings-sync-transport.ts); null while stopped. */
let settingsSyncTransport: SettingsSyncTransport | null = null;
/** The observer tokens of the syncSettings checkbox and the WebDAV folder's switch, so turning either on syncs at once. */
let settingsSyncSwitchObservers: unknown[] = [];
/** What the pane registers to hear every completed settings sync (ui/sync-status-rows.ts). */
const settingsSyncListeners = new Set<(report: SettingsSyncApplied | null) => void>();
/** The same for both positions transports (#40, #207): the pane's other status line. */
const positionSyncListeners = new Set<() => void>();

/** Tells the pane's positions line that a sync of either positions file completed. */
function notifyPositionSync(): void {
  for (const listener of positionSyncListeners) {
    try {
      listener();
    } catch (e) {
      Zotero.logError(e);
    }
  }
}

/**
 * This computer's libraries, for finding the attachment of a position
 * another computer wrote (#187): a group library is numbered per computer,
 * so a key not found under the writer's number is looked for in My Library
 * and the groups here, never in a feed (local to one computer).
 */
const zoteroLibraries: LibraryLookup = {
  libraryExists: (lib) => !!Zotero.Libraries.exists(lib),
  itemExists: (lib, key) => !!Zotero.Items.getIDFromLibraryAndKey(lib, key),
  syncedLibraries: () => {
    const all = Zotero.Libraries.getAll();
    const ids: number[] = [];
    // Walked by index: a chrome array, read from the sandbox
    for (let i = 0; i < all.length; i++) {
      const library = all[i];
      if (library?.libraryType === 'user' || library?.libraryType === 'group') ids.push(library.libraryID);
    }
    return ids;
  },
};
/** The raw `Zotero.DBConnection`, kept for diagnostics (path, row count). */
let positionDB: any = null;
let deleteNotifierID: string | null = null;
let highlightStyling: HighlightStyling | null = null;
/** Zotero's highlight level pinned to the plugin's two switches, and its settings window's menulist greyed (issue #114). */
let highlightPin: HighlightPin | null = null;
let zoteroHighlightMenu: ZoteroHighlightMenu | null = null;
/** The whole sentence on screen while a PDF is followed (read-aloud/sentence-in-view.ts, issue #83). */
let sentenceInView: SentenceInView | null = null;
let domFollowing: ReturnType<typeof createDOMFollow> | null = null;
let followResumeGuard: ReturnType<typeof createResumeGuard> | null = null;
let selectionStart: ReturnType<typeof createSelectionStart> | null = null;
let segmentPreparation: ReturnType<typeof createSegmentPreparation> | null = null;
/** The auto-scroll style's, the reading line's and the Word switch's observers: a change re-places the sentence or line being followed. */
let autoScrollObservers: unknown[] = [];
/** A page's first line Zotero's document analysis threw out, put back before the sentences are cut (read-aloud/skipped-lines.ts, issue #87). */
let skippedLines: SkippedLines | null = null;
let systemVoiceHiding: SystemVoiceHiding | null = null;
/** One entry per provider in the player's first dropdown, and the provider's tier on every plugin voice (read-aloud/provider-tiers.ts, issue #110). */
let providerTiers: ProviderTiers | null = null;
/**
 * Every voice of the Player plays on the plugin's own engine behind Read
 * Aloud's manager (read-aloud/engine/, issue #133): the volume (issue #62),
 * the pauses between sentences (issue #44), the preparing notice (issue
 * #120) and the prefetch are its own. The pref observer moves every tab's
 * volume.
 */
let engine: Engine | null = null;
let volumeObserver: unknown = null;
/** A voice picked while reading goes through the Engine's handoff (read-aloud/engine/voice-pick.ts, issues #95, #108). */
let voicePick: VoicePick | null = null;
let voiceNotices: ReturnType<typeof createVoiceNotices> | null = null;
let playerVoiceList: ReturnType<typeof createPlayerVoiceList> | null = null;
let textSettings: ReturnType<typeof createTextSettings> | null = null;
/** Each reader's composite interface on the plugin's side: the Engine fetches every voice's audio through it. */
const readerSources = new WeakMap<object, RemoteInterface>();

const storedPrefs = createZoteroPrefs();
let settingsReady = false;
// Readers, including a retained paused controller, can outlive a failed
// startup step. Keep Compatible unavailable even if the very first
// checkpoint could not be saved. Only the migration reads the raw marker.
const prefs = {
  ...storedPrefs,
  get: (key: string) => key === COMPATIBLE_MIGRATION && !settingsReady ? 'pending' : storedPrefs.get(key),
};
let compatibleMigration: MigrationReport | null = null;
let migrationNotice: (() => void) | undefined;
function showMigrationNotice(win: any): void {
  if (!compatibleMigration?.conflict || migrationNotice || !win?.document) return;
  const message = compatibleMigration.official ? t('ztts-compatible-kept-official') : t('ztts-compatible-kept-server');
  migrationNotice = showToast(win.document, message, undefined, 9000, 'ztts-compatible-notice');
}
const followIntents = createFollowIntents(() => prefs.get(PREF_PREFIX + 'readAloud.defaultAutoScroll') !== false, waived);
let liveVoiceList: ReturnType<typeof createLiveVoiceList> | null = null;
let readingStart: ReturnType<typeof createReadingStart> | null = null;
const ownsCatalog = (reader: unknown): boolean => !!reader && typeof reader === 'object' && readerSources.has(reader);

function catalogSourceName(source: CatalogSource): string {
  return source === 'zotero' ? 'Zotero' : providerTierLabel(source, providerNaming(loadSettings(prefs)));
}

function startProblemText(reader: unknown, problem: StartProblem): string {
  if (problem.kind === 'no-voice') return t('ztts-default-voice-required');
  if (problem.kind === 'unavailable') {
    const voice = liveVoiceList?.catalog(reader)?.published.find(v => v.id === problem.id)?.label ?? displayVoiceId(problem.id);
    return t('ztts-document-voice-unavailable', { voice });
  }
  const provider = catalogSourceName(problem.source);
  if (problem.kind === 'timeout') return t('ztts-player-voice-list-timeout', { provider });
  if (problem.kind === 'key') return t('ztts-player-voice-list-key', { provider });
  return t('ztts-player-voice-list-unreachable', { provider });
}

/** A pane check can discover voices without changing a pref (#241); shares the observers' coalesced refresh. */
let requestVoiceListRefresh: (() => void) | null = null;
let liveListObservers: unknown[] = [];
const readingImpact = createReadingImpact({
  publicReference: id => openRouterPublicReference(fetch, id),
  values: () => flattenSettings(loadSettings(prefs)),
  readers: () => Zotero.Reader._readers ?? [],
  pending: reader => {
    const handoff = voicePick?.protectedVoices(reader) ?? [];
    const starting = readingStart?.pendingVoice(reader);
    return starting ? [...handoff, starting] : handoff;
  },
  listings: reader => liveVoiceList?.catalog(reader) ?? null,
  title: readingTabTitle,
});
const playerController = createPlayerController({
  prefs, labels: () => providerTierLabels(loadSettings(prefs)),
  clone: (reader, value) => Components.utils.cloneInto(value, reader._iframeWindow),
  start: (reader) => {
    if (reader?._internalReader?._enableReadAloud === false) throw new Error(t('ztts-player-unavailable'));
    if (!readAloudShortcuts?.smartPlay(reader)) throw new Error(t('ztts-player-unavailable'));
  },
  close: (reader) => reader._internalReader.toggleReadAloudPopup(false),
  togglePaused: togglePlayerPaused,
  documentLanguage: reader => readAloudMemory?.documentLanguage(reader) ?? null,
  preferredLanguages,
  rememberSpeed: (speed) => readAloudMemory?.learnSpeed(speed),
  follow: (reader) => locateReadingPosition(reader, true),
  openModelPrice: url => Zotero.launchURL(url),
  navigate: (reader, action) => { readAloudShortcuts?.navigate(reader, action); },
  followMode: followIntents.mode,
  temporaryManual: reader => !!followIntents.get(reader).temporary,
  manual: manualFollowing,
  anyReading: () => playerStop.open().length > 0,
  affectedTabs: readingImpact.affectedTabs,
  message: (key, args) => key.startsWith('ztts-time-') ? t(key, args) : playerMessage(key, args),
  remainingTime: reader => engine?.remainingTime(reader) ?? { status: 'estimating', scope: 'document', seconds: null },
  // An entry or language picked picks no voice, and Play waits for one (issue #224)
  choose: (reader, choice) => voicePick?.choose(reader, choice) ?? false,
  draft: reader => voicePick?.draft(reader) ?? null,
  needsVoice: reader => voicePick?.needsVoice(reader) ?? false,
  beforeVoiceChoice: reader => {
    readingStart?.cancel(reader);
    readingStart?.clearError(reader);
  },
  hasSavedVoice: reader => ownsCatalog(reader) && !!readAloudMemory?.choice(reader),
  waitingForVoice: reader => {
    const source = readingStart?.waiting(reader);
    return source ? t('ztts-player-voice-list-waiting', { provider: catalogSourceName(source) }) : null;
  },
  catalogLoading: reader => ownsCatalog(reader)
    ? Object.values(liveVoiceList?.catalog(reader)?.sources ?? {}).includes('loading')
    : undefined,
  retryCatalog: reader => liveVoiceList?.refresh(reader),
  restoredPair: reader => liveVoiceList?.catalog(reader)?.restoredPair,
  beforePlaybackRetry: reader => readingStart?.takeOver(reader),
  catalogStatus: (reader, favorites) => {
    const snapshot = liveVoiceList?.catalog(reader) ?? null;
    return catalogStatus(snapshot, snapshot ? readAloudMemory?.choice(reader) ?? null : null,
      favorites, readingStart?.error(reader) ?? null, problem => startProblemText(reader, problem));
  },
  // The voice a pending switch is to is the Player's at once (issue #225)
  pendingVoice: reader => voicePick?.pendingVoice(reader) ?? null,
  // The replacements window for this document (issue #237): opened a moment later, so the Player's click returns first
  openReplacements: (reader) => {
    setTimeout(() => {
      try {
        openReplacements(reader?._window ?? Zotero.getMainWindow(), reader);
      } catch (e) {
        Zotero.logError(e);
      }
    }, 0);
  },
  warning: (reader) => {
    const slow = reader && typeof reader === 'object' ? replacementSlow.get(reader)?.[0] : undefined;
    return slow ? t('ztts-player-replacement-slow', { text: slow.row.text }) : null;
  },
});
/** Whether a reader's player reads with, or has selected, a voice of one of Zotero's tiers; a voice being switched to does not count. */
function readerUsesTier(reader: any, tier: string): boolean {
  try {
    const m = reader?._internalReader?._readAloudManager;
    return isPlayerOpen(reader) && (m?._voice?.tier === tier || m?.selectedTier === tier);
  } catch {
    return false;
  }
}
// A Zotero voice Zotero will not read for its account: the tier switched off, or a reminder (issue #140)
const zoteroRefusals = createZoteroRefusals<any>({
  readers: () => Zotero.Reader._readers ?? [],
  usesTier: readerUsesTier,
  close: (reader) => reader._internalReader.toggleReadAloudPopup(false),
  isOn: (tier) => loadSettings(prefs)[`zotero-${tier}`].enabled,
  switchOff: (tier) => prefs.set(`${PREF_PREFIX}zotero-${tier}.enabled`, false),
  credits: async (tier) => (await zoteroVoiceService().credits())[tier],
  remind: (reader, reminder) => {
    const doc = toastDoc(reader);
    if (!doc) return;
    showReminder(doc, {
      text: reminder.text,
      link: reminder.buy ? { label: t('ztts-zotero-add-more-time'), open: () => Zotero.launchURL(ZOTERO_READ_ALOUD_URL) } : undefined,
      closeLabel: t('ztts-reminder-close'),
    });
  },
  label: (tier) => zoteroTierLabel(tier),
  log: (e) => Zotero.logError(e),
});
function manualFollowing(reader: any): void {
  sentenceInView?.manual(reader);
  domFollowing?.manual(reader);
  followIntents.set(reader, false);
  if (sentenceInView?.automatic(reader) == null && domFollowing?.automatic(reader) == null) {
    const internal = reader?._internalReader;
    for (const view of [internal?._primaryView, internal?._secondaryView]) view?._readAloud?.setPositionLocked(false);
  }
}
function locateReadingPosition(reader: any, automatic: boolean): void {
  if (automatic) followIntents.set(reader, true);
  const pdf = sentenceInView?.attach(reader);
  const dom = domFollowing?.attach(reader);
  if (pdf) sentenceInView?.locate(reader, automatic);
  if (dom) domFollowing?.locate(reader, automatic);
  if (!pdf && !dom) {
    // A view neither follower owns (EPUB, snapshots and Reading Mode are the DOM follower's since #188): Zotero's native position command
    const internal = reader?._internalReader;
    internal?._lockPositionToReadAloud?.();
    forgetViewReadAloudState(reader, waived);
    internal?._readAloudManager?._stateChanged?.();
    if (followIntents.mode(reader) === 'M') for (const view of [internal?._primaryView, internal?._secondaryView]) view?._readAloud?.setPositionLocked(false);
  }
}
function togglePlayerPaused(reader: any): void {
  if (selectionStart) selectionStart.togglePaused(reader);
  else reader?._internalReader?.toggleReadAloudPaused();
}
function playerStrings(): Record<string, string> {
  return {
    'provider': t('ztts-player-provider'),
    'locale': t('ztts-player-locale'),
    'voice': t('ztts-player-voice'),
    'play': t('ztts-player-play'),
    'pause': t('ztts-player-pause'),
    'speed': t('ztts-player-speed'),
    'volume': t('ztts-player-volume'),
    'automatic': t('ztts-player-automatic'),
    'manual': t('ztts-player-manual'),
    'temporaryManual': t('ztts-player-temporary-manual'),
    'partial': t('ztts-player-partial'),
    'options': t('ztts-player-options'),
    'previousParagraph': t('ztts-player-previous-paragraph'),
    'previousSentence': t('ztts-player-previous-sentence'),
    'nextSentence': t('ztts-player-next-sentence'),
    'nextParagraph': t('ztts-player-next-paragraph'),
    'layout': t('ztts-player-layout'),
    'replacements': t('ztts-player-replacements'),
    'bottom': t('ztts-player-bottom'),
    'floating': t('ztts-player-floating'),
    'top': t('ztts-player-top'),
    'search': t('ztts-player-search'),
    'pricing': t('ztts-openrouter-price'),
    'empty': t('ztts-player-empty'),
    'loading': t('ztts-player-loading'),
    'no-voices': t('ztts-player-no-voices'),
    'favorite': t('ztts-player-favorite'),
    'unfavorite': t('ztts-player-unfavorite'),
    'retry': t('ztts-player-retry'),
    'buffering': t('ztts-player-buffering'),
  };
}
function playerMessage(key: string, args?: L10nArgs): string {
  const messages: Record<string, string> = {
    'ztts-player-unavailable': t('ztts-player-unavailable'),
    'ztts-player-unavailable-choice': t('ztts-player-unavailable-choice'),
    'ztts-player-invalid-value': t('ztts-player-invalid-value'),
    'ztts-player-playback-error': t('ztts-player-playback-error'),
    'ztts-player-quota-error': t('ztts-player-quota-error'),
    'ztts-player-favorite-guard': t('ztts-player-favorite-guard'),
  };
  // A Zotero voice's account errors (issue #140) name its tier
  if (key === 'ztts-openrouter-default') return t('ztts-openrouter-default');
  if (key === 'ztts-player-zotero-short') return t('ztts-player-zotero-short', args);
  if (key === 'ztts-player-daily-limit') return t('ztts-player-daily-limit', args);
  return messages[key] ?? key;
}


/** The cache key includes a config fingerprint, so old audio automatically invalidates after a provider's configuration changes. */
function cacheVersion(provider: ProviderId): string {
  return `${pluginVersion}|${audioSetup(loadSettings(prefs), provider)}`;
}

/**
 * One process-wide audio cache, in memory. Replaces the Cache API: driving
 * `win.caches` from the plugin sandbox crashed Zotero with a Gecko release
 * assert on the DOMCacheThread on every playback (see core/memory-cache.ts).
 * 64 MiB is roughly forty minutes of 48 kbit/s speech — enough to make
 * re-reading a paragraph free, small enough to never matter.
 */
const audioCache = createMemoryCache({ maxBytes: 64 * 1024 * 1024 });
const pendingAudio: PendingAudio = new Map();

// A different account must never join the previous account's speech request.
// Without account notifications the reader-local interface remains in use.
let pendingNativeAudio: PendingNativeAudio | null = null;
let nativeAccountObserver: string | null = null;
let nativeAccountRevision = 0;

function startNativeAudioSharing(): void {
  stopNativeAudioSharing();
  try {
    nativeAccountObserver = Zotero.Notifier.registerObserver({
      notify: () => {
        nativeAccountRevision++;
        zoteroRefusals.invalidate();
        if (pendingNativeAudio) pendingNativeAudio = new Map();
        // A new account may offer the same Voice. Retire the old Play
        // before invalidating the listing and scheduling its replacement.
        readingStart?.cancelZoteroStart();
        const settings = loadSettings(prefs);
        if (ZOTERO_SWITCH_IDS.some(id => settings[id].enabled)) requestVoiceListRefresh?.();
      },
    }, ['api-key'], 'zotero-tts-native-audio');
    if (nativeAccountObserver != null) pendingNativeAudio = new Map();
  } catch (e) {
    Zotero.logError(e);
  }
}

function stopNativeAudioSharing(): void {
  nativeAccountRevision++;
  pendingNativeAudio = null;
  if (nativeAccountObserver == null) return;
  try { Zotero.Notifier.unregisterObserver(nativeAccountObserver); }
  catch (e) { Zotero.logError(e); }
  nativeAccountObserver = null;
}

// ---- The operating system's own voices (issues #12, #23) ------------------
//
// One backend for the whole session (core/providers/system/backend.ts): on
// Windows the helper process driven through the framed protocol, on macOS a
// `say` per sentence and an `osascript` per listing. Everything
// Zotero-flavored is here; the provider itself knows only the injected shape.

/** How long any one backend request may take: a cold Windows start loads System.Speech (~285 ms) and a warm sentence is 10–100 ms; `say` is 0.3–0.6 s per sentence, 2.5 s cold. */
const SPEECH_TIMEOUT_MS = 20_000;

let speechBackend: SpeechBackend | null = null;
/** A backend ran and was shut down: the platform is fine, this instance stopped — say that, not "platform" (issue #38). */
let speechStopped = false;
/** Distinguishes this Zotero's temp WAVs from another instance's, so a sweep never takes a live one. */
const speechRunId = Math.random().toString(36).slice(2, 10);
let speechFileSeq = 0;

/** Why this platform gets no system voices, or null when it does: Windows and macOS have a backend, Linux has none. */
function speechUnsupportedReason(): string | null {
  if (Zotero.isWin || Zotero.isMac) return null;
  return t('ztts-system-unsupported');
}

/**
 * The Windows helper as Subprocess runs it. `pathSearch` cannot find
 * powershell.exe — Zotero's process environment has no PATH (measured
 * 2026-08-29) — so the absolute path is used. The process gets no console
 * window (`MainWindowHandle` 0), which is also why the helper never touches
 * `[Console]::OutputEncoding`. stderr is drained in the background:
 * PowerShell writes CLIXML progress records there, and a full pipe would
 * block it.
 */
async function spawnSpeechHelper(): Promise<DaemonProcess> {
  const { Subprocess } = ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs');
  const encoded = encodeCommand(WINDOWS_DAEMON_SCRIPT, (binary) => btoa(binary));
  const proc = await Subprocess.call({
    command: WINDOWS_POWERSHELL,
    arguments: windowsCommandArguments(encoded),
    stderr: 'pipe',
  });
  void (async () => {
    try {
      for (;;) {
        const chunk = await proc.stderr.readString();
        if (!chunk) break;
        // CLIXML progress records are normal; anything else is worth the log
        if (!/^#< CLIXML/.test(chunk.trim())) Zotero.debug('[zotero-tts] speech helper stderr: ' + chunk.trim().slice(0, 500));
      }
    } catch {
      // The pipe closes with the process; nothing to report
    }
  })();
  return {
    write: (bytes) => proc.stdin.write(bytes),
    read: async (length) => new Uint8Array(await proc.stdout.read(length)),
    kill: () => proc.kill(),
  };
}

/**
 * One macOS process run to its end (core/providers/system/mac.ts):
 * `Subprocess.call` with an absolute path, both pipes drained chunk by
 * chunk — `readString()` without a length answers the next chunk, at most
 * 32 KiB, and an empty string at EOF (subprocess_common.sys.mjs:520; the
 * 37 KB voice list was cut short by a single read, measured 2026-09-06) —
 * and `wait()` for the exit code. `kill` is what the backend's timeout calls.
 */
async function runMacProcess(command: string, args: string[]): Promise<MacProcess> {
  const { Subprocess } = ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs');
  const proc = await Subprocess.call({ command, arguments: args, stderr: 'pipe' });
  const drain = async (pipe: { readString(): Promise<string> }): Promise<string> => {
    let out = '';
    try {
      for (;;) {
        const chunk = await pipe.readString();
        if (!chunk) break;
        out += chunk;
      }
    } catch {
      // The pipe closed with the process; what was read is what there is
    }
    return out;
  };
  const output = (async () => {
    const [stdout, stderr, exit] = await Promise.all([drain(proc.stdout), drain(proc.stderr), proc.wait() as Promise<{ exitCode: number }>]);
    return { exitCode: exit.exitCode, stdout, stderr };
  })();
  return { output, kill: () => void proc.kill() };
}

function startSpeechBackend(): void {
  stopSpeechBackend();
  speechStopped = false;
  if (speechUnsupportedReason()) return;
  const debug = (message: string) => Zotero.debug('[zotero-tts] ' + message);
  speechBackend = Zotero.isMac
    ? createMacBackend({ run: runMacProcess, timeoutMs: SPEECH_TIMEOUT_MS, debug })
    : createDaemon({ spawn: spawnSpeechHelper, timeoutMs: SPEECH_TIMEOUT_MS, debug, log: (e) => Zotero.logError(e) });
}

function stopSpeechBackend(): void {
  if (speechBackend) {
    speechBackend.stop();
    speechStopped = true;
  }
  speechBackend = null;
}

/**
 * Temp WAVs a crash left behind. Every synthesis removes its own file in a
 * `finally`, so only an unclean exit leaks one; an hour of age is what
 * distinguishes those from a file another Zotero profile is using right now,
 * which must never be taken from under it.
 */
async function sweepSpeechFiles(): Promise<void> {
  const hourAgo = Date.now() - 3600_000;
  const dir = await PathUtils.tempDir;
  for (const path of await IOUtils.getChildren(dir)) {
    // On the name, not the path: Windows separators are backslashes
    if (!/^zotero-tts-[a-z0-9]+-\d+\.wav$/.test(PathUtils.filename(path))) continue;
    try {
      const stat = await IOUtils.stat(path);
      if (stat.lastModified < hourAgo) await IOUtils.remove(path, { ignoreAbsent: true });
    } catch {
      // A file that vanished or is locked is not this sweep's business
    }
  }
}

/** The plugin sandbox has no AbortController (CLAUDE.md); the diagnostics' one synthesis needs a signal that simply never fires. */
const NEVER_ABORTS = {
  aborted: false,
  addEventListener() {},
  removeEventListener() {},
} as unknown as AbortSignal;

/** The system provider's plumbing: the session's backend, and one temp WAV per sentence. */
function speechDeps(): SystemProviderDeps {
  return {
    backend: speechBackend,
    unsupportedReason: systemUnavailableReason({ stopped: speechStopped, platformReason: speechUnsupportedReason() }),
    tempFile: async () => PathUtils.join(await PathUtils.tempDir, `zotero-tts-${speechRunId}-${speechFileSeq++}.wav`),
    readFile: (path) => IOUtils.read(path),
    removeFile: (path) => IOUtils.remove(path, { ignoreAbsent: true }),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  };
}

function providerDeps() {
  return { fetch, getWebSocket: getChromeWebSocket, newRequestId, system: speechDeps(), newAbortController: newChromeAbortController };
}

/**
 * An AbortController from a chrome window, for a listing request the
 * catalog has to cancel once it runs past its bound (read-aloud/catalog.ts,
 * issue #55): the plugin sandbox has none (CLAUDE.md), and no reader is at
 * hand where the pane and the diagnostics list. Per call, never cached, so
 * a closed window is never retained; null when no window is up, and the
 * request is then left to finish on its own — the bound is what matters.
 */
function newChromeAbortController(): AbortController | null {
  const win = Zotero.getMainWindow() ?? Services.wm.getMostRecentWindow(null);
  return typeof win?.AbortController === 'function' ? new win.AbortController() : null;
}

/**
 * A WebDAV client's plumbing: the sandbox's fetch, and a chrome window's
 * AbortController per request, whose abort is what closes the connection
 * of a reply that stalled or ran too large (core/webdav.ts, issue #169).
 */
function webdavDeps(): WebDAVDeps {
  return { fetch, newAbortController: newChromeAbortController };
}

/** The voices of every enabled provider; one failing, or not answering within its bound, is logged and skipped, not fatal. */
async function listCatalog(onListed?: (entry: CatalogEntry) => void): Promise<CatalogEntry[]> {
  const settings = loadSettings(prefs);
  return listNamedCatalog(settings, (id) => createProvider(id, settings, providerDeps()), (e) => Zotero.logError(e), {
    newAbortController: newChromeAbortController, onListed,
  });
}

/**
 * Whether a Zotero account is signed in, as Zotero tells this reader: the
 * `loggedIn` its player asks for Zotero's own voices by (xpcom/reader.js
 * 270, kept current at 2879-2882), else Zotero's flag itself while the
 * reader has none yet (issue #130).
 */
function readerSignedIn(reader: any): boolean {
  const loggedIn = reader?._internalReader?._state?.loggedIn;
  return typeof loggedIn === 'boolean' ? loggedIn : !!Zotero.Sync?.Runner?.enabled;
}

/**
 * The composite interface for one reader, wrapped for its window: what the
 * push hook hands Zotero when _open() asks, and what the redelivery walk
 * writes into a tab that was already open (issue #38). Stamped with this
 * instance's token so the `interfaces` diagnostic can prove whose interface
 * a tab's slots hold — the slot always holds a clone, never this object.
 */
function buildReaderInterface(reader: any, targetWindow: any, native: () => unknown): unknown {
  followIntents.get(reader);
  readAloudMemory?.attach(reader);
  let chromeRemote: NativeRemoteInterface | null | undefined;
  const composite = createRemoteInterface({
    // Zotero's own interface is kept: its Standard and Premium voices,
    // credits and audio pass through untouched, and ours are merged in
    // under the response's local key, then filed per provider
    // (read-aloud/provider-tiers.ts). Zotero's code runs in its own compartment
    // (including its use of the chrome window's Cache API, which only
    // ever crashed when driven from this sandbox).
    native: () => native() as NativeRemoteInterface | null,
    nativeAccountRevision: () => nativeAccountRevision,
    sharedNativeAudio: () => {
      if (!pendingNativeAudio) return null;
      try {
        if (!readerSignedIn(reader)) return null;
        // Native getAudio creates its Promise and clones its result in the
        // target window. The hidden chrome window survives closure of either tab.
        if (chromeRemote === undefined) {
          const win = Services.appShell.hiddenDOMWindow;
          chromeRemote = win && !win.closed && !isDeadWrapper(win) && typeof win.Promise === 'function'
            ? nativeInterfaceOf(reader, win) as NativeRemoteInterface | null : null;
        }
        return chromeRemote ? { remote: chromeRemote, pending: pendingNativeAudio } : null;
      } catch (e) {
        chromeRemote = null;
        Zotero.logError(e);
        return null;
      }
    },
    // The internal reader exists by the time Zotero asks for voices,
    // and Zotero restores the remembered voice on the same tick.
    onVoicesRequested: () => {
      readAloudMemory?.attach(reader);
      // A popup open begins here: what it has to say about a substitute voice starts afresh
      if (!reader?._internalReader?._readAloudManager?.active) readAloudMemory?.opening(reader);
      // The popup is open, so the document is rendered and its views exist
      highlightStyling?.attach(reader);
      // The same views: the PDF one's follow is taken over here (issue #83)
      sentenceInView?.attach(reader);
      followResumeGuard?.attach(reader);
      readingStart?.attach(reader);
      selectionStart?.attach(reader);
      segmentPreparation?.attach(reader);
      domFollowing?.attach(reader);
      // The structure is materialized when the first segments are
      // requested, after this listing: the shadow is in place first (issue #87)
      skippedLines?.attach(reader);
      // The manager exists and this very listing's _resolveVoice has not
      // run yet, so even the first popup open is filtered
      systemVoiceHiding?.attach(reader);
      // After the hiding, so this shadow is the outer one: the re-tag, which
      // counts no OS voice anyway, runs first and hands to the splice (issue #110)
      providerTiers?.attach(reader);
      // The Engine: the manager's controllers come from it (read-aloud/engine/)
      engine?.attach(reader);
      liveVoiceList?.attach(reader);
      playerVoiceList?.attach(reader);
      voicePick?.attach(reader);
      textSettings?.attach(reader);
    },
    // The list this reader is about to receive: the remembered voice is
    // planned against it before Zotero resolves from it (issue #35)
    onVoicesListed: (voices) => readAloudMemory?.reconcile(reader, voices, !!reader?._internalReader?._readAloudManager?.active),
    // A list that lands after the tab closed is planned for nobody: the reader's objects are dead (issue #165)
    isReaderLive: () => !readerGone(reader, isDeadWrapper),
    listCatalog,
    catalogProviders: () => enabledProviders(loadSettings(prefs)),
    getFavoriteVoices: () => {
      const s = loadSettings(prefs);
      return s.readAloud.favoritesOnly ? parseFavoriteVoices(s.readAloud.favoriteVoices) : null;
    },
    // Zotero's own tiers switched off in the pane leave the list here (issue #111)
    getHiddenTiers: () => hiddenZoteroTiers(loadSettings(prefs)),
    // And while no Zotero account is signed in, Zotero is not asked for them (issue #130)
    signedIn: () => readerSignedIn(reader),
    getBracketPairs: () => textSettings?.pairs(reader) ?? loadSettings(prefs).readAloud.bracketPairs,
    getStripAngleBrackets: () => textSettings?.enabled(reader) ?? loadSettings(prefs).readAloud.stripAngleBrackets,
    // The document's rows, then the global ones, at every request (issue #237)
    replacements: (text, range) => replacementsFor(reader, text, range),
    getTextCleaningContext: (voiceId) => readerCleaningContext(reader, voiceId),
    // Built from the voice id, not from the enabled flags: Zotero
    // remembers the last-selected voice, which may belong to a provider
    // the user has since switched off, and a cached or in-flight segment
    // must still play.
    getProvider: (id) => createProvider(id, loadSettings(prefs), providerDeps()),
    cacheVersion,
    audioIdentity: (id, voice) => pluginVersion + '|' + audioIdentity(loadSettings(prefs), id, voice, fetch),
    pendingAudio,
    // Read per call, so the pane applies to a reader that is already open
    cache: () => (loadSettings(prefs).cacheAudio ? audioCache : undefined),
    log: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
    // Every provider builds its audio Blob inside the plugin sandbox, and
    // it is then Cu.cloneInto'd into the reader iframe. Native Zotero's
    // Blob is created in the chrome window (syncAPIClient.js), so the
    // compartment hop native performs is chrome -> reader, never
    // sandbox -> reader. Re-create the Blob in the chrome window first so
    // the hop we make is the one native makes; the bytes are copied and
    // the sandbox object never leaves the plugin. (Kept after the Cache
    // API was removed: it was not the crash cause, but parity with the
    // native path is cheap and removes a difference we cannot test.)
    // A different reader can still be waiting after the requester closes.
    adoptAudio: (blob) => {
      const win = Zotero.getMainWindow() ?? Services.appShell.hiddenDOMWindow;
      return new win.Blob([blob], { type: blob.type || 'audio/mpeg' });
    },
    newAbortController: newChromeAbortController,
  });
  // The Engine asks this very interface for audio, on the plugin's side (read-aloud/engine/)
  if (reader && typeof reader === 'object') readerSources.set(reader, composite);
  const { getVoices, getAudio, getCreditsRemaining, resetCredits } = composite;
  return {
    ...windowWrapper.wrap(targetWindow, { getVoices, getAudio, getCreditsRemaining, resetCredits }),
    // Zotero 11 checks this flag synchronously. The Player owns its voice
    // choice (ADR 0026), so leave native Premium history alone in both directions.
    getSwitchedFromPremium: () => false,
    setSwitchedFromPremium: (_value: boolean) => {},
    __zoteroTTSInstance: interfaceInstanceToken,
  };
}

/** An HTML file, not a remote URL. Zotero's snapshot predicate excludes imported/linked files (#228). */
function isHtmlAttachment(itemID: number): boolean {
  const item = Zotero.Items.get(itemID);
  return !!item && item.isFileAttachment() && item.attachmentContentType === 'text/html';
}

/** Forget only an idle HTML reader's failed/empty analysis, never a reading's positions. */
function clearEmptyHtmlAnalysis(reader: any): void {
  if (!isHtmlAttachment(reader.itemID)) return;
  const internal = reader._internalReader;
  if (!internal || internal._readAloudManager?.active) return;
  const owner = htmlDocuments;
  const clear = () => {
    if (!owner || htmlDocuments !== owner || readerGone(reader, isDeadWrapper) || internal._readAloudManager?.active) return;
    if (internal._sdt?.structure?.content?.length) return;
    internal._sdt = null;
    internal._sdtPromise = null;
    internal._sdtReaderPromise = null;
  };
  // An earlier load must settle before clearing it, or its late empty result
  // could overwrite the compatibility result after an in-place installation.
  void withTimeout(Promise.allSettled([internal._sdtPromise, internal._sdtReaderPromise]), 30_000,
    () => new Error('OpenReader: previous HTML analysis did not finish'))
    .then(clear).catch(error => Zotero.logError(error));
}

function startDocumentCompatibility(): void {
  htmlDocuments?.dispose();
  epubDocuments?.dispose();
  const maxSourceBytes = 16 * 1024 * 1024;
  // Use Zotero's bundled pack reader and document worker, not copies of either.
  // Requiring lazily keeps startup independent of whether a main window exists.
  const chromeRequire = (name: string): any => {
    const win = Zotero.getMainWindow();
    if (!win || typeof win.require !== 'function') throw new Error('OpenReader: Zotero document modules are unavailable');
    return Reflect.apply(win.require, win, [name]);
  };
  const sourceHash = (bytes: Uint8Array) => {
    const digest = Components.classes['@mozilla.org/security/hash;1'].createInstance(Components.interfaces.nsICryptoHash);
    digest.init(digest.MD5);
    digest.update(bytes, bytes.byteLength);
    return Array.from(digest.finish(false) as string, ch => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  };
  const packModule = () => chromeRequire('resource://zotero/document-worker/structured-document-text.js');
  const openPack = (bytes: ArrayBuffer) => {
    const pako = chromeRequire('pako');
    return packModule().openStructuredDocumentTextPack(bytes, { inflate: (part: Uint8Array) => pako.inflateRaw(part) });
  };
  const extract = async (bytes: Uint8Array, contentType: string, hash: string, options: unknown) => {
    const worker = Zotero.PDFWorker;
    if (typeof worker?._enqueue !== 'function' || typeof worker?._query !== 'function') {
      throw new Error('OpenReader: Zotero document processing is unavailable');
    }
    const win = Zotero.getMainWindow();
    const input = Components.utils.cloneInto({ buf: bytes.buffer, contentType, sourceHash: hash }, win);
    const priority = !!(options as { isPriority?: boolean } | undefined)?.isPriority;
    const result: any = await worker._enqueue(() => {
      const transfers = new win.Array();
      transfers.push(input.buf);
      return worker._query('getStructuredDocumentText', input, transfers);
    }, priority);
    if (!result?.buf) throw new Error('OpenReader: Zotero returned no Document analysis');
    const module = packModule();
    return { ok: true as const, bytes: result.buf, packVersion: module.SDT_PACK_VERSION,
      schemaMajorVersion: Number(module.SDT_SCHEMA_VERSION.split('.')[0]) };
  };
  const epub = epubDocuments = createEpubDocuments({
    metadata: async pack => (await openPack(pack.bytes)).getMetadata(),
    read: async itemID => {
      const path = await Zotero.Items.get(itemID).getFilePathAsync();
      const limit = 64 * 1024 * 1024;
      if (!path || (await IOUtils.stat(path)).size > limit) return null;
      const bytes: Uint8Array = await IOUtils.read(path, { maxBytes: limit + 1 });
      return bytes.byteLength > limit ? null : { bytes, hash: sourceHash(bytes) };
    },
    createWorker: () => new Worker(`resource://${playerResourceName}/epub-descriptions-worker.js`),
    extract: (bytes, hash, options) => extract(bytes, EPUB_CONTENT_TYPE, hash, options),
    error: error => Zotero.logError(error),
  });
  htmlDocuments = installHtmlDocuments({
    host: Zotero.SDT,
    isHTML: isHtmlAttachment,
    read: async itemID => {
      const item = Zotero.Items.get(itemID);
      const path = await item.getFilePathAsync();
      if (!path) throw new Error('OpenReader: the HTML file is missing');
      const bytes: Uint8Array = await IOUtils.read(path, { maxBytes: maxSourceBytes + 1 });
      if (bytes.byteLength > maxSourceBytes) throw new Error('OpenReader: HTML compatibility is limited to 16 MB');
      return { text: new TextDecoder().decode(bytes), hash: sourceHash(bytes) };
    },
    normalize: text => {
      // Detached and inert: no script evaluation, live Reader overlays, source
      // rewrite, or attachment conversion. Gecko supplies omitted HTML tags.
      const doc = new DOMParser().parseFromString(text, 'text/html');
      return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
    },
    extract: async (html, hash, options) => {
      const encoded = new TextEncoder().encode(html);
      if (encoded.byteLength > maxSourceBytes) throw new Error('OpenReader: normalized HTML exceeds the 16 MB compatibility limit');
      return extract(encoded, 'text/html', hash, options);
    },
    blockCount: async pack => (await openPack(pack.bytes)).getTopLevelBlockCount(),
    exportFunction: fn => Components.utils.exportFunction((itemID: number, options?: unknown) => {
      const win = Zotero.getMainWindow();
      return new win.Promise((resolve: (value: unknown) => void, reject: (error: unknown) => void) => {
        const request = options == null ? options : Components.utils.waiveXrays(options);
        const isEpub = Zotero.Items.get(itemID)?.attachmentContentType === EPUB_CONTENT_TYPE;
        fn(itemID, request)
          .then(pack => isEpub && pack.ok ? epub.prepare(itemID, pack, request) : pack)
          .then(result => resolve(Components.utils.cloneInto(result, win)), reject);
      });
    }, Zotero.SDT) as GetDocumentPack,
    error: (itemID, error) => {
      Zotero.logError(error);
      if (htmlDocumentFailures.has(itemID)) return;
      eachReader(reader => {
        if (reader.itemID !== itemID) return;
        const doc = toastDoc(reader);
        if (doc) {
          showToast(doc, t('ztts-html-preparation-failed'));
          htmlDocumentFailures.add(itemID);
        }
      });
    },
  });
  eachReader(clearEmptyHtmlAnalysis);
  epubUpgrade = createEpubUpgrade({
    refresh: epub.refresh, waive: waived,
    token: reader => readingStart?.token(reader) ?? null,
    markResume: (reader, target) => {
      const mark = epubResumes.get(waived(target));
      if (mark && !mark(reader)) throw Error('OpenReader: EPUB resume unavailable');
    },
    isDead: isDeadWrapper,
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    clone: (value, target) => Components.utils.cloneInto(value, target),
    attach: reader => segmentPreparation?.attach(reader) ?? false,
    detach: reader => segmentPreparation?.detach(reader),
    mark: (reader, selector, text) => segmentPreparation?.markEpubTarget(reader, selector, text) ?? false,
    error: error => Zotero.logError(error),
    failed: reader => {
      const doc = toastDoc(reader);
      if (doc) showToast(doc, t('ztts-epub-upgrade-failed'), undefined, ANNOUNCEMENT_TOAST_MS);
    },
  });
  eachReader(reader => epubUpgrade?.attach(reader));
}

function stopDocumentCompatibility(): void {
  epubUpgrade?.dispose();
  epubUpgrade = null;
  epubDocuments?.dispose();
  epubDocuments = null;
  htmlDocuments?.dispose();
  htmlDocuments = null;
  htmlDocumentFailures.clear();
}

function startHijack(): void {
  uninstallHijack?.();
  startNativeAudioSharing();
  hijackPatched = new WeakSet();
  // buildReaderInterface only runs when Zotero calls the method; targetWindow
  // is the reader iframe window it passes in — it doesn't exist yet at push
  // time (see Task 13).
  uninstallHijack = installHijack(Zotero.Reader._readers, buildReaderInterface, hijackPatched);
  // The readers already open read their interface from a previous instance
  // at _open() and would keep calling it for the rest of the tab's life
  // (issue #38): hand them this instance's, and rebuild the voice lists
  // they already built.
  redeliverInterfaces({ ...interfaceWalkIO(), patch: patchOpenReader, build: buildForOpenReader });
}

/**
 * The two slots an open tab reads its interface from: loadVoices builds its
 * provider from the manager's construction options on every call
 * (reader.js:82024), and the props pass re-reads the internal reader's
 * field (82832) — so writing both moves listing, audio and the credits UI
 * to the written interface at the tab's next list build. Null while the
 * reader has not finished opening.
 */
function interfaceSlots(reader: any): { options: any; internal: any } | null {
  const internal = reader?._internalReader;
  const options = internal?._readAloudManager?._options;
  return internal && options ? { options, internal } : null;
}

/** The walks' reach into Zotero, shared by redelivery and restore (issue #38). */
function interfaceWalkIO() {
  return {
    readers: () => (Zotero.Reader._readers ?? []) as unknown[],
    // The reader object outlives its window; what dies is what it holds (issue #143)
    isDead: (reader: unknown) => readerGone(reader, isDeadWrapper),
    isPatched: (reader: any) => hijackPatched.has(reader),
    deliver: (reader: any, iface: unknown) => {
      const slots = interfaceSlots(reader);
      const win = reader?._iframeWindow;
      if (!slots || !win) return false;
      // Zotero hands the reader its options through Cu.cloneInto(...,
      // { cloneFunctions: true }) (xpcom/reader.js:233-648); a raw object
      // written into the slot is unreadable from the reader's compartment
      // ("Security wrapper denied access"), which empties the voice list.
      // Clone exactly as Zotero does; a cleared slot stays null.
      const cloned = iface === null ? null : Components.utils.cloneInto(iface, win, { cloneFunctions: true });
      slots.options.remoteInterface = cloned;
      slots.internal._readAloudRemoteInterface = cloned;
      return true;
    },
    hasVoices: (reader: any) => {
      const voices = reader?._internalReader?._readAloudManager?._allVoices;
      return Array.isArray(voices) && voices.length > 0;
    },
    // Unawaited, as Zotero's own _prepareReadAloud runs it; a rejection is
    // logged rather than left floating
    refreshVoices: (reader: any) => {
      void Promise.resolve(reader._internalReader._readAloudManager.loadVoices(true)).catch((e: unknown) => Zotero.logError(e));
    },
    debug: (message: string) => Zotero.debug('[zotero-tts] ' + message),
    error: (e: unknown) => Zotero.logError(e),
  };
}

/** What the push hook does at push time, for a reader pushed before this instance installed it. */
function patchOpenReader(reader: any): void {
  reader._getReadAloudRemoteInterface = (targetWindow: unknown) => buildReaderInterface(reader, targetWindow, () => nativeInterfaceOf(reader, targetWindow));
  hijackPatched.add(reader);
}

/** The composite interface for a tab that is already open, wrapped for the window it already has. */
function buildForOpenReader(reader: any): unknown | null {
  const win = reader?._iframeWindow;
  return win ? buildReaderInterface(reader, win, () => nativeInterfaceOf(reader, win)) : null;
}

/** Zotero's own interface for a tab that is already open; null when there is no window or no prototype method — the slot is then cleared. */
function nativeForOpenReader(reader: any): unknown | null {
  const win = reader?._iframeWindow;
  return win ? nativeInterfaceOf(reader, win) : null;
}

/**
 * Every reader's interface goes through this one wrapper (read-aloud/
 * window-interface.ts): the window's own promise and a clone of the
 * result, as Zotero's native interface does — and a result that lands
 * after its window is gone is dropped and counted (issue #116), the
 * count the `patches` diagnostic reports as `lateResults`.
 */
const windowWrapper = createWindowWrapper({
  cloneInto: (value, target) => Components.utils.cloneInto(value, target, { cloneFunctions: false }),
  isDead: (value) => Components.utils.isDeadWrapper(value),
  error: (e) => Zotero.logError(e),
  debug: (message) => Zotero.debug('[zotero-tts] ' + message),
});

// ---- Read Aloud shortcuts --------------------------------------------------
//
// The speed keys drive Zotero's own Read Aloud speed (the popup slider), the
// only speed there is: audio is synthesized at the voice's natural pace and
// Zotero time-stretches what it already has, so the change is immediate and
// cached audio stays valid. The sentence and paragraph keys call the
// manager's skipBack/skipAhead — the popup's skip buttons — and only while
// a session is open, since the arrows page the reader otherwise.
// Keys are captured at two levels. A capturing listener on each chrome
// window sees keys from the library, the item pane and — because Gecko
// propagates key events up through in-process frames — the reader as well.
// A second listener on each reader iframe is the safety net in case that
// propagation ever stops; handleKeyDown's defaultPrevented check keeps the
// two from both acting on one key.

function readAloudManager(reader: any) {
  return reader?._internalReader?._readAloudManager ?? null;
}

const isDeadWrapper = (value: unknown): boolean => Components.utils.isDeadWrapper(value);

/**
 * Every reader Zotero lists, each on its own (read-aloud/reader-access.ts,
 * issue #143): the startup walks go through here, so a reader whose window
 * is gone, or one that throws, costs only itself — never the step, nor the
 * readers after it, nor the listener registered after the walk.
 */
function eachReader(visit: (reader: any) => unknown): void {
  forEachReader(Zotero.Reader._readers ?? [], visit, { isDead: isDeadWrapper, error: (e) => Zotero.logError(e) });
}

function liveReaders(): any[] {
  const readers: any[] = [];
  eachReader(reader => readers.push(reader));
  return readers;
}

/** Every top-level Zotero window that can host reader tabs. */
function mainWindows(): any[] {
  if (typeof Zotero.getMainWindows === 'function') return Zotero.getMainWindows();
  const wins: any[] = [];
  const e = Services.wm.getEnumerator('navigator:browser');
  while (e.hasMoreElements()) wins.push(e.getNext());
  return wins;
}

/** Where a toast goes: the reader, unless its tab is hidden behind another, then the window itself. */
function toastDoc(reader: any): any {
  const win = reader?._window;
  const tabs = win?.Zotero_Tabs;
  const hiddenTab = !!(tabs && reader?.tabID && tabs.selectedID !== reader.tabID);
  return hiddenTab ? win.document : (reader?._iframeWindow?.document ?? win?.document);
}

function toastFor(reader: any, speed: number): void {
  const doc = toastDoc(reader);
  if (doc) showSpeedToast(doc, speed);
}

function watchWindow(win: any): void {
  if (!win || !readAloudShortcuts) return;
  readAloudShortcuts.listen(
    win,
    () =>
      pickReader(
        Zotero.Reader._readers,
        win,
        win.Zotero_Tabs ? win.Zotero_Tabs.selectedID : null,
        (r: any) => isSpeaking(readAloudManager(r)),
      ),
    {
      isEditable: (event) => isEditableTarget(event.target) || isEditableTarget(deepActiveElement(win.document)),
      focused: () => deepActiveElement(win.document),
    },
  );
}

function watchReader(reader: any): void {
  if (!reader) return;
  followIntents.get(reader);
  if (!readAloudShortcuts) return;
  pluginPlayer?.attach(reader);
  watchWindow(reader._window);
  readAloudMemory?.attach(reader);
  highlightStyling?.attach(reader);
  sentenceInView?.attach(reader);
  followResumeGuard?.attach(reader);
  readingStart?.attach(reader);
  selectionStart?.attach(reader);
  segmentPreparation?.attach(reader);
  domFollowing?.attach(reader);
  skippedLines?.attach(reader);
  systemVoiceHiding?.attach(reader);
  providerTiers?.attach(reader);
  engine?.attach(reader);
  liveVoiceList?.attach(reader);
  playerVoiceList?.attach(reader);
  voicePick?.attach(reader);
  textSettings?.attach(reader);
  const iframe = reader._iframeWindow;
  if (iframe) {
    readAloudShortcuts.listen(iframe, () => reader, {
      isEditable: (event) => isEditableTarget(event.target) || isEditableTarget(deepActiveElement(iframe.document)),
      focused: () => deepActiveElement(iframe.document),
    });
  }
  hookPositionCapture(reader);
  hookTabClose(reader);
  // Another machine may have read further since the last sync; a burst of
  // tabs at startup coalesces into one request (position-transport.ts)
  positionTransport?.poke('reader-open');
  settingsSyncTransport?.poke('reader-open');
  // Name the attachment before offering the Positions File to the reader.
  void nameThenSyncOnOpen(reader).catch((e) => Zotero.logError(e));
}

/**
 * An open EPUB or PDF is named before the Positions File is synced for it (issue
 * #129): the transport adopts an item only for a document this machine has
 * named, and before 1.14.2 nothing named a book until a sentence of it was
 * read here, so a phone's place for a book never read on this computer was
 * never taken — and the first sentence read here then overwrote it. The id
 * is rechecked on open because an attachment may now hold a new edition.
 * A desktop PDF point gives no quotation. Never turn one into a shared item.
 */
async function nameThenSyncOnOpen(reader: any): Promise<void> {
  const positions = documentPositions;
  const attachment = readerAttachment(reader);
  if (positions && attachment?.format) {
    const known = positions.documentIdOf(attachment.lib, attachment.key);
    const id = await positions.name(attachment.lib, attachment.key, true, reader);
    if (documentPositions !== positions || !positions.isCurrentReader(reader, attachment.lib, attachment.key)) return;
    if (id && id !== known) Zotero.debug(`[zotero-tts] document named on open: ${attachment.lib}/${attachment.key}`);
    sharedTransport?.poke('reader-open');
    // An attachment-keyed desktop row saved for the previous edition cannot
    // supply the first shared Position of the replacement.
    if (attachment.format === 'epub' && id && (!known || known === id)) await deriveSharedFromNative(reader);
  } else {
    sharedTransport?.poke('reader-open');
  }
}

/**
 * The closing tab's last chance: a per-reader wrap of the chrome-side
 * `reader.uninit`, which the tab-close notification runs synchronously
 * while the reader's state is still whole (uninit itself reads it to flush
 * the view state). The capture runs first, then the original — so the
 * sentence being read *at* close is stored instead of whatever the last
 * tick saw. An iframe 'unload' hook was tried first and never fired:
 * removing the iframe's node does not dispatch unload (verified
 * 2026-08-26, notes/NOTES.md). Same chrome-side per-reader pattern as
 * read-aloud/index.ts. Entries drop off as uninit runs; the rest are
 * restored on stop, so a reloaded plugin leaves no wrap behind.
 */
const positionCaptureHooks = new Map<any, { original: any; wrapper: any }>();
const positionListeners = new Map<any, () => void>();

function stopPositionListener(reader: any): void {
  const detach = positionListeners.get(reader);
  positionListeners.delete(reader);
  try { detach?.(); } catch (error) { Zotero.logError(error); }
}

/**
 * Chrome objects reached through `reader._window` have shown Xray-flavored
 * views before (the invisible-Intl incident, NOTES.md): an assignment can
 * land on the wrapper, where our side reads it back happily while chrome
 * keeps seeing the original — exactly a silent no-op hook. The team
 * remedy stands: waive unconditionally (a no-op on a transparent wrapper)
 * and assign through the waived view, which is the target itself.
 */
function waived(obj: any): any {
  try {
    return Components.utils.waiveXrays(obj) ?? obj;
  } catch {
    return obj;
  }
}

/**
 * Ring buffer tracing the close path, because three rounds of evidence say
 * the user's close gesture reaches neither tab.onClose nor reader.uninit.
 * Shown by diagnostics.position() as `trace`; cheap enough to keep.
 */
const closeTrace: string[] = [];

function trace(msg: string): void {
  try {
    closeTrace.push(new Date().toISOString().slice(11, 23) + ' ' + msg);
    if (closeTrace.length > 60) closeTrace.splice(0, closeTrace.length - 60);
  } catch {
    // Tracing must never be the thing that throws
  }
}

/** Every tab notifier event, timestamped, so a close gesture shows its real path. */
let tabNotifierID: string | null = null;

function startCloseTrace(): void {
  if (tabNotifierID !== null) return;
  try {
    tabNotifierID = Zotero.Notifier.registerObserver(
      {
        notify: (event: string, _type: string, ids: unknown[]) => {
          try {
            trace(`notifier tab ${event} ${JSON.stringify(ids)}`);
          } catch {
            trace(`notifier tab ${event}`);
          }
        },
      },
      ['tab'],
      'zotero-tts-trace',
    );
  } catch (e) {
    Zotero.logError(e);
  }
}

function stopCloseTrace(): void {
  if (tabNotifierID === null) return;
  try {
    Zotero.Notifier.unregisterObserver(tabNotifierID);
  } catch {
    // Already gone at shutdown
  }
  tabNotifierID = null;
}

/**
 * The primary capture point. `Zotero_Tabs.close` calls `tab.onClose()`
 * synchronously for every close path — the × button included — while the
 * tab's DOM removal is still a setTimeout away and the Reader.notify
 * uninit runs much later still (observed lagging by many seconds, the
 * reader lingering deactivated in `_readers`). Wrapping the tab object's
 * own `onClose` is Zotero's own pattern (xpcom/reader.js ~1968). Patching
 * `Zotero_Tabs.close` instead would miss the × button, which goes through
 * a reference bound at init (tabs.js ~541).
 */
const tabCloseHooks = new Map<any, { original: any; wrapper: any }>();

/**
 * One close, one sync. Both close hooks fire for an ordinary tab close —
 * tab.onClose first, reader.uninit later — and each capture is followed by
 * a transport poke; unmarked, a healthy close cost two WebDAV round trips
 * (measured live, 2026-09-01). The tab hook marks the reader; the uninit
 * backstop pokes only for closes the tab hook never saw — separate reader
 * windows, which have no tab.
 */
const closePoked = new WeakSet<object>();

function hookTabClose(reader: any): void {
  try {
    const tabs = reader?._window?.Zotero_Tabs?._tabs;
    const tabID = reader?.tabID;
    if (!Array.isArray(tabs) || !tabID) return;
    const raw = tabs.find((t: any) => t?.id === tabID);
    if (!raw) return;
    const tab = waived(raw);
    if (tabCloseHooks.has(tab)) return;
    const original = tab.onClose;
    const wrapper = function zttsTabCloseCapture(this: unknown) {
      tabCloseHooks.delete(tab);
      try { voicePick?.detach(reader); voiceNotices?.clear(reader); } catch (error) { Zotero.logError(error); }
      try { engine?.detach(reader); liveVoiceList?.detach(reader); } catch (error) { Zotero.logError(error); }
      try { epubUpgrade?.detach(reader); segmentPreparation?.detach(reader); } catch (error) { Zotero.logError(error); }
      try { skippedLines?.detach(reader); } catch (error) { Zotero.logError(error); }
      try { readingStart?.detach(reader); followResumeGuard?.detach(reader); } catch (error) { Zotero.logError(error); }
      trace(`tab.onClose fired ${String(tabID)}`);
      stopPositionListener(reader);
      try {
        positionSync?.captureClose(reader);
      } catch (e) {
        Zotero.logError(e);
      }
      // The capture above is synchronous, so the closing tab's final
      // sentence is already in the sampler's map when this sync reads it
      try {
        closePoked.add(reader);
      } catch {
        // A primitive-ish reader cannot be marked; the uninit poke then runs
      }
      positionTransport?.poke('reader-close');
      sharedTransport?.poke('reader-close');
      settingsSyncTransport?.poke('reader-close');
      return original?.call(tab);
    };
    tab.onClose = wrapper;
    // Read back through the waived view — the target itself. A mismatch
    // means the hook silently landed somewhere chrome will not look.
    if (tab.onClose !== wrapper) {
      throw new Error('zotero-tts: tab.onClose wrap did not stick');
    }
    tabCloseHooks.set(tab, { original, wrapper });
    trace(`hooked tab ${String(tabID)}`);
  } catch (e) {
    Zotero.logError(e);
  }
}

function unhookTabCloses(): void {
  for (const [tab, { original, wrapper }] of [...tabCloseHooks]) {
    try {
      if (tab.onClose === wrapper) tab.onClose = original;
    } catch {
      // A tab already gone took its wrap with it
    }
  }
  tabCloseHooks.clear();
}

/** How many hooks chrome can actually see right now, per family. */
function liveHookCounts(): { tabs: number; uninits: number } {
  let tabs = 0;
  for (const [tab, { wrapper }] of tabCloseHooks) {
    try {
      if (tab.onClose === wrapper) tabs++;
    } catch {
      // A dead tab counts as not live
    }
  }
  let uninits = 0;
  for (const [reader, { wrapper }] of positionCaptureHooks) {
    try {
      if (waived(reader).uninit === wrapper) uninits++;
    } catch {
      // A dead reader counts as not live
    }
  }
  return { tabs, uninits };
}

function hookPositionCapture(reader: any): void {
  try {
    const internal = waived(reader?._internalReader);
    if (internal && positionSync && !positionListeners.has(reader)) {
      positionListeners.set(reader, watchPositionChanges(internal, positionSync.sample, {
        exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
        waiveXrays: waived,
        isDead: isDeadWrapper,
        error: error => Zotero.logError(error),
      }));
    }
  } catch (error) { Zotero.logError(error); }
  try {
    if (positionCaptureHooks.has(reader)) return;
    const target = waived(reader);
    if (typeof target?.uninit !== 'function') return;
    const original = target.uninit;
    const wrapper = function zttsUninitCapture(this: unknown, ...args: unknown[]) {
      positionCaptureHooks.delete(reader);
      stopPositionListener(reader);
      try { voicePick?.detach(reader); voiceNotices?.clear(reader); } catch (error) { Zotero.logError(error); }
      try { engine?.detach(reader); liveVoiceList?.detach(reader); } catch (error) { Zotero.logError(error); }
      try { epubUpgrade?.detach(reader); segmentPreparation?.detach(reader); } catch (error) { Zotero.logError(error); }
      try { skippedLines?.detach(reader); } catch (error) { Zotero.logError(error); }
      try { readingStart?.detach(reader); followResumeGuard?.detach(reader); } catch (error) { Zotero.logError(error); }
      trace(`reader.uninit fired item ${String(reader?.itemID)}`);
      try {
        positionSync?.captureClose(reader);
      } catch (e) {
        Zotero.logError(e);
      }
      if (!closePoked.has(reader)) {
        positionTransport?.poke('reader-close');
        sharedTransport?.poke('reader-close');
        settingsSyncTransport?.poke('reader-close');
      }
      try {
        target.uninit = original;
      } catch {
        // A frozen reader keeps the wrap; original still runs below
      }
      return Reflect.apply(original, this, args);
    };
    target.uninit = wrapper;
    if (target.uninit !== wrapper) {
      throw new Error('zotero-tts: reader.uninit wrap did not stick');
    }
    positionCaptureHooks.set(reader, { original, wrapper });
  } catch (e) {
    Zotero.logError(e);
  }
}

function unhookPositionCaptures(): void {
  for (const reader of positionListeners.keys()) stopPositionListener(reader);
  for (const [reader, { original, wrapper }] of [...positionCaptureHooks]) {
    try {
      const target = waived(reader);
      if (target.uninit === wrapper) target.uninit = original;
    } catch {
      // A reader already gone took its wrap with it
    }
  }
  positionCaptureHooks.clear();
}

/**
 * What Zotero's resolveLanguage reads as `navigator.languages` when it
 * picks among regional entries of its pref (core/read-aloud-speed.ts): the
 * plugin sandbox has no navigator, so it is read off an open reader's
 * window — the same value in every window, since Firefox derives it from
 * intl.accept_languages. None open: empty, and Zotero's default regions
 * decide, as they do for Zotero when no navigator language matches.
 */
function preferredLanguages(): string[] {
  for (const reader of Zotero.Reader._readers ?? []) {
    try {
      const languages = (reader as any)?._iframeWindow?.navigator?.languages;
      if (languages?.length) return Array.from(languages, String);
    } catch {
      // a window on its way out
    }
  }
  return [];
}

/** What the Go to reading position key did to the view, for the debug log and diagnostics.returnKey() (issue #76). */
const RETURN_KEY_BRANCH: Record<ReadAloudViewKind, string> = {
  dom: 'dom view, state forgotten',
  pdf: 'pdf view, state kept',
  none: 'no view',
};

// A toolbar Player waiting for a Position is visible before Read Aloud
// opens. The Reading guard still uses only the native open flags (#507).
function stopKeyReaders(): Set<any> {
  return new Set([...playerStop.open(), ...(pluginPlayer?.visibleReaders() ?? [])]);
}

function startReadAloudShortcuts(pluginID: string): void {
  stopReadAloudShortcuts();
  readAloudShortcuts = createReadAloudShortcuts({
    documentLanguage: reader => readAloudMemory?.documentLanguage(reader) ?? null,
    getBindings: () => loadSettings(prefs).shortcuts,
    prefs,
    getManager: readAloudManager,
    isPluginPlayerOpen: (reader) => pluginPlayer?.isOpen(reader) ?? false,
    preferredLanguages,
    // A speed the pref cannot carry goes to the memory (issue #59)
    rememberSpeed: (speed) => readAloudMemory?.learnSpeed(speed),
    showToast: toastFor,
    switchVoice: (reader, direction) => voicePick?.step(reader, direction),
    // The level in percent, where the speed's toast goes (issue #62)
    showVolumeToast: (reader: any, level: number) => {
      const doc = toastDoc(reader);
      if (doc) showToast(doc, t('ztts-volume-toast', { percent: level }));
    },
    // The stop key (issue #71): every player in every window, the reading
    // guard's own close. The toast goes where the key was pressed — the
    // reader, or the window the listener sits on when no reader was picked
    // (the library tab selected, a player paused in another tab)
    anyPlayerOpen: () => !!readingStart?.hasPending() || stopKeyReaders().size > 0,
    stopAllPlayers: () => {
      readingStart?.cancelAll();
      const stopped = new Set(playerStop.stopAll());
      for (const reader of pluginPlayer?.closeStopped() ?? []) stopped.add(reader);
      return stopped.size;
    },
    showStopToast: (reader: any, count: number, fallbackDoc: any) => {
      const doc = reader ? toastDoc(reader) : fallbackDoc;
      if (doc) showToast(doc, t('ztts-stopped-toast', { count }));
    },
    // Follow intent and one-time positioning are independent of audio state (#153).
    locate: locateReadingPosition,
    engineFollowsSkip: reader => engine?.bound(reader) ?? false,
    followMode: followIntents.mode,
    manual: manualFollowing,
    lockPosition: (reader: any) => reader?._internalReader?._lockPositionToReadAloud?.(),
    // The smart key is consumed whenever Read Aloud exists — never left to
    // the reader (notes/shift_space_logic.md)
    canReadAloud: (reader: any) => typeof reader?._internalReader?.startReadAloudAtPosition === 'function',
    // getSelectionPosition reads the selection-popup state — the same check
    // Zotero's own Cmd/Ctrl+Shift+R makes before startReadAloudAtPosition()
    hasSelection: (reader: any) => !!reader?._internalReader?.getSelectionPosition?.(),
    // Zotero's own start: selection > near-view saved position > first
    // visible segment; an idle reader opens the popup and auto-plays
    startReadAloud: reader => deliverReadingStart(reader),
    // Native resume handles primary selections. The secondary pane needs an explicit Jump.
    togglePaused: togglePlayerPaused,
    // Consume the key before reserving a Play or pulling a Position (#224, #541).
    needsVoice: reader => pluginPlayer?.refuseFailedStart(reader) || !!voicePick?.needsVoice(reader),
    hasVoiceDraft: reader => !!voicePick?.draft(reader),
    prepareStart: reader => readingStart?.prepare(reader),
    // Zotero's EPUB, snapshot and Reading Mode views act on the push below
    // only when it is their first: forget the state they hold (issue #76).
    // The line in the debug log is the proof the path ran, and which branch
    forgetViewState: (reader: any) => {
      const kind = forgetViewReadAloudState(reader, waived);
      Zotero.debug('[zotero-tts] return to spoken: ' + RETURN_KEY_BRANCH[kind]);
    },
    // A queued onStateChange with no audio side effects; with the position
    // just locked, the PDF view scrolls back on this push, and so does a
    // DOM view that has just forgotten its state
    emitState: (reader: any) => reader?._internalReader?._readAloudManager?._stateChanged?.(),
    // Zotero's own resume path. Idle: the popup opens, the position becomes
    // the manager's target and the reader auto-activates once a voice
    // resolves. Passing the position explicitly takes the
    // consumeTargetPosition branch of _captureReadAloudStart, so the
    // isPositionNearView gate that erases Zotero's own copy is never reached.
    // Since 1.13.2 the resume pulls both positions files first, bounded, and
    // starts from the newest place — this machine's row or a phone's item
    // (resumeAfterPull, spec 6.8, 6.9). True means something is stored, or
    // may come down for a synced attachment, and the resume is
    // under way; the key must not fall through to Zotero's own start
    // meanwhile.
    resumeLastPosition: (reader: any) => {
      if (!positionSync) return false;
      // Catch up first, so the current sentence counts even between ticks
      positionSync.sample();
      const attachment = readerAttachment(reader);
      const entry = attachment ? positionSync.entryOf(attachment.lib, attachment.key) : null;
      const shared = attachment ? (documentPositions?.itemFor(attachment.lib, attachment.key) ?? null) : null;
      // The first desktop or phone Position may have arrived since this tab opened.
      const checking = attachment?.format && documentPositions?.checking(attachment.lib, attachment.key);
      if (!entry && !shared && !checking && !canPullPosition(attachment)) return false;
      const start = readingStart;
      const token = start?.token(reader) ?? null;
      const current = () => !start || start.current(reader, token);
      void resumeAfterPull(reader, attachment, positionSync, current).catch((e) => Zotero.logError(e));
      return true;
    },
    // Route Shift+O to the visible floating or native Options control.
    findOptionsButton: (reader: any) => findOptionsButton(reader?._iframeWindow?.document),
    showAutoScrollToast: (reader: any, mode) => {
      const doc = toastDoc(reader);
      if (doc) showToast(doc, mode === 'line' ? t('ztts-auto-scroll-toast-line') : mode === 'sentence' ? t('ztts-auto-scroll-toast-sentence') : t('ztts-auto-scroll-toast-outside'));
    },
    // The highlight key's toast (issues #67 and #114): what is highlighted
    // now, and, on a voice without word timing, why nothing on screen
    // changed — that one stays up long enough to be read
    showHighlightToast: (reader: any, levels: HighlightLevels, timing: WordTiming) => {
      const doc = toastDoc(reader);
      if (!doc) return;
      if (levels.word && timing === 'stand-in') showToast(doc, t('ztts-highlight-toast-word-no-timing'), undefined, ANNOUNCEMENT_TOAST_MS);
      else if (levels.word && levels.sentence) showToast(doc, t('ztts-highlight-toast-both'));
      else if (levels.word) showToast(doc, t('ztts-highlight-toast-word'));
      else showToast(doc, t('ztts-highlight-toast-sentence'));
    },
    wordTiming: (reader: any) => highlightStyling?.wordTiming(reader) ?? 'none',
    // Zotero's own H / U, the annotate button's call (issue #145): the
    // segment is the manager's own object, so its indexOf in the reader finds it
    annotate: (reader: any, type) => {
      const internal = reader?._internalReader;
      const segment = internal?._readAloudManager?.getSegmentToAnnotate?.();
      if (!segment) return false;
      internal.addAnnotationFromReadAloudSegment(segment, type);
      return true;
    },
    log: (e) => Zotero.logError(e),
  });
  for (const win of mainWindows()) watchWindow(win);
  eachReader(watchReader);
  // renderToolbar fires once the reader iframe exists, which is when there
  // is something to listen on; readers open before startup are covered above.
  readerOpenedListener = (event: any) => {
    try {
      watchReader(event.reader);
    } catch (e) {
      Zotero.logError(e);
    }
  };
  Zotero.Reader.registerEventListener('renderToolbar', readerOpenedListener, pluginID);
}

function stopReadAloudShortcuts(): void {
  if (readerOpenedListener) {
    try {
      Zotero.Reader.unregisterEventListener('renderToolbar', readerOpenedListener);
    } catch (e) {
      Zotero.logError(e);
    }
    readerOpenedListener = null;
  }
  readAloudShortcuts?.dispose();
  readAloudShortcuts = null;
  for (const win of mainWindows()) {
    try {
      removeSpeedToast(win.document);
      removeReminder(win.document);
    } catch {
      // A window torn down mid-shutdown has nothing left to clean
    }
  }
  for (const reader of Zotero.Reader._readers ?? []) {
    try {
      // The chrome document too: a separate reader window is not a main window
      for (const doc of [reader._iframeWindow?.document, reader._window?.document]) {
        if (doc) {
          removeSpeedToast(doc);
          removeReminder(doc);
        }
      }
    } catch {
      // Same: a closed reader is already clean
    }
  }
}

// ---- One voice and speed across documents ----------------------------------
//
// Zotero remembers the Read Aloud voice and speed per detected document
// language; see read-aloud/read-aloud-memory.ts for what is kept instead.

function startReadAloudMemory(): void {
  stopReadAloudMemory();
  readAloudMemory = createReadAloudMemorySync({
    deferVoiceChange: (reader, id, restore) => voicePick?.defer(reader, id, restore) ?? false,
    isVoicePreview: reader => voicePick?.isPreviewing(reader) ?? false,
    documentKey: documentVoiceKey,
    ownsCatalog,
    mayActivate: (reader, voice) => readingStart?.mayActivate(reader, voice) ?? false,
    prefs,
    sameVoice: () => loadSettings(prefs).readAloud.sameForAllDocuments,
    globalSpeed: () => loadSettings(prefs).readAloud.globalSpeed,
    preferredLanguages,
    registerObserver: (name, handler) => Zotero.Prefs.registerObserver(name, handler),
    unregisterObserver: (token) => Zotero.Prefs.unregisterObserver(token),
    readers: liveReaders,
    // The reader iframe may not call a bare sandbox function (the call
    // throws there and takes the Read Aloud button with it); export it into
    // the iframe's compartment, as Zotero does with its own interface.
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    // Zotero's own per-reader observer (xpcom/reader.js
    // _handleReadAloudVoicesPrefChange) copies the pref into the reader's
    // state; observers run in registration order, so a reader opened after
    // startup hears a write after this sync does. Run its handler first;
    // failing that, do what it does.
    refreshVoices: (reader: any) => {
      if (typeof reader?._handleReadAloudVoicesPrefChange === 'function') {
        reader._handleReadAloudVoicesPrefChange();
        return;
      }
      const internal = reader?._internalReader;
      const win = reader?._iframeWindow;
      if (internal && typeof internal.setReadAloudVoices === 'function' && win) {
        internal.setReadAloudVoices(Components.utils.cloneInto(readReadAloudVoices(prefs), win));
      }
    },
    // A prototype whose reader tab has closed: its compartment is nuked and
    // every assignment through it throws, so shutdown skips it (proto-patches.ts)
    isDead: (value) => Components.utils.isDeadWrapper(value),
    // Every favorite, switch or no switch: what a substitute for a voice the list lacks prefers (issue #35)
    favorites: () => parseFavoriteVoices(loadSettings(prefs).readAloud.favoriteVoices),
    // The local engine's name: the tier its voices are filed under (issue #110)
    localEngine: () => providerNaming(loadSettings(prefs)).localEngine,
    // Said where the speed's toast goes, long enough to be read
    announce: (reader, message) => {
      const doc = toastDoc(reader);
      if (doc) showToast(doc, message, undefined, ANNOUNCEMENT_TOAST_MS);
    },
    // The entry staged as the manager's _persistedVoices is destructured by
    // the reader's own code, which may not touch a sandbox object
    cloneForReader: (reader: any, value) => (reader?._iframeWindow ? Components.utils.cloneInto(value, reader._iframeWindow) : value),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  eachReader((reader) => readAloudMemory?.attach(reader));
}

/** How long the line about a substitute voice stays on screen: a sentence, not a "1.3×". */
const ANNOUNCEMENT_TOAST_MS = 5000;

function stopReadAloudMemory(): void {
  readAloudMemory?.dispose();
  readAloudMemory = null;
}

// ---- Where Read Aloud stopped ---------------------------------------------
//
// Zotero keeps this itself but erases it as soon as the user scrolls away
// (reader bundle ~84365); read-aloud/position-sync.ts keeps a copy nothing
// erases — one row per attachment in the plugin's own database,
// `<data directory>/zotero-tts.sqlite` (position-store.ts, #16). Everything
// read from a reader is a read — no reader internals are patched.

/** Bounds the shutdown flush and the close: a wedged write degrades to a lost bookmark, never a hung quit. */
const STORE_SHUTDOWN_TIMEOUT_MS = 3000;

/** Bounds the shutdown push of the positions file: one GET and one PUT on a healthy network; on a dead one the push is lost and the next machine's sync carries on without it. */
const SYNC_SHUTDOWN_TIMEOUT_MS = 8000;

/** How long a resume waits for the pull that precedes it before going on with what this machine holds (spec 6.8). */
const RESUME_PULL_MS = 2000;

const EPUB_CONTENT_TYPE = 'application/epub+zip';

/** Cross-computer attachment identity; local library IDs never travel. */
function documentVoiceKey(reader: any): string | null {
  const item = reader?.itemID ? Zotero.Items.get(reader.itemID) : null;
  if (!item?.key || typeof item.libraryID !== 'number') return null;
  if (item.libraryID === Zotero.Libraries.userLibraryID) return `user/${item.key}`;
  const library = Zotero.Libraries.get(item.libraryID);
  return library?.libraryType === 'group' && library.groupID ? `group-${library.groupID}/${item.key}` : null;
}

type ReaderAttachment = { lib: number; key: string; format: 'epub' | typeof PDF_POSITION_FORMAT | null };

function readerAttachment(reader: any): ReaderAttachment | null {
  const item = reader?.itemID ? Zotero.Items.get(reader.itemID) : null;
  if (!item || typeof item.libraryID !== 'number' || !item.key) return null;
  const format = item.attachmentContentType === EPUB_CONTENT_TYPE ? 'epub'
    : item.attachmentContentType === 'application/pdf' ? PDF_POSITION_FORMAT : null;
  return { lib: item.libraryID, key: item.key, format };
}

/** A reader-compartment array of integers, copied element by element: a reader array's own methods are not ours to call (MEMORY/code.md), and the copy has to outlive the tab. */
function copyIntegers(value: any): number[] | null {
  if (!value || typeof value.length !== 'number') return null;
  const out: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const n = Number(value[i]);
    if (!Number.isInteger(n)) return null;
    out.push(n);
  }
  return out;
}

/**
 * The shared half of the sentence the sampler just recorded (spec 6.4, 6.5):
 * the active segment's text and SDT position, and the block the position's
 * ref names, read straight out of the loaded SDT structure (sdt-anchor.ts).
 * Return only copied data. PDF geometry and source chains live in the
 * reader and go away when the window closes.
 */
function readSharedCapture(reader: any): SharedCapture | null {
  const attachment = readerAttachment(reader);
  if (!attachment?.format) return null;
  if (attachment.format === PDF_POSITION_FORMAT) {
    const ir = waived(reader._internalReader);
    const segment = pdfSegment(ir?._readAloudSegments, ir?._sdt?.mapper, ir?._readAloudManager?.activeSegment);
    return segment && capturePdfPosition(segment);
  }
  const dead = (value: unknown) => Components.utils.isDeadWrapper(value);
  const segment = liveReaderValue(reader, dead, '_internalReader', '_readAloudManager', 'activeSegment');
  const structure = liveReaderValue(reader, dead, '_internalReader', '_sdt', 'structure');
  if (!segment || !structure) return null;
  const text = typeof segment.text === 'string' ? segment.text : '';
  const start = copyIntegers(segment.position?.start);
  const end = copyIntegers(segment.position?.end);
  if (!text || !start || !end || start.length < 3) return null;
  const block = blockAtRef(structure, start.slice(0, -2));
  return block ? captureShared(block, { text, start, end }) : null;
}

/** Hash in bounded reads. A replacement during identification must not
 * give the reader a digest assembled from two editions. */
async function* originalPdf(path: string) {
  const { size, lastModified } = await IOUtils.stat(path);
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('OpenReader: invalid PDF size');
  for (let offset = 0; offset < size;) {
    const maxBytes = Math.min(size - offset, 256 * 1024);
    const part: Uint8Array = await IOUtils.read(path, { offset, maxBytes });
    if (part.byteLength !== maxBytes) throw new Error('OpenReader: incomplete PDF read');
    yield part;
    offset += maxBytes;
  }
  const after = await IOUtils.stat(path);
  if (size !== after.size || lastModified !== after.lastModified) throw new Error('OpenReader: PDF changed while reading');
}

async function identifyAttachment(lib: number, key: string): Promise<string | null> {
  const id = Zotero.Items.getIDFromLibraryAndKey(lib, key);
  const item = id ? Zotero.Items.get(id) : null;
  if (!item || ![EPUB_CONTENT_TYPE, 'application/pdf'].includes(item.attachmentContentType)
    || typeof item.getFilePathAsync !== 'function') return null;
  const path = await item.getFilePathAsync();
  if (!path) return null;
  if (item.attachmentContentType === 'application/pdf') {
    const digest = Components.classes['@mozilla.org/security/hash;1'].createInstance(Components.interfaces.nsICryptoHash);
    digest.init(digest.SHA256);
    return pdfDocumentId(originalPdf(path), {
      update: part => digest.update(part, part.byteLength),
      hex: () => Array.from(digest.finish(false) as string, ch => ch.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
    });
  }
  const started = Date.now();
  const bytes: Uint8Array = await IOUtils.read(path);
  const documentId = documentIdOf(bytesAsArchive(bytes));
  Zotero.debug(`[zotero-tts] document id for ${lib}/${key}: ${bytes.length} bytes read, ${Date.now() - started} ms`);
  return documentId;
}

/**
 * A pause or a player close (position-sync.ts): both files go up at once
 * (spec 6.8), as OpenReader's do, so a phone picked up right after the pause
 * finds the sentence this machine stopped at (issue #161). No quiet period:
 * the transports' single flight already folds a burst of pauses into the run
 * in flight plus one trailing run, and an unchanged file costs a GET.
 */
function syncAfterPause(): void {
  positionTransport?.poke('pause');
  sharedTransport?.poke('pause');
}

function canPullPosition(attachment: ReaderAttachment | null): boolean {
  return !!attachment && (!!positionTransport || (!!attachment.format && !!sharedTransport && !!documentPositions)) && webdavSwitchOn(loadSettings(prefs).webdav, 'syncPositions');
}

/**
 * The pull before a resume (spec 6.8): both files, bounded; a slow server
 * means resuming from what this machine holds. An EPUB is named first
 * (issue #129) and the Positions File comes down only once it is — the
 * transport adopts for named documents alone, so for one that cannot be
 * named there is nothing to pull for; the plugin's own file comes down
 * regardless, as it did. One budget for all of it.
 */
async function pullBeforeResume(attachment: ReaderAttachment | null): Promise<void> {
  const pulls: Promise<void>[] = [];
  if (positionTransport) pulls.push(positionTransport.flush('resume'));
  const positions = documentPositions;
  const shared = sharedTransport;
  if (shared && positions && attachment?.format) {
    pulls.push(
      positions.name(attachment.lib, attachment.key).then(async (id) => {
        if (id) await shared.flush('resume');
      }),
    );
  } else if (shared) {
    pulls.push(shared.flush('resume'));
  }
  if (!pulls.length) return;
  try {
    await withTimeout(Promise.all(pulls).then(() => undefined), RESUME_PULL_MS, () => new Error('zotero-tts: the pull before resume did not finish in time; resuming from what this computer holds'));
  } catch (e) {
    Zotero.debug('[zotero-tts] ' + String(e));
  }
}

/**
 * The leaf blocks of a loaded SDT, related to `wantPath` or all of them
 * (sdt-anchor.ts). Walked inside the reader's own window when it lends its
 * `Function` — a 124,908-block novel at native speed rather than a wrapper
 * per property — and from the sandbox otherwise.
 */
function blocksSnapshotOf(reader: any, structure: any, wantPath: string | null): BlockSnapshot[] {
  try {
    const win = waived(reader?._iframeWindow);
    const walk = new win.Function('structure', 'wantPath', `return (${walkSnapshot.toString()})(structure, wantPath)`);
    const json = walk(structure, wantPath);
    if (typeof json === 'string') return JSON.parse(json) as BlockSnapshot[];
  } catch (e) {
    Zotero.debug('[zotero-tts] block snapshot in the reader window failed, walking from the sandbox: ' + String(e));
  }
  return snapshotBlocks(structure, wantPath);
}

/** Deliver a start already authorized by Play without superseding its own token. */
function deliverReadingStart(reader: any, ...args: [] | [unknown]): void {
  const go = () => reader?._internalReader?.startReadAloudAtPosition?.(...args);
  if (readingStart) readingStart.continueAt(reader, go);
  else go();
}

/**
 * Resume from a Positions File item newer than this machine's own row (spec
 * 6.5, 6.9): the sentence found by its text in the loaded SDT — the
 * locator's own block first, then every block — and handed to Zotero as an
 * SDT position (`isSDTPosition`, reader.js 79494; consumed at 84117-84127),
 * never as the locator itself. False when the sentence is not in this copy
 * or two places tie, which the caller says and falls back on.
 */
async function resumeFromShared(reader: any, item: SharedItem, current: () => boolean, entry: PositionEntry | null): Promise<boolean> {
  const internal = reader?._internalReader;
  if (item.format === PDF_POSITION_FORMAT) {
    const attachment = readerAttachment(reader);
    const positions = documentPositions;
    if (!internal || !attachment || !positions || !current()) return false;
    // Carry an opaque one-shot request through native activation. Only
    // the actual Segment list knows which quotation survived filtering.
    const fallback = entry ? resumeTarget(entry.pos) : {};
    const win = reader._iframeWindow;
    const target = win ? Components.utils.cloneInto(fallback, win) : fallback;
    const missed = () => {
      const doc = toastDoc(reader);
      if (doc) showToast(doc, t('ztts-pdf-position-unresolved'));
    };
    if (!segmentPreparation?.markPdfTarget(reader, target as object, {
      item, fallback: !!entry, missed,
      // The target identity is consumed once. Activation itself can
      // replace the Play reservation, so recheck the edition and item.
      current: () => positions === documentPositions && positions.isCurrentReader(reader, attachment.lib, attachment.key)
        && positions.itemFor(attachment.lib, attachment.key) === item,
      hold: segment => positionSync?.holdPdf(reader, segment.sourcePosition),
    })) {
      missed();
      const active = readAloudManager(reader)?.activeSegment;
      if (active) positionSync?.holdPdf(reader, active.sourcePosition);
      else readingStart?.cancel(reader);
      return true;
    }
    if (entry) selectionStart?.markStoredTarget(target);
    deliverReadingStart(reader, target);
    return true;
  }
  if (!internal || typeof internal._loadSDT !== 'function') return false;
  const sdt = await internal._loadSDT();
  const structure = sdt?.structure;
  if (!current() || !structure) return false;
  let resolution = resolveSharedItem(item.anchor, item.locator, blocksSnapshotOf(reader, structure, locatorPath(item.locator)));
  if (resolution.outcome === 'unresolved' && resolution.search !== 'ambiguous') {
    resolution = resolveSharedItem(item.anchor, item.locator, blocksSnapshotOf(reader, structure, null));
  }
  if (resolution.outcome === 'unresolved') {
    Zotero.debug(`[zotero-tts] shared position from ${item.stamp.device} not resolved: ${resolution.because}, ${resolution.search}`);
    return false;
  }
  const position = sdtPositionAt(resolution.block, resolution.start, resolution.end);
  if (!position) return false;
  const win = reader?._iframeWindow;
  deliverReadingStart(reader, win ? Components.utils.cloneInto(position, win) : position);
  Zotero.debug(`[zotero-tts] resumed from the shared position of ${item.stamp.device}: ${resolution.agreement}${resolution.moved ? ', ' + resolution.moved : ''}`);
  return true;
}

/**
 * Shift+Space after the pull (spec 6.8, 6.9): the newest place wins. A
 * phone's item newer than this machine's row is resolved by its text and
 * started; this machine's own row otherwise, exactly as before; a phone's
 * item that cannot be found here falls back to the row and says so once.
 */
async function resumeAfterPull(reader: any, attachment: ReaderAttachment | null, sync: PositionSync, current: () => boolean): Promise<void> {
  await pullBeforeResume(attachment);
  if (!current()) return;
  // A linked EPUB may have been replaced in another window during the pull.
  if (attachment?.format && documentPositions && !documentPositions.isCurrentReader(reader, attachment.lib, attachment.key)) {
    deliverReadingStart(reader);
    return;
  }
  const entry = attachment ? sync.entryOf(attachment.lib, attachment.key) : null;
  const shared = attachment ? (documentPositions?.itemFor(attachment.lib, attachment.key) ?? null) : null;
  if (shared && shared.format === attachment?.format && shared.stamp.at > (entry?.ts ?? Number.NEGATIVE_INFINITY)) {
    let resumed = false;
    try {
      resumed = await resumeFromShared(reader, shared, current, entry);
    } catch (e) {
      Zotero.logError(e);
    }
    if (resumed || !current()) return;
    const doc = toastDoc(reader);
    if (doc) showToast(doc, t('ztts-shared-position-unresolved'));
  }
  if (!entry) {
    // Nothing of this machine's own either: Zotero's own start
    deliverReadingStart(reader);
    return;
  }
  startAtNativePosition(reader, entry);
}

function startAtNativePosition(reader: any, entry: PositionEntry): void {
  // A PDF sentence rect lands one segment early; hand Zotero the same
  // point shape the context menu's "Read Aloud from Here" uses
  const target = resumeTarget(entry.pos);
  try {
    trace(`resume item ${String(reader?.itemID)} target ${JSON.stringify(target).slice(0, 100)}`);
  } catch {
    // Tracing only
  }
  // A sandbox-built object reads as empty inside the reader
  const win = reader?._iframeWindow;
  const stored = win ? Components.utils.cloneInto(target, win) : target;
  selectionStart?.markStoredTarget(stored);
  const attachment = reader?._internalReader?._type === 'epub' ? readerAttachment(reader) : null;
  if (attachment?.format === 'epub') {
    const positions = documentPositions, sync = positionSync;
    const { lib, key } = attachment;
    const current = () => positions === documentPositions && sync === positionSync
      && positions?.isCurrentReader(reader, lib, key) === true && sync?.entryOf(lib, key)?.ts === entry.ts;
    const missed = () => {
      if (!current()) return;
      const doc = toastDoc(reader);
      if (doc) showToast(doc, t('ztts-epub-position-unresolved'), undefined, ANNOUNCEMENT_TOAST_MS);
    };
    // An incoming row can also be a Jump on the first Play after an update.
    // In that case lookup runs on the staged reader and #695 reports failure.
    const mark = (destination: any) => segmentPreparation?.markEpubResume(destination, stored as object, {
      current,
      paired: () => {
        const item = positions?.itemFor(lib, key);
        return item?.format === 'epub' && item.stamp.at === entry.ts ? item : null;
      },
      missed: destination === reader ? missed : () => {},
    }) ?? false;
    if (readAloudManager(reader)?.active) epubResumes.set(waived(stored), mark);
    if (!mark(reader)) {
      missed();
      readingStart?.cancel(reader);
      return;
    }
  }
  deliverReadingStart(reader, stored);
}

/**
 * The player's play on a paused session (spec 6.8, 6.9), through the
 * resume guard's wrap of `toggleReadAloudPaused` (reader.js 84220-84238):
 * the same bounded pull as Shift+Space first, then the newest place. A
 * phone's item newer than this machine's row is resolved by its text and
 * started through `startReadAloudAtPosition(sdtPosition)`, which on an
 * active session takes `jumpTo` → `repositionTo` (82607-82628): that sets
 * `paused` false and starts a new controller at the sentence, so the
 * original un-pause must **not** run afterwards — it would read the new
 * state and pause again. When the jump was a no-op (the manager still
 * paused), or the item cannot be found (a toast says so), or nothing newer
 * exists, the original un-pause runs and play continues from where it was.
 *
 * Immediate, no pull: sync off, or a snapshot. A document is named
 * on the way when the open's naming has not
 * landed (issue #129); one this session cannot name gets the plugin's own
 * file pulled, bounded, and then the original un-pause. `true` here means
 * the guard returns to Zotero at once and the promise settles the press,
 * always, through the finally.
 */
function pullBeforePlay(reader: any, control: { resume(): void; release(): void }): boolean {
  const sync = positionSync;
  const positions = documentPositions;
  if (!sync || !positions || !sharedTransport) return false;
  if (!webdavSwitchOn(loadSettings(prefs).webdav, 'syncPositions')) return false;
  const attachment = readerAttachment(reader);
  if (!attachment?.format) return false;
  if (reader?._internalReader?.getSelectionPosition?.()) return false;
  sync.sample();
  const start = readingStart;
  const token = start?.token(reader) ?? null;
  const current = () => !start || start.current(reader, token);
  void (async () => {
    let started = false;
    try {
      await pullBeforeResume(attachment);
      if (!current() || reader?._internalReader?.getSelectionPosition?.()) return;
      if (!positions.isCurrentReader(reader, attachment.lib, attachment.key)) return;
      const entry = sync.entryOf(attachment.lib, attachment.key);
      const shared = positions.itemFor(attachment.lib, attachment.key);
      if (shared && shared.format === attachment.format && shared.stamp.at > (entry?.ts ?? Number.NEGATIVE_INFINITY)) {
        let resolved = false;
        try {
          resolved = await resumeFromShared(reader, shared, current, entry);
        } catch (e) {
          Zotero.logError(e);
        }
        if (resolved) {
          // The jump un-pauses by itself; a manager still paused means the
          // position was not mappable and the original un-pause is owed
          started = !readAloudManager(reader)?.paused;
        } else {
          const doc = toastDoc(reader);
          if (doc) showToast(doc, t('ztts-shared-position-unresolved'));
        }
      } else {
        // Two desktops normally publish identical stamps in both files.
        // The sampler already holds the new row, but this Player is still
        // paused on the previous sentence (#344).
        const incoming = sync.incoming(reader);
        if (incoming) {
          startAtNativePosition(reader, incoming);
          started = !readAloudManager(reader)?.paused;
        }
      }
    } catch (e) {
      Zotero.logError(e);
    } finally {
      if (started || !current()) control.release();
      else control.resume();
    }
  })();
  return true;
}

/**
 * The shared item for a row this machine held before the upgrade (spec 6.9):
 * the native position resolved through the loaded SDT to its block and
 * sentence, so a book read on the desktop before 1.13.2 reaches the phone
 * without being read again. Runs when a reader's toolbar renders — the
 * internal reader exists by then — only for an EPUB whose row is newer than
 * its shared item, and stamps the item with the row's own time. Loading the
 * SDT is what the first Read Aloud would do anyway; a pack Zotero has not
 * built yet is built here, in the background. The open's sync runs beside
 * it and may adopt a phone's newer item while the SDT loads, so the row is
 * checked against the held item again at the write (issue #138).
 */
async function deriveSharedFromNative(reader: any): Promise<void> {
  const attachment = readerAttachment(reader);
  const sync = positionSync;
  const positions = documentPositions;
  if (attachment?.format !== 'epub' || !sync || !positions) return;
  const documentId = positions.documentIdOf(attachment.lib, attachment.key);
  if (!documentId) return;
  const entry = sync.entryOf(attachment.lib, attachment.key);
  if (!entry) return;
  const held = positions.itemFor(attachment.lib, attachment.key);
  if (held && held.stamp.at >= entry.ts) return;
  const internal = reader?._internalReader;
  if (!internal || typeof internal._loadSDT !== 'function') return;
  const sdt = await internal._loadSDT();
  if (!sdt?.mapper || !sdt.structure || positions.documentIdOf(attachment.lib, attachment.key) !== documentId
    || !positions.isCurrentReader(reader, attachment.lib, attachment.key)) return;
  // `_sdt.mapper` arrives behind an Xray wrapper — unlike `_internalReader`
  // and `_readAloudManager` — and an Xray of a class instance shows its own
  // data properties and none of its prototype's methods: measured live
  // 2026-09-21 (notes, 18:25), `typeof sdt.mapper.sourceToSDTPosition` is
  // "undefined" until the wrapper is waived. The structure is plain data and
  // reads fine either way; `blockAtRef` walks it unwaived elsewhere.
  const mapper = waived(sdt.mapper);
  if (typeof mapper?.sourceToSDTPosition !== 'function') {
    throw new Error('zotero-tts: _sdt.mapper.sourceToSDTPosition is not reachable, waived or not');
  }
  const win = reader?._iframeWindow;
  const sdtPosition = mapper.sourceToSDTPosition(win ? Components.utils.cloneInto(entry.pos, win) : entry.pos);
  let start = copyIntegers(sdtPosition?.start);
  let end = copyIntegers(sdtPosition?.end);
  if (!start || !end) return;
  // A row whose text step Zotero's mapper could not match resolves to the
  // block's boundaries — a bare ref, no node and no char (reader.js
  // 62543-62546): then the whole paragraph is the quotation
  let block = blockAtRef(sdt.structure, start.slice(0, -2));
  if (!block || start.length < 3) {
    block = blockAtRef(sdt.structure, start);
    if (!block) return;
    start = [...block.ref, 0, 0];
    end = [...block.ref, Math.max(0, block.starts.length - 1), block.text.length - Math.max(0, block.starts[block.starts.length - 1] ?? 0)];
  }
  const from = offsetInBlock(block, start);
  const to = offsetInBlock(block, end);
  if (from === null) return;
  const text = block.text.slice(from, to === null || to <= from ? undefined : to).replace(/\s+/g, ' ').trim();
  const capture = captureShared(block, { text, start, end });
  if (!capture) return;
  // The debug line is what a live run greps for
  const written = positions.derived(attachment.lib, attachment.key, capture, entry.ts);
  const holding = positions.itemFor(attachment.lib, attachment.key);
  Zotero.debug(`[zotero-tts] native row at ${entry.ts} ${written ? 'derived' : 'not derived'} for ${attachment.lib}/${attachment.key}; held: ${holding ? `${holding.stamp.device} at ${holding.stamp.at}` : 'nothing'}`);
}

async function startPositionTracking(): Promise<void> {
  await stopPositionTracking();
  if (stopping) return;
  // The name form, not a path: it follows the configured data directory
  // (dataDirectory.js:1023) and keeps _externalDB false, which is what buys
  // Zotero's own robustness — WAL, corruption recovery, idle .bak backups —
  // all switched off for absolute-path connections (xpcom/db.js:81-90)
  const db = new Zotero.DBConnection('zotero-tts');
  positionDB = db;
  positionStore = createPositionStore({
    db,
    // Synchronous map lookups: plugins start in initComplete, after
    // Items._loadIDsAndKeys has run for every library (xpcom/zotero.js:746)
    itemExists: (lib, key) => !!Zotero.Items.getIDFromLibraryAndKey(lib, key),
    libraryExists: (lib) => !!Zotero.Libraries.exists(lib),
    now: () => Date.now(),
    error: (e) => Zotero.logError(e),
  });
  let initial: StoredPosition[] = [];
  try {
    initial = await positionStore.open();
  } catch (e) {
    // Fail loudly, keep going: the sampler runs against the in-memory map,
    // so bookmarks still work for this session — they just do not persist
    Zotero.logError(e);
    Zotero.debug('[zotero-tts] position store failed to open; bookmarks stay in memory this session');
  }
  if (stopping) return;
  // The Positions File's side (spec 6): what the store holds of it, seeded
  // once; a read that fails leaves the maps empty for the session
  const positions = createDocumentPositions({
    identify: identifyAttachment,
    nativeStamp: (lib, key) => positionSync?.entryOf(lib, key)?.ts,
    saveDocument: (row) => positionStore?.saveDocument(row),
    saveSharedPosition: (item) => positionStore?.saveSharedPosition(item),
    device: () => machineId(prefs, defaultMachineName),
    now: () => Date.now(),
    error: (e) => Zotero.logError(e),
  });
  documentPositions = positions;
  if (positionStore) {
    try {
      positions.load(await positionStore.loadShared());
    } catch (e) {
      Zotero.logError(e);
    }
  }
  if (stopping) return;
  const sync = createPositionSync({
    initial,
    save: (entry, incoming) => positionStore?.save(entry, incoming),
    retryWrites: () => positionStore?.retry(),
    readers: () => Zotero.Reader._readers ?? [],
    // The item key, not itemID: itemID is a local autoincrement, the key is
    // what identifies the attachment anywhere.
    attachmentOf: (reader: any) => {
      const item = reader?.itemID ? Zotero.Items.get(reader.itemID) : null;
      return item && typeof item.libraryID === 'number' && item.key ? { lib: item.libraryID, key: item.key } : null;
    },
    managerOf: (reader: any) => liveReaderValue(reader, value => Components.utils.isDeadWrapper(value), '_internalReader', '_readAloudManager'),
    savedPositionOf: (reader: any) => liveReaderValue(reader, value => Components.utils.isDeadWrapper(value), '_internalReader', '_state', 'readAloudState', 'savedPosition'),
    pdfCaptureOf: reader => selectionStart?.pdfCapture(reader) ?? null,
    // The Positions File's half of every sentence (spec 6.4, 6.5), and the
    // pause that sends both files up at once (spec 6.8)
    sharedCaptureOf: readSharedCapture,
    sharedItemOf: ({ lib, key }) => positions.itemFor(lib, key),
    retiredThrough: positions.retiredThrough,
    incomingEdition: positions.incomingEdition,
    isCurrentReader: positions.isCurrentReader,
    deferCapture: positions.deferCapture,
    checking: positions.checking,
    recordedShared: (attachment, capture, ts, confirm) => positions.recorded(attachment.lib, attachment.key, capture, ts, confirm),
    onPauseOrStop: syncAfterPause,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle: any) => clearTimeout(handle),
    now: () => Date.now(),
    error: (e) => Zotero.logError(e),
  });
  positionSync = sync;
  sync.start();
  // The WebDAV side (#40): every trigger funnels into one single-flight
  // read-merge-write against the shared positions file; with the switch off
  // it costs a boolean read. Deps close over this generation's sampler, so
  // a shutdown flush still sees the final captures after the global clears.
  const store = positionStore;
  const positionClient = (isCurrent: () => boolean) => {
    const webdav = loadSettings(prefs).webdav;
    return withPositionFilenameMigration(createWebDAVClient(webdav, { ...webdavDeps(), isCurrent }), webdav.username, prefs);
  };
  positionTransport = createPositionTransport({
    enabled: () => webdavSwitchOn(loadSettings(prefs).webdav, 'syncPositions'),
    client: positionClient,
    local: () => sync.list(),
    adopt: (entry) => sync.adopt(entry),
    // An entry is taken under this computer's library number (#187)
    ...zoteroLibraries,
    // This machine's tombstones (#51): what it permanently deleted leaves the file
    deletedAt: (lib, key) => store?.deletedAt(lib, key) ?? null,
    now: () => Date.now(),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
    // The pane's reading-positions line (ui/sync-status-rows.ts, #68)
    onSynced: notifyPositionSync,
  });
  // The Positions File (spec 6), under the same switch: the same pokes, plus
  // the upgrade's backfill of Document Ids before its first sync
  const shared = createSharedTransport({
    enabled: () => webdavSwitchOn(loadSettings(prefs).webdav, 'syncPositions'),
    client: positionClient,
    local: () => positions.list(),
    adopt: (item) => positions.adopt(item),
    prepare: async () => {
      const epubs = initial.filter((entry) => {
        try {
          const id = Zotero.Items.getIDFromLibraryAndKey(entry.lib, entry.key);
          return !!id && Zotero.Items.get(id)?.attachmentContentType === EPUB_CONTENT_TYPE;
        } catch {
          return false;
        }
      });
      const result = await positions.backfill(epubs);
      Zotero.debug(`[zotero-tts] document ids backfilled: ${result.identified} named, ${result.unnamed} not, of ${epubs.length} EPUB rows`);
    },
    now: () => Date.now(),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
    // The same line reports this file's failures too (#207)
    onSynced: notifyPositionSync,
  });
  sharedTransport = shared;
  positionTransport.poke('startup');
  shared.poke('startup');
  // Ticking the checkbox syncs right away — the user is at the pane,
  // watching for exactly that; without this the first sync would wait for
  // the next opened or closed tab. Enabling the folder is the same moment
  // (issue #173)
  const positionsSwitchedOn = () => {
    positionTransport?.invalidate();
    sharedTransport?.invalidate();
    if (webdavSwitchOn(loadSettings(prefs).webdav, 'syncPositions')) {
      positionTransport?.poke('switch-on');
      sharedTransport?.poke('switch-on');
    }
  };
  for (const name of [SYNC_POSITIONS_OBSERVER, WEBDAV_FOLDER_OBSERVER]) {
    try {
      syncSwitchObservers.push(Zotero.Prefs.registerObserver(name, positionsSwitchedOn));
    } catch (e) {
      Zotero.logError(e);
    }
  }
  startCloseTrace();
  startDeletionObserver();
}

async function stopPositionTracking(): Promise<void> {
  stopDeletionObserver();
  stopCloseTrace();
  unhookTabCloses();
  unhookPositionCaptures();
  positionSync?.stop(); // the final reads become queued saves
  positionSync = null;
  for (const token of syncSwitchObservers) {
    try {
      Zotero.Prefs.unregisterObserver(token);
    } catch {
      // Already gone at shutdown
    }
  }
  syncSwitchObservers = [];
  const transport = positionTransport;
  positionTransport = null;
  const sharedFlush = sharedTransport;
  sharedTransport = null;
  documentPositions = null;
  // The session's final positions go up before the store closes; the
  // transport's deps hold this generation's sampler, so the captures the
  // stop() above just made are what it reads. The two files go up side by
  // side, each bounded: against a folder that stops answering the wait is
  // one bound, not one per file (issue #219)
  async function finish(sync: PositionTransport | SharedTransport | null, name: string): Promise<void> {
    if (!sync) return;
    try {
      await withTimeout(sync.flush('shutdown'), SYNC_SHUTDOWN_TIMEOUT_MS,
        () => new Error(`zotero-tts: ${name} sync flush timed out at shutdown`), sync.stop);
    } catch (error) {
      Zotero.logError(error);
    } finally {
      sync.stop();
    }
  }
  await Promise.all([finish(transport, 'position'), finish(sharedFlush, 'shared position')]);
  const store = positionStore;
  positionStore = null;
  positionDB = null;
  if (!store) return;
  // Drain, then close, each bounded: Sqlite.sys.mjs blocks
  // profile-before-change on every open connection, so a leaked one turns
  // quitting Zotero into a 60-second AsyncShutdown hang and a crash report.
  // The close runs even when the drain fails or times out.
  try {
    await withTimeout(store.drain(), STORE_SHUTDOWN_TIMEOUT_MS, () => new Error('zotero-tts: position flush timed out at shutdown'));
  } catch (e) {
    Zotero.logError(e);
  } finally {
    try {
      await withTimeout(store.close(), STORE_SHUTDOWN_TIMEOUT_MS, () => new Error('zotero-tts: position store close timed out'));
    } catch (e) {
      Zotero.logError(e);
    }
  }
}

/**
 * Bookmarks follow permanent deletion. Zotero queues `('delete', 'item',
 * ids, extraData)` with `extraData[id] = { libraryID, key }` — exactly the
 * store's primary key, put there because the object is gone by notification
 * time (xpcom/data/dataObject.js:1446-1489). Erasing a parent item erases
 * each child attachment through its own `erase()`, so children notify too
 * (item.js:5573-5583); Empty Trash and sync-driven deletions
 * (sync/syncLocal.js:464-469) take the same path. Trashing is a different
 * event and clears nothing — a trashed item can be restored, and its
 * bookmark must survive. Removing a library from this machine deletes its
 * rows without item notifications (data/library.js:667), so nothing here
 * runs for it: those rows go at the next start's sweep, tombstone-less.
 *
 * Three things per deleted attachment this machine held a bookmark for
 * (#51): the sampler's map drops the entry, so no sync of this session
 * re-uploads it; the store's row goes, with a tombstone stamped above
 * whatever was held; and one poke sends the transport to take the entry
 * out of the shared file now, rather than at the next tab event. A
 * deletion of something never read aloud — a note, an annotation, a
 * parent item's other children — costs a map miss and writes nothing.
 *
 * `notify` stays synchronous: Zotero awaits every observer
 * (xpcom/notifier.js:167), so the deletion goes into the store's write
 * queue — the same serialized queue as saves. `Zotero.Reader`'s own
 * observer, registered at init with the same priority, runs first and
 * closes the attachment's tab (xpcom/reader.js:2831), so a close capture's
 * save is queued before this remove; and the sampler marks the key erased
 * for the session, so a lingering reader cannot put the entry back. The
 * notifier yields between observers, though, so the close's own sync can
 * read the map before this remove and upload the entry — measured live
 * 2026-09-06 — which is why the poke below runs on every held removal
 * rather than trusting the close: its trailing sync takes the entry out.
 */
function startDeletionObserver(): void {
  if (deleteNotifierID !== null) return;
  try {
    deleteNotifierID = Zotero.Notifier.registerObserver(
      {
        notify: (event: string, _type: string, ids: unknown[], extraData: any) => {
          if (event !== 'delete') return;
          let held = 0;
          for (const id of ids ?? []) {
            try {
              const gone = extraData?.[id as never];
              const lib = gone?.libraryID;
              const key = gone?.key;
              if (typeof lib === 'number' && typeof key === 'string' && key) {
                const entry = positionSync?.remove(lib, key) ?? null;
                if (entry) held++;
                // Stamped above what was held: an entry adopted from a machine
                // with a fast clock must not outlive its own deletion
                positionStore?.remove(lib, key, entry ? Math.max(Date.now(), entry.ts) : undefined);
              }
            } catch (e) {
              Zotero.logError(e);
            }
          }
          if (held > 0) positionTransport?.poke('delete');
        },
      },
      ['item'],
      'zotero-tts-positions',
    );
  } catch (e) {
    Zotero.logError(e);
  }
}

function stopDeletionObserver(): void {
  if (deleteNotifierID === null) return;
  try {
    Zotero.Notifier.unregisterObserver(deleteNotifierID);
  } catch {
    // Already gone at shutdown
  }
  deleteNotifierID = null;
}

// ---- This machine's settings file, kept fresh on the server (#41) ----------
//
// Settings cannot merge, so every machine writes only its own
// zotero-tts-settings_<id>.json (core/machine-id.ts) — upload only, the
// debounce and gating in core/settings-autoupload.ts. Applying remote
// settings stays a manual act in the pane (ui/webdav-rows.ts).

function startSettingsAutoUpload(): void {
  dropSettingsAutoUpload();
  settingsAutoUpload = createSettingsAutoUpload({
    enabled: () => webdavSwitchOn(loadSettings(prefs).webdav, 'autoUploadSettings'),
    // Every settings pref there is; the observer names are relative to extensions.zotero.
    keys: [...Object.keys(flattenSettings(DEFAULTS)).map((key) => 'zotero-tts.' + key), DOCUMENT_VOICE_CHANGED, DOCUMENT_REPLACEMENTS_CHANGED],
    registerObserver: observeCommittedSetting,
    unregisterObserver: (token) => Zotero.Prefs.unregisterObserver(token),
    upload: async isCurrent => {
      const id = machineId(prefs, defaultMachineName);
      const name = machineSettingsFilename(id);
      const current = () => isCurrent() && id === machineId(prefs, defaultMachineName);
      const client = createWebDAVClient(loadSettings(prefs).webdav, { ...webdavDeps(), isCurrent: current });
      return settingsUploads.run(webDAVResourceURL(client.url, name), async () => {
        if (!current()) throw new WebDAVError('config', 'Backup destination changed.');
        const backup = createBackup(prefs, { pluginVersion, exportedAt: new Date().toISOString(), machine: id });
        await client.upload(name, serializeBackup(backup, 'server'));
        return { name, count: Object.keys(backup.settings).length };
      });
    },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle: any) => clearTimeout(handle),
    now: () => Date.now(),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  settingsAutoUpload.start();
}

/** Forget the auto-upload without a flush: a restart of the step, or after the shutdown's own flush. */
function dropSettingsAutoUpload(): void {
  settingsAutoUpload?.stop();
  settingsAutoUpload = null;
}

/** The shutdown's: a settings change still inside its quiet period goes up now, bounded; then the observers come off. */
async function stopSettingsAutoUpload(): Promise<void> {
  const auto = settingsAutoUpload;
  settingsAutoUpload = null;
  if (!auto) return;
  try {
    await withTimeout(auto.flush().then(() => settingsUploads.drain()), SYNC_SHUTDOWN_TIMEOUT_MS, () => new Error('zotero-tts: settings auto-upload flush timed out at shutdown'));
  } catch (e) {
    Zotero.logError(e);
  }
  auto.stop();
}

// ---- The settings, both ways over the folder (#68) --------------------------
//
// One shared file, one setting at a time by recency (core/settings-sync.ts,
// core/settings-sync-transport.ts); the pokes ride beside the positions
// transport's, a change of this machine's syncs after its quiet period, and
// the pane hears every completed sync for its status line. The per-machine
// snapshot above stays the backup.

function startSettingsSync(): void {
  dropSettingsSync();
  const transport = createSettingsSyncTransport({
    enabled: () => webdavSwitchOn(loadSettings(prefs).webdav, 'syncSettings'),
    client: isCurrent => createWebDAVClient(loadSettings(prefs).webdav, { ...webdavDeps(), isCurrent }),
    values: () => ({ ...flattenSettings(loadSettings(prefs)), ...documentVoiceSettings(prefs), ...documentReplacementSettings(prefs) }),
    machine: () => machineId(prefs, defaultMachineName),
    read: key => prefs.get(PREF_PREFIX + key) ?? KNOWN_DEFAULTS[key],
    readState: () => readSyncState(prefs),
    writeState: (state) => writeSyncState(prefs, state),
    write: (key, value, confirmationOnly) => {
      prefs.set(PREF_PREFIX + key, value);
      if (confirmationOnly) return;
      // A document's replacements from another computer: a reading of it hears them (issue #237)
      if (isDocumentReplacementsKey(key) || isDocumentVoiceKey(key)) settingsAutoUpload?.changed();
      if (isDocumentReplacementsKey(key)) scheduleReplacementRefresh('document');
    },
    // Any open player, paused included: the list-editing settings wait for it
    readingTabs: () => playerStop.open().map((reader: any) => String(safe(() => reader?.itemID) ?? 'reader')),
    affectedTabs: readingImpact.affectedTabs,
    // The check Enable and a restore run, headless (ui/prefs-pane.ts, issue #21)
    newAbortController: newChromeAbortController,
    checkProvider: (id, check) => runConnectionCheck(prefs, id, providerDeps(), check),
    onSynced: (report) => {
      for (const listener of settingsSyncListeners) {
        try {
          listener(report);
        } catch (e) {
          Zotero.logError(e);
        }
      }
    },
    keys: [...SYNCABLE_KEYS.map((key) => ({ key, observer: 'zotero-tts.' + key })), { key: 'documentVoiceChanged', observer: DOCUMENT_VOICE_CHANGED },
      { key: 'documentReplacementsChanged', observer: DOCUMENT_REPLACEMENTS_CHANGED }],
    registerObserver: observeCommittedSetting,
    unregisterObserver: (token) => Zotero.Prefs.unregisterObserver(token),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle: any) => clearTimeout(handle),
    now: () => Date.now(),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  settingsSyncTransport = transport;
  transport.start();
  transport.poke('startup');
  // Ticking the checkbox syncs right away — the user is at the pane,
  // watching for exactly that; and so does enabling the folder (issue #173)
  const settingsSwitchedOn = () => {
    if (webdavSwitchOn(loadSettings(prefs).webdav, 'syncSettings')) transport.poke('switch-on');
    else transport.disabled();
  };
  for (const name of [SYNC_SETTINGS_OBSERVER, WEBDAV_FOLDER_OBSERVER]) {
    try {
      settingsSyncSwitchObservers.push(Zotero.Prefs.registerObserver(name, settingsSwitchedOn));
    } catch (e) {
      Zotero.logError(e);
    }
  }
}

/** Forget the transport without a flush: a restart of the step, or after the shutdown's own flush. */
function dropSettingsSync(): void {
  for (const token of settingsSyncSwitchObservers) {
    try {
      Zotero.Prefs.unregisterObserver(token);
    } catch {
      // Already gone at shutdown
    }
  }
  settingsSyncSwitchObservers = [];
  settingsSyncTransport?.stop();
  settingsSyncTransport = null;
}

async function stopSettingsSync(): Promise<void> {
  const transport = settingsSyncTransport;
  if (transport) {
    // This machine's last changes go up, push only — adopting and checking
    // are for the next start — inside the same bound as the other flushes
    try {
      await withTimeout(transport.flush('shutdown', { pushOnly: true }), SYNC_SHUTDOWN_TIMEOUT_MS, () => new Error('zotero-tts: settings sync flush timed out at shutdown'));
    } catch (e) {
      Zotero.logError(e);
    }
  }
  dropSettingsSync();
}

// ---- Highlight colors -----------------------------------------------------
//
// Zotero's highlight colors are constants in its reader bundle; see
// read-aloud/highlight-style.ts for how they are replaced per reader.

function startHighlightStyling(): void {
  stopHighlightStyling();
  highlightStyling = createHighlightStyling({
    style: () => loadSettings(prefs).highlight,
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    // The view's timers live in the reader iframe's window, not in this sandbox
    clearTimeout: (reader: any, id) => reader?._iframeWindow?.clearTimeout?.(id),
    // A repaired selector built in this sandbox is unreadable by reader code; clone it over
    cloneIntoReader: (reader: any, value) => (reader?._iframeWindow ? Components.utils.cloneInto(value, reader._iframeWindow) : value),
    // What the reader hands an exported function arrives behind Xray wrappers (see highlight-style.ts)
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  eachReader((reader) => highlightStyling?.attach(reader));
}

function stopHighlightStyling(): void {
  highlightStyling?.dispose();
  highlightStyling = null;
}

// ---- Highlight levels -----------------------------------------------------
//
// The sentence and the word are the plugin's two switches (core/highlight-level.ts,
// issue #114). Zotero still draws the highlight, so its own level is pinned
// to them (core/highlight-pin.ts) and the menulist in its settings window
// is greyed with a hint (ui/zotero-highlight-menu.ts).

const SETTINGS_WINDOW_TYPE = 'zotero:pref';

/**
 * Every Zotero settings window, open now or opened later, handed over once
 * loaded — `Services.wm` for the open ones, `Services.ww`'s
 * `domwindowopened` for the rest, the window type read after its load
 * since an opening window has no document yet. Returns what stops the watch.
 */
function watchSettingsWindows(onDocument: (doc: any, onUnload: (fn: () => void) => void) => void): () => void {
  const seen = new WeakSet<object>();
  let active = true;
  const offer = (win: any): void => {
    try {
      if (!active || !win || win.closed || seen.has(win)) return;
      if (win.document?.documentElement?.getAttribute('windowtype') !== SETTINGS_WINDOW_TYPE) return;
      seen.add(win);
      onDocument(win.document, (fn) => win.addEventListener('unload', fn, { once: true }));
    } catch (e) {
      Zotero.logError(e);
    }
  };
  const open = Services.wm.getEnumerator(SETTINGS_WINDOW_TYPE);
  while (open.hasMoreElements()) offer(open.getNext());
  const observer = {
    observe: (subject: any, topic: string) => {
      if (!active || topic !== 'domwindowopened') return;
      try {
        if (subject?.document?.readyState === 'complete') offer(subject);
        else subject.addEventListener('load', () => offer(subject), { once: true });
      } catch (e) {
        Zotero.logError(e);
      }
    },
  };
  Services.ww.registerNotification(observer);
  return () => {
    // A window already announced may still be waiting for its load event.
    active = false;
    Services.ww.unregisterNotification(observer);
  };
}

function startHighlightLevels(): void {
  stopHighlightLevels();
  // The switch the Sentence switch replaced (1.12.10 and before): its user
  // value goes, so the profile carries nothing the plugin no longer reads
  try {
    Zotero.Prefs.clear(PREF_PREFIX + 'highlight.sentenceUnderWord', true);
  } catch (e) {
    Zotero.logError(e);
  }
  highlightPin = createHighlightPin({
    levels: () => readHighlightLevels(prefs),
    zoteroLevel: () => Zotero.Prefs.get(HIGHLIGHT_LEVEL_PREF, true),
    setZoteroLevel: (level) => Zotero.Prefs.set(HIGHLIGHT_LEVEL_PREF, level, true),
    observe: (name, changed) => {
      const token = Zotero.Prefs.registerObserver(name, changed);
      return () => Zotero.Prefs.unregisterObserver(token);
    },
    log: (e) => Zotero.logError(e),
  });
  highlightPin.start();
  zoteroHighlightMenu = createZoteroHighlightMenu({
    hint: () => t('ztts-zotero-highlight-hint'),
    watchSettingsWindows,
    // The settings window is chrome, like the pane: a plain callback and observer will do
    observe: (doc: any, changed) => {
      const observer = new doc.defaultView.MutationObserver(() => changed());
      observer.observe(doc.documentElement, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
    isDead: (value) => Components.utils.isDeadWrapper(value),
    error: (e) => Zotero.logError(e),
  });
  zoteroHighlightMenu.start();
}

function stopHighlightLevels(): void {
  zoteroHighlightMenu?.stop();
  zoteroHighlightMenu = null;
  highlightPin?.stop();
  highlightPin = null;
}

// ---- The whole sentence on screen -----------------------------------------
//
// The PDF controller owns follow intent (#90); sentence-in-view retains
// the whole-sentence geometry from #83. Native state/highlight processing
// remains in place, without the native scroll-event-based unlock.

function startSentenceInView(): void {
  stopSentenceInView();
  const deps: SentenceInViewDeps = {
    resuming: (reader) => followResumeGuard?.resuming(reader) ?? false,
    mode: () => autoScrollMode(prefs.get(PREF_PREFIX + 'readAloud.autoScrollMode')),
    line: () => readingLine(prefs.get(PREF_PREFIX + 'readAloud.readingLine'), DEFAULTS.readAloud.readingLine),
    intents: followIntents,
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    // What the reader hands an exported function arrives behind Xray wrappers (see highlight-style.ts)
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    // The scroll options are built in this sandbox; the container's scrollTo reads a foreign dictionary as empty
    cloneInto: (container: any, value) => {
      const win = container?.ownerDocument?.defaultView;
      return win ? Components.utils.cloneInto(value, win) : value;
    },
    isDead: (value) => Components.utils.isDeadWrapper(value),
    // Only a real word is followed; the whole-segment stand-in of a wordless voice is not one
    wordTiming: (reader) => highlightStyling?.wordTiming(reader) ?? 'none',
    // Scroll at every line (#157): lines only of a word the Word switch draws, the first awaited only of real timings
    segmentTiming: (reader, segment) => highlightStyling?.segmentTiming(reader, segment) ?? 'none',
    wordShown: () => readHighlightLevels(prefs).word,
    // A docked bar lies over the document's edge (#135)
    covered: (frame, box) => pluginPlayer?.covered(frame, box) ?? { top: 0, bottom: 0 },
    floatingPanel: frame => pluginPlayer?.floatingPanel(frame),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  };
  sentenceInView = createSentenceInView(deps);
  domFollowing = createDOMFollow({
    ...deps,
    pdfReady: reader => sentenceInView?.attach(reader),
    attachHighlight: reader => highlightStyling?.attach(reader),
    epubWordPosition: (reader, helper, state) => highlightStyling?.epubWordPosition(reader, helper, state),
  });
  followResumeGuard = createResumeGuard({ ...deps, beforeResume: pullBeforePlay });
  // One walk per module: one module's throw on a reader does not keep the next one off it
  eachReader((reader) => followResumeGuard?.attach(reader));
  eachReader((reader) => sentenceInView?.attach(reader));
  eachReader((reader) => domFollowing?.attach(reader));
  // The Word switch too: at every line, it decides between lines and sentences (#157)
  autoScrollObservers = ['readAloud.autoScrollMode', 'readAloud.readingLine', 'highlight.word'].map((name) => Zotero.Prefs.registerObserver(`zotero-tts.${name}`, () => {
    sentenceInView?.refresh();
    domFollowing?.refresh();
  }));
}

function stopSentenceInView(): void {
  for (const observer of autoScrollObservers) Zotero.Prefs.unregisterObserver(observer);
  autoScrollObservers = [];
  domFollowing?.dispose();
  domFollowing = null;
  followResumeGuard?.dispose();
  followResumeGuard = null;
  sentenceInView?.dispose();
  sentenceInView = null;
}

// ---- Start at a sentence's opening character -------------------------------

function startSelectionStart(): void {
  selectionStart?.dispose();
  selectionStart = createSelectionStart({
    cloneInto: (value, target) => Components.utils.cloneInto(value, target),
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    error: (e) => Zotero.logError(e),
  });
  eachReader((reader) => selectionStart?.attach(reader));
}

function startSegmentPreparation(): void | Promise<void> {
  const previous = segmentPreparation?.dispose();
  segmentPreparation = null;
  if (previous) return previous.then(installSegmentPreparation);
  installSegmentPreparation();
}

function installSegmentPreparation(): void {
  if (stopping) return;
  segmentPreparation = createSegmentPreparation({
    buildBatchedSegments,
    lazy: createLazySourcePositions(),
    failed: reader => {
      const doc = toastDoc(reader);
      if (doc) showToast(doc, t('ztts-playback-failed'), undefined, ANNOUNCEMENT_TOAST_MS);
    },
    clone: (value, target) => Components.utils.cloneInto(value, target),
    readerPromise: (reader, executor) => new reader._iframeWindow.Promise(executor),
    pdfChoices: () => ({
      markers: prefs.get(PREF_PREFIX + 'readAloud.skipPdfFootnoteMarkers') === true,
      notes: prefs.get(PREF_PREFIX + 'readAloud.skipPdfFootnotes') === true,
    }),
    skipEpubTables: () => prefs.get(PREF_PREFIX + 'readAloud.skipEpubTables') === true,
    skipEpubFigures: () => prefs.get(PREF_PREFIX + 'readAloud.skipEpubFigures') === true,
    skipPdfTables: () => prefs.get(PREF_PREFIX + 'readAloud.skipPdfTables') === true,
    skipPdfFigures: () => prefs.get(PREF_PREFIX + 'readAloud.skipPdfFigures') === true,
    epubChoices: () => ({
      markers: prefs.get(PREF_PREFIX + 'readAloud.skipEpubFootnoteMarkers') === true,
      notes: prefs.get(PREF_PREFIX + 'readAloud.skipEpubFootnotes') === true,
      citations: prefs.get(PREF_PREFIX + 'readAloud.skipEpubCitationMarkers') === true,
    }),
    copyOmissions: (value, win) => Components.utils.cloneInto(value, win),
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    error: (e) => Zotero.logError(e),
  });
  eachReader((reader) => segmentPreparation?.attach(reader));
}

// ---- A page's first line put back ------------------------------------------
//
// Zotero's document analysis can throw a page's first line out of the reading
// order when a sentence runs onto it; see read-aloud/skipped-lines.ts for how
// the structure is repaired per reader before the sentences are cut (issue #87).
// The same walk joins a paragraph Zotero cut in the middle of a sentence
// (read-aloud/paragraph-parts.ts, issue #104).

function startSkippedLines(): void {
  stopSkippedLines();
  skippedLines = createSkippedLines({
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    // The ref arrays live in the reader's structure, so they are built in its window
    cloneInto: (reader: any, value) => (reader?._iframeWindow ? Components.utils.cloneInto(value, reader._iframeWindow) : value),
    // The promise Zotero awaits is its own window's, the way read-aloud/window-interface.ts answers it
    readerPromise: (reader: any, executor) => {
      const win = reader?._iframeWindow;
      return win ? new win.Promise(executor) : new Promise(executor);
    },
    exportTo: (reader: any, fn) => (reader?._iframeWindow ? Components.utils.exportFunction(fn, reader._iframeWindow) : fn),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    enabled: () => loadSettings(prefs).readAloud.restoreSkippedLines,
    joinEnabled: () => loadSettings(prefs).readAloud.joinSplitSentences,
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  eachReader((reader) => skippedLines?.attach(reader));
}

function stopSkippedLines(): void {
  skippedLines?.dispose();
  skippedLines = null;
}

// ---- Hiding Zotero's own Local voices --------------------------------------
//
// The OS voices never pass through the remote interface; see
// read-aloud/system-voices.ts for the manager-side filter.

function startSystemVoiceHiding(): void {
  stopSystemVoiceHiding();
  systemVoiceHiding = createSystemVoiceHiding({
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  eachReader((reader) => systemVoiceHiding?.attach(reader));
}

function stopSystemVoiceHiding(): void {
  systemVoiceHiding?.dispose();
  systemVoiceHiding = null;
}

// ---- One entry per provider in the player's first dropdown -----------------
//
// The plugin's voices travel under Zotero's `local` key and are re-tagged
// per provider on the manager's voice objects, in front of the same
// _resolveVoice the hiding above shadows. See
// read-aloud/provider-tiers.ts (issue #110). Attached after the hiding on
// every reader, so its shadow is the outer one, and disposed before it, so
// the prototypes unwind in order.

function startProviderTiers(): void {
  stopProviderTiers();
  providerTiers = createProviderTiers({
    // Read per walk, not per voice: the engine and the server preset can
    // change in the pane, but loadSettings reads every preference (issue #125)
    voiceTiers: () => {
      const { localEngine } = providerNaming(loadSettings(prefs));
      return (id) => pluginVoiceTier(id, localEngine);
    },
    labels: () => providerTierLabels(loadSettings(prefs)),
    // The plugin's default voice, the second step of the stranded rule
    defaultVoice: () => readDefaultVoice(prefs)?.id ?? null,
    // The language's entry is resolved as Zotero resolves it (issue #26)
    preferredLanguages,
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  eachReader((reader) => providerTiers?.attach(reader));
}

function stopProviderTiers(): void {
  providerTiers?.dispose();
  providerTiers = null;
}

// ---- The Engine --------------------------------------------------------------
//
// Every voice of the Player plays on the plugin's own engine, behind Read
// Aloud's manager (issue #133, ADR 0005): the volume, the pauses between
// sentences, the preparing notice and the prefetch are its own, where they
// were patches on Read Aloud's engine. See read-aloud/engine/.

function startEngine(): void {
  stopEngine();
  // A level 1.11.1's 0–200 field stored above 100 is brought to 100 once,
  // before the observer is up, so the pane's field shows what plays (issue #66)
  try {
    const settled = settleVolumePref(prefs);
    if (settled) Zotero.debug(`[zotero-tts] volume settled to ${settled.to} from ${settled.from}`);
  } catch (e) {
    Zotero.logError(e);
  }
  engine = createEngine({
    // A CoreAudio device switch can deadlock Gecko's synchronous latency query (#691).
    useOutputLatency: Zotero.isMac === false,
    canAdoptStart: (reader, id, language) => {
      const choice = readAloudMemory?.choice(reader);
      return !!choice && matchesVoiceChoice(choice, id, language);
    },
    beforeSkip: followIntents.request,
    followSkip: reader => {
      if (followIntents.mode(reader) !== 'M') locateReadingPosition(reader, false);
    },
    pdfChoices: () => ({
      markers: prefs.get(PREF_PREFIX + 'readAloud.skipPdfFootnoteMarkers') === true,
      notes: prefs.get(PREF_PREFIX + 'readAloud.skipPdfFootnotes') === true,
    }),
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    cloneInto: (value, target) => Components.utils.cloneInto(value, target),
    // The stretch reads every sample many times: a copy on this side, not the reader window's wrapper
    toLocal: (value) => Components.utils.cloneInto(value, globalThis),
    audioSource: (reader) => (reader && typeof reader === 'object' ? (readerSources.get(reader) ?? null) : null),
    isPluginVoice: (id) => decodeVoiceId(id) !== null,
    // Read at every boundary, never cached: the pane applies at once (issue #44)
    pauses: () => pauseSettingsOf(loadSettings(prefs).readAloud),
    // Read at every start, so a change applies from the next sentence (issue #166)
    prefetch: () => prefetchOf(loadSettings(prefs).readAloud),
    volume: () => loadSettings(prefs).readAloud.volume,
    notice: (reader, kind) => voiceNotices?.playback(reader, kind),
    refused: (reader, refusal) => void zoteroRefusals.refused(reader, refusal).catch((e: unknown) => Zotero.logError(e)),
    error: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  eachReader((reader) => engine?.attach(reader));
  // The pane's field and the volume keys both write the pref; this is the one path from it to the sound (issue #62)
  volumeObserver = Zotero.Prefs.registerObserver(VOLUME_OBSERVER, () => engine?.setVolume(loadSettings(prefs).readAloud.volume));
}

/** A disable or uninstall hands every paused reading back to Read Aloud's own engine; an update leaves it to the successor. */
function stopEngine(reason?: number): void {
  if (volumeObserver !== null) {
    try {
      Zotero.Prefs.unregisterObserver(volumeObserver);
    } catch (e) {
      Zotero.logError(e);
    }
    volumeObserver = null;
  }
  engine?.dispose({ handBack: reason === ADDON_DISABLE || reason === ADDON_UNINSTALL });
  engine = null;
}

// ---- Voice switching --------------------------------------------------------
//
// A voice picked while a document is read hands over at a word or the next
// sentence instead of restarting it (issues #95, #108); see
// read-aloud/engine/voice-pick.ts. The notices it and the Engine show share
// one toast per reader (ui/voice-notice.ts).

function startVoicePick(): void {
  stopVoicePick();
  voiceNotices = createVoiceNotices({
    document: toastDoc,
    playbackMessage: kind => kind === 'preparing' ? t('ztts-playback-preparing') : t('ztts-playback-failed'),
    // The voice reading and the voice being prepared, a line each (issue #225)
    message: (kind, voice, reading) => kind === 'preparing'
      ? (reading ? `${t('ztts-voice-reading', { voice: reading })}\n` : '') + t('ztts-voice-preparing', { voice })
      : kind === 'failed' ? t('ztts-voice-failed', { voice })
      : kind === 'called-off' ? t('ztts-voice-called-off', { voice })
      // An entry or language picked picks no voice (issue #224)
      : kind === 'paused' ? t('ztts-voice-paused-choose')
      : kind === 'choose' ? t('ztts-voice-choose')
      : t('ztts-voice-unavailable'),
  });
  playerVoiceList = createPlayerVoiceList({
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: value => Components.utils.waiveXrays(value),
    isDead: value => Components.utils.isDeadWrapper(value),
    error: error => Zotero.logError(error),
  });
  eachReader((reader) => playerVoiceList?.attach(reader));
  if (!engine) return;
  voicePick = createVoicePick({
    engine,
    favorites: () => parseFavoriteVoices(loadSettings(prefs).readAloud.favoriteVoices),
    catalogLoading: reader => Object.values(liveVoiceList?.catalog(reader)?.sources ?? {}).includes('loading'),
    newAbortController: reader => new reader._window.AbortController(),
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: value => Components.utils.waiveXrays(value),
    isDead: value => Components.utils.isDeadWrapper(value),
    error: error => Zotero.logError(error),
    debug: message => Zotero.debug(`[zotero-tts] ${message}`),
    // Every argument as it comes: the voice reading, the fourth, was dropped here once (issue #225)
    notice: (...args) => voiceNotices?.notice(...args),
  });
  eachReader((reader) => voicePick?.attach(reader));
}

function stopVoicePick(): void {
  voicePick?.dispose();
  voicePick = null;
}

function startLiveVoiceList(): void {
  stopLiveVoiceList();
  readingStart = createReadingStart({
    ownsCatalog,
    playbackRequested: followIntents.request,
    refuseFailedStart: reader => pluginPlayer?.refuseFailedStart(reader) ?? false,
    needsVoice: reader => voicePick?.needsVoice(reader) ?? false,
    choice: reader => readAloudMemory?.choice(reader) ?? null,
    catalog: reader => liveVoiceList?.catalog(reader) ?? null,
    readers: liveReaders,
    cancelResume: reader => followResumeGuard?.cancel(reader),
    resuming: reader => followResumeGuard?.pending(reader) ?? false,
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: waived,
    cloneForReader: (reader: any, value) => Components.utils.cloneInto(value, reader._iframeWindow),
    isDead: isDeadWrapper,
    report: (reader, problem) => {
      const doc = toastDoc(reader);
      if (doc) showToast(doc, startProblemText(reader, problem), undefined, ANNOUNCEMENT_TOAST_MS);
    },
    error: e => Zotero.logError(e),
  });
  const lists = createLiveVoiceList({
    readers: () => Zotero.Reader._readers ?? [],
    stage: reader => Components.utils.cloneInto({}, reader._iframeWindow),
    voiceTiers: () => {
      const { localEngine } = providerNaming(loadSettings(prefs));
      return id => pluginVoiceTier(id, localEngine);
    },
    protectedVoices: readingImpact.protectedVoices,
    // The plugin's list is asked for whether or not Zotero is signed in (issue #130)
    ownsInterface: reader => hijackPatched.has(reader),
    source: reader => readerSources.get(reader),
    engine: () => engine,
    savedVoice: reader => readAloudMemory?.choice(reader)?.id ?? null,
    catalogChanged: reader => readingStart?.catalogChanged(reader),
    ended: reader => { readingStart?.cancel(reader); settingsSyncTransport?.poke('player-close'); },
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: waived,
    promise: (reader, job) => new reader._iframeWindow.Promise((resolve: () => void, reject: (e: unknown) => void) => job.then(resolve, reject)),
    isDead: value => Components.utils.isDeadWrapper(value),
    error: e => Zotero.logError(e),
  });
  liveVoiceList = lists;
  eachReader((reader) => lists.attach(reader));
  let queued = false;
  const changed = () => {
    lists.invalidate();
    if (queued) return;
    queued = true;
    void Promise.resolve().then(async () => {
      queued = false;
      if (liveVoiceList === lists) await lists.refresh();
    }).catch(e => Zotero.logError(e));
  };
  requestVoiceListRefresh = changed;
  for (const key of Object.keys(flattenSettings(loadSettings(prefs))).filter(editsPlayerList)) {
    liveListObservers.push(Zotero.Prefs.registerObserver('zotero-tts.' + key, () => {
      for (const tier of ZOTERO_TIERS) {
        if (key === `zotero-${tier}.enabled`) zoteroRefusals.invalidate(tier);
      }
      const settings = flattenSettings(loadSettings(prefs));
      if (key === 'readAloud.favoriteVoices' && settings['readAloud.favoritesOnly'] !== true) return;
      const section = key.slice(0, key.indexOf('.'));
      if (key === 'openrouter.includeOwn' && settings['openrouter.model']) return;
      const routerUsesFishKey = key === 'fish.apiKey' && settings['openrouter.enabled'] &&
        !settings['openrouter.model'] && settings['openrouter.includeOwn'];
      if (!routerUsesFishKey && !key.startsWith('readAloud.') && !key.endsWith('.enabled') && settings[section + '.enabled'] !== true) return;
      changed();
    }));
  }
}
function stopLiveVoiceList(): void {
  readingStart?.dispose();
  readingStart = null;
  requestVoiceListRefresh = null;
  for (const token of liveListObservers.splice(0)) Zotero.Prefs.unregisterObserver(token);
  liveVoiceList?.dispose();
  liveVoiceList = null;
}

function startTextSettings(): void {
  stopTextSettings();
  textSettings = createTextSettings({
    getEnabled: () => loadSettings(prefs).readAloud.stripAngleBrackets,
    getPairs: () => loadSettings(prefs).readAloud.bracketPairs,
    exportFunction: (fn, target) => Components.utils.exportFunction(fn, target),
    waiveXrays: (value) => ((value && typeof value === 'object') || typeof value === 'function' ? Components.utils.waiveXrays(value) : value),
    isDead: (value) => Components.utils.isDeadWrapper(value),
    error: (e) => Zotero.logError(e),
  });
  eachReader((reader) => textSettings?.attach(reader));
}

function stopTextSettings(): void {
  textSettings?.dispose();
  textSettings = null;
}

// ---- Replacements (issue #237) ----------------------------------------------
//
// Text the voice says in place of a document's text: the document's rows,
// then the global ones, each in order (core/replacements.ts, ADR 0023). A
// list with a regular expression runs in a worker under a time limit
// (read-aloud/replacement-runner.ts, ADR 0024). An edit reaches a reading
// in progress as a voice switch would (read-aloud/replacement-refresh.ts).
// The two windows are chrome documents of a package registered per
// instance, as the Player's resource name is, so an in-place upgrade never
// opens the old build's markup.

const documentReplacements = createDocumentReplacements(prefs, Date.now, e => Zotero.logError(e));
function observeCommittedSetting(name: string, handler: () => void): symbol {
  return Zotero.Prefs.registerObserver(name, documentReplacements.observe(name, handler));
}
let replacementRunner: ReplacementRunner | null = null;
let replacementRefresh: ReplacementRefresh | null = null;
let replacementChrome: { destruct(): void } | null = null;
let replacementWindows = '';
let replacementObservers: symbol[] = [];
let replacementRefreshTimer: ReturnType<typeof setTimeout> | undefined;
/** Per reader, the rows that last ran out of time on a sentence: the Player's ! and the window's red rows, until the next edit. */
let replacementSlow = new WeakMap<object, { scope: ReplacementScope; row: Replacement }[]>();

const TUTORIAL_URL = 'https://xujialiu.github.io/Zotero-OpenReader/tutorials/replacements';

function replacementDocumentKey(reader: any): string | null {
  try {
    return documentVoiceKey(reader);
  } catch {
    return null;
  }
}

/** The reader's rows in the order they apply, and how many of them are the document's. */
function readerReplacements(reader: any): { rows: Replacement[]; documentCount: number } {
  const enabled = replacementSwitches(prefs);
  const mine = enabled.document ? documentReplacements.rows(replacementDocumentKey(reader)) : [];
  const global = enabled.global ? readGlobalReplacements(prefs) : [];
  return { rows: [...mine, ...global], documentCount: mine.length };
}

/** The replaced spans of a Segment's text for this reader; a row that ran out of time is remembered for the Player. */
function replacementsFor(reader: any, text: string, range?: ReplacementRange): RunResult | Promise<RunResult> {
  const runner = replacementRunner;
  const { rows, documentCount } = readerReplacements(reader);
  if (!runner || !rows.length) return { spans: [], skipped: [] };
  const warnings = replacementSlow;
  const note = (result: RunResult): RunResult => {
    if (warnings === replacementSlow && result.timedOut?.length && reader && typeof reader === 'object') {
      const slow = replacementSlow.get(reader) ?? [];
      for (const index of result.timedOut) {
        const entry = { scope: (index < documentCount ? 'document' : 'global') as ReplacementScope, row: rows[index] };
        if (entry.row && !slow.some((s) => s.scope === entry.scope && sameReplacement(s.row, entry.row))) slow.push(entry);
      }
      replacementSlow.set(reader, slow);
    }
    return result;
  };
  const result = runner.run(text, rows, range);
  return result instanceof Promise ? result.then(note) : note(result);
}

/** Scope metadata, never inferred from a voice's locale or from an unknown document. */
function readerCleaningContext(reader: any, requestedVoiceId?: string): TextCleaningContext {
  const context: TextCleaningContext = {};
  try {
    const item = reader?.itemID ? Zotero.Items.get(reader.itemID) : null;
    const mime = item?.attachmentContentType;
    if (mime === 'application/pdf') context.documentType = 'pdf';
    else if (mime === 'application/epub+zip') context.documentType = 'epub';
    else if (mime === 'text/html' || mime === 'application/xhtml+xml') context.documentType = 'snapshot';
    const manager = readAloudManager(reader);
    const id = requestedVoiceId ?? engine?.session(reader)?.voice?.id ?? manager?.selectedVoiceID ?? '';
    context.provider = decodeVoiceId(id)?.provider;
    if (!context.provider) {
      const voices = manager?._allVoices;
      for (let i = 0; i < (voices?.length ?? 0); i++) {
        if (voices[i]?.id !== id) continue;
        const tier = voices[i].tier;
        if (tier === 'standard') context.provider = 'zotero-standard';
        else if (tier === 'premium') context.provider = 'zotero-premium';
        break;
      }
    }
  } catch {
    // Dead or unavailable metadata never broadens a restricted rule's scope.
  }
  return context;
}

/** The same preparation as getAudio/forget; capture reader state before the worker's await. */
async function preparedSpeechFor(reader: any, segment: string | SpeechSegment, voiceId?: string) {
  const input = snapshotSpeechSegment(segment);
  const strip = textSettings?.enabled(reader) ?? loadSettings(prefs).readAloud.stripAngleBrackets;
  const pairs = textSettings?.pairs(reader) ?? loadSettings(prefs).readAloud.bracketPairs;
  const context = readerCleaningContext(reader, voiceId);
  const { spans } = await replacementsFor(reader, input.openReaderOriginal ?? input.text, replacementRange(input));
  return { ...prepareEditedSpeech(input, spans, { stripBrackets: strip, bracketPairs: pairs, context }), context };
}

async function replacementSpeechText(reader: any, text: string | SpeechSegment): Promise<string> {
  return (await preparedSpeechFor(reader, text)).text;
}

/** Switch changes always refresh. An edit to an inactive list cannot change the speech. */
function scheduleReplacementRefresh(edited?: ReplacementScope): void {
  if (edited && !replacementSwitches(prefs)[edited]) return;
  replacementSlow = new WeakMap();
  if (replacementRefreshTimer !== undefined) clearTimeout(replacementRefreshTimer);
  replacementRefreshTimer = setTimeout(() => {
    replacementRefreshTimer = undefined;
    eachReader((reader) => {
      void replacementRefresh?.refresh(reader).catch((e) => Zotero.logError(e));
    });
  }, 50);
}

function startReplacements(rootURI: string): void {
  stopReplacements();
  const startup = Components.classes['@mozilla.org/addons/addon-manager-startup;1'].getService(Components.interfaces.amIAddonManagerStartup);
  const name = 'zotero-tts-' + interfaceInstanceToken;
  replacementChrome = startup.registerChrome(Services.io.newURI(rootURI + 'manifest.json'), [['content', name, 'content/']]);
  replacementWindows = `chrome://${name}/content/`;
  replacementRunner = createReplacementRunner({
    // The Player's resource substitution serves the worker's script (ADR 0024)
    createWorker: () => new Worker(`resource://${playerResourceName}/replacements-worker.js`) as unknown as WorkerLike,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    log: (e) => Zotero.logError(e instanceof Error ? e : new Error(String((e as any)?.message ?? e))),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  replacementRefresh = createReplacementRefresh({
    session: (reader) => engine?.session(reader) ?? null,
    speechText: (reader, segment) => preparedSpeechFor(reader, segment),
    log: (e) => Zotero.logError(e),
    debug: (message) => Zotero.debug('[zotero-tts] ' + message),
  });
  replacementObservers = [
    observeCommittedSetting('zotero-tts.' + GLOBAL_REPLACEMENTS_KEY, () => scheduleReplacementRefresh('global')),
    observeCommittedSetting(DOCUMENT_REPLACEMENTS_CHANGED, () => scheduleReplacementRefresh('document')),
    Zotero.Prefs.registerObserver('zotero-tts.readAloud.globalReplacementsEnabled', () => scheduleReplacementRefresh()),
    Zotero.Prefs.registerObserver('zotero-tts.readAloud.documentReplacementsEnabled', () => scheduleReplacementRefresh()),
  ];
}

function stopReplacements(): void {
  for (const token of replacementObservers) Zotero.Prefs.unregisterObserver(token);
  replacementObservers = [];
  if (replacementRefreshTimer !== undefined) clearTimeout(replacementRefreshTimer);
  replacementRefreshTimer = undefined;
  replacementRunner?.dispose();
  replacementRunner = null;
  replacementRefresh = null;
  try {
    replacementChrome?.destruct();
  } catch (e) {
    Zotero.logError(e);
  }
  replacementChrome = null;
  replacementWindows = '';
}

/** The selected text of a reader's view, if any: a new row's text. */
function readerSelectionText(reader: any): string {
  try {
    const state = reader?._internalReader?._state;
    const popup = state?.primaryViewSelectionPopup ?? state?.secondaryViewSelectionPopup;
    const text = popup?.annotation?.text;
    return typeof text === 'string' ? text.trim() : '';
  } catch {
    return '';
  }
}

/** The title the window names a reader's document by. */
function readerDocumentTitle(reader: any): string {
  try {
    const item = reader?.itemID ? Zotero.Items.get(reader.itemID) : null;
    const parent = item?.parentItem;
    return String((parent ?? item)?.getDisplayTitle?.() ?? reader?.title ?? '');
  } catch {
    return '';
  }
}

/** The replacements window over `parent`: a reader's document and the global rows, or (no reader) the global rows alone. */
function openReplacements(parent: any, reader: any | null): void {
  if (!replacementWindows) return;
  const key = replacementDocumentKey(reader);
  // A document the plugin cannot name keeps no rows of its own: the global ones only
  if (!key) reader = null;
  const zh = String(Zotero.locale ?? '').toLowerCase().startsWith('zh');
  openReplacementsDialog(parent, {
    base: replacementWindows,
    save: result => documentReplacements.saveLists({
      global: result.changed.global ? result.global : undefined,
      document: result.changed.document && key && result.document ? { id: key, rows: result.document } : undefined,
    }),
    validateRegex: row => replacementRunner?.validate(row) ?? Promise.resolve({ reason: 'check' }),
    launchURL: (url) => Zotero.launchURL(url),
    log: (e) => Zotero.logError(e),
  }, {
    document: reader && key ? { title: readerDocumentTitle(reader), rows: documentReplacements.rows(key) } : null,
    global: readGlobalReplacements(prefs),
    enabled: replacementSwitches(prefs),
    prefill: reader ? readerSelectionText(reader) : '',
    slow: reader ? replacementSlow.get(reader) ?? [] : [],
    tutorialURL: TUTORIAL_URL + (zh ? '.zh.html' : '.html'),
  });
}

/**
 * Gecko's Fluent globals — L10nRegistry and L10nFileSource — from the scope
 * Zotero's own modules run in (issue #64): the plugin sandbox is handed
 * Localization only, and xpcom/plugins.js reaches these two as bare
 * globals of that scope. Throws when they are not there, so the step that
 * needs them is reported instead of failing quietly.
 */
function fluentGlobals(): { L10nRegistry: any; L10nFileSource: any } {
  const scope = Components.utils.getGlobalForObject(Zotero);
  if (typeof scope?.L10nRegistry?.getInstance !== 'function' || typeof scope?.L10nFileSource?.createMock !== 'function') {
    throw new Error('zotero-tts: the Fluent registry is not reachable from the plugin scope');
  }
  return scope;
}

let ownStringsInstalled = false;

/** Registers the plugin's own copy of its Fluent file (core/l10n-source.ts, issue #64), read from the xpi's locale/ directory. */
async function installOwnStrings(rootURI: string): Promise<void> {
  const { L10nRegistry, L10nFileSource } = fluentGlobals();
  const report = await installOwnSource({
    registry: L10nRegistry.getInstance(),
    createMock: (name, metasource, locales, prePath, files) => {
      // A late locale read must never replace the successor's registry entry.
      if (stopping) throw new Error('OpenReader startup cancelled');
      return L10nFileSource.createMock(name, metasource, locales, prePath, files);
    },
    resolveLocale: (locale, available) => Zotero.Utilities.Internal.resolveLocale(locale, available, { silent: true }),
    readFile: (locale) => Zotero.File.getResourceAsync(`${rootURI}locale/${locale}/${FTL_FILE}`),
    zoteroLocales: Array.from(Services.locale.availableLocales as Iterable<string>),
    fileName: FTL_FILE,
    warn: (message) => Zotero.debug(`[zotero-tts] ${message}`),
  });
  ownStringsInstalled = true;
  Zotero.debug(`[zotero-tts] own strings source ${report.updated ? 'replaced' : 'registered'}: ${report.locales.join(', ')} for ${report.entries} Zotero locales`);
}

function removeOwnStrings(): void {
  if (!ownStringsInstalled) return;
  ownStringsInstalled = false;
  try {
    unregisterOwnSource(fluentGlobals().L10nRegistry.getInstance());
  } catch (e) {
    Zotero.logError(e);
  }
}

let paneRegistered = false;

async function startPrefsPane(rootURI: string, id: string, version: string): Promise<void> {
  // Host registration can outlive even the bounded shutdown wait (#520).
  // The ID is shared across builds. Finish any late removal before the
  // successor registers, so it cannot lose its pane to that cleanup.
  const task = Promise.resolve(Zotero.ZoteroTTSPendingPane).then(async () => {
    if (stopping) return;
    await registerPrefsPane(rootURI, id, version);
    if (stopping) unregisterPrefsPane();
    else paneRegistered = true;
  });
  const released = task.catch(() => {});
  Zotero.ZoteroTTSPendingPane = released;
  try {
    await task;
  } finally {
    if (Zotero.ZoteroTTSPendingPane === released) Zotero.ZoteroTTSPendingPane = undefined;
  }
}

async function startup({ id, version, rootURI }: StartupParams): Promise<void> {
  pluginVersion = version;
  settingsReady = false;
  // Each step on its own (core/startup-steps.ts): a Zotero internal that
  // moved, a pane id already taken, a database that will not open — any of
  // them costs what that step installs and nothing else, lands in the
  // error console, and shows in diagnostics.startup() (issue #25: the pane
  // was the one unguarded call, and its failure took everything down)
  starting = runStartupSteps(
    [
      // First, so every later step's strings resolve: a sync Localization
      // over the plugin's own Fluent file, which Zotero registered before
      // calling startup (core/l10n.ts, issue #30). Without it t() shows ids.
      ['strings', () => setMessageSource(new Localization([FTL_FILE], true))],
      // Then the plugin's own copy of that file in the registry
      // (core/l10n-source.ts, issue #64): a reload's disable tail deletes
      // Zotero's shared entry after this instance has started, and ours is
      // what the pane, t() and the rest of the settings window read then
      ['own strings source', () => installOwnStrings(rootURI)],
      // Complete the move before any reader or transport observes settings.
      // After a failed write leave the source intact for the next startup.
      ['Compatible account', () => {
        compatibleMigration = migrateCompatible(storedPrefs);
        migrateMiMoChoices(storedPrefs);
        settingsReady = true;
      }],
      ['shortcut conflicts', () => { settleShortcutConflicts(prefs); }],
      // Before anything rewrites memory and before the sync listens (issue #82).
      [
        'global speed',
        () => {
          const speed = migrateGlobalSpeed(prefs);
          if (speed !== null) Zotero.debug(`[zotero-tts] the global speed is now its own setting: ${speed}`);
        },
      ],
      [
        'legacy provider setting',
        () => {
          if (migrateLegacyProviderPref(prefs)) Zotero.debug('[zotero-tts] migrated the single-provider setting');
        },
      ],
      // Before the sync and the server backup start, so a profile that
      // already used the folder keeps using it (issue #173)
      [
        'WebDAV folder switch',
        () => {
          if (migrateWebDAVFolderSwitch(prefs)) Zotero.debug('[zotero-tts] the WebDAV folder is on: its address was already set');
        },
      ],
      // Also before the sync starts: a folder set up with the positions
      // sync off keeps it off under the new default
      [
        'Reading positions sync default',
        () => {
          if (migrateSyncPositionsDefault(prefs)) Zotero.debug('[zotero-tts] the reading positions sync stays off: it was off with the folder set up');
        },
      ],
      // Before the settings pane and the sync: the free switch's Off reads
      // on as the paid model (issue #182)
      [
        'Fish Audio model',
        () => {
          if (migrateFishFreeOnly(prefs)) Zotero.debug('[zotero-tts] Fish Audio reads with s2.1-pro: the free-model switch was off');
        },
      ],
      ['Compatible migration notice', () => showMigrationNotice(Zotero.getMainWindow())],
      ['settings pane', () => settingsReady ? startPrefsPane(rootURI, id, version) : undefined],
      ['plugin player', () => {
        // Gecko retains resource stylesheet/script caches across in-place upgrades.
        playerResourceName = 'zotero-tts-player-' + interfaceInstanceToken;
        playerResources = Services.io.getProtocolHandler('resource')
          .QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler);
        playerResources.setSubstitutionWithFlags(
          playerResourceName, Services.io.newURI(rootURI + 'content/'),
          Components.interfaces.nsISubstitutingProtocolHandler.ALLOW_CONTENT_ACCESS,
        );
        pluginPlayer = createPluginPlayer({
          emptyCatalog: reader => emptyCatalogReason(loadSettings(prefs), readerSignedIn(reader), liveVoiceList?.catalog(reader) ?? null),
          offerSettings: (reader, message, confirm, cancel) => {
            const player = pluginPlayer;
            setTimeout(() => {
              if (!player || pluginPlayer !== player || readerGone(reader, isDeadWrapper)) return;
              const win = reader._window ?? Zotero.getMainWindow();
              if (!win || win.closed) return;
              void askPaneQuestion(win.document, message, { confirm, cancel }, text => {
                const ps = Services.prompt;
                const flags = ps.BUTTON_POS_0 * ps.BUTTON_TITLE_IS_STRING + ps.BUTTON_POS_1 * ps.BUTTON_TITLE_CANCEL + ps.BUTTON_POS_1_DEFAULT;
                return ps.confirmEx(win, 'OpenReader', text, flags, confirm, null, null, null, { value: false }) === 0;
              }).then(open => {
                if (open && pluginPlayer === player) Zotero.Utilities.Internal.openPreferences('zotero-tts-pane');
              }).catch(error => Zotero.logError(error));
            }, 0);
          },
          uri: `resource://${playerResourceName}/player.html`,
          iconURI: `resource://${playerResourceName}/icons/favicon@0.5x.png`,
          exportResize: (target, callback) => { Components.utils.exportFunction(callback, Components.utils.waiveXrays(target), { defineAs: 'zttsResizePreview' }); },
          exportFloating: (target, move) => {
            const win = Components.utils.waiveXrays(target);
            Components.utils.exportFunction(move, win, { defineAs: 'zttsMovePreview' });
          },
          exportMenu: (target, place) => { Components.utils.exportFunction(place, Components.utils.waiveXrays(target), { defineAs: 'zttsPlaceMenu' }); },
          exportLayout: (target, change) => { Components.utils.exportFunction(change, Components.utils.waiveXrays(target), { defineAs: 'zttsSwitchLayout' }); },
          renderLayout: (target, layout) => {
            const win = Components.utils.waiveXrays(target);
            if (typeof win.zttsSetLayout !== 'function') return false;
            Reflect.apply(win.zttsSetLayout, win, [layout]);
            return true;
          },
          closeMenu: (target) => {
            const win = Components.utils.waiveXrays(target);
            if (typeof win.zttsClosePopover === 'function') Reflect.apply(win.zttsClosePopover, win, []);
          },
          prefs,
          snapshot: (reader) => playerController.snapshot(reader),
          command: (reader, action, value) => playerController.command(reader, action, value),
          strings: playerStrings,
          exportCommand: (target, command) => { Components.utils.exportFunction(command, Components.utils.waiveXrays(target), { defineAs: 'zttsCommand' }); },
          update: (target, json) => {
            const win = Components.utils.waiveXrays(target);
            if (typeof win.zttsUpdate !== 'function') return false;
            Reflect.apply(win.zttsUpdate, win, [json]); return true;
          },
          watchSettings: (changed) => {
            const names = ['readAloud.playerLayout'];
            const tokens = names.map(name => Zotero.Prefs.registerObserver('zotero-tts.' + name, () => { changed(); sentenceInView?.refresh(); domFollowing?.refresh(); }));
            return () => { for (const token of tokens) Zotero.Prefs.unregisterObserver(token); };
          },
          notice: (reader, message) => { const doc = toastDoc(reader); if (doc) showToast(doc, message); },
          listenKeys: (reader, target) => {
            readAloudShortcuts?.listen(target, () => reader, { isEditable: event => isEditableTarget(event.target) || !!(event.target as any)?.ownerDocument?.querySelector('.popover') });
            return () => { if (!Components.utils.isDeadWrapper(target)) readAloudShortcuts?.unlisten(target); };
          },
          dead: (value) => Components.utils.isDeadWrapper(value),
          error: (error) => Zotero.logError(error),
        });
        eachReader((reader) => pluginPlayer?.attach(reader));
      }],
      // After the Player: its resource name serves the worker's script (ADR 0024)
      ['replacements', () => startReplacements(rootURI)],
      ['HTML document compatibility', startDocumentCompatibility],
      ['Read Aloud memory', startReadAloudMemory],
      // Awaited: the database rows must be in memory before the sampler and
      // the resume path run; open-failure is handled inside (in-memory mode)
      ['reading-position store', startPositionTracking],
      ['settings auto-upload', () => { if (settingsReady) startSettingsAutoUpload(); }],
      ['settings sync', () => { if (settingsReady) startSettingsSync(); }],
      ['highlight levels', startHighlightLevels],
      ['highlight colors', startHighlightStyling],
      ['sentence in view', startSentenceInView],
      ['skipped lines', startSkippedLines],
      ['selection start', startSelectionStart],
      ['segment preparation', startSegmentPreparation],
      [
        'system speech helper',
        () => {
          startSpeechBackend();
          // Nothing waits on the sweep; a crash's leftovers are not urgent
          void sweepSpeechFiles().catch((e) => Zotero.debug('[zotero-tts] temp sweep skipped: ' + e));
        },
      ],
      ['system-voice hiding', startSystemVoiceHiding],
      ['provider entries in the player', startProviderTiers],
      ['the Engine', startEngine],
      ['live voice choices', startLiveVoiceList],
      ['speech text settings', startTextSettings],
      ['voice switching', startVoicePick],
      ['Read Aloud hook', startHijack],
      ['Read Aloud shortcuts', () => startReadAloudShortcuts(id)],
    ],
    (name, e) => {
      Zotero.logError(e);
      Zotero.debug(`[zotero-tts] failed to install the ${name}: ${e}`);
    },
    () => stopping,
  );
  try {
    startupReport = await starting;
  } finally {
    starting = null;
  }
  if (stopping) return;
  const { failed } = startupReport;
  Zotero.debug(failed.length ? `[zotero-tts] started without the ${failed.join(', ')}` : '[zotero-tts] started');
}

async function shutdown(reason?: number): Promise<void> {
  stopping = true;
  // No controller exists yet for the Engine to pause during an update.
  epubUpgrade?.cancelPending();
  segmentPreparation?.cancelPending();
  // A Disable may overtake startup at any await (#520). Let the current
  // step release its resources before teardown, even if it rejects. A
  // stalled open must not keep Zotero waiting for the database forever.
  if (starting) {
    try {
      await withTimeout(starting, STORE_SHUTDOWN_TIMEOUT_MS, () => new Error('OpenReader startup still pending at shutdown'));
    } catch (error) { Zotero.logError(error); }
  }
  zoteroRefusals.invalidate();
  stopNativeAudioSharing();
  const handBack = reason === ADDON_DISABLE || reason === ADDON_UNINSTALL;
  if (handBack) {
    // Closing the Player preserves the Position without implicitly reading in a new, possibly metered voice.
    try { positionSync?.sample(); } catch (error) { Zotero.logError(error); }
    liveVoiceList?.prepareHandBack();
  }
  // An upgrade leaves Zotero's own player hidden for the successor; a disable hands it back (ADR 0007)
  pluginPlayer?.dispose({ handBack });
  pluginPlayer = null;
  if (playerResourceName) playerResources?.setSubstitution(playerResourceName, null);
  playerResources = null;
  playerResourceName = '';
  // First: the pane goes with this instance, not with Zotero's observer,
  // which runs too late for the next instance's register on a reload (#28)
  try {
    if (paneRegistered) unregisterPrefsPane();
    paneRegistered = false;
  } catch (e) {
    Zotero.logError(e);
  }
  stopReadAloudShortcuts();
  stopVoicePick();
  // A reading pauses at its segment; the successor takes it from there (issue #133)
  stopEngine(reason);
  // Only an application quit discards the reader realm (plugins.js
  // 72–80, 122–125). Wait for a retained list alongside the final pushes.
  const quitting = reason === (typeof APP_SHUTDOWN === 'number' ? APP_SHUTDOWN : 2);
  let positions: void | Promise<void> = undefined;
  try { positions = segmentPreparation?.dispose(quitting); }
  catch (error) { Zotero.logError(error); }
  segmentPreparation = null;
  // Pending starts are cancelled. Release their _loadSDT waits before
  // the close hooks go away and the final database and sync waits begin.
  stopSkippedLines();
  if (handBack) stopReadAloudMemory();
  stopLiveVoiceList();
  voiceNotices?.dispose();
  voiceNotices = null;
  playerVoiceList?.dispose();
  playerVoiceList = null;
  if (handBack) {
    // Native discovery must not go through the plugin's disposed list or choice hooks (#217).
    stopProviderTiers();
    stopSystemVoiceHiding();
    try { restoreInterfaces({ ...interfaceWalkIO(), buildNative: nativeForOpenReader }); }
    catch (error) { Zotero.logError(error); }
  }
  // An update leaves the interface slots to the successor (#38).
  uninstallHijack?.();
  uninstallHijack = null;
  // The last pushes to the WebDAV folder run side by side, each under its
  // own bound, so a folder that stops answering holds the shutdown for one
  // bound rather than one per file (issue #219). They write different
  // files and none reads another's result. Settled, not all: one that
  // throws is logged, and the rest of the teardown still runs after all
  // three have ended.
  const pushes = await Promise.allSettled([
    ...(positions ? [positions] : []),
    stopSettingsAutoUpload(),
    // The settings sync's last push, bounded, then its observers come off (#68)
    stopSettingsSync(),
    // Awaited: the final bookmarks flush to the database and the connection
    // closes before Zotero goes on shutting down (plugins.js awaits us)
    stopPositionTracking(),
  ]);
  for (const push of pushes) if (push.status === 'rejected') Zotero.logError(push.reason);
  stopReadAloudMemory();
  stopSentenceInView();
  stopHighlightStyling();
  stopHighlightLevels();
  stopDocumentCompatibility();
  selectionStart?.dispose();
  selectionStart = null;
  stopSpeechBackend();
  // The outer shadow first, so the hiding's restore puts Zotero's own method back
  stopProviderTiers();
  stopSystemVoiceHiding();
  stopTextSettings();
  // The worker stops and the windows' chrome package goes with this instance (issue #237)
  stopReplacements();
  migrationNotice?.();
  migrationNotice = undefined;
  // The plugin's copy of its strings leaves with it; a reload's successor
  // registers its own (issue #64)
  removeOwnStrings();
  // Last: the stop line above is the one string that never goes through t()
  setMessageSource(null);
  Zotero.debug('[zotero-tts] stopped' + (reason !== undefined ? ` (reason ${reason})` : ''));
}

function onMainWindowLoad(win: any): void {
  showMigrationNotice(win);
  watchWindow(win);
}

function onMainWindowUnload(win: any): void {
  readAloudShortcuts?.unlisten(win);
  try {
    removeSpeedToast(win.document);
  } catch {
    // Window already gone
  }
}

/**
 * A diagnostics field, read behind its own guard and copied before it
 * leaves: a probe that throws on one dead object tells you nothing about
 * the rest, which is how the 2026-08-26 bug hid.
 */
function safe(fn: () => unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(fn() ?? null));
  } catch (e) {
    return String(e);
  }
}

/**
 * A per-reader diagnostic's rows, each behind its own guard (issue #143): a
 * reader whose window is gone reads `{ gone: true }`, a row that throws its
 * error, and the other readers' rows still come back.
 */
function readerRows(row: (reader: any, index: number) => unknown): unknown[] {
  return (Zotero.Reader._readers ?? []).map((r: any, index: number) => safe(() => (readerGone(r, isDeadWrapper) ? { gone: true } : row(r, index))));
}

/** A language tag named as the popup's dropdown names it, in the app's locale — what the pane hands the voice browser too. */
const appLanguageNames = (locales: readonly string[]) => languageNames(locales, { locale: Zotero.locale ?? 'en' });

/** For Tools → Developer → Run JavaScript: `Zotero.ZoteroTTS.diagnostics.highlight()` etc. */
const diagnostics = {
  compatibleMigration: () => JSON.stringify({ completed: prefs.get(COMPATIBLE_MIGRATION) === 'done', report: compatibleMigration }),
  pluginPlayer: async () => JSON.stringify(pluginPlayer?.inspect() ?? null),
  /** direction is optional; readerIndex makes fixture checks independent of tab routing. */
  voiceSwitch(direction?: -1 | 1, readerIndex?: number): string {
    if (direction === -1 || direction === 1) {
      const win = Zotero.getMainWindow();
      const reader = readerIndex === undefined
        ? pickReader(liveReaders(), win, win?.Zotero_Tabs?.selectedID ?? null, (r: any) => isSpeaking(readAloudManager(r)))
        : Zotero.Reader._readers?.[readerIndex];
      if (reader && !readerGone(reader, isDeadWrapper)) voicePick?.step(reader, direction);
    }
    // v2: the old voice asks for nothing new while a switch is pending; skips and jumps keep it (issue #163)
    // v3: an entry or language pick is a draft with no voice (issue #224), and the Player shows a pending switch's voice (issue #225)
    // v4: the preparation asks for requests-at-once sentences at once (`atOnce`, `slowestMs`), and a cut at a word waits until the next sentence can be in time (`wordDecision: 'next-sentence-late'`, issue #226)
    const player = (reader: any) => {
      try {
        const state = playerController.snapshot(reader);
        return { provider: state.provider, locale: state.locale, voice: state.voice, chooseVoice: state.chooseVoice };
      } catch (e) {
        return String(e);
      }
    };
    return JSON.stringify({ mechanism: 'engine-handoff-v4', bindings: {
      previous: loadSettings(prefs).shortcuts.previousVoice, next: loadSettings(prefs).shortcuts.nextVoice,
    }, readers: readerRows((reader, index) => ({ index, selected: readAloudManager(reader)?.selectedVoiceID ?? null,
      paused: readAloudManager(reader)?.paused ?? null, player: player(reader),
      handoff: voicePick?.inspect(reader) ?? null })) }, null, 2);
  },
  /** Cache reuse and, on request, the provider's actual source union. Never returns credentials. */
  fishVoices: async (list = false) => {
    if (!list) return JSON.stringify(getFishVoiceCacheStats(fetch));
    const settings = loadSettings(prefs);
    const provider = createProvider('fish', settings, providerDeps());
    const voices = await withTimeout(provider.listVoices(), CATALOG_CAP_MS, () => new Error('Fish Audio voice list timed out'));
    return JSON.stringify({
      ...getFishVoiceCacheStats(fetch),
      sources: { official: settings.fish.includeOfficial, own: settings.fish.includeOwn, manual: settings.fish.includeManual },
      count: voices.length,
      ids: voices.map((voice) => voice.id),
      notices: provider.voiceListNotices?.() ?? [],
    });
  },
  /**
   * Whether this instance actually started: the outcome of every startup
   * step (core/startup-steps.ts), `failed` empty when all of it is
   * installed. `Zotero.ZoteroTTS` existing proves only that the bundle was
   * evaluated — it is assigned below, before startup() ever runs (issue #25).
   */
  startup: () => JSON.stringify({ version: pluginVersion, ...(startupReport ?? { steps: null, failed: null }) }, null, 1),
  /**
   * The settings pane's secret fields, while the settings window is open
   * with the pane loaded (issue #19): each one by the tail of its pref,
   * never by its value — the length alone. `type` is the whole of why
   * this exists: Gecko allows no copy and no cut out of a password
   * editor, revealed or not, so the fields are ordinary text boxes and
   * `textSecurity` is what the stylesheet actually draws over them.
   * `eye` is the control ui/secret-rows.ts puts after each field, greyed
   * out while the provider is on. `probeCopy` selects a field's value for
   * the length of one reading to ask Gecko's own editor whether a copy
   * would be allowed, and puts the selection and the focus back.
   */
  secrets: (probeCopy = false) => {
    let win: any = null;
    try {
      win = Services.wm.getMostRecentWindow('zotero:pref');
    } catch {
      win = null;
    }
    const pane = win?.document?.querySelector('.ztts-pane') ?? null;
    if (!pane) return JSON.stringify({ pane: 'not open', fields: [] });
    const active = win.document.activeElement;
    const fields = Array.from(pane.querySelectorAll('input.ztts-secret')) as any[];
    const report = fields.map((input) => {
      const next = input.nextElementSibling;
      const eye = next?.getAttribute?.('class') === 'ztts-reveal' ? next : null;
      const row: Record<string, unknown> = {
        pref: String(input.getAttribute('preference') ?? '').replace(/^extensions\.zotero\.zotero-tts\./, ''),
        // 'text', never 'password': a password box cannot be copied out of
        type: input.type,
        length: String(input.value ?? '').length,
        revealed: input.getAttribute('data-revealed') === 'true',
        // 'disc' while covered, 'none' while revealed
        textSecurity: safe(() => win.getComputedStyle(input).webkitTextSecurity) ?? null,
        eye: eye ? { disabled: !!eye.disabled, pressed: eye.getAttribute('aria-pressed'), label: eye.getAttribute('aria-label') } : null,
      };
      if (probeCopy) {
        row.canCopy = safe(() => {
          const start = input.selectionStart;
          const end = input.selectionEnd;
          input.focus();
          input.select();
          const can = input.editor?.canCopy?.() ?? null;
          try {
            input.setSelectionRange(start ?? 0, end ?? 0);
          } catch {
            // A field that cannot hold a selection needs nothing put back
          }
          return can;
        });
      }
      return row;
    });
    try {
      active?.focus?.();
    } catch {
      // The element the focus was on is gone; nothing to restore it to
    }
    return JSON.stringify({ pane: 'open', fields: report }, null, 1);
  },
  /**
   * The strings' state (issue #30): Zotero's locale and the app locales
   * Fluent negotiates from it; whether the sandbox formats a message of the
   * plugin's file (`sample`, in the app's language) and hands back the id
   * for one the file lacks (`fallback`); and, while the settings window is
   * open with the pane loaded, the pane's data-l10n-id elements that
   * Fluent left blank (core/l10n.ts paneElementBlank) and the ? icons left
   * without their ? — both empty.
   */
  l10n: () => {
    const probe = 'ztts-no-such-message';
    // The window itself, not through safe(): that copies through JSON
    let pane: any = null;
    try {
      pane = Services.wm.getMostRecentWindow('zotero:pref')?.document?.querySelector('.ztts-pane') ?? null;
    } catch {
      pane = null;
    }
    let paneReport: { elements: number; blank: string[]; questionless: string[] } | null = null;
    if (pane) {
      const blank: string[] = [];
      const questionless: string[] = [];
      const elements: any[] = Array.from(pane.querySelectorAll('[data-l10n-id]'));
      for (const el of elements) if (paneElementBlank(el)) blank.push(el.getAttribute('data-l10n-id') ?? '');
      for (const el of Array.from(pane.querySelectorAll('.ztts-help')) as any[]) {
        if (el.getAttribute('value') !== '?') questionless.push(el.getAttribute('data-l10n-id') || el.id || '?');
      }
      paneReport = { elements: elements.length, blank, questionless };
    }
    return JSON.stringify(
      {
        zoteroLocale: Zotero.locale ?? null,
        appLocales: safe(() => Array.from(Services.locale.appLocalesAsBCP47)) ?? null,
        requestedLocales: safe(() => Array.from(Services.locale.requestedLocales)) ?? null,
        source: hasMessageSource(),
        // The file in the registry (issue #64): Zotero's shared source and the
        // plugin's own, `present` / `missing` / `unknown` as hasFile says (or
        // `no source`), and the bundles the app locale yields for the file —
        // 2 while both hold it, 1 after a reload has cost Zotero's; `locale`
        // is the first app locale, what the registry resolves the file by
        registry: safe(() => {
          const reg = fluentGlobals().L10nRegistry.getInstance();
          // The locale Fluent negotiates now, not Zotero.locale, which is
          // fixed at startup: the field follows a live locale switch
          const locale: string = Array.from(Services.locale.appLocalesAsBCP47 as Iterable<string>)[0] ?? Zotero.locale;
          const file = (name: string) => (reg.hasSource(name) ? reg.getSource(name).hasFile(locale, FTL_FILE) : 'no source');
          let bundles = 0;
          for (const bundle of reg.generateBundlesSync([locale], [FTL_FILE])) if (bundle) bundles++;
          return { locale, shared: file('zotero-plugins'), own: file(OWN_SOURCE_NAME), bundles };
        }),
        sample: t('ztts-heading-voice-browser'),
        fallback: t(probe),
        // The strings TypeScript writes (issue #43): a count handed over as
        // text, the plural at one and at two, the joiner, a tier name, and
        // whether any bidi isolation mark (U+2066–U+2069) surrounds a placeable
        formatted: {
          voices: t('ztts-voices-available', { count: '2267' }),
          oneTab: t('ztts-reading-tabs', { count: 1, list: '  • A' }),
          twoTabs: t('ztts-reading-tabs', { count: 2, list: '  • A\n  • B' }),
          joined: sentences(t('ztts-connected'), t('ztts-synthesis-works')),
          tier: zoteroTierLabel('standard'),
          isolationMarks: /[\u2066-\u2069]/.test(t('ztts-voices-available', { count: '2267' }) + t('ztts-reading-tabs', { count: 2, list: 'x' })),
        },
        pane: paneReport,
      },
      null,
      1,
    );
  },
  highlight: () => JSON.stringify(readerRows((r) => highlightStyling?.inspect(r) ?? null), null, 1),
  /**
   * The whole-sentence follow on a PDF (read-aloud/sentence-in-view.ts,
   * issue #83): per reader the view kind, whether its prototype is patched,
   * the current sentence's head and whole boxes against the viewport with
   * `fits` and `cut`, the word being followed, and the last decision the
   * shadow made — its reason, the scrollTop it saw and the target it
   * issued. The debug log carries one `sentence in view: <reason> on page
   * N: scrollTop A -> B` line per scroll issued; a sentence wholly on
   * screen leaves the call to Zotero (`handled` false, no line).
   */
  autoScroll: () => JSON.stringify(readerRows((r) => {
    const dom = domFollowing?.inspect(r);
    return dom?.patched ? dom : sentenceInView?.inspect(r) ?? null;
  }), null, 1),
  sentenceInView: () => JSON.stringify(readerRows((r) => sentenceInView?.inspect(r) ?? null), null, 1),
  /**
   * A page's first line put back into the reading order
   * (read-aloud/skipped-lines.ts, issue #87): per reader whether the
   * internal reader's prototype is patched, the switch, whether the
   * structure is loaded, how many blocks it still excludes, and every line
   * restored — its block index, the blocks the chain jumped from and to,
   * the page, the length and the first 60 characters. The debug log
   * carries one `skipped line restored on page N: "…" (M chars) between
   * blocks a and b` line per line put back. Since issue #104 also the
   * second switch (`joinEnabled`) and every paragraph joined back
   * (`joined`: the two blocks, the page, the combined length and the
   * join's two ends), with one `paragraph parts joined on page N: "…" +
   * "…" (blocks a and b)` debug line per join.
   */
  skippedLines: () => JSON.stringify(readerRows((r) => skippedLines?.inspect(r) ?? null), null, 1),
  htmlDocuments: () => JSON.stringify(htmlDocuments?.inspect() ?? [], null, 1),
  /**
   * The Engine (issue #133), per open reader: whether its four hooks are in
   * place (the voice's `getController`, the manager's `activeTimestamp`,
   * `setSegments`, `repositionTo`); whether the manager's controller is the
   * Engine's; the session — voice, position, paused, speed, buffering,
   * error, what plays and where in it, the word lit, the clip store with
   * its request count; the tab's audio output — context state, sample
   * rate, latency, the volume's gain; and the counts that prove the paths
   * ran: controllers built, carried on through a rebuild, started afresh,
   * ended, adopted from a previous instance, late answers dropped, and
   * fallbacks to Read Aloud's own engine (zero). Beside them the pause
   * settings and the volume level as the Engine reads them.
   */
  engine: () =>
    JSON.stringify(
      {
        feature: 'engine-v1',
        pauses: safe(() => pauseSettingsOf(loadSettings(prefs).readAloud)) ?? null,
        volume: safe(() => loadSettings(prefs).readAloud.volume) ?? null,
        readers: (Zotero.Reader._readers ?? []).map((reader: any) => ({ itemID: safe(() => reader.itemID), ...(safe(() => engine?.inspect(reader)) ?? {}) })),
      },
      null,
      1,
    ),
  systemVoices: () => JSON.stringify((Zotero.Reader._readers ?? []).map((r: any) => systemVoiceHiding?.inspect(r) ?? null), null, 1),
  /**
   * One entry per provider in the player's first dropdown (issue #110,
   * read-aloud/provider-tiers.ts). `feature` names the build. Per open
   * reader: its title; whether its manager prototype carries the re-tag
   * shadow (`resolveShadow`); `tiers`, the tiers with voices on the
   * manager's list right now; `selectedTier`;
   * `lastMove`, the last selection moved off a tier no voice carries
   * (from, to, and which step of the rule); and `retagged`, the plugin's
   * voices by the tier their objects carry — provider keys once the shadow
   * ran, `local` where it did not, which is the proof by mechanism.
   * `labels` is the name map the dropdown draws from. `signedIn` is the
   * reader's own flag (issue #130).
   */
  providerTiers: async () =>
    JSON.stringify(
      {
        feature: 'provider-tiers',
        labels: safe(() => providerTierLabels(loadSettings(prefs))),
        hidden: safe(() => hiddenZoteroTiers(loadSettings(prefs))),
        readers: readerRows(r => ({
          title: safe(() => {
            const item = r?.itemID ? Zotero.Items.get(r.itemID) : null;
            return (item?.parentItem ?? item)?.getField('title') ?? null;
          }),
          signedIn: safe(() => readerSignedIn(r)),
          ...(providerTiers?.inspect(r) ?? { resolveShadow: false, tierMemoryHook: false }),
        })),
      },
      null,
      1,
    ),
  /**
   * Zotero's own tiers behind their switches (issue #111): each switch as
   * the prefs say, the tiers hidden from every list, whether a Zotero sync
   * account is signed in, and the check Enable runs on each tier, headless
   * — not signed in, no voices, or the voice count. `credits` is what the
   * settings' line under each tier is painted from (issue #159): the
   * figure, the tier's cheapest and dearest price per minute, the state
   * and the line's text (a time left since issue #140), or the error; null
   * while signed out, when the pane shows Log in instead.
   */
  /** The last time Zotero would not read a Zotero voice for its account and what the plugin did (issue #140): the code, the tier, the credits read afresh, the action, the players closed. */
  zoteroRefusals: () => JSON.stringify({ feature: 'zotero-refusals', last: zoteroRefusals.last() }, null, 1),
  zoteroTiers: async () => {
    const settings = loadSettings(prefs);
    const checks: Record<string, unknown> = {};
    for (const id of ZOTERO_SWITCH_IDS) {
      checks[id] = await runConnectionCheck(prefs, id, providerDeps()).catch((e: unknown) => ({ ok: false, message: String(e) }));
    }
    const credits = Zotero.Sync?.Runner?.enabled
      ? await readZoteroCredits(zoteroVoiceService()).then(
          (read) => Object.fromEntries(Object.entries(read).map(([tier, line]) => [tier, { ...line, text: creditText(line.state) }])),
          (e: unknown) => ({ error: String(e) }),
        )
      : null;
    return JSON.stringify(
      {
        feature: 'zotero-tiers',
        switches: Object.fromEntries(ZOTERO_SWITCH_IDS.map((id) => [id, settings[id].enabled])),
        hidden: hiddenZoteroTiers(settings),
        signedIn: !!Zotero.Sync?.Runner?.enabled,
        checks,
        credits,
      },
      null,
      1,
    );
  },
  /**
   * The key of Zotero's reader.readAloudVoices pref a language resolves to,
   * through the shipped resolver (Zotero's resolveLanguage ported, issue
   * #26): `keys` default to the pref's own, `preferred` to what the reader
   * window's navigator.languages says. Run beside Zotero's function over
   * the same inputs, the two must agree.
   */
  resolveVoiceLang: (lang: string, keys?: string[], preferred?: string[]) => {
    const k = keys ?? Object.keys(readReadAloudVoices(prefs));
    const p = preferred ?? preferredLanguages();
    return JSON.stringify({ lang, keys: k, preferred: p, key: resolveVoiceLang(lang, k, p) });
  },
  textSettings: () => JSON.stringify(readerRows((r) => textSettings?.inspect(r) ?? null), null, 1),
  /** Pure sandbox preview of the same scoped path getAudio/forget and edit comparison use. No voice is asked for audio. */
  textCleaning: async (text = '中 文', index = 0, voiceId?: string) => {
    const reader = (Zotero.Reader._readers ?? [])[index] ?? null;
    const original = String(text);
    const prepared = await preparedSpeechFor(reader, original, voiceId);
    return JSON.stringify({ mechanism: 'scoped-text-cleaning-v1', rules: TEXT_CLEANING_RULES.map(({ id, scope }) => ({ id, scope })), original, ...prepared });
  },
  /**
   * Replacements (issue #237): the windows' package, the runner (workers
   * started, sentences run, rows that ran out of time, ADR 0024), and per
   * reader its document, how many rows apply, the rows skipped lately, the
   * last edit's effect on its reading and the speech text of the clips held.
   */
  replacements: () => JSON.stringify({
    windows: replacementWindows || null,
    enabled: replacementSwitches(prefs),
    global: readGlobalReplacements(prefs).length,
    runner: replacementRunner?.report() ?? null,
    readers: readerRows((r) => {
      const { rows, documentCount } = readerReplacements(r);
      const store = engine?.session(r)?.store ?? null;
      return {
        document: safe(() => documentVoiceKey(r)) ?? null,
        rows: rows.length,
        documentRows: documentCount,
        slow: replacementSlow.get(r) ?? [],
        lastEdit: replacementRefresh?.last(r) ?? null,
        held: store ? Object.fromEntries([...store.speech.entries()].slice(0, 12)) : null,
      };
    }),
  }, null, 1),
  /**
   * Open the replacements window without waiting for it (it is modal): over
   * the reader at `index` of Zotero's reader list with its document's rows,
   * or with no index over the main window with the global rows alone, as the
   * settings open it. For a live check, which then finds the window by its
   * id, `ztts-replacements-window`.
   */
  openReplacementsWindow: (index?: number) => {
    const reader = index === undefined ? null : (Zotero.Reader._readers ?? [])[index] ?? null;
    setTimeout(() => {
      try {
        openReplacements(reader?._window ?? Zotero.getMainWindow(), reader);
      } catch (e) {
        Zotero.logError(e);
      }
    }, 0);
    return JSON.stringify({ opening: true, reader: index ?? null, windows: replacementWindows || null });
  },
  /** What the voice would be given for `text` in the reader at `index` of Zotero's reader list now: replacements and brackets applied. */
  replacementsPreview: async (text: string, index = 0) => {
    const reader = (Zotero.Reader._readers ?? [])[index] ?? null;
    const started = Date.now();
    const found = await replacementsFor(reader, String(text));
    return JSON.stringify({ speech: await replacementSpeechText(reader, String(text)), spans: found.spans, skipped: found.skipped, timedOut: found.timedOut ?? [], ms: Date.now() - started });
  },
  /**
   * The player's voice list rebuilt on the side (issue #121), per open
   * reader, null for one not hooked: `applied`, `loading`, `retained` and
   * `revision`, and the last load's `asked` — whether Zotero asked for its
   * remote list, its sign-in flag — beside `remote`, whether it was loaded.
   * `asked: false` with `remote: true` is the plugin's list asked for while
   * Zotero says signed out (issue #130).
   */
  liveVoiceList: () => JSON.stringify((Zotero.Reader._readers ?? []).map((r: any) => liveVoiceList?.inspect(r) ?? null)),
  readingImpact: (changes: FlatSettings | string = {}) => JSON.stringify({ sessions: readingImpact.sessions().map(({ reader: _reader, ...session }) => session), affected: readingImpact.affectedTabs(typeof changes === 'string' ? JSON.parse(changes) : changes) }),
  playerVoiceList: () => JSON.stringify(readerRows((r) => playerVoiceList?.inspect(r) ?? null), null, 1),
  /**
   * The undo logs of the modules that shadow a reader-side prototype
   * (read-aloud/proto-patches.ts): `total` entries held, `live` of them
   * belonging to a tab that is still open. They used to drift apart by one
   * tab's worth of entries per closed tab, and shutdown logged a dead
   * object for each of those (issue #5); now `total` follows the open tabs.
   */
  patches: () =>
    JSON.stringify(
      {
        readers: (Zotero.Reader._readers ?? []).length,
        highlight: safe(() => highlightStyling?.patchCounts()) ?? null,
        systemVoices: safe(() => systemVoiceHiding?.patchCounts()) ?? null,
        providerTiers: safe(() => providerTiers?.patchCounts()) ?? null,
        readAloudMemory: safe(() => readAloudMemory?.patchCounts()) ?? null,
        engine: safe(() => engine?.patchCounts()) ?? null,
        playerVoiceList: safe(() => playerVoiceList?.patchCounts()) ?? null,
        textSettings: safe(() => textSettings?.patchCounts()) ?? null,
        // Which instance serves each tab (issue #38): `hijacked` — the
        // reader carries this instance's own method; `slotsCurrent` — both
        // stored slots hold a clone stamped by this instance. A tab
        // upgraded over used to show hijacked: false while speaking with
        // the stopped instance's voice.
        interfaces: (Zotero.Reader._readers ?? []).map((r: any) => ({
          itemID: safe(() => r?.itemID),
          hijacked: safe(() => Object.prototype.hasOwnProperty.call(r, '_getReadAloudRemoteInterface')) === true,
          slotsPresent: safe(() => !!interfaceSlots(r)) === true,
          slotsCurrent:
            safe(() => {
              const slots = interfaceSlots(r);
              if (!slots) return false;
              const stamp = (o: any) => o?.__zoteroTTSInstance;
              return stamp(slots.options.remoteInterface) === interfaceInstanceToken && stamp(slots.internal._readAloudRemoteInterface) === interfaceInstanceToken;
            }) === true,
        })),
        // Results that landed after their reader window was gone, dropped instead of thrown (issue #116)
        lateResults: safe(() => windowWrapper.report()) ?? null,
      },
      null,
      1,
    ),
  /** Initial segment requests coalesced before consuming a one-shot target. */
  segmentPreparation: () => {
    const readers: unknown[] = [];
    eachReader((reader) => readers.push({ itemID: reader.itemID, state: segmentPreparation?.inspect(reader) }));
    return JSON.stringify({ patches: segmentPreparation?.patchCounts(), readers });
  },
  /** Whether the boundary patch ran, as seen from the plugin sandbox. */
  selectionStart: () => JSON.stringify({
    patches: selectionStart?.patchCounts(),
    readers: (Zotero.Reader._readers ?? []).map((r: any) => ({
      itemID: safe(() => r.itemID), state: safe(() => selectionStart?.inspect(r)),
    })),
  }),
  /**
   * What the smart play key (Shift+Space) would do on each reader right
   * now, mirroring smartPlay's dispatch (notes/shift_space_logic.md):
   * session open → togglePaused; idle → selection > stored > plain start.
   */
  smartKey: () => {
    safe(() => positionSync?.sample());
    const readers = (Zotero.Reader._readers ?? []).map((r: any) => {
      const canReadAloud = safe(() => typeof r?._internalReader?.startReadAloudAtPosition === 'function') === true;
      const active = safe(() => !!r?._internalReader?._readAloudManager?.active) === true;
      const paused = safe(() => !!r?._internalReader?._readAloudManager?.paused) === true;
      const hasSelection = safe(() => !!r?._internalReader?.getSelectionPosition?.()) === true;
      const stored = safe(() => positionSync?.lookup(r));
      const wouldDo = !canReadAloud
        ? 'fall through (no Read Aloud)'
        : active
          ? paused
            ? 'togglePaused (resume; a selection restarts from it)'
            : 'togglePaused (pause)'
          : hasSelection
            ? 'startReadAloud (from the selection)'
            : stored !== null && stored !== undefined
              ? 'resume at the stored position'
              : safe(() => canPullPosition(readerAttachment(r)))
                ? 'pull the latest position, then resume or start'
                : 'startReadAloud (plain start)';
      return { itemID: safe(() => r?.itemID), canReadAloud, active, paused, hasSelection, stored, wouldDo };
    });
    return JSON.stringify({ shortcut: loadSettings(prefs).shortcuts.startFromSelection, readers }, null, 1);
  },
  /**
   * The Go to reading position key (Shift+Enter) as the plugin sees it
   * (issue #76): for every reader, which of Zotero's view classes its
   * current view is — `dom` (EPUB, snapshot, Reading Mode) or `pdf` — and
   * that view's own lock and scroll flags, whether it holds a state and
   * whether that state's segment is the manager's. Right after a press on
   * a DOM view the scroll flag is up while Zotero's navigate runs (until
   * 100 ms after its last scroll event), the lock is true and the state is
   * held again on the manager's segment; the debug log carries `return to
   * spoken: dom view, state forgotten`. Before the fix the flag never went
   * up on a press. Read-only: the press itself is the key's.
   */
  returnKey: () => {
    const read = (fn: () => unknown): any => {
      try {
        return fn() ?? null;
      } catch {
        return null;
      }
    };
    const readers = (Zotero.Reader._readers ?? []).map((r: any) => {
      const view = read(() => r?._internalReader?._lastView);
      const manager = read(() => r?._internalReader?._readAloudManager);
      const kind = readAloudViewKind(view);
      const held = read(() => (kind === 'dom' ? view._readAloud.state : kind === 'pdf' ? view._readAloudState : null));
      return {
        itemID: safe(() => r?.itemID),
        view: kind,
        branch: RETURN_KEY_BRANCH[kind],
        active: safe(() => !!manager?.active),
        paused: safe(() => !!manager?.paused),
        locked: safe(() => (kind === 'dom' ? !!view._readAloud.positionLocked : kind === 'pdf' ? !!view._readAloudPositionLocked : null)),
        scrolling: safe(() => (kind === 'dom' ? !!view._readAloud.scrolling : kind === 'pdf' ? !!view._readAloudScrolling : null)),
        stateHeld: safe(() => !!held),
        sameSegment: safe(() => !!held && !!manager?.activeSegment && held.activeSegment === manager.activeSegment),
        segment: safe(() => String(manager?.activeSegment?.text ?? '').slice(0, 60)),
      };
    });
    return JSON.stringify({ shortcut: loadSettings(prefs).shortcuts.returnToSpoken, readers }, null, 1);
  },
  /**
   * The Options key (Shift+O) as the plugin sees it: for every reader,
   * whether the player is on screen, whether its Options button was found,
   * and whether the panel is unfolded. `playerOptions(true)` runs the very
   * toggle the key runs and reports the panel state before and after — the
   * press is proved by `expanded` flipping, never by the panel looking
   * right (CLAUDE.md, verify by mechanism).
   */
  playerOptions: async (press = false) => {
    const docOf = (r: any) => {
      try {
        return r?._iframeWindow?.document ?? null;
      } catch {
        return null;
      }
    };
    const state = (r: any) => {
      const doc = docOf(r);
      return {
        player: safe(() => hasPlayer(doc)) === true,
        button: safe(() => !!findOptionsButton(doc)) === true,
        expanded: safe(() => isOptionsPanelOpen(doc)) === true,
      };
    };
    const readers: unknown[] = [];
    for (const r of Zotero.Reader._readers ?? []) {
      const before = state(r);
      let toggled: unknown = 'not pressed';
      let after: unknown = null;
      if (press) {
        toggled = safe(() => readAloudShortcuts?.toggleOptions(r));
        // React flushes its re-render on the click itself; a tick costs nothing and rules the timing out
        await new Promise((resolve) => setTimeout(resolve, 50));
        after = state(r);
      }
      readers.push({ itemID: safe(() => r?.itemID), before, toggled, after });
    }
    return JSON.stringify({ shortcut: loadSettings(prefs).shortcuts.toggleOptions, readers }, null, 1);
  },
  /**
   * Every player as the reading guard sees it (read-aloud/player-stop.ts,
   * issue #71): per reader `open` — the guard's test — with the popup flag
   * and the manager's flags behind it, and whether the popup element is in
   * the DOM. `players(true)` runs the very `stopAll()` the dialog's Stop
   * button runs and reports the same fields at once and a second later —
   * the press is proved by `popupOpen` and `active` flipping, never by the
   * popup looking gone (the element leaves on React's next render).
   */
  players: async (stop = false) => {
    const state = (r: any) => {
      const open = isPlayerOpen(r);
      return {
        itemID: safe(() => r?.itemID),
        open,
        popupOpen: safe(() => !!r?._internalReader?._state?.readAloudState?.popupOpen),
        active: safe(() => !!r?._internalReader?._readAloudManager?.active),
        // A manager that never ran reads `paused: true`; the flag means something only behind an open player
        paused: open ? safe(() => !!r?._internalReader?._readAloudManager?.paused) : null,
        // Zotero's own player, never shown but rendered while its popup flag is up (ADR 0007)
        popupInDom: safe(() => !!r?._iframeWindow?.document?.querySelector('.read-aloud-popup')),
      };
    };
    const readers = () => (Zotero.Reader._readers ?? []) as any[];
    const before = readers().map(state);
    if (!stop) return JSON.stringify({ before }, null, 1);
    const stopped = playerStop.stopAll().map((r: any) => safe(() => r?.itemID));
    const after = readers().map(state);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const later = readers().map(state);
    return JSON.stringify({ before, stopped, after, later }, null, 1);
  },
  /**
   * The stop key (issue #71) as the plugin sees it: its binding, whether a
   * press would be taken right now — a player open somewhere — and which
   * players. `stopKey(true)` runs the very `stopReading()` the key runs,
   * routed as a press on the main window is, and reports the count it
   * returned, the players left open, and the toast's text in the document
   * it landed in — proved by the count and the flags, never by the players
   * looking closed.
   */
  stopKey: async (press = false) => {
    const open = () => [...stopKeyReaders()].map(r => safe(() => r?.itemID));
    const before = open();
    const shortcut = loadSettings(prefs).shortcuts.stopReading;
    // `taken`: a press would be consumed — the key is bound and there is something to stop
    const result: Record<string, unknown> = { shortcut, taken: shortcut !== '' && (!!readingStart?.hasPending() || before.length > 0), open: before };
    if (!press) return JSON.stringify(result, null, 1);
    const win = mainWindows()[0];
    const reader = pickReader(Zotero.Reader._readers ?? [], win, win?.Zotero_Tabs ? win.Zotero_Tabs.selectedID : null, (r: any) => isSpeaking(readAloudManager(r)));
    result.count = safe(() => readAloudShortcuts?.stopReading(reader, win?.document));
    result.after = open();
    const doc = reader ? toastDoc(reader) : win?.document;
    result.toast = safe(() => doc?.getElementById(SPEED_TOAST_ID)?.textContent ?? null);
    return JSON.stringify(result, null, 1);
  },
  /**
   * The two highlight switches (issue #114) and everything that follows
   * them: Zotero's pref and whether the pin holds it (with the foreign
   * writes it undid), per reader the level the reader's own state carries
   * — what its views draw by — with the word timing, and per open settings
   * window whether Zotero's Highlight current menulist was found and
   * greyed.
   */
  highlightLevels: () =>
    JSON.stringify(
      {
        switches: safe(() => readHighlightLevels(prefs)),
        pin: safe(() => highlightPin?.inspect() ?? null),
        menu: safe(() => zoteroHighlightMenu?.inspect() ?? null),
        readers: readerRows(r => ({
          itemID: safe(() => r?.itemID),
          state: safe(() => r?._internalReader?._state?.readAloudState?.highlightGranularity ?? null),
          wordTiming: safe(() => highlightStyling?.wordTiming(r) ?? 'none'),
        })),
      },
      null,
      1,
    ),
  /**
   * The highlight key (issues #67 and #114) as the plugin sees it: its
   * binding, the two switches, the level Zotero's pref holds, and per
   * reader the level the reader's own state carries — what its views draw
   * by — with the word timing the toast would report. `highlightKey(true)`
   * runs the very `toggleWordHighlight` the key runs, on the reader a
   * press on the main window would pick, and reports the switches, the
   * pref, every reader's state and the toast's text afterwards — proved by
   * the switches, the pref and the states flipping in the same call, never
   * by the highlight looking different.
   */
  highlightKey: (press = false) => {
    const state = () => ({
      switches: safe(() => readHighlightLevels(prefs)),
      pref: safe(() => Zotero.Prefs.get(HIGHLIGHT_LEVEL_PREF, true)),
      readers: readerRows(r => ({
        itemID: safe(() => r?.itemID),
        state: safe(() => r?._internalReader?._state?.readAloudState?.highlightGranularity ?? null),
        wordTiming: safe(() => highlightStyling?.wordTiming(r) ?? 'none'),
      })),
    });
    const shortcut = loadSettings(prefs).shortcuts.toggleWordHighlight;
    const result: Record<string, unknown> = { shortcut, before: state() };
    if (!press) return JSON.stringify(result, null, 1);
    const win = mainWindows()[0];
    const reader = pickReader(liveReaders(), win, win?.Zotero_Tabs ? win.Zotero_Tabs.selectedID : null, (r: any) => isSpeaking(readAloudManager(r)));
    result.picked = safe(() => reader?.itemID ?? null);
    result.levels = reader ? safe(() => readAloudShortcuts?.toggleWordHighlight(reader)) : 'no reader';
    result.after = state();
    const doc = reader ? toastDoc(reader) : null;
    result.toast = safe(() => doc?.getElementById(SPEED_TOAST_ID)?.textContent ?? null);
    return JSON.stringify(result, null, 1);
  },
  /**
   * The stored Read Aloud positions and what the sampler sees right now.
   * `zoteroSaved` is Zotero's in-memory copy, what the sampler reads; it
   * stays until the tab closes. `zoteroPersisted` is Zotero's synced
   * setting, the copy it nulls once the view is more than five pages away —
   * the loss `stored` is here to survive (issue #39).
   */
  position: async () => {
    safe(() => positionSync?.sample());
    const readers = (Zotero.Reader._readers ?? []).map((r: any) => ({
      itemID: safe(() => r?.itemID),
      attachment: safe(() => {
        const item = r?.itemID ? Zotero.Items.get(r.itemID) : null;
        return item ? item.libraryID + '/' + item.key : null;
      }),
      active: safe(() => !!r?._internalReader?._readAloudManager?.active),
      // Described, not dumped: Zotero's copy is the full merged-line rect
      // list — one such object measured 100 KB (#14)
      zoteroSaved: safe(() => {
        const p = r?._internalReader?._state?.readAloudState?.savedPosition;
        return p === null || p === undefined ? null : describePosition(p);
      }),
      // The synced setting `lastReadAloudPosition`: what the debounced
      // view-state change nulls when the view is more than five pages from
      // it, and what the next open is seeded from
      zoteroPersisted: safe(() => {
        const item = r?.itemID ? Zotero.Items.get(r.itemID) : null;
        const p = item?.isFileAttachment?.() ? item.getAttachmentLastReadAloudPosition() : null;
        return p === null || p === undefined ? null : describePosition(p);
      }),
      // Ours is the normalized resume point — small enough to show whole
      stored: safe(() => positionSync?.lookup(r)),
    }));
    // The file-level facts that verify a build by rows on disk (#16):
    // read through the live connection, never through sqlite3 — WAL +
    // exclusive locking keeps out-of-process readers out
    let database: unknown;
    try {
      const db = positionDB;
      if (!db) database = 'not started';
      else {
        const path = String(db.path ?? '');
        let fileBytes: unknown = null;
        try {
          fileBytes = (await IOUtils.stat(path)).size;
        } catch (e) {
          fileBytes = String(e);
        }
        database = {
          path,
          userVersion: Number(await db.valueQueryAsync('PRAGMA user_version')),
          rows: Number(await db.valueQueryAsync('SELECT COUNT(*) FROM positions')),
          fileBytes,
        };
      }
    } catch (e) {
      database = String(e);
    }
    return JSON.stringify(
      {
        sampling: !!positionSync,
        tickMs: { active: ACTIVE_TICK_MS, idle: IDLE_TICK_MS },
        // Close-capture wiring: one tabHook per reader tab (fires inside
        // Zotero_Tabs.close, the primary), one captureHook per reader (the
        // reader.uninit backstop); each drops off as it fires
        tabHooks: tabCloseHooks.size,
        captureHooks: positionCaptureHooks.size,
        // What chrome actually sees right now — below the map counts means
        // a wrap silently landed on an Xray wrapper
        live: safe(() => liveHookCounts()),
        trace: closeTrace.slice(-30),
        // The queue and the sweep/load counters — never row contents
        store: safe(() => positionStore?.stats() ?? 'not started'),
        database,
        readers,
      },
      null,
      1,
    );
  },
  /**
   * The WebDAV side of the bookmarks (#40): whether the switch and the
   * server are set, and what the last sync did — trigger, outcome, counts.
   * `adopted` counts entries taken from other machines, `remapped` those of
   * them taken under another library number than the file's (#187),
   * `dropped` the ones this machine's tombstones took out of the file (#51);
   * `uploaded` says whether the merged union went back up. A build is
   * proved by this report changing across a poke, never by the server's
   * file looking right.
   */
  positionSync: () => {
    const webdav = loadSettings(prefs).webdav;
    return JSON.stringify(
      {
        enabled: webdav.syncPositions,
        // The folder's own switch (issue #173): off, the sync above does nothing
        folder: webdav.enabled,
        configured: !!webdav.url,
        localEntries: safe(() => positionSync?.list().length ?? null),
        // Attachments permanently deleted here whose bookmark this machine
        // held (#51): what the transport drops from the shared file
        tombstones: safe(() => positionStore?.stats().deletions ?? null),
        transport: safe(() => positionTransport?.stats() ?? 'not started'),
        // The Positions File (docs/spec/SYNC-FORMAT.md, section 6): the
        // Document Ids and items this machine holds, and its own transport
        shared: {
          file: SHARED_POSITIONS_FILENAME,
          documents: safe(() => documentPositions?.stats() ?? 'not started'),
          transport: safe(() => sharedTransport?.stats() ?? 'not started'),
        },
      },
      null,
      1,
    );
  },
  /**
   * The settings side of the sync (#41): this machine's id and file name,
   * and what the auto-upload last did — pending, outcome, count. A build is
   * proved by `autoUpload.uploads` rising after a settings change with the
   * switch on, never by the server's file looking fresh.
   */
  settingsUpload: () => {
    const webdav = loadSettings(prefs).webdav;
    const id = safe(() => machineId(prefs, defaultMachineName));
    return JSON.stringify(
      {
        enabled: webdav.autoUploadSettings,
        folder: webdav.enabled,
        configured: !!webdav.url,
        machine: id,
        filename: typeof id === 'string' ? machineSettingsFilename(id) : null,
        autoUpload: safe(() => settingsAutoUpload?.stats() ?? 'not started'),
      },
      null,
      1,
    );
  },
  /**
   * The settings sync (#68): the switch, this machine's id, which provider
   * sections are held here for their address, the stamps (keys and count,
   * never values), the providers held off, and the transport's last sync
   * field by field. A build is proved by `transport.adopted` / `pushed`
   * moving after a change on the other side, never by the file looking
   * fresh.
   */
  settingsSync: () => {
    const settings = loadSettings(prefs);
    const values = flattenSettings(settings);
    const state = safe(() => readSyncState(prefs)) as SyncState | undefined;
    return JSON.stringify(
      {
        enabled: settings.webdav.syncSettings,
        folder: settings.webdav.enabled,
        configured: !!settings.webdav.url,
        machine: safe(() => machineId(prefs, defaultMachineName)),
        file: SHARED_SETTINGS_FILENAME,
        syncable: SYNCABLE_KEYS.length,
        heldSections: safe(() => [...heldSections(values)]),
        state: state ? { seeded: state.seeded, stamps: Object.keys(state.stamps).length, stamped: Object.keys(state.stamps).sort(), held: state.held } : null,
        transport: safe(() => settingsSyncTransport?.stats() ?? 'not started'),
      },
      null,
      1,
    );
  },
  /**
   * The shared settings file as this machine reads it (#68): every item's
   * key, stamp and writer, and its value only where it is not a secret —
   * keys, tokens, passwords, headers and the preset memory show as a
   * length. A push or an adoption is proved by the stamps here, never by
   * printing a key.
   */
  sharedSettings: async () => {
    try {
      const client = createWebDAVClient(loadSettings(prefs).webdav, webdavDeps());
      const items = parseSharedSettings(await client.download(SHARED_SETTINGS_FILENAME));
      // The account id is an identifier, not a credential, but it is a 32-hex string the pre-push key scan would flag in a transcript.
      // `presetValues` is the old OpenAI section's server memory, keys and
      // headers inside: no setting since #113, but a file a copy before it
      // wrote keeps the item for the copies still on that version (issue #203)
      const secret = /apiKey|apiToken|accountId|password|headers|presetValues/i;
      return JSON.stringify(
        {
          url: client.url,
          count: items.length,
          items: items.map((i) => ({ key: i.key, value: secret.test(i.key) ? `<${String(i.value).length} chars>` : i.value, ts: i.ts, by: i.by })),
        },
        null,
        1,
      );
    } catch (e) {
      return JSON.stringify({ error: String(e) }, null, 1);
    }
  },
  /**
   * What the server's folder holds of ours, through the same list the
   * Restore button runs: every settings file with its machine id and date,
   * and the positions file. The pull picker cannot be driven from here —
   * it is a modal dialog — so this is how a listing is proved headlessly.
   */
  settingsFiles: async () => {
    try {
      const client = createWebDAVClient(loadSettings(prefs).webdav, webdavDeps());
      const files = (await client.list()).filter(
        (f) => SETTINGS_FILE_PATTERN.test(f.name) || POSITIONS_FILENAMES.some(name => f.name === name) || f.name === SHARED_SETTINGS_FILENAME || SHARED_POSITIONS_FILENAMES.some(name => f.name === name),
      );
      return JSON.stringify({ url: client.url, files }, null, 1);
    } catch (e) {
      return JSON.stringify({ error: String(e) }, null, 1);
    }
  },
  /**
   * What the voice browser sees of Zotero's own voices — through the very
   * calls the pane makes, from inside the plugin sandbox: the catalog, and
   * one sample of the first voice (free, no credits) to prove the audio
   * path as well. Also counts the favorites by side, since a heart on one
   * of Zotero's voices now trims its tier in the popup too.
   */
  zoteroVoices: async () => {
    try {
      const service = zoteroVoiceService();
      const voices = await service.listVoices();
      const tiers: Record<string, number> = {};
      const locales = new Set<string>();
      for (const v of voices) {
        tiers[v.tier] = (tiers[v.tier] ?? 0) + 1;
        locales.add(v.locale);
      }
      const marked = parseFavoriteVoices(loadSettings(prefs).readAloud.favoriteVoices);
      const first = voices[0] ?? null;
      const sample = first ? await service.sample(first.id) : null;
      return JSON.stringify(
        {
          voices: voices.length,
          tiers,
          locales: locales.size,
          favorites: { plugin: marked.filter((id) => decodeVoiceId(id)).length, zotero: marked.filter((id) => !decodeVoiceId(id)).length },
          first,
          sample: sample ? { voice: first!.id, bytes: sample.size, type: sample.type } : 'no voice to sample',
        },
        null,
        1,
      );
    } catch (e) {
      return JSON.stringify({ error: String(e) }, null, 1);
    }
  },
  /**
   * The default voice as the voice browser shows it, from inside the
   * sandbox: the memory, the rows it names in the very listing the pane
   * gets (the plugin's catalog and Zotero's own voices, each failing on
   * its own), the tier and language the browser opens on, and the status
   * line it paints — the very line, listed and composed by the pane's own
   * functions (issue #32) — so a pane that marks the wrong row can be told
   * apart from a memory that names the wrong voice.
   */
  documentVoices: () => {
    const readers: unknown[] = [];
    eachReader((reader: any) => {
      const key = documentVoiceKey(reader);
      const manager = reader?._internalReader?._readAloudManager;
      readers.push({ key, saved: key ? createDocumentVoices(prefs).get(key) : null,
        selected: manager?.selectedVoiceID ?? null, active: !!manager?.active, paused: !!manager?.paused });
    });
    return JSON.stringify({ defaultVoice: readDefaultVoice(prefs), records: documentVoiceSettings(prefs), readers });
  },
  defaultVoice: async () => {
    try {
      const memory = { ...readMemory(prefs), voice: readDefaultVoice(prefs) };
      const { readAloud } = loadSettings(prefs);
      const { globalSpeed, favoritesOnly } = readAloud;
      const sameVoice = true;
      const favorites = parseFavoriteVoices(readAloud.favoriteVoices);
      // The pane's listing (ui/voice-browser-rows.ts listBrowserVoices): both catalogs, each failing on its own, the catalog capped as the pane caps it — each provider is bounded inside it (issue #55), this is the last resort
      const { voices, problems, columns } = await listBrowserVoices({
        listCatalog: () => withTimeout(listCatalog(), CATALOG_CAP_MS, () => new Error(`No voice list within ${Math.round(CATALOG_CAP_MS / 1000)} s`)),
        listZoteroVoices: () => zoteroVoiceService().listVoices(),
        // The first column as the pane shows it: every enabled provider and Zotero's two (issue #110)
        tierColumns: () => providerTierColumns(loadSettings(prefs)),
      });
      const rows = defaultVoiceRows(voices, memory.voice);
      const home = rows[0] ?? null;
      const tiers = groupVoicesByTier(voices, appLanguageNames, columns);
      return JSON.stringify(
        {
          memory,
          globalSpeed,
          sameVoice,
          favoritesOnly,
          // Whether the remembered voice is marked: while only favorites are offered, one that is not cannot start Read Aloud
          favorite: memory.voice ? favorites.includes(memory.voice.id) : null,
          listed: voices.length,
          // What failed to list, in the status line's own words
          problems,
          rows: rows.map((r) => ({ tier: r.tier, locale: r.locale, label: r.label, id: r.encoded })),
          // The language entry the row sits under, named as the popup's dropdown names it
          opensOn: home ? { tier: home.tier, language: home.locale, name: languageNameOf(tiers, home) } : 'the usual tier (no listed row is the default)',
          // The pane's line as it opens (statusLine): the slider starts at startingSpeed, each half answers to its "everywhere" switch, then the not-a-favorite warning and the listing trouble
          status: statusLine({ voices, problems, choice: memory.voice, home, tiers, speed: globalSpeed ? startingSpeed(prefs) : null, sameVoice, favoritesOnly, favorites }),
        },
        null,
        1,
      );
    } catch (e) {
      return JSON.stringify({ error: String(e) }, null, 1);
    }
  },
  /**
   * The voice browser's language column beside the Player's language
   * dropdown, from inside the sandbox: per tier, the languages the browser
   * shows for the very listing the pane gets, and for every open reader
   * whose Player has loaded its voices, the languages its dropdown offers
   * on the tier it is on (`player`, with their names, and the selected
   * one), beside the manager's `languages` — Zotero's normalized codes,
   * one zh for every Chinese region (issue #223). `player` and `browser`
   * must match while every voice is offered (favorites-only off, Zotero's
   * own Local voices hidden); the names are the browser's in Zotero's
   * locale and the Player's in the sandbox's.
   */
  languageColumn: async () => {
    try {
      let zotero: ZoteroVoice[] = [];
      let zoteroError: string | null = null;
      try {
        zotero = await zoteroVoiceService().listVoices();
      } catch (e) {
        zoteroError = String(e);
      }
      const catalog = await withTimeout(listCatalog(), CATALOG_CAP_MS, () => new Error(`No voice list within ${Math.round(CATALOG_CAP_MS / 1000)} s`));
      const tiers = groupVoicesByTier(browserVoices(catalog, zotero), appLanguageNames, providerTierColumns(loadSettings(prefs)));
      const column = (tier: unknown) => tiers.find((g) => g.tier === tier)?.languages.map((l) => l.language).sort() ?? [];
      const readers = (Zotero.Reader._readers ?? []).map((r: any) => {
        const manager = r?._internalReader?._readAloudManager;
        const tier = safe(() => manager?._selectedTier ?? null);
        const zotero = safe(() => [...(manager?.languages ?? [])].sort());
        const state = safe(() => playerController.snapshot(r)) as ReturnType<typeof playerController.snapshot> | string;
        const locales = typeof state === 'object' ? state.locales : null;
        const player = locales ? locales.map((l) => l.value).sort() : state;
        const browser = column(tier);
        return {
          title: safe(() => {
            const item = r?.itemID ? Zotero.Items.get(r.itemID) : null;
            return (item?.parentItem ?? item)?.getField('title') ?? null;
          }),
          tier,
          player,
          names: locales ? locales.map((l) => `${l.label} [${l.value}]`) : null,
          selected: typeof state === 'object' ? state.locale : null,
          zotero,
          voiceLanguages: safe(() => voiceLanguages(manager?.voices).sort()),
          browser,
          same: Array.isArray(player) && JSON.stringify(player) === JSON.stringify(browser),
        };
      });
      return JSON.stringify(
        {
          favoritesOnly: loadSettings(prefs).readAloud.favoritesOnly,
          zoteroError,
          column: Object.fromEntries(tiers.map((g) => [g.tier, g.languages.map((l) => `${l.name} (${l.voices.length}) [${l.language}]`)])),
          readers,
        },
        null,
        1,
      );
    } catch (e) {
      return JSON.stringify({ error: String(e) }, null, 1);
    }
  },
  /**
   * The voice browser's speed slider, from inside the sandbox: the speed it
   * starts at (what Read Aloud will read at), and proof that an <audio>
   * element of a Zotero window takes the rate the way the pane's player
   * sets it — playbackRate with the pitch preserved, Read Aloud's own kind
   * of stretch — and follows the slider while playing (setRate). A tenth
   * of a second of silence is played to do it.
   */
  sampleSpeed: async () => {
    try {
      const win = mainWindows()[0];
      const el = win.document.createElementNS('http://www.w3.org/1999/xhtml', 'audio') as HTMLAudioElement;
      const player = createSamplePlayer(() => el);
      // How the silence ends — `ended`, or the failure the player would put
      // on the voice browser's status line: on a machine with no audio
      // output the element errors a few ms after it starts (issue #48)
      let settle: (outcome: string) => void = () => {};
      const outcome = new Promise<string>((resolve) => (settle = resolve));
      await player.play(silentWav(100), 1.5, (error) => settle(error ? `error: ${error.message}` : 'ended'));
      const playing = { playbackRate: el.playbackRate, defaultPlaybackRate: el.defaultPlaybackRate, preservesPitch: el.preservesPitch };
      player.setRate(2);
      const afterSetRate = el.playbackRate;
      const ending = await Promise.race([outcome, new Promise<string>((resolve) => setTimeout(() => resolve('neither ended nor failed within 3 s'), 3000))]);
      player.stop();
      return JSON.stringify({ startingSpeed: startingSpeed(prefs), playing, afterSetRate, outcome: ending }, null, 1);
    } catch (e) {
      return JSON.stringify({ error: String(e) }, null, 1);
    }
  },
  /**
   * The system-voice provider, proved by its own mechanism rather than by
   * the list looking right: the backend's platform and state, the voices it
   * enumerates with the id each maps onto in Zotero's own list, and — with
   * a voice id — one real synthesis, reporting the audio's length, the
   * engine's word marks and the timestamps they became. `words: 0` with a
   * `note` about marks is the SAPI rate trap
   * (core/providers/system/daemon-script.win.ts): the engine's timeline is
   * not the file's and the marks were dropped rather than drawn in the
   * wrong place. On macOS `words` is always 0 and the note says why: the
   * backend has no marks (issue #23).
   */
  systemProvider: async (voice?: string) => {
    const settings = loadSettings(prefs);
    const out: Record<string, unknown> = {
      enabled: settings.system.enabled,
      platform: Zotero.isWin ? 'win' : Zotero.isMac ? 'mac' : 'other',
      unsupported: speechUnsupportedReason(),
      backend: speechBackend ? { platform: speechBackend.platform, wordTimestamps: speechBackend.wordTimestamps, ...speechBackend.state() } : null,
    };
    try {
      const records = await listSystemVoiceRecords(speechDeps());
      out.voices = records.map((r) => ({ id: r.id, name: r.name, lang: r.lang, zoteroId: zoteroVoiceId(r) }));
    } catch (e) {
      out.voicesError = String(e);
    }
    if (voice) {
      try {
        const text = 'Read Aloud gives Zotero a voice, and this plugin gives it more.';
        const provider = createProvider('system', settings, providerDeps());
        const started = Date.now();
        const result = await provider.synthesize(text, { voice, signal: NEVER_ABORTS });
        out.synthesis = {
          ms: Date.now() - started,
          bytes: result.audio.size,
          type: result.audio.type,
          words: result.timestamps?.length ?? 0,
          note: result.note ?? null,
          first: result.timestamps?.slice(0, 3).map((t) => ({ ...t, text: text.slice(t.charStart, t.charEnd) })),
          last: result.timestamps?.[result.timestamps.length - 1],
        };
      } catch (e) {
        out.synthesisError = String(e);
      }
    }
    if (speechBackend) out.backendAfter = speechBackend.state();
    return JSON.stringify(out, null, 1);
  },
  /**
   * The default speed and voice, from every place that holds them: the
   * plugin's memory (what the pane's slider writes; memory-sync reads it on
   * every use and applies the voice while `sameForAllDocuments` is on, the
   * speed while `globalSpeed` is), Zotero's own entry per language, and the
   * manager of every open reader. After
   * the pane's slider is released at 1.8×: `memory.speed` 1.8, every
   * `zotero.<lang>.speed` 1.8, and `speed` 1.8 on every reader — the one
   * that was playing (`active`, not `paused`) changed pace at once. After
   * a voice is picked in one tab's popup: `memory.voice` names it and so
   * does `selectedVoiceID` on every reader that was reading and could take
   * it. Per reader, `docLang` is the document's language as memory-sync
   * knows it (the language the manager was moved to Multilingual
   * from), `listsDefault` whether the manager's voice list — loaded at
   * its popup's last open — has the memory's voice at all, and
   * `substitution` what the last sync did when it did not: the voice that
   * was not offered and the Local voice put in its place for that open
   * (`instead` null: none was offered, Zotero's own choice stands); null
   * when the memory's voice was offered (issue #35).
   */
  readAloudMemory: () => {
    const zotero: Record<string, unknown> = {};
    for (const [lang, entry] of Object.entries(readReadAloudVoices(prefs))) {
      zotero[lang] = { region: entry.region ?? null, voice: entry.voice ?? null, speed: entry.speed ?? null, tierVoices: entry.tierVoices ?? {} };
    }
    const remembered = readDefaultVoice(prefs)?.id ?? null;
    const readers = (Zotero.Reader._readers ?? []).map((r: any) => {
      const manager = () => r?._internalReader?._readAloudManager;
      const lists = (id: string) => {
        const all = manager()?.allVoices;
        const length = typeof all?.length === 'number' ? all.length : 0;
        for (let i = 0; i < length; i++) if (all[i]?.id === id) return true;
        return false;
      };
      return {
        itemID: safe(() => r?.itemID),
        manager: safe(() => !!manager()),
        lang: safe(() => manager()?.lang ?? null),
        docLang: safe(() => readAloudMemory?.documentLanguage(r) ?? null),
        region: safe(() => manager()?.region ?? null),
        speed: safe(() => manager()?.speed ?? null),
        selectedVoiceID: safe(() => manager()?.selectedVoiceID ?? null),
        selectedTier: safe(() => manager()?.selectedTier ?? null),
        listsDefault: safe(() => (remembered ? lists(remembered) : null)),
        substitution: safe(() => readAloudMemory?.substitution(r) ?? null),
        // The restores run again after Zotero moved the language inside a resolution of its own (issue #59)
        resyncs: safe(() => readAloudMemory?.resyncs(r) ?? null),
        active: safe(() => !!manager()?.active),
        paused: safe(() => !!manager()?.paused),
      };
    });
    return JSON.stringify(
      {
        memory: safe(() => ({ ...readMemory(prefs), voice: readDefaultVoice(prefs) })),
        // The global speed as its setting holds it, and whether the old memory's was copied into it (issue #82)
        speedPercent: safe(() => prefs.get(SPEED_PERCENT_PREF) ?? null),
        speedMigrated: safe(() => prefs.get(SPEED_MIGRATED_PREF) === true),
        syncInstalled: !!readAloudMemory,
        sameForAllDocuments: loadSettings(prefs).readAloud.sameForAllDocuments,
        globalSpeed: loadSettings(prefs).readAloud.globalSpeed,
        startingSpeed: startingSpeed(prefs),
        zotero,
        readers,
      },
      null,
      1,
    );
  },
};

Zotero.ZoteroTTS = {
  pluginPlayer: {
    setLayout: (value: string) => pluginPlayer?.setLayout(value),
    initSettings: (doc: Document) => pluginPlayer?.initSettings(doc),
    prepareSettingsMenu: (doc: Document) => pluginPlayer?.prepareSettingsMenu(doc),
  },
  startup,
  shutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  // The pane runs in this sandbox too, but its module has no reach to the
  // running memory-sync; a default picked there goes to the tabs through this
  prefsPane: {
    onPaneLoad: (doc: Document) => {
      pluginPlayer?.initSettings(doc);
      return onPaneLoad(doc, {
        affectedTabs: readingImpact.affectedTabs,
        // The global rows, in their window over the settings (issue #237)
        openReplacements: (parent) => openReplacements(parent, null),
        // Each affected tab with the close of its own player, the headphone
        // button's: the guard's Close and continue closes exactly the tabs
        // it listed (issue #160)
        affectedPlayers: (changes) =>
          readingImpact.affectedSessions(changes).map((session) => ({
            title: session.title,
            close: () => {
              playerStop.close(session.reader);
            },
          })),
        // A rewrite of Zotero's voices pref that is not a pick must not be learned as one
        applySilently: (fn) => (readAloudMemory ? readAloudMemory.applySilently(fn) : fn()),
        // The speech helper is one process for the whole of Zotero, so the
        // pane's samples and checks must use this session's, not one of their own
        providerDeps,
        voicesChanged: () => requestVoiceListRefresh?.(),
        // The Backup group's positions pair (#41): the live sampler's map,
        // and a merge in through the same adopt the WebDAV sync uses —
        // under this computer's library number (#187), only the strictly
        // newer taken
        positionsIO: {
          list: () => positionSync?.list() ?? [],
          importEntries: (entries) => {
            let taken = 0;
            const lookup = withLibrariesOnce(zoteroLibraries);
            for (const entry of entries) {
              let here: ReturnType<typeof entryHere> = null;
              try {
                here = entryHere(entry, lookup);
              } catch {
                continue;
              }
              if (here && positionSync?.adopt(here)) taken++;
            }
            // What was just merged should reach the other machines too
            positionTransport?.poke('import');
            sharedTransport?.poke('import');
            return taken;
          },
        },
        // The machine-id rename should reach the server soon (#41)
        settingsUploadSoon: () => settingsAutoUpload?.changed(),
        queueSettingsUpload: settingsUploads.run,
        settingsRestored: () => settingsSyncTransport?.poke('restore'),
        // The Sync group's two status lines (#68, ui/sync-status-rows.ts):
        // each transport's stats, a listener per completed sync, and a poke
        // of both transports when the pane opens — where the user looks
        sync: {
          settings: {
            stats: () => settingsSyncTransport?.stats() ?? null,
            watch: (onSynced) => {
              settingsSyncListeners.add(onSynced);
              return () => void settingsSyncListeners.delete(onSynced);
            },
          },
          positions: {
            stats: () => positionTransport?.stats() ?? null,
            // The Positions File's sync, whose failures the line reports too (#207)
            shared: () => sharedTransport?.stats() ?? null,
            watch: (onSynced) => {
              positionSyncListeners.add(onSynced);
              return () => void positionSyncListeners.delete(onSynced);
            },
          },
          poke: () => {
            settingsSyncTransport?.poke('pane-open');
            positionTransport?.poke('pane-open');
            sharedTransport?.poke('pane-open');
          },
        },
      });
    },
  },
  diagnostics,
};
