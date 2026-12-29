import { ALL_MODELS, compareModels, effectiveCompatibleModel, type ListedModel } from '../core/providers/model-list';
import { modelOption } from './model-menu';
import { displayVoiceId } from '../core/providers/compatible-voice';
import { initFollowChoice } from './follow-choice';
import { readDefaultVoice, DEFAULT_VOICE_KEY } from '../core/document-voices';
import type { FlatSettings } from '../core/settings-backup';
import { initBracketRows } from './bracket-rows';
import type { ProviderId, TTSProvider } from '../core/providers/types';
import { needsPersonalFishKey } from '../read-aloud/settings-impact';
import { isOpenRouterFishModel, openRouterChoice, openRouterModels, openRouterPublicReference } from '../core/providers/openrouter';
import { LOCAL_ENGINES } from '../core/providers/local/registry';
import { createProvider, fishModelList, type ProviderDeps } from '../core/providers/factory';
import { audioIdentity, createZoteroPrefs, DEFAULTS, PROVIDER_IDS, ZOTERO_SWITCH_IDS, hiddenZoteroTiers, isZoteroSwitch, loadSettings, PREF_PREFIX, type PrefsBackend, type SwitchId, WEBDAV_FOLDER_OBSERVER, webdavSwitchOn, zoteroSwitchTier } from '../core/settings';
import { machineId, renameMachineId } from '../core/machine-id';
import { getChromeWebSocket, newRequestId } from '../core/providers/azure';
import { SynthesisError } from '../core/providers/errors';
import { sentences, t } from '../core/l10n';
import { withTimeout } from '../core/timeout';
import { createWebDAVClient } from '../core/webdav';
import { CATALOG_CAP_MS, listNamedCatalog, providerNaming, providerTierColumns } from '../read-aloud/catalog';
import { FAVORITES_OBSERVER, FAVORITES_ONLY_OBSERVER, parseFavoriteVoices } from '../read-aloud/favorites';
import { languageNames } from '../read-aloud/language-dropdown';
import { READ_ALOUD_MEMORY_OBSERVER, SPEED_PERCENT_OBSERVER } from '../read-aloud/read-aloud-memory';
import type { PositionEntry } from '../read-aloud/read-aloud-position';
import { createZoteroVoiceService, type ZoteroVoiceService } from '../read-aloud/zotero-voices';
import { SHORTCUT_ACTIONS } from '../core/shortcut-actions';
import { initShortcutRows } from './shortcut-rows';
import { initBackupRows, type BackupFileIO } from './backup-rows';
import { initHelpTips } from './help-tips';
import { initSecretRows, type SecretRowsDocument } from './secret-rows';
import { markPlatform } from './platform-class';
import { initBoldLabels } from './bold-labels';
import { initAboutRows } from './about-rows';
import { initWebDAVRows, retireWebDAVRows, type WebDAVRows } from './webdav-rows';
import { initSyncStatusRows, type SyncOutcome } from './sync-status-rows';
import { SYNC_SETTINGS_OBSERVER } from '../core/settings-sync';
import type { SettingsSyncApplied, SettingsSyncStats, SyncProviderCheck } from '../core/settings-sync-transport';
import { SYNC_POSITIONS_OBSERVER, type PositionTransportStats } from '../read-aloud/position-transport';
import { initHighlightRows } from './highlight-rows';
import { initPrefetchRows, PREFETCH_OBSERVERS } from './prefetch-rows';
import { initProviderRows } from './provider-rows';
import { renderSectionHeading, type HeadingDoc } from './section-heading';
import { checkZoteroTier } from './zotero-tier-check';
import { initZoteroCreditRows } from './zotero-credit-rows';
import { createSamplePlayer, initVoiceBrowserRows } from './voice-browser-rows';
import { initGuardedReadingSwitches } from './guarded-reading-switches';
import { GLOBAL_SPEED_OBSERVER, type SpeedManagerLike } from '../read-aloud/default-speed';
import { forEachReader } from '../read-aloud/reader-access';
import { SAME_VOICE_OBSERVER } from '../read-aloud/default-voice';
import { askPaneQuestion, showPaneNotice, type AffectedTab } from './reading-guard';
import { createPlayerStop } from '../read-aloud/player-stop';
import { resolveReaderTheme, type ResolvedReaderTheme } from '../core/reader-theme';

const XHTML = 'http://www.w3.org/1999/xhtml';

/** Display name of the configured local engine, from the registry; the raw id if it is unknown. */
export function engineLabel(engineId: string): string {
  return LOCAL_ENGINES.find((e) => e.id === engineId)?.label ?? engineId;
}

export const TEST_CONNECTION_TIMEOUT_MS = 15_000;

export type ConnectionResult = {
  ok: boolean;
  message: string;
  /** The server's model ids, when it has a model list. */
  models?: string[];
  modelOptions?: ListedModel[];
};

/**
 * Prove the provider's configuration works: its probe first (for OpenAI,
 * whose voice list does not need the key), then the voice list. Bounded by a
 * timeout, because a server that never answers must read as a failure here,
 * not as "Testing…" forever. When the server has a model list and a model
 * was chosen, says whether the server lists it. With `synthesisVoice` set
 * (or `probeSynthesis`, which uses the first listed voice), also proves the
 * account can synthesize (checkSynthesis) — a key lists voices fine after
 * its quota ran out, and only this stage would say so.
 */
export async function testConnection(
  provider: TTSProvider,
  options: { keyOnly?: boolean; timeoutMs?: number; model?: string; synthesisVoice?: string; probeSynthesis?: boolean; newAbortController?: () => AbortController | null; check?: SyncProviderCheck } = {},
): Promise<ConnectionResult> {
  const timeoutMs = options.timeoutMs ?? TEST_CONNECTION_TIMEOUT_MS;
  const timeout = () => new SynthesisError('network', t('ztts-no-reply', { seconds: Math.round(timeoutMs / 1000) }));
  // Zotero injects a controller from the chrome window. Standalone hosts
  // can supply their own global constructor.
  const controller = options.newAbortController?.() ??
    (typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : null);
  const check = options.check;
  const signal = controller?.signal ?? check?.signal;
  const abort = () => controller?.abort();
  const ensureCurrent = () => {
    if (signal?.aborted === true || check?.signal?.aborted === true || check?.isCurrent() === false) throw timeout();
  };
  let models: string[] | undefined;
  let modelOptions: ListedModel[] | undefined;
  try {
    check?.signal?.addEventListener('abort', abort, { once: true });
    ensureCurrent();
    const listed = await withTimeout(
      (async () => {
        if (provider.listModelOptions) {
          modelOptions = [...await provider.listModelOptions(signal)].sort(compareModels);
          models = modelOptions.map(model => model.id);
        } else if (provider.listModels) models = await provider.listModels(signal);
        else await provider.checkConnection?.(signal);
        ensureCurrent();
        if (options.keyOnly) return { voices: [] };
        return { voices: await provider.listVoices({ signal, ...(provider.id === 'fish' && { refresh: true }),
          ...(provider.id === 'compatible' && { modelOptions }) }) };
      })(),
      timeoutMs,
      timeout, abort,
    );
    if (options.keyOnly) return { ok: true, models, modelOptions, message: t('ztts-key-valid') };
    let synthesisPart = '';
    // Probe with the configured voice, else the first voice the server just
    // listed — a fixed name like "alloy" is wrong on servers with their own
    // voice library, and the listed voices are ground truth everywhere.
    const probeVoice = options.synthesisVoice ?? (options.probeSynthesis ? listed.voices[0]?.id : undefined);
    if (probeVoice && provider.checkSynthesis) {
      ensureCurrent();
      try {
        await withTimeout(provider.checkSynthesis(probeVoice, signal), timeoutMs, timeout, abort);
        synthesisPart = t('ztts-synthesis-works');
      } catch (e) {
        // The server answered; what failed is spending, not connecting —
        // say so instead of the generic "Connection failed".
        const detail = e instanceof Error ? e.message : String(e);
        return { ok: false, models, modelOptions, message: t('ztts-synthesis-failed', { detail }) };
      }
    }
    // A provider that can prove word timestamps (Kokoro) does so here: any
    // OpenAI-compatible server lists voices fine, so only this tells a wrong
    // server apart while the user is still in the pane (issue #1).
    let timestampsPart = '';
    const timestampsVoice = listed.voices[0]?.id;
    if (timestampsVoice && provider.checkWordTimestamps) {
      ensureCurrent();
      try {
        const probed = await withTimeout(provider.checkWordTimestamps(timestampsVoice, signal), timeoutMs, timeout, abort);
        timestampsPart = probed.ok ? t('ztts-word-timestamps') : t('ztts-no-word-timestamps', { detail: probed.detail ?? t('ztts-no-word-timestamps-detail') });
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        return { ok: false, models, modelOptions, message: t('ztts-timestamp-check-failed', { detail }) };
      }
    }
    // The count as text: a number would come back with a grouping separator (1,914)
    const voicesPart = t('ztts-voices-available', { count: String(listed.voices.length) });
    const opening =
      models?.length && options.model
        ? models.includes(options.model)
          ? t('ztts-connected-model', { model: options.model })
          : t('ztts-connected-model-missing', { model: options.model })
        : t('ztts-connected');
    return { ok: true, models, modelOptions, message: sentences(opening, voicesPart, synthesisPart, timestampsPart) };
  } catch (e) {
    const kind = (e as { kind?: string })?.kind;
    const detail = e instanceof Error ? e.message : String(e);
    // A successful Model list can still help the reader make a manual
    // choice when automatic speech discovery or voice listing fails.
    const suggestions = provider.id === 'compatible' && modelOptions ? { models, modelOptions } : {};
    if (kind === 'local-server-down') {
      // The throw sites write this detail for this line — the System
      // provider's platform sentence, the speech helper's last error,
      // Kokoro's address — and only a bare kind has none (issue #47)
      return { ok: false, message: detail && detail !== kind ? detail : t('ztts-local-server-down') };
    }
    if (kind === 'no-key') {
      return { ok: false, message: t('ztts-no-key') };
    }
    if (kind === 'auth') {
      return { ok: false, ...suggestions, message: t('ztts-key-rejected', { detail }) };
    }
    if (kind === 'network') {
      return { ok: false, ...suggestions, message: t('ztts-cannot-connect', { detail }) };
    }
    return { ok: false, ...suggestions, message: t('ztts-connection-failed', { detail }) };
  } finally {
    check?.signal?.removeEventListener('abort', abort);
  }
}

/**
 * No `scripts` here on purpose: Zotero runs pane scripts before the pane's
 * markup is parsed and inserted, so a script cannot reach any element. The
 * root <vbox> of preferences.xhtml instead calls onPaneLoad from its
 * `onload`, which Zotero dispatches after insertion and pref binding.
 */
let pluginVersion = '';

export async function registerPrefsPane(rootURI: string, pluginID: string, version = ''): Promise<void> {
  pluginVersion = version;
  await Zotero.PreferencePanes.register({
    pluginID,
    id: 'zotero-tts-pane',
    src: rootURI + 'content/preferences.xhtml',
    // The ? icons' style; Zotero inserts it as a stylesheet of the whole
    // preferences window, so its rules are scoped by ztts- classes
    stylesheets: [rootURI + 'content/preferences.css'],
    label: 'OpenReader',
  });
}

/**
 * Zotero removes a plugin's panes on shutdown through an observer, but
 * notifies it only after awaiting the bootstrap's shutdown — on a reload
 * that is after the next instance's `register`, whose name check found the
 * old pane still there (issue #28). Removing the pane here, inside the
 * shutdown, leaves the observer nothing to do and the next register clear.
 */
export function unregisterPrefsPane(): void {
  retireWebDAVRows();
  if (typeof Zotero.PreferencePanes?.unregister === 'function') Zotero.PreferencePanes.unregister('zotero-tts-pane');
}

/**
 * The default machine name (core/machine-id.ts): the hostname, however the
 * platform spells it. Exported for src/index.ts, whose auto-upload names
 * the same file the pane's rows do.
 */
export function defaultMachineName(): string {
  try {
    const name = (Services as { dns?: { myHostName?: unknown } }).dns?.myHostName;
    if (typeof name === 'string' && name) return name;
  } catch {
    // No DNS service here; try the environment
  }
  try {
    const name = (Services as { env?: { get?(name: string): unknown } }).env?.get?.('COMPUTERNAME');
    if (typeof name === 'string' && name) return name;
  } catch {
    // The caller falls back to 'computer'
  }
  return '';
}

/** File dialogs and file access for the Backup group, on Zotero's own helpers. */
function backupFileIO(win: any): BackupFileIO {
  const pick = async (title: string, mode: 'open' | 'save', defaultName?: string): Promise<string | null> => {
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const fp = new FilePicker();
    fp.init(win, title, mode === 'save' ? fp.modeSave : fp.modeOpen);
    fp.appendFilter('JSON', '*.json');
    fp.defaultExtension = 'json';
    if (defaultName) fp.defaultString = defaultName;
    const rv = await fp.show();
    // The chosen path is `file` (a string, despite the name); there is no `path`
    const chosen = rv === fp.returnOK || rv === fp.returnReplace ? fp.file : null;
    return typeof chosen === 'string' && chosen ? chosen : null;
  };
  return {
    pickSavePath: (defaultName, kind) => pick(kind === 'positions' ? t('ztts-picker-export-positions') : t('ztts-picker-backup'), 'save', defaultName),
    pickOpenPath: kind => pick(kind === 'positions' ? t('ztts-picker-import-positions') : t('ztts-picker-restore'), 'open'),
    // IOUtils is handed to the plugin scope by Zotero's plugin loader
    writeFile: async (path, text) => {
      await IOUtils.writeUTF8(path, text);
    },
    readFile: (path) => IOUtils.readUTF8(path),
  };
}

/**
 * One bounded sample synthesis for the voice browser's play button. The
 * AbortController comes from the pane's chrome window — the plugin
 * sandbox's whitelist has none — and without one the timeout still fires,
 * only the request is not cancelled.
 */
async function synthesizeSample(win: any, prefs: PrefsBackend, id: ProviderId, voiceId: string, text: string, deps: ProviderDeps, shouldSubmit: () => boolean): Promise<Blob> {
  const provider = createProvider(id, loadSettings(prefs), deps);
  let controller: { signal: AbortSignal; abort(): void } | null = null;
  try {
    if (win?.AbortController) controller = new win.AbortController();
  } catch {
    controller = null;
  }
  const signal = controller?.signal ?? ({ aborted: false, addEventListener() {}, removeEventListener() {} } as unknown as AbortSignal);
  const result = await withTimeout(
    provider.synthesize(text, { voice: voiceId, signal, shouldSubmit }),
    TEST_CONNECTION_TIMEOUT_MS,
    () => new SynthesisError('network', t('ztts-no-audio', { seconds: Math.round(TEST_CONNECTION_TIMEOUT_MS / 1000) })),
    () => controller?.abort(),
  );
  return result.audio;
}

/**
 * Zotero's own Standard and Premium voices, through Zotero's own API client
 * — the very calls its reader makes (`_getReadAloudRemoteInterface`):
 * `tts/voices` for the catalog, `tts/sample` for a sample, which Zotero
 * sends without an API key, so it spends no credits. The client is all
 * either call needs, so the pane lists and plays these voices whether or
 * not a document is open.
 */
export function zoteroVoiceService(): ZoteroVoiceService {
  // Zotero's client answers with objects of the chrome compartment, which
  // this sandbox sees through Xray wrappers. Their contents are plain JSON,
  // which an Xray does show — but a listing that silently came up empty
  // would be a wasted round-trip, so the waiver is applied up front, as
  // read-aloud/system-voices.ts does with what the reader hands it.
  const waive = (value: unknown): any => {
    try {
      return Components.utils.waiveXrays(value);
    } catch {
      return value;
    }
  };
  return createZoteroVoiceService({
    client: async () => {
      if (typeof Zotero.Sync?.Runner?.getAPIClient !== 'function') return null;
      let apiKey: string | undefined;
      try {
        apiKey = await Zotero.Sync.Data.Local.getAPIKey();
      } catch {
        // Not signed in: tts/voices answers without a key, and tts/sample never wants one
      }
      const client = Zotero.Sync.Runner.getAPIClient({ apiKey });
      return {
        getReadAloudVoices: async () => waive(await client.getReadAloudVoices()),
        getReadAloudAudio: async (segment: 'sample', voiceId: string) => waive(await client.getReadAloudAudio(segment, voiceId)),
        getReadAloudCreditsRemaining: async () => waive(await client.getReadAloudCreditsRemaining()),
      };
    },
    // Zotero builds the Blob in the chrome window (syncAPIClient.js); the
    // player expects a sandbox Blob, like every provider's, so the bytes
    // are copied across rather than the object handed over.
    adoptAudio: async (audio: any) => new Blob([await audio.arrayBuffer()], { type: audio.type || 'audio/mpeg' }),
  });
}

/**
 * The theme the reader is showing right now, resolved as the reader does
 * (core/reader-theme.ts): the app's color scheme picks the light or the
 * dark theme pref, among Zotero's themes and the user's custom ones.
 */
function currentReaderTheme(win: any): ResolvedReaderTheme {
  let dark = false;
  try {
    dark = !!win?.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
  } catch {
    // A window without matchMedia is a light one
  }
  let customThemes: unknown = [];
  try {
    customThemes = Zotero.SyncedSettings.get(Zotero.Libraries.userLibraryID, 'readerCustomThemes') ?? [];
  } catch {
    // No synced settings (not logged in, or an older Zotero): built-in themes only
  }
  return resolveReaderTheme({
    appScheme: dark ? 'dark' : 'light',
    lightTheme: Zotero.Prefs.get('reader.lightTheme'),
    darkTheme: Zotero.Prefs.get('reader.darkTheme'),
    customThemes,
  });
}

/**
 * Every player that is open, in every window — a popup on screen, or a
 * session open behind it, paused included (read-aloud/player-stop.ts):
 * what the reading guard counts when the running plugin hands it no
 * impact check.
 */
const playerStop = createPlayerStop<any>({ readers: () => Zotero.Reader._readers ?? [], log: (e) => Zotero.logError(e) });

/**
 * A reading tab by the title of the item being read — the attachment's
 * parent where there is one — for the reading guard's message
 * (ui/reading-guard.ts).
 */
export function readingTabTitle(reader: any): string {
  try {
    const item = Zotero.Items.get(reader.itemID);
    const named = item?.parentItem ?? item;
    const title = typeof named?.getDisplayTitle === 'function' ? named.getDisplayTitle() : '';
    if (title) return title;
  } catch (e) {
    Zotero.logError(e);
  }
  return t('ztts-item', { id: String(reader?.itemID) });
}

/**
 * The OS prompt's version of the reading guard's question, where the
 * pane's own dialog cannot be shown: the Close label on the first button,
 * Cancel on the second and the default, so Enter cancels there too.
 */
function confirmClose(win: any, message: string): boolean {
  const ps = Services.prompt;
  const flags = ps.BUTTON_POS_0 * ps.BUTTON_TITLE_IS_STRING + ps.BUTTON_POS_1 * ps.BUTTON_TITLE_CANCEL + ps.BUTTON_POS_1_DEFAULT;
  return ps.confirmEx(win, 'OpenReader', message, flags, t('ztts-close-and-continue'), null, null, null, { value: false }) === 0;
}

/**
 * The check without the pane: what the settings sync runs after it adopted
 * a provider's settings (core/settings-sync-transport.ts, issue #68) — the
 * same probes, bounded the same way, no document to write into.
 */
export async function runConnectionCheck(prefs: PrefsBackend, id: SwitchId, deps: ProviderDeps, check?: SyncProviderCheck): Promise<ConnectionResult> {
  // One of Zotero's own tiers (issue #111): signed in, voices listed, credits — no provider to build
  if (isZoteroSwitch(id)) return checkZoteroTier(zoteroSwitchTier(id), { signedIn: () => !!Zotero.Sync?.Runner?.enabled, service: zoteroVoiceService() });
  const settings = loadSettings(prefs);
  let outcome: ConnectionResult;
  // Test connection and Enable retry a fixed environment: Windows queues
  // a fresh helper after prior synthesis, clearing System.Speech's cached
  // voice list and a spent start budget (#241); macOS clears its last error.
  if (id === 'system') deps.system?.backend?.reset();
  try {
    // Without a chrome window there may be no controller for the adapter's
    // own retries. Check permission at the fetch boundary too (#597).
    const provider = createProvider(id, settings, check && !check.signal ? {
      ...deps, fetch: (url, init) => {
        if (!check.isCurrent()) throw new SynthesisError('network', 'Settings sync check canceled');
        return deps.fetch(url, init);
      },
    } : deps);
    const specificCompatibleModel = id === 'compatible' && effectiveCompatibleModel(settings.compatible.model) !== ALL_MODELS;
    outcome = await testConnection(provider, {
      check,
      newAbortController: deps.newAbortController,
      keyOnly: id === 'fish' || id === 'mimo' || id === 'openrouter',
      model: specificCompatibleModel ? settings.compatible.model : undefined,
      synthesisVoice: id === 'azure' ? settings.azure.voice : undefined,
      // The System provider defines checkSynthesis only where it has no
      // word marks to probe (macOS): one real `say`, caught here not mid-sentence
      // Cloudflare's first listed voice is a MeloTTS one, the cheapest probe it has;
      // Speechify's two characters go through its queue, never beside a reading tab's request;
      probeSynthesis: specificCompatibleModel || id === 'system' || id === 'cloudflare' || id === 'speechify',
    });
  } catch (e) {
    outcome = { ok: false, message: t('ztts-connection-failed', { detail: String(e) }) };
  }
  return outcome;
}

function showCompatibleSuggestions(doc: Document, options: ListedModel[]): void {
  const suggestions = doc.getElementById('ztts-compatible-models');
  if (suggestions) {
    suggestions.replaceChildren(
      ...[{ id: ALL_MODELS, label: t('ztts-all-models') },
        ...options.map(modelOption)].map((model) => {
        const option = doc.createElementNS(XHTML, 'option') as HTMLOptionElement;
        option.value = model.id === ALL_MODELS ? model.label : model.id;
        option.label = model.label;
        return option;
      }),
    );
  }
}

/** What the pane needs from the plugin's running state (src/index.ts hands it over). */
export interface PaneHooks {
  affectedTabs?(changes: FlatSettings): string[];
  /** The same tabs with the close of each one's player, for the guard's Close and continue (issue #160). */
  affectedPlayers?(changes: FlatSettings): AffectedTab[];

  /**
   * What the running plugin builds providers with (src/index.ts). It carries
   * the session's speech helper, which is one process for the whole of
   * Zotero and so cannot be made here; without it the pane still works, and
   * the system provider reports that it has none.
   */
  providerDeps?(): ProviderDeps;
  /** A successful check or switch changed the offered voices, even when no preference changed (#241). */
  voicesChanged?(): void;
  /** memory-sync's applySilently: a rewrite of Zotero's voices pref that is not a user's pick must not be learned as one. */
  applySilently?<T>(fn: () => T): T;
  /** The live position store's view (src/index.ts): what Export writes, what Import merges into. */
  positionsIO?: {
    list(): PositionEntry[];
    importEntries(entries: PositionEntry[]): number;
  };
  /** A prod at settings-autoupload (src/index.ts): the machine-id rename should reach the server soon. */
  settingsUploadSoon?(): void;
  queueSettingsUpload?(target: string, write: () => Promise<string>): Promise<string>;
  settingsRestored?(): void;
  /** The replacements window with the global rows alone (issue #237, ui/replacements-dialog.ts), over the settings window. */
  openReplacements?(parent: Window): void;
  /** The Sync group's two status lines (src/index.ts, #68): each transport's stats, a listener per completed sync, and a poke of both when the pane opens. */
  sync?: {
    settings: { stats(): SettingsSyncStats | null; watch(onSynced: (report: SettingsSyncApplied | null) => void): () => void };
    /** `shared` is the Positions File's sync (issue #207); `watch` hears the completed syncs of both files. */
    positions: { stats(): PositionTransportStats | null; shared(): SyncOutcome | null; watch(onSynced: () => void): () => void };
    poke(): void;
  };
}

export function onPaneLoad(doc: Document, hooks: PaneHooks = {}): void {
  const prefs = createZoteroPrefs();
  // The platform as a class on the pane's root, for the sheet's macOS-only
  // rules, and the System voices note written for this platform (ui/platform-class.ts)
  markPlatform(doc, { isMac: Zotero.isMac, isWin: Zotero.isWin });
  /** Providers are built from this everywhere in the pane, so the samples and the checks reach the same speech helper the readers do. */
  const newPaneAbortController = (): AbortController | null => {
    const ctor = doc.defaultView?.AbortController;
    return typeof ctor === 'function' ? new ctor() : null;
  };
  const providerDeps = (): ProviderDeps =>
    hooks.providerDeps?.() ?? { fetch, getWebSocket: getChromeWebSocket, newRequestId, newAbortController: newPaneAbortController };
  // Compatible also accepts arbitrary server-specific IDs. Localize the
  // reserved menu choice while keeping the persisted value locale-independent.
  const compatibleModel = doc.getElementById('ztts-compatible-model') as HTMLInputElement | null;
  const compatibleAll = doc.getElementById('ztts-compatible-all-models') as HTMLOptionElement | null;
  const allLabel = t('ztts-all-models');
  if (compatibleAll) compatibleAll.value = allLabel;
  if (compatibleModel) compatibleModel.placeholder = allLabel;
  const modelPref = PREF_PREFIX + 'compatible.model';
  const showCompatibleModel = () => {
    if (!compatibleModel) return;
    const raw = String(prefs.get(modelPref) ?? '');
    const value = raw.trim() ? raw : '';
    compatibleModel.value = value === ALL_MODELS ? allLabel : value;
  };
  const saveCompatibleModel = () => {
    if (!compatibleModel || compatibleModel.disabled) return;
    const value = compatibleModel.value;
    prefs.set(modelPref, value === allLabel ? ALL_MODELS : value);
  };
  showCompatibleModel();
  compatibleModel?.addEventListener('input', saveCompatibleModel);
  const modelObserver = compatibleModel && Zotero.Prefs.registerObserver('zotero-tts.compatible.model', showCompatibleModel);
  let suggestionsRevision = 0;
  const suggestionObservers = compatibleModel ? ['baseURL', 'apiKey', 'headers'].map(field =>
    Zotero.Prefs.registerObserver('zotero-tts.compatible.' + field, () => {
      ++suggestionsRevision;
      showCompatibleSuggestions(doc, []);
    })) : [];
  const followChoice = initFollowChoice(doc as unknown as Parameters<typeof initFollowChoice>[0], prefs, (name, changed) => {
    const token = Zotero.Prefs.registerObserver(name, changed);
    return () => Zotero.Prefs.unregisterObserver(token);
  });
  const shortcutRows = initShortcutRows(doc, prefs, Zotero.isMac ? 'Cmd' : Zotero.isWin ? 'Win' : 'Super', refresh => {
    const tokens = SHORTCUT_ACTIONS.map(action => Zotero.Prefs.registerObserver('zotero-tts.shortcuts.' + action, refresh));
    return () => tokens.forEach(token => Zotero.Prefs.unregisterObserver(token));
  });
  // The ? icons: their text opens at once, not after Zotero's tooltip delay (ui/help-tips.ts)
  initHelpTips(doc);
  // The eye after each key, gateway header line and the WebDAV password
  // (ui/secret-rows.ts): the markup masks them, this uncovers them
  initSecretRows(doc as unknown as SecretRowsDocument);
  // A checkbox's `bold` run: the label attribute is plain text (ui/bold-labels.ts)
  initBoldLabels(doc);
  // The About section at the foot of the pane (ui/about-rows.ts):
  // registerPrefsPane kept the version startup handed the plugin, and the
  // date and time come baked into the bundle
  initAboutRows(doc, { version: pluginVersion });
  // The switches' prefs are also written behind the pane's back — the key,
  // a restore, the sync — so the rows watch them to repaint and grey
  const highlightRows = initHighlightRows(doc, prefs, {
    theme: () => currentReaderTheme(doc.defaultView),
    watch: (name, onChange) => {
      const token = Zotero.Prefs.registerObserver(name, onChange);
      return () => Zotero.Prefs.unregisterObserver(token);
    },
  });
  // The prefetch's two numbers show the defaults, grayed, while Custom
  // prefetch is off; a restore or the sync writes them too (ui/prefetch-rows.ts)
  const prefetchRows = initPrefetchRows(doc, {
    prefs,
    watch: (onChange) => {
      const tokens = PREFETCH_OBSERVERS.map((name) => Zotero.Prefs.registerObserver(name, onChange));
      return () => tokens.forEach((token) => Zotero.Prefs.unregisterObserver(token));
    },
  });

  const win = doc.defaultView;
  // The shared impact check names only the affected sessions, and its
  // Close and continue closes exactly those (issue #160). The notice
  // belongs to this pane, so it follows the pane's theme on every platform.
  const readingGuard = {
    affectedTabs: hooks.affectedTabs,
    affectedPlayers: hooks.affectedPlayers,
    readingTabs: () => playerStop.open().map(readingTabTitle),
    warn: (message: string) => showPaneNotice(doc, message, (text) => Services.prompt.alert(win, 'OpenReader', text)),
    askToClose: (message: string) =>
      askPaneQuestion(doc, message, { confirm: t('ztts-close-and-continue'), cancel: t('ztts-cancel') }, (text) => confirmClose(win, text)),
  };
  const bracketRows = initBracketRows(doc, {
    prefs,
    watch: (name, onChange) => {
      const token = Zotero.Prefs.registerObserver(name, onChange);
      return () => Zotero.Prefs.unregisterObserver(token);
    },
    askDefaults: message => askPaneQuestion(doc, message,
      { confirm: t('ztts-bracket-use-defaults'), cancel: t('ztts-cancel') },
      text => {
        const ps = Services.prompt;
        const flags = ps.BUTTON_POS_0 * ps.BUTTON_TITLE_IS_STRING + ps.BUTTON_POS_1 * ps.BUTTON_TITLE_CANCEL;
        return ps.confirmEx(win, 'OpenReader', text, flags, t('ztts-bracket-use-defaults'), null, null, null, { value: false }) === 0;
      }),
  });
  // Replacements (issue #237): the global rows, in a window of their own
  const replacementsButton = doc.getElementById('ztts-replacements-open');
  const openReplacements = () => { if (win) hooks.openReplacements?.(win); };
  replacementsButton?.addEventListener('command', openReplacements);
  // Unbound checkboxes write only after the Reading guard allows the change.
  const guardedReadingSwitches = initGuardedReadingSwitches(doc, {
    prefs,
    ...readingGuard,
    watch: (name, onChange) => {
      const token = Zotero.Prefs.registerObserver(name, onChange);
      return () => Zotero.Prefs.unregisterObserver(token);
    },
    // Only a favorite can be the default while the popup offers only
    // favorites: the switch does not go on over a default that is not one
    // (issue #35). Named as the browser names it when it is listed, by its
    // id when it is not — the status line's own convention.
    unmarkedDefault: () => {
      const settings = loadSettings(prefs);
      const voice = readDefaultVoice(prefs);
      if (!voice || parseFavoriteVoices(settings.readAloud.favoriteVoices).includes(voice.id)) return null;
      return voiceBrowserRows.labelOf(voice.id) ?? displayVoiceId(voice.id);
    },
  });
  const voiceBrowserRows = initVoiceBrowserRows(doc, {
    prefs,
    ...readingGuard,
    // The very catalog the Read Aloud interface publishes, so the browser
    // and the popup agree on voices and names. Bounded like every network
    // call: a hanging server must become a status line, not a spinner —
    // each provider on its own inside the catalog (issue #55), its request
    // cancelled with a controller from the pane's window since the sandbox
    // has none, and the cap on the whole listing as the last resort.
    listCatalog: () => {
      const settings = loadSettings(prefs);
      return withTimeout(
        listNamedCatalog(settings, (id) => createProvider(id, settings, providerDeps()), (e) => Zotero.logError(e), {
          newAbortController: newPaneAbortController,
        }),
        CATALOG_CAP_MS,
        () => new SynthesisError('network', t('ztts-no-voice-list', { seconds: Math.round(CATALOG_CAP_MS / 1000) })),
      );
    },
    sampleAllowed: voice => {
      if (voice.provider !== 'openrouter') return true;
      const model = prefs.get(PREF_PREFIX + 'openrouter.model');
      return !model || openRouterChoice(voice.id)?.model === model;
    },
    synthesizeSample: (id, voiceId, text, shouldSubmit) => synthesizeSample(win, prefs, id, voiceId, text, providerDeps(), shouldSubmit),
    audioIdentity: (id, voice) => audioIdentity(loadSettings(prefs), id, voice, providerDeps().fetch),
    // The first column: every enabled provider, whether or not it lists
    // anything right now, and Zotero's two (issue #110)
    tierColumns: () => providerTierColumns(loadSettings(prefs)),
    // Zotero's own Standard and Premium voices, listed and sampled beside
    // the plugin's; failing on its own leaves the plugin's voices listed.
    // A tier switched off is not listed (issue #111)
    listZoteroVoices: async () => {
      const hidden: readonly string[] = hiddenZoteroTiers(loadSettings(prefs));
      if (hidden.length === ZOTERO_SWITCH_IDS.length) return [];
      return (await zoteroVoiceService().listVoices()).filter((voice) => !hidden.includes(voice.tier));
    },
    sampleZoteroVoice: (voiceId) => zoteroVoiceService().sample(voiceId),
    // A detached element plays fine; the pane window closing stops it. The
    // samples play at the Read Aloud volume, read per sample (issue #62)
    player: createSamplePlayer(
      () => doc.createElementNS(XHTML, 'audio') as HTMLAudioElement,
      () => loadSettings(prefs).readAloud.volume,
    ),
    // Named as the player's language dropdown names them, in the app's locale
    languageNames: (locales) => languageNames(locales, { locale: Zotero.locale ?? 'en' }),
    // The manager of every open reader, the way the shortcuts reach it: a
    // released slider changes the pace of a document that is playing at once
    readAloudManagers: () => {
      const managers: SpeedManagerLike[] = [];
      const isDead = (value: unknown) => Components.utils.isDeadWrapper(value);
      forEachReader(Zotero.Reader._readers ?? [], reader => {
        const manager = reader?._internalReader?._readAloudManager;
        if (manager && !isDead(manager)) managers.push(manager);
      }, { isDead, error: e => Zotero.logError(e) });
      return managers;
    },
    // Read on release and at every repaint of the status line, so the checkboxes below apply at once
    globalSpeed: () => loadSettings(prefs).readAloud.globalSpeed,
    sameVoice: () => true,
    // Either "everywhere" checkbox of the Reading group flipped: the status line repaints
    watchSwitches: (onChange) => {
      const tokens = [SAME_VOICE_OBSERVER, GLOBAL_SPEED_OBSERVER].map((name) => Zotero.Prefs.registerObserver(name, onChange));
      return () => tokens.forEach((token) => Zotero.Prefs.unregisterObserver(token));
    },
    log: (e) => Zotero.logError(e),
    // The player's slider and the shortcuts move the memory (memory-sync),
    // the settings sync and a restore the global speed (issue #82); the
    // pane's slider follows while it is open. Observers fire
    // synchronously inside Zotero.Prefs.set; names are relative to extensions.zotero.
    watchMemory: (onSpeed, onVoice) => {
      const tokens = [
        Zotero.Prefs.registerObserver(SPEED_PERCENT_OBSERVER, onSpeed),
        Zotero.Prefs.registerObserver(READ_ALOUD_MEMORY_OBSERVER, onVoice),
        Zotero.Prefs.registerObserver('zotero-tts.' + DEFAULT_VOICE_KEY, onVoice),
      ];
      return () => tokens.forEach(token => Zotero.Prefs.unregisterObserver(token));
    },
    // Only a favorite can be the default while the popup offers only favorites
    favoritesOnly: () => loadSettings(prefs).readAloud.favoritesOnly,
    watchFavoritesOnly: (onChange) => {
      const token = Zotero.Prefs.registerObserver(FAVORITES_ONLY_OBSERVER, onChange);
      return () => Zotero.Prefs.unregisterObserver(token);
    },
    watchFavorites: (onChange) => {
      const token = Zotero.Prefs.registerObserver(FAVORITES_OBSERVER, onChange);
      return () => Zotero.Prefs.unregisterObserver(token);
    },
  });
  let providerRows: ReturnType<typeof initProviderRows> | null = null;
  let paneClosed = false;
  // The observers must not outlive the pane: the window closing is their end
  win?.addEventListener(
    'unload',
    () => {
      paneClosed = true;
      compatibleModel?.removeEventListener('input', saveCompatibleModel);
      if (modelObserver != null) Zotero.Prefs.unregisterObserver(modelObserver);
      for (const token of suggestionObservers) Zotero.Prefs.unregisterObserver(token);
      providerRows?.dispose();
      followChoice.dispose();
      shortcutRows.dispose();
      voiceBrowserRows.dispose();
      prefetchRows.dispose();
      guardedReadingSwitches.dispose();
      bracketRows.dispose();
      replacementsButton?.removeEventListener('command', openReplacements);
      highlightRows.dispose();
    },
    { once: true },
  );
  // The popup lists the catalog on every open; the pane doing the same on
  // load costs one request per enabled provider and spends nothing.
  void voiceBrowserRows.load();

  // The credits under each of Zotero's tiers, with Add more time, and a Log
  // in link while signed out (issue #159): read now, after a tier's check
  // and at a sign-in or sign-out. Log in goes where Zotero's own player's
  // does, the Account pane with the sign-in started; this window is the one
  // openPreferences finds and navigates (utilities_internal.js 1852-1871),
  // behind a timeout as Zotero's reader calls it (xpcom/reader.js 636-639)
  const zoteroCredits = initZoteroCreditRows(doc, {
    signedIn: () => !!Zotero.Sync?.Runner?.enabled,
    service: zoteroVoiceService(),
    openAccount: () => setTimeout(() => Zotero.Utilities.Internal.openPreferences('zotero-prefpane-account', { action: 'logIn' })),
    log: (e) => Zotero.logError(e),
  });
  void zoteroCredits.refresh();

  // A restore writes switches and fields synchronously, one at a time.
  // Repaint buttons at once, but list only the completed settings, once.
  let externalRefreshPending = false;
  let externalCreditsChanged = false;
  const refreshExternalSwitch = (id: SwitchId, personalSourceChanged = false) => {
    // A change of Fish sources can retire a preview even if the Model ID
    // still matches. Stop it before the replacement listing arrives (#532).
    const fishSources = id === 'openrouter' && isOpenRouterFishModel(prefs.get(PREF_PREFIX + 'openrouter.model'));
    voiceBrowserRows.invalidate(voice => {
      if (voice.provider !== 'openrouter') return false;
      if (fishSources) return true;
      if (!personalSourceChanged) return false;
      const { openrouter } = loadSettings(prefs);
      return needsPersonalFishKey(voice.id, openrouter.includeManual ? openrouter.voices : '',
        ref => openRouterPublicReference(providerDeps().fetch, ref));
    });
    externalCreditsChanged ||= isZoteroSwitch(id);
    if (externalRefreshPending) return;
    externalRefreshPending = true;
    void Promise.resolve().then(() => {
      externalRefreshPending = false;
      if (paneClosed) return;
      void voiceBrowserRows.load();
      if (externalCreditsChanged) void zoteroCredits.refresh();
      externalCreditsChanged = false;
    });
  };
  // Sync can replace an enabled Provider's setup without touching its
  // switch. Retire its rows before verification and upload finish (#460).
  const catalogObservers = PROVIDER_IDS.flatMap(id =>
    Object.keys(DEFAULTS[id]).filter(field => field !== 'enabled').map(field =>
      Zotero.Prefs.registerObserver(`zotero-tts.${id}.${field}`, () => {
        // A saved All models personal source can use the Fish key even with Fish Audio off (#622).
        const personalSwitch = id === 'openrouter' && field === 'includeOwn';
        const fishKey = id === 'fish' && field === 'apiKey' && prefs.get(PREF_PREFIX + 'openrouter.includeOwn') === true;
        if ((personalSwitch || fishKey) && !prefs.get(PREF_PREFIX + 'openrouter.model') &&
            prefs.get(PREF_PREFIX + 'openrouter.enabled') === true) {
          refreshExternalSwitch('openrouter', true);
        } else if (!personalSwitch && prefs.get(PREF_PREFIX + id + '.enabled') === true) refreshExternalSwitch(id);
      })));
  win?.addEventListener('unload', () => {
    for (const token of catalogObservers) Zotero.Prefs.unregisterObserver(token);
  }, { once: true });

  // Restore checks can outlive this pane. A change of server or account
  // invalidates suggestions even if the original values return (#612).
  const checkProvider = async (id: SwitchId) => {
    const revision = id === 'compatible' ? ++suggestionsRevision : null;
    const outcome = await runConnectionCheck(prefs, id, providerDeps());
    if (revision === suggestionsRevision && outcome.models && !paneClosed && doc.defaultView && !doc.defaultView.closed) {
      showCompatibleSuggestions(doc, outcome.modelOptions ?? outcome.models.map(id => ({ id })));
    }
    return outcome;
  };
  // The provider switches: Enable runs checkProvider and locks the section,
  // and the voice browser lists again on every switch (ui/provider-rows.ts)
  providerRows = initProviderRows(doc, {
    prefs,
    ...readingGuard,
    watch: (name, changed) => {
      const token = Zotero.Prefs.registerObserver(name, changed);
      return () => Zotero.Prefs.unregisterObserver(token);
    },
    watchAccount: notify => {
      // Restore verification can still commit after the pane observer leaves (#558).
      const token = Zotero.Notifier.registerObserver({ notify }, ['api-key'], 'zotero-tts-tier-check');
      return () => Zotero.Notifier.unregisterObserver(token);
    },
    onExternalSwitch: refreshExternalSwitch,
    check: checkProvider,
    loadFishModels: force => fishModelList(providerDeps().fetch, force),
    loadModels: async id => {
      const deps = providerDeps();
      if (id === 'openrouter') {
        return (await openRouterModels(deps.fetch)).map(model => modelOption(model));
      }
      const result = await runConnectionCheck(prefs, id, deps);
      if (!result.ok || !result.models) throw new Error(result.message);
      return (result.modelOptions ?? result.models.map(id => ({ id }))).map(m => modelOption(m));
    },
    onVoicesChanged: () => {
      void voiceBrowserRows.load();
      hooks.voicesChanged?.();
    },
    // Zotero's own tiers need a Zotero account: without one their Enable is greyed (issue #130)
    blocked: (id) => (isZoteroSwitch(id) && !Zotero.Sync?.Runner?.enabled ? t('ztts-zotero-not-signed-in') : null),
    onChecked: (id) => {
      if (isZoteroSwitch(id)) void zoteroCredits.refresh();
    },
  });
  // Signing in or out — in this very window's Sync pane, as often as not —
  // moves those two buttons at once: the notification Zotero's reader
  // follows for its own flag (xpcom/reader.js 2879-2882), sent once the
  // login is saved or removed (xpcom/sync/syncLocal.js setAPIKey)
  let accountObserver: string | null = null;
  try {
    accountObserver = Zotero.Notifier.registerObserver(
      {
        notify: () => {
          providerRows?.refresh();
          void zoteroCredits.refresh();
        },
      },
      ['api-key'],
      'zotero-tts-pane',
    );
  } catch (e) {
    Zotero.logError(e);
  }
  win?.addEventListener(
    'unload',
    () => {
      if (accountObserver !== null) Zotero.Notifier.unregisterObserver(accountObserver);
    },
    { once: true },
  );
  // The local engine's heading, named and linked from the registry (issue #112)
  const localHeading = doc.getElementById('ztts-local-heading');
  if (localHeading) {
    const engineId = loadSettings(prefs).local.engine;
    renderSectionHeading(doc as unknown as HeadingDoc, localHeading, engineLabel(engineId), LOCAL_ENGINES.find((e) => e.id === engineId)?.site ?? null);
  }

  // The folder's switch and lock, repainted by a restore like the provider switches (issue #173)
  let webdavRows: WebDAVRows | null = null;
  // Bound inputs redraw themselves (Zotero observes every bound pref); these rows do not
  const refreshUnboundRows = () => {
    shortcutRows.refresh();
    highlightRows.refresh();
    prefetchRows.refresh();
    guardedReadingSwitches.refresh();
    bracketRows.refresh();
    voiceBrowserRows.refresh();
    // Provider settings refresh their switches and nested controls together.
    providerRows?.refresh();
    webdavRows?.refresh();
  };
  const restoreDeps = {
    prefs,
    ...readingGuard,
    pluginVersion,
    now: () => new Date().toISOString(),
    confirm: (message: string): boolean => Services.prompt.confirm(win, 'OpenReader', message),
    onRestored: () => {
      refreshUnboundRows();
      if (!externalRefreshPending) void voiceBrowserRows.load();
      hooks.settingsRestored?.();
    },
    // A restore writes the provider switches straight to the prefs, so it
    // ends in the check Enable would have run: a provider the restored
    // settings turn on but that does not work here goes back off, with its
    // failure beside it (ui/provider-rows.ts, issue #21). The WebDAV
    // folder's switch is checked the same way, at the same time (issue #175)
    verifyProviders: async (restored: FlatSettings, source: 'file' | 'server' = 'file') =>
      sentences(...(await Promise.all([providerRows?.verifyEnabled() ?? Promise.resolve(''), webdavRows?.verifyEnabled(restored['webdav.enabled'] as boolean | undefined, source) ?? Promise.resolve('')]))),
  };
  initBackupRows(doc, { ...backupFileIO(win), ...restoreDeps, positions: hooks.positionsIO });
  // The sandbox's own fetch, and the pane window's AbortController, whose
  // abort closes the connection of a reply that stalled (issue #169)
  webdavRows = initWebDAVRows(doc, {
    ...restoreDeps,
    verifyProviders: restored => restoreDeps.verifyProviders(restored, 'server'),
    queueUpload: hooks.queueSettingsUpload,
    createClient: (cfg, isCurrent) => createWebDAVClient(cfg, { fetch, isCurrent, newAbortController: newPaneAbortController }),
    machineId: {
      get: () => machineId(prefs, defaultMachineName),
      set: (raw) => renameMachineId(prefs, raw, defaultMachineName),
    },
    // Services.prompt.select: a plain list dialog, the chosen index in out.value
    select: (title, options) => {
      const out = { value: -1 };
      const ok = Services.prompt.select(win, 'OpenReader', title, options, out);
      return ok && out.value >= 0 ? out.value : null;
    },
    onMachineRenamed: () => hooks.settingsUploadSoon?.(),
  });
  // The two lines of the Sync group (#68), one under each switch: what the
  // last sync of the positions and of the settings did here, kept current
  // while the pane is open; a settings sync that changed settings here
  // redraws the unbound rows as a restore does
  const watchPref = (name: string, onChange: () => void) => {
    const token = Zotero.Prefs.registerObserver(name, onChange);
    return () => Zotero.Prefs.unregisterObserver(token);
  };
  // A restored folder can finish verification after Settings reopens (#569).
  const unwatchFolder = watchPref(WEBDAV_FOLDER_OBSERVER, () => webdavRows?.refresh());
  win?.addEventListener('unload', unwatchFolder, { once: true });
  // A line follows its switch and the folder's: off, either one hides it (issue #173)
  const watchSwitchAndFolder = (name: string, onChange: () => void) => {
    const unwatch = [watchPref(name, onChange), watchPref(WEBDAV_FOLDER_OBSERVER, onChange)];
    return () => unwatch.forEach((stop) => stop());
  };
  const syncStatus = initSyncStatusRows(doc, {
    formatTime: (ts) => new Date(ts).toLocaleTimeString(),
    settings: {
      enabled: () => webdavSwitchOn(loadSettings(prefs).webdav, 'syncSettings'),
      stats: () => hooks.sync?.settings.stats() ?? null,
      watch: (onSynced) => hooks.sync?.settings.watch(onSynced) ?? (() => {}),
      watchSwitch: (onChange) => watchSwitchAndFolder(SYNC_SETTINGS_OBSERVER, onChange),
      // Provider observers already scheduled the listing at write time.
      // A sync report can arrive after that listing finishes (#454).
      onApplied: refreshUnboundRows,
      naming: () => providerNaming(loadSettings(prefs)),
    },
    positions: {
      enabled: () => webdavSwitchOn(loadSettings(prefs).webdav, 'syncPositions'),
      stats: () => hooks.sync?.positions.stats() ?? null,
      shared: () => hooks.sync?.positions.shared() ?? null,
      watch: (onSynced) => hooks.sync?.positions.watch(onSynced) ?? (() => {}),
      watchSwitch: (onChange) => watchSwitchAndFolder(SYNC_POSITIONS_OBSERVER, onChange),
    },
  });
  win?.addEventListener('unload', () => syncStatus.dispose(), { once: true });
  // Opening the pane is where the user looks for what the other computers changed
  hooks.sync?.poke();
}
