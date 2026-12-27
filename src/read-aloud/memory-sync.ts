import { displayVoiceId } from '../core/providers/compatible-voice';
import { t } from '../core/l10n';
import { createDocumentVoices, readDefaultVoice, writeDefaultVoice } from '../core/document-voices';
import { PREF_PREFIX } from '../core/settings';
import {
  isLanguageSupported,
  persistSpeed,
  READ_ALOUD_VOICES_PREF,
  readReadAloudVoices,
  resolveVoiceLang,
  zoteroKeepsRegion,
  type VoiceEntry,
  type VoicesMap,
} from '../core/read-aloud-speed';
import type { PrefsBackend } from '../core/settings';
import { GLOBAL_SPEED_OBSERVER, setDefaultSpeed, settingDefaultSpeed, type SpeedManagerLike } from './default-speed';
import {
  memoryFromVoices,
  memoryLangForLocale,
  noteVoicesChange,
  pendingCompatibleVoice,
  pickSubstitute,
  planSync,
  readGlobalSpeed,
  readMemory,
  sameChoice,
  SPEED_PERCENT_OBSERVER,
  substitutionMessage,
  writeMemory,
  type ReadAloudMemory,
  type VoiceChoice,
} from './read-aloud-memory';
import { createProtoPatches } from './proto-patches';
import { ownerOf } from './system-voices';
import type { UnlistedProvider } from './catalog';
import { decodeVoiceId, isZoteroTier, matchesVoiceChoice, pluginVoiceTier, providerTierLabel, type ListedVoice } from './voice-catalog';

/**
 * Restores a document's independent voice before Zotero resolves its native
 * per-language memory, and keeps the existing global-speed behavior.
 *
 * Document identity is supplied by the Zotero adapter. Opening copies the
 * global default once; only committed, explicit player picks save manual
 * choices. A session pins its voice until deactivate, so a remote settings
 * merge cannot change a paused or playing session. Activation and controller
 * creation both guard against native fallbacks when a saved voice is absent.
 *
 * The native restore still needs the language lane, region and tier staged
 * before it runs (issues #26, #36, #37, #49, #59). The legacy behavior remains
 * available to adapters without document identity; the Zotero adapter always
 * supplies it. Every reader hook is exported and restored on disposal.
 */

/** Zotero.Prefs.registerObserver takes names relative to `extensions.zotero.`. */
export const READ_ALOUD_VOICES_OBSERVER = 'reader.readAloudVoices';

export interface ReadAloudMemoryDeps {
  /** Stable library namespace plus attachment key. Enables independent document voices. */
  documentKey?(reader: unknown): string | null;
  /** This reader receives the plugin's catalog and must not use native voice preference resolution. */
  ownsCatalog?(reader: unknown): boolean;
  /** Authorize an initial activation with the exact Document voice, not just the popup opening. */
  mayActivate?(reader: unknown, voice: VoiceChoice | null): boolean;
  /** A shortcut prepares other playing readers before the existing restore is applied. */
  deferVoiceChange?(reader: unknown, id: string, restore: () => void): boolean;
  isVoicePreview?(reader: unknown): boolean;
  prefs: PrefsBackend;
  /** The "one voice everywhere" setting (`readAloud.sameForAllDocuments`), read on every use so the pane's checkbox applies at once. */
  sameVoice(): boolean;
  /** The "one speed everywhere" setting (`readAloud.globalSpeed`), read the same way; off, Zotero keeps a speed per document language. */
  globalSpeed(): boolean;
  /** What Zotero's resolveLanguage reads as `navigator.languages` when it picks among regional entries: a reader window's, since the sandbox has none. Absent or empty, Zotero's default regions decide. */
  preferredLanguages?(): readonly string[];
  registerObserver(name: string, handler: () => void): unknown;
  unregisterObserver(token: unknown): void;
  /** The readers currently open, so dispose() can restore what attach() patched. */
  readers(): unknown[];
  /**
   * Makes a sandbox function callable from the compartment of `target`
   * (Components.utils.exportFunction in Zotero). Optional for tests, which
   * run in one compartment.
   */
  exportFunction?(fn: SyncMethod, target: object): SyncMethod;
  /** Components.utils.waiveXrays for what the reader passes into an exported hook (`this`, the options object). Optional for tests. */
  waiveXrays?(value: unknown): unknown;
  /**
   * Copies Zotero's pref into the reader's own state
   * (`_state.readAloudVoices`), which Zotero's restore reads — what
   * Zotero's per-reader pref observer does (`_handleReadAloudVoicesPrefChange`).
   * Zotero.Prefs calls its observers in registration order, and a reader
   * opened after the plugin started registers after this sync: inside one
   * write of the pref this sync runs first, and the reader's copy is
   * still the old entry. A resync refreshes it before the restore.
   */
  refreshVoices?(reader: unknown): void;
  /** Every favorite voice id, switch or no switch: what a substitute prefers (read-aloud-memory.ts pickSubstitute). */
  favorites?(): readonly string[];
  /**
   * The local engine's display name ("Kokoro"), read per use: what the
   * local provider's voices are filed under in Zotero's per-tier memory
   * (voice-catalog.ts tierForProvider, issue #110). Absent, those voices
   * are filed under the unknown-engine key.
   */
  localEngine?(): string | undefined;
  /** Tells the user, in the reader, that Read Aloud is not starting with the remembered voice this time — a toast. */
  announce?(reader: unknown, message: string): void;
  /**
   * Components.utils.cloneInto into the reader's compartment, for the entry
   * staged as the manager's `_persistedVoices` (reconcile): the reader's
   * code destructures it, which it may not do to a sandbox object. Optional
   * for tests, which run in one compartment.
   */
  cloneForReader?(reader: unknown, value: unknown): unknown;
  /** Components.utils.isDeadWrapper, so a closed tab's prototype is skipped instead of throwing (proto-patches.ts). Optional for tests. */
  isDead?(value: unknown): boolean;
  error(e: unknown): void;
  debug?(message: string): void;
}

export interface ReadAloudMemorySync {
  /** Patch a reader so the remembered choice is applied before Zotero restores its per-language one. Repeat calls are no-ops. */
  attach(reader: unknown): boolean;
  /** The Document voice that would be used for a reading in this reader. */
  choice(reader: unknown): VoiceChoice | null;
  /** The memory as its pref holds it right now. */
  memory(): ReadAloudMemory;
  /**
   * Put `choice` in front of every other open reader that is reading right
   * now — the memory and Zotero's entry must already say it. The observer
   * calls this after learning a pick from a popup; the voice browser after
   * a row click (default-voice.ts). Nothing happens for null: a cleared
   * default leaves every reader as it is, and its next popup open restores
   * Zotero's own choice.
   */
  spreadVoice(choice: VoiceChoice | null): void;
  /**
   * Runs `fn` with the pref observer told that whatever it writes to
   * Zotero's `reader.readAloudVoices` is not a user's pick. Any code
   * outside a popup that rewrites that pref must go through here, or the
   * observer learns the write as a voice choice, moves the remembered
   * default to it and spreads it to every reading tab. The system
   * provider's id migration is such a write (ui/prefs-pane.ts) — caught
   * live on 2026-08-29, when enabling the provider silently replaced a
   * Kokoro default with a Windows voice.
   */
  applySilently<T>(fn: () => T): T;
  /** The language a reader's document is in, as far as the sync knows: the manager's, or the one the manager was moved to Multilingual from. */
  documentLanguage(reader: unknown): string | null;
  /** A popup is opening on this reader — Zotero has asked for its voices: what this open has to say about a substitute starts afresh. */
  opening(reader: unknown): void;
  /**
   * The list this reader's popup is about to receive, from the plugin's
   * getVoices right before it returns it: the remembered voice is planned
   * against it — a substitute when it is not in it — and the manager is
   * staged for the resolution Zotero runs once the list lands. Nothing is
   * restored here: the manager's own list is still the previous open's.
   */
  reconcile(reader: unknown, voices: ListedVoices, preserveCurrent?: boolean): void;
  /** Whether this reader's last sync started with a substitute: the voice that was not offered and the one put in its place (null: Zotero's own choice); null when the remembered voice was offered. */
  substitution(reader: unknown): Substitution | null;
  /**
   * A speed the pref could not carry — a shortcut on a manager whose tag
   * Zotero never persists under, a profile with no entry at all (issue
   * #59) — learned as the observer learns one from the pref: the memory,
   * then the spread while "one speed everywhere" is on.
   */
  learnSpeed(speed: number): void;
  /** How often this reader's manager was restored again after Zotero moved its language inside a resolution of its own (issue #59), and the last such move; null when never. */
  resyncs(reader: unknown): MoveRecord | null;
  /** Prototypes held by the pick hooks, and how many of them a closed tab has not taken with it. */
  patchCounts(): { total: number; live: number };
  dispose(): void;
}

/** What getVoices hands to `reconcile`: the list as the reader will receive it, and the untrimmed one it is named from. */
export interface ListedVoices {
  /** Both halves, trimmed to the favorites while only those are offered. */
  offered: readonly ListedVoice[];
  /** The same before the trim: how a voice the favorites left out is named. */
  published: readonly ListedVoice[];
  /** The plugin's providers whose voices this listing could not get, and why (issue #179); absent, none. */
  unlisted?: readonly UnlistedProvider[];
}

export interface Substitution {
  /** The remembered voice the list did not offer. */
  missing: string;
  /** The plugin voice put in its place for this open; null when the list offered none and the choice was left to Zotero. */
  instead: string | null;
  /** Why a document voice is missing, when its provider could not list its voices at this open (issue #179); absent when the list simply lacks it. */
  cause?: UnlistedProvider['reason'];
}

/** The re-syncs a reader's manager got after Zotero moved its language (issue #59). */
export interface MoveRecord {
  count: number;
  /** The last move, `EN -> en`. */
  last: string;
}

export type SyncMethod = (...args: unknown[]) => unknown;

const describeMemory = (m: ReadAloudMemory) =>
  `speed ${m.speed ?? '-'}, voice ${m.voice ? `${m.voice.id} (${m.voice.lang})` : '-'}`;

const managerLangOf = (manager: any): string | null => (typeof manager?.lang === 'string' && manager.lang ? manager.lang : null);

/** The region Zotero's entry for `lang` stores — the voice's own, as `_persistCurrentVoice` writes it. */
function entryRegion(voices: VoicesMap, lang: string, preferred: readonly string[]): string | null {
  const key = resolveVoiceLang(lang, Object.keys(voices), preferred) ?? lang;
  const region = voices[key]?.region;
  return typeof region === 'string' && region ? region : null;
}

/**
 * The manager's list as loaded at its popup's last open — id, the locale
 * each voice is filed under, tier and label, the fields Zotero's voice
 * classes expose — or null while it has none yet. The list lives in the
 * reader's compartment, so it is walked by index and only primitives are
 * read off it.
 */
function listedVoicesOf(manager: any): ListedVoice[] | null {
  const all = manager?.allVoices;
  const length = typeof all?.length === 'number' ? all.length : 0;
  if (!length) return null;
  const out: ListedVoice[] = [];
  for (let i = 0; i < length; i++) {
    const voice = all[i];
    const id = voice?.id;
    if (typeof id !== 'string' || !id) continue;
    out.push({
      id,
      language: typeof voice.language === 'string' ? voice.language : '',
      tier: typeof voice.tier === 'string' ? voice.tier : '',
      label: typeof voice.label === 'string' && voice.label ? voice.label : id,
    });
  }
  return out;
}

const listsVoice = (manager: any, id: string): boolean => listedVoicesOf(manager)?.some((voice) => voice.id === id) ?? false;

const validSpeed = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function createReadAloudMemorySync(deps: ReadAloudMemoryDeps): ReadAloudMemorySync {
  const documents = createDocumentVoices(deps.prefs);
  // A failed startup step can leave the default and the legacy memory on
  // opposite sides of a transfer. Do not copy an unverified choice (#468).
  const pending = pendingCompatibleVoice(deps.prefs, readDefaultVoice(deps.prefs));
  const openDocument = (key: string) => pending && /^(compatible|openai-official)::/.test(readDefaultVoice(deps.prefs)?.id ?? '')
    ? documents.get(key) : documents.open(key);
  const sessions = new WeakMap<object, VoiceChoice | null>();
  let picking = 0;
  /** The managers (waived) a Player pick is running on, counted outside the sync's own moves and the Handoff's preview. */
  const inPick = new WeakSet<object>();
  const waive = (value: unknown): any => (deps.waiveXrays ? deps.waiveXrays(value) : value);
  const migration = PREF_PREFIX + 'documentVoiceMigrated';
  if (!pending && deps.documentKey && deps.prefs.get(migration) !== true) {
    // Only a real previous global choice is migrated; never guess a default
    // from an arbitrary language's native fallback.
    if (!readDefaultVoice(deps.prefs)) writeDefaultVoice(deps.prefs, readMemory(deps.prefs).voice);
    deps.prefs.set(migration, true);
  }
  /**
   * The voice a Player pick running on an idle manager has landed on — the
   * document's voice from that moment, though `notePick` records it only
   * once the pick returns (issue #183). Zotero persists the pick through
   * `_setReadAloudVoice`, whose inactive branch runs the restore and
   * `activate()` inside the pick: with the record from before the pick, both
   * restores put the unavailable voice back over it, and Zotero fell back to
   * its first voice. An active manager (a Handoff, a paused session) keeps
   * its session's voice.
   */
  function pickInFlight(manager: any): VoiceChoice | null {
    try {
      if (!manager || manager.active || !inPick.has(waive(manager))) return null;
      const id = manager.selectedVoiceID;
      const lang = managerLangOf(manager);
      return typeof id === 'string' && id && lang ? { id, lang } : null;
    } catch (e) {
      deps.error(e);
      return null;
    }
  }
  function documentChoice(reader: any): VoiceChoice | null {
    const manager = reader?._internalReader?._readAloudManager;
    const picked = pickInFlight(manager);
    if (picked) return picked;
    if (manager?.active && sessions.has(manager)) return sessions.get(manager) ?? null;
    const key = deps.documentKey?.(reader);
    const choice = key ? openDocument(key)?.voice ?? null : null;
    if (manager?.active) sessions.set(manager, choice);
    return choice;
  }
  let snapshot = readReadAloudVoices(deps.prefs);
  const memory = () => {
    const stored = readMemory(deps.prefs);
    return deps.documentKey ? { ...stored, voice: readDefaultVoice(deps.prefs) } : stored;
  };
  const initial = memory();
  if (!pending && initial.speed === null && (deps.documentKey || initial.voice === null)) {
    const native = memoryFromVoices(snapshot);
    const guessed = deps.documentKey ? { speed: native.speed, voice: initial.voice } : native;
    if (guessed.speed !== null || guessed.voice !== null) writeMemory(deps.prefs, guessed);
  }
  deps.debug?.(`read-aloud memory: ${describeMemory(memory())}`);

  // Our own pref writes come back through the observer too; they carry
  // nothing to learn.
  let applying = false;
  const token = deps.registerObserver(READ_ALOUD_VOICES_OBSERVER, () => {
    try {
      const before = snapshot;
      const next = readReadAloudVoices(deps.prefs);
      // Moved on before anything is written below: a reader persisting
      // inside a spread re-enters this observer, and the write after that
      // must be diffed against the state it started from, not this one
      snapshot = next;
      if (applying) return;
      const current = memory();
      const changed = noteVoicesChange(before, next, current);
      const learned = deps.documentKey ? { ...changed, voice: current.voice } : changed;
      if (learned === current) return;
      store(learned);
      deps.debug?.(`read-aloud memory: ${describeMemory(learned)}`);
      if (learned.speed !== null && learned.speed !== current.speed) spread(learned.speed);
      if (learned.voice && !sameChoice(learned.voice, current.voice)) spreadVoice(learned.voice);
    } catch (e) {
      deps.error(e);
    }
  });

  /** Runs `fn` with the observer above told that the pref writes inside are our own. Nests. */
  function whileApplying<T>(fn: () => T): T {
    const was = applying;
    applying = true;
    try {
      return fn();
    } finally {
      applying = was;
    }
  }

  /**
   * A speed Zotero has just persisted — the popup's slider, a shortcut —
   * reaches every other open reader at once and Zotero's entry for every
   * language: a reader already at the speed is left alone, an active one
   * persists as its own slider would, an idle one is never persisted
   * through (default-speed.ts). Under `applying`: a reader persisting here
   * comes back through the observer above with nothing to learn — the
   * fallback voice it persists then is not a choice.
   */
  function spread(speed: number): void {
    if (!deps.globalSpeed()) return;
    const managers: SpeedManagerLike[] = [];
    for (const reader of deps.readers()) {
      try {
        const manager = (reader as any)?._internalReader?._readAloudManager;
        if (manager && typeof manager.setSpeed === 'function') managers.push(manager);
      } catch (e) {
        deps.error(e);
      }
    }
    whileApplying(() => setDefaultSpeed(deps.prefs, speed, managers, deps.error));
    deps.debug?.(`spread read-aloud speed ${speed} to ${managers.length} reader(s)`);
  }

  /**
   * The global speed as this sync last wrote or heard it. Its pref is an
   * ordinary setting (issue #82): the settings sync adopting another
   * computer's speed, or a restore, writes it with no reader involved, and
   * such a speed is spread as a local one is. The reading guard lets those
   * writes through only while no player is open (read-aloud/settings-impact.ts).
   * This sync's own writes come back here as nothing new, and the pane's
   * slider, whose setDefaultSpeed reaches the readers itself, is left to it.
   */
  let knownSpeed = readGlobalSpeed(deps.prefs);
  function store(next: ReadAloudMemory): void {
    if (next.speed !== null) knownSpeed = next.speed;
    writeMemory(deps.prefs, next);
  }
  const globalSpeedToken = deps.registerObserver(GLOBAL_SPEED_OBSERVER, () => {
    try {
      const speed = readGlobalSpeed(deps.prefs);
      if (speed !== null && deps.globalSpeed()) spread(speed);
    } catch (error) {
      deps.error(error);
    }
  });
  const speedToken = deps.registerObserver(SPEED_PERCENT_OBSERVER, () => {
    try {
      const speed = readGlobalSpeed(deps.prefs);
      if (speed === knownSpeed) return;
      knownSpeed = speed;
      if (applying || settingDefaultSpeed() || speed === null) return;
      deps.debug?.(`read-aloud memory: global speed ${speed} set outside a reader`);
      spread(speed);
    } catch (e) {
      deps.error(e);
    }
  });

  /**
   * Per internal reader, where this sync moved its manager: from the
   * document's own language (as Zotero detected it, or as the user chose
   * it) to the remembered voice's lane. The `from` is kept across moves,
   * so a manager moved twice still knows its document's language; the
   * record is dropped once the manager is seen on any language other than
   * the one it was moved to (the user's dropdown), and never written for a
   * move the user made by hand.
   */
  const moved = new WeakMap<object, { from: string; to: string }>();
  // A Player pick can change the manager's language several times, while
  // Zotero's detected document language still owns the local speed (#394).
  const catalogLanguages = new WeakMap<object, string>();
  const documentLanguageOf = (internal: object, managerLang: string | null): string | null => {
    const detected = catalogLanguages.get(internal);
    if (detected) return detected;
    const record = moved.get(internal);
    return record && record.to === managerLang ? record.from : managerLang;
  };

  /** The reader each internal reader belongs to (attach), for the announcement. */
  const owners = new WeakMap<object, unknown>();
  /** The reader each manager belongs to (attach), for the entry cloned into its compartment before a dropdown pick resolves. */
  const readerOf = new WeakMap<object, unknown>();
  /** The untrimmed list the last reconcile carried, per internal reader: how a voice the favorites trimmed out is named. */
  const published = new WeakMap<object, readonly ListedVoice[]>();
  /** The providers the last reconcile's listing could not get voices from, per internal reader (issue #179). */
  const unlisted = new WeakMap<object, readonly UnlistedProvider[]>();
  /** What the current popup open has announced, per internal reader (`missing>instead`), so the syncs within one open say it once. */
  const announced = new WeakMap<object, string>();
  const substitutions = new WeakMap<object, Substitution>();

  const originals = new WeakMap<object, SyncMethod>();

  const labelOf = (internal: object, id: string, listed: readonly ListedVoice[]): string =>
    published.get(internal)?.find((voice) => voice.id === id)?.label ?? listed.find((voice) => voice.id === id)?.label ?? id;

  /**
   * What the reader is told about a document voice the list lacks, and why
   * it lacks it. When its provider could not list its voices at this open
   * (issue #179), the provider is named and the voice is not called gone:
   * the advice to choose another voice would overwrite the document's
   * (ADR 0009) for a failure that passes. Otherwise the voice is gone from
   * the list, and the reader is asked to choose one.
   */
  function missingVoice(internal: object | undefined, id: string, listed: readonly ListedVoice[]): { message: string; cause?: UnlistedProvider['reason'] } {
    const provider = decodeVoiceId(id)?.provider;
    const why = provider && internal ? unlisted.get(internal)?.find((entry) => entry.provider === provider) : undefined;
    if (provider && why) {
      const name = providerTierLabel(provider, { localEngine: deps.localEngine?.() });
      const message = why.reason === 'key' ? t('ztts-document-voice-key', { provider: name }) : t('ztts-document-voice-unreachable', { provider: name });
      return { message, cause: why.reason };
    }
    return { message: t('ztts-document-voice-unavailable', { voice: displayVoiceId(internal ? labelOf(internal, id, listed) : id) }) };
  }

  /**
   * The tier Zotero files a listed voice under (issue #110): a plugin
   * voice's is its provider's key, read off its id — never off the list,
   * which says `local` for the response's half and the provider's key only
   * once the manager's objects are re-tagged — and a Zotero voice's is what
   * the list says.
   */
  const tierOf = (voice: ListedVoice): string | null => pluginVoiceTier(voice.id, deps.localEngine?.()) ?? (voice.tier || null);

  /**
   * The lane move: what Zotero's `setLanguage` sets (`_lang`, `_region`
   * cleared) and what `applyPersistedVoices` clears before it resolves
   * (`_voiceID`, `_selectedTier`), without a resolution of its own — the
   * restore that follows every move runs the one resolution, across every
   * tier. Through `setLanguage` the move was undone whenever the tier still
   * selected had no voice for the lane: its resolution runs against the
   * tier-filtered list, finds the language missing and resets it (issue
   * #36). The fields are Zotero's own, written through the manager reached
   * from this side, waived as system-voices.ts waives before it splices.
   */
  function moveLane(manager: any, lang: string): void {
    const m = waive(manager);
    m._lang = lang;
    m._region = null;
    m._voiceID = null;
    m._selectedTier = null;
  }

  /** Apply the saved voice only to this reader. No native fallback, persistent voice history, or controller rebuild. */
  function restoreCatalogChoice(reader: unknown, internal: any): void {
    const m = waive(internal?._readAloudManager);
    if (!m || m.active) return;
    const detected = internal._state?.readAloudState?.lang ?? managerLangOf(m);
    if (typeof detected === 'string' && detected && !catalogLanguages.has(internal)) catalogLanguages.set(internal, detected);
    const saved = documentChoice(reader);
    let voice: any = null;
    for (let i = 0; saved && i < (m._allVoices?.length ?? 0); i++) {
      const candidate = m._allVoices[i];
      if (!matchesVoiceChoice(saved, candidate.id, candidate.language)) continue;
      if (candidate.language === saved.lang) { voice = candidate; break; }
      // Legacy choices store only a base language. Prefer its first lane.
      if (!voice || (memoryLangForLocale(voice.language) !== saved.lang && memoryLangForLocale(candidate.language) === saved.lang)) {
        voice = candidate;
      }
    }
    const before = m._voice;
    m._voice = voice;
    m._voiceID = voice?.id ?? null;
    m._selectedTier = voice?.tier ?? null;
    m._pendingSetVoice = false;
    if (voice) {
      const lang = memoryLangForLocale(voice.language);
      const from = documentLanguageOf(internal, managerLangOf(m));
      if (from && from !== lang) moved.set(internal, { from, to: lang });
      m._lang = lang;
      m._region = voice.language.includes('-') ? voice.language.slice(voice.language.indexOf('-') + 1) : null;
      m._segmentGranularity = voice.segmentGranularity;
    }
    const native = readReadAloudVoices(deps.prefs);
    const lane = resolveVoiceLang(documentLanguageOf(internal, managerLangOf(m)), Object.keys(native), deps.preferredLanguages?.() ?? []);
    const speed = deps.globalSpeed() ? memory().speed : (lane ? native[lane]?.speed : null);
    if (validSpeed(speed) && speed !== m.speed) Reflect.apply(m.setSpeed, m, [speed, false]);
    else if (before !== voice) m._stateChanged?.();
  }

  /**
   * What this sync puts in front of Zotero's restore, and whether it
   * changed anything (the pref written, or the lane moved). `upcoming` is
   * the list about to land (reconcile); else the manager's own is planned
   * against once loaded, and while it is still loading the remembered
   * voice is taken as it is, as before.
   */
  function apply(internal: any, upcoming: readonly ListedVoice[] | null = null): { changed: boolean; lane: string | null } {
    const nothing = { changed: false, lane: null };
    if (deps.ownsCatalog?.(owners.get(internal))) return nothing;
    // Each switch is read here, on every sync, so the pane's checkboxes apply at once
    const wanted = { voice: !!deps.documentKey || deps.sameVoice(), speed: deps.globalSpeed() };
    if (!wanted.voice) noteSubstitution(internal, null, null);
    if (!wanted.voice && !wanted.speed) return nothing;
    const manager = internal?._readAloudManager;
    if (!manager || typeof manager.setLanguage !== 'function') return nothing;
    const managerLang = managerLangOf(manager);
    const docLang = documentLanguageOf(internal, managerLang);
    // Only what is switched on is put in front of Zotero's restore; the rest is Zotero's per language
    const stored = memory();
    let voice = deps.documentKey ? documentChoice(owners.get(internal)) : wanted.voice ? stored.voice : null;
    // The voice's tier: a plugin voice's from its id, a Zotero voice's from the list once it is loaded (null meanwhile)
    let tier: string | null = voice ? pluginVoiceTier(voice.id, deps.localEngine?.()) : null;
    let substitution: Substitution | null = null;
    let announcement: string | null = null;
    const listed = upcoming ?? listedVoicesOf(manager);
    if (voice && listed) {
      const remembered = voice;
      const found = listed.find((entry) => entry.id === remembered.id);
      if (found) {
        tier = tierOf(found);
      } else if (deps.documentKey) {
        const missing = missingVoice(internal, remembered.id, listed);
        substitution = { missing: remembered.id, instead: null, ...(missing.cause ? { cause: missing.cause } : {}) };
        announcement = missing.message;
      } else if (docLang) {
        // Not offered: one of the plugin's voices the list does offer takes its place for this open, and the user is told
        const pick = pickSubstitute(listed, deps.favorites?.() ?? [], docLang);
        substitution = { missing: remembered.id, instead: pick?.id ?? null };
        const base = memoryLangForLocale(docLang);
        const paidOffered = listed.some((entry) => isZoteroTier(entry.tier) && memoryLangForLocale(entry.language) === base);
        announcement = substitutionMessage(labelOf(internal, remembered.id, listed), pick?.label ?? null, paidOffered);
        voice = pick ? { id: pick.id, lang: memoryLangForLocale(pick.language) } : null;
        tier = pick ? tierOf(pick) : null;
      }
    }
    const current: ReadAloudMemory = { speed: wanted.speed ? stored.speed : null, voice };
    const before = readReadAloudVoices(deps.prefs);
    const preferred = deps.preferredLanguages?.() ?? [];
    const plan = planSync(docLang, before, current, tier, preferred);
    if (plan.voices) whileApplying(() => deps.prefs.set(READ_ALOUD_VOICES_PREF, JSON.stringify(plan.voices)));
    if (plan.lang === null) return { changed: !!plan.voices, lane: null };
    let switching = plan.lang !== managerLang;
    // A region the popup's dropdown left on the manager ("Chinese
    // (Taiwan)") makes Zotero's restore skip the entry's voice when the
    // entry names another region (_findFallbackVoice's regionChanged) — so
    // for a voice on its own language the region is cleared, the way
    // Zotero's own inactive-manager path calls setLanguage(lang) with none.
    if (!switching && current.voice && current.voice.lang === plan.lang) {
      const region = typeof manager.region === 'string' && manager.region ? manager.region : null;
      if (region && region !== entryRegion(plan.voices ?? before, plan.lang, preferred)) switching = true;
    }
    if (switching) moveLane(manager, plan.lang);
    if (!switching) {
      const record = moved.get(internal);
      if (record && record.to !== managerLang) moved.delete(internal);
    } else if (plan.lang === docLang) {
      moved.delete(internal);
    } else if (docLang) {
      moved.set(internal, { from: docLang, to: plan.lang });
    }
    if (wanted.voice) noteSubstitution(internal, substitution, announcement);
    if (plan.voices || switching) {
      deps.debug?.(`applied read-aloud memory: ${managerLang} -> ${plan.lang}, ${describeMemory(current)}`);
    }
    return { changed: !!plan.voices || switching, lane: plan.lang };
  }

  /** This sync's substitution, kept for the diagnostics and announced once per popup open; none clears both. */
  function noteSubstitution(internal: object, substitution: Substitution | null, announcement: string | null): void {
    if (!substitution) {
      substitutions.delete(internal);
      announced.delete(internal);
      return;
    }
    substitutions.set(internal, substitution);
    const key = `${substitution.missing}>${substitution.instead ?? ''}`;
    if (announced.get(internal) === key) return;
    announced.set(internal, key);
    deps.debug?.(
      `read-aloud memory: ${substitution.missing} is not offered by this reader's list` +
        (substitution.cause ? ` (its provider: ${substitution.cause})` : '') +
        '; ' +
        (substitution.instead ? `starting ${substitution.instead} instead` : "no plugin voice is either, so Zotero's own choice stands"),
    );
    const reader = owners.get(internal);
    if (reader && announcement) deps.announce?.(reader, announcement);
  }

  /**
   * The entry Zotero's own restore would read for `lane` — from the pref,
   * the truth even while the reader's own copy lags behind (refreshVoices),
   * resolved as Zotero resolves it (resolveVoiceLang, issue #26) — set as
   * the manager's `_persistedVoices`, cloned into the reader's compartment:
   * `_findFallbackVoice` destructures it, which the reader's code may not
   * do to a sandbox object.
   */
  function loadEntry(reader: unknown, manager: any, lane: string): VoiceEntry {
    const voices = readReadAloudVoices(deps.prefs);
    const preferred = deps.preferredLanguages?.() ?? [];
    const key = resolveVoiceLang(lane, Object.keys(voices), preferred) ?? lane;
    const entry = voices[key] ?? {};
    waive(manager)._persistedVoices = deps.cloneForReader ? deps.cloneForReader(reader, entry) : entry;
    return entry;
  }

  const voiceOfEntry = (entry: VoiceEntry): string => (typeof entry.voice === 'string' && entry.voice ? entry.voice : '-');

  /**
   * The manager staged for the resolution `loadVoices` runs once the list
   * lands: what `_syncPersistedVoicesToManager` and `applyPersistedVoices`
   * would set, minus the resolution — the lane's entry as
   * `_persistedVoices` (cloned into the reader's compartment), the voice
   * and the tier cleared, the entry's speed. The entry is the one Zotero's
   * own restore would read for the lane (resolveVoiceLang, issue #26).
   */
  function stage(reader: unknown, internal: any, lane: string): void {
    const manager = internal._readAloudManager;
    const entry = loadEntry(reader, manager, lane);
    const m = waive(manager);
    m._voiceID = null;
    m._selectedTier = null;
    if (validSpeed(entry.speed) && typeof manager.setSpeed === 'function') manager.setSpeed(entry.speed);
    deps.debug?.(`staged read-aloud memory for the list about to land: ${lane}, voice ${voiceOfEntry(entry)}`);
  }

  /** The reader a manager belongs to: as attach recorded it, else the open reader whose manager it is (the manager arrives behind a wrapper of its own). */
  function readerForManager(manager: any): unknown {
    const known = readerOf.get(manager);
    if (known) return known;
    const target = waive(manager);
    for (const reader of deps.readers()) {
      try {
        const candidate = (reader as any)?._internalReader?._readAloudManager;
        if (candidate && (candidate === manager || waive(candidate) === target)) return reader;
      } catch (e) {
        deps.error(e);
      }
    }
    return null;
  }

  /**
   * The Player's language dropdown — Zotero's `setLanguage` with `persist` —
   * resolves at once and persists what it lands on, against
   * `_persistedVoices` as it stands: the entry of the language the manager
   * was on, since only Zotero's restore writes that field and nothing on the
   * dropdown's path runs it for the language chosen. The remembered voice
   * for that language was therefore never in the running: Zotero took the
   * first voice of its list, wrote it over the language's entry, and this
   * sync learned it as the pick and spread it (issue #49). The entry of the
   * language being chosen is loaded first, so Zotero's own resolution finds
   * its voice, and its region rule (a region chosen that differs from the
   * entry's skips the entry's voice) compares against the right entry. A
   * language with no entry is left to Zotero, as without the plugin.
   *
   * The language picked is a locale (issue #223), and Zotero's pool for it
   * is wider (`isLanguageSupported`): a generic voice is a fallback for a
   * regional pick (#91), and to Zotero zh-CN, zh-HK and zh-TW are all one
   * Chinese and ar-XA and ar-SA one Arabic, so its own fallback cannot find
   * such a region (`getVoiceRegion` answers none or 001) and lands on the
   * remembered voice or the first it lists. Where it would, a voice of the
   * locale is staged as the entry's: the remembered one when it is of the
   * locale, else the first.
   */
  function stageLanguagePick(manager: any, lang: unknown, requestedRegion: unknown): void {
    if (typeof lang !== 'string' || !lang) return;
    const lane = memoryLangForLocale(lang);
    const reader = readerForManager(manager);
    if (!reader) {
      deps.debug?.(`the dropdown picked ${lane} on a manager no reader was attached with; Zotero resolves it against the previous entry`);
      return;
    }
    let entry = loadEntry(reader, manager, lane);
    const region = typeof requestedRegion === 'string' && requestedRegion ? requestedRegion : null;
    // The locale the Player's dropdown lists (player-controller.ts splits it into the two)
    const wanted = region ? `${lane}-${region}` : lane;
    const m = waive(manager);
    // Zotero's own pool for the pick, in the target tier where it has one:
    // what its resolution can land on
    const listed = listedVoicesOf(m) ?? [];
    const compatible = listed.filter((voice) => isLanguageSupported(voice.language, wanted));
    const tiers = entry.tierVoices && typeof entry.tierVoices === 'object' && !Array.isArray(entry.tierVoices)
      ? entry.tierVoices as Record<string, unknown>
      : {};
    const target = m.selectedTier || Object.keys(tiers).at(-1) || null;
    const tierPool = target ? compatible.filter((voice) => tierOf(voice) === target) : compatible;
    const pool = tierPool.length ? tierPool : compatible;
    const exact = pool.filter((voice) => voice.language === wanted);
    const savedIDs = [target ? tiers[target] : undefined, entry.voice];
    const remembered = savedIDs.map((id) => pool.find((voice) => voice.id === id)).find(Boolean);
    const regionChanged = !!(region && entry.region && region !== entry.region);
    // Nothing to stage where Zotero's pool holds only voices of the locale:
    // whatever it lands on is one, as without the plugin
    const stage = !exact.length || exact.length === pool.length
      ? false
      : zoteroKeepsRegion(wanted)
        // A region Zotero tells apart (#91): different nonempty regions
        // already work natively, and a regional pick without an available
        // remembered voice takes an exact match by Zotero's own fallback;
        // only a remembered generic voice would win over the pick
        ? !regionChanged && (!region || !!remembered) && remembered?.language !== wanted
        // One it cannot: unless the remembered voice is of the locale, and
        // no region change makes Zotero skip it, Zotero lands elsewhere
        : regionChanged || remembered?.language !== wanted;
    if (stage) {
      const pick = savedIDs.map((id) => exact.find((voice) => voice.id === id)).find(Boolean) ?? exact[0];
      const tierVoices = { ...tiers };
      const pickTier = tierOf(pick);
      if (pickTier) {
        delete tierVoices[pickTier];
        tierVoices[pickTier] = pick.id;
      }
      entry = { ...entry, region, voice: pick.id, tierVoices };
      m._persistedVoices = deps.cloneForReader ? deps.cloneForReader(reader, entry) : entry;
      deps.debug?.(`staged an exact ${wanted} voice for the language pick: ${pick.id}`);
    }
    // setLanguage returns early when its requested fields already match.
    // Those fields can still name US while the selected voice is generic,
    // or have no region after restoring a US voice, or name Taiwan while the
    // voice is Hong Kong's. Align the old field with the voice the dropdown
    // actually shows so the user's change runs.
    if (exact.length && m.lang === lane && m.region === region) {
      const current = listed.find((voice) => voice.id === m.selectedVoiceID);
      if (current && current.language !== '*') {
        const currentRegion = current.language.includes('-') ? current.language.slice(current.language.indexOf('-') + 1) : null;
        if (currentRegion !== region) m._region = currentRegion;
      }
    }
    deps.debug?.(`staged Zotero's entry for the dropdown's ${lane}: voice ${voiceOfEntry(entry)}`);
  }

  /**
   * The Player's provider dropdown — Zotero's `selectTier` — carries the
   * current voice's region over to the new entry (`currentVoiceRegion`,
   * reader.js 84782) and takes that entry's remembered voice for the
   * language, else a fallback. A Chinese voice's region is none to Zotero
   * and both Arabic ones are 001, so a Hong Kong voice came out on the new
   * entry's Mandarin one (issue #223). Where the new entry has voices of the
   * current voice's locale and Zotero cannot tell that locale apart, one of
   * them is staged as the entry's voice for the new entry: its remembered
   * one when it is of the locale, else the first. Not for this sync's own
   * moves (`applying`).
   */
  function stageTierPick(manager: any, tier: unknown): void {
    if (applying || typeof tier !== 'string' || !tier) return;
    const m = waive(manager);
    const listed = listedVoicesOf(m) ?? [];
    const current = listed.find((voice) => voice.id === m.selectedVoiceID);
    if (!current || current.language === '*' || zoteroKeepsRegion(current.language)) return;
    const mine = listed.filter((voice) => voice.language === current.language && tierOf(voice) === tier);
    if (!mine.length) return;
    const reader = readerForManager(manager);
    if (!reader) return;
    const entry = loadEntry(reader, manager, memoryLangForLocale(current.language));
    const tiers = entry.tierVoices && typeof entry.tierVoices === 'object' && !Array.isArray(entry.tierVoices)
      ? entry.tierVoices as Record<string, unknown>
      : {};
    const pick = mine.find((voice) => voice.id === tiers[tier]) ?? mine[0];
    if (tiers[tier] === pick.id) return;
    const staged = { ...entry, tierVoices: { ...tiers, [tier]: pick.id } };
    m._persistedVoices = deps.cloneForReader ? deps.cloneForReader(reader, staged) : staged;
    deps.debug?.(`staged a ${current.language} voice for the provider pick: ${pick.id}`);
  }

  function reconcile(reader: any, voices: ListedVoices, preserveCurrent = false): void {
    const internal = reader?._internalReader;
    if (!internal || !internal._readAloudManager) return;
    try {
      attach(reader);
      published.set(internal, voices.published);
      unlisted.set(internal, voices.unlisted ?? []);
      if (preserveCurrent) return;
      const result = apply(internal, voices.offered);
      if (result.changed && result.lane !== null) stage(reader, internal, result.lane);
    } catch (e) {
      deps.error(e);
    }
  }

  function opening(reader: any): void {
    const internal = reader?._internalReader;
    if (internal) announced.delete(internal);
  }

  function substitution(reader: any): Substitution | null {
    const internal = reader?._internalReader;
    return (internal && substitutions.get(internal)) || null;
  }

  /**
   * The voice a manager settled on after one of the popup's picks, learned
   * when the memory does not hold it yet, and spread. Whenever the pick
   * changed Zotero's entry, the observer above learned it inside the
   * persist and this finds the memory there already; this is for the pick
   * that changed nothing there. Under `applying` — our own resyncs move
   * managers through the same methods — nothing is a pick.
   */
  function notePick(manager: any): void {
    if (applying || deps.isVoicePreview?.(readerForManager(manager))) return;
    const id = manager?.selectedVoiceID;
    const lang = managerLangOf(manager);
    if (typeof id !== 'string' || !id || !lang) return;
    const current = memory();
    const choice = { id, lang };
    if (deps.documentKey) {
      // Zotero can publish the same ID in two regions of the same language.
      // A base-language key alone would restore the first region (#395).
      const locale = manager._voice?.language;
      const voices = manager._allVoices;
      if (manager._voice?.id === id && typeof locale === 'string' && locale.includes('-')) {
        for (let i = 0; i < (voices?.length ?? 0); i++) {
          if (voices[i].id === id && voices[i].language !== locale) { choice.lang = locale; break; }
        }
      }
      const reader = readerForManager(manager);
      const key = deps.documentKey(reader);
      if (key) {
        documents.choose(key, choice);
        const owner = (reader as any)?._internalReader?._readAloudManager;
        if (owner) sessions.set(owner, choice);
      }
      return;
    }
    if (sameChoice(choice, current.voice)) return;
    const learned = { ...current, voice: choice };
    store(learned);
    deps.debug?.(`read-aloud memory (a pick the pref did not show): ${describeMemory(learned)}`);
    spreadVoice(choice);
  }

  const PICKS = ['selectVoice', 'selectTier', 'setLanguage'] as const;
  const pickPatches = createProtoPatches({ exportFunction: deps.exportFunction, isDead: deps.isDead, error: deps.error });

  /**
   * The popup's three picks, shadowed where Zotero defined them — the
   * manager's prototype, one per reader tab bundle (system-voices.ts does
   * the same to `_resolveVoice`). `setLanguage` counts only with
   * `persist`: Zotero's own calls and this sync's pass none — and with it,
   * the entry of the language chosen goes in before Zotero resolves
   * (stageLanguagePick), as a provider's voice of a Chinese region goes in
   * before `selectTier` resolves (stageTierPick). `this` and the options
   * object arrive behind Xray wrappers and are waived.
   */
  function attachPicks(manager: any): void {
    const proto = manager ? ownerOf(manager, 'selectVoice') : null;
    if (!proto || pickPatches.has(proto)) return;
    for (const name of PICKS) {
      if (typeof proto[name] !== 'function') continue;
      pickPatches.shadow(proto, name, (original) =>
        function (this: any, ...args: unknown[]) {
          let persist = false;
          try {
            const catalog = deps.ownsCatalog?.(readerForManager(this));
            persist = catalog ? name === 'selectVoice' : name !== 'setLanguage' || !!waive(args[1])?.persist;
            // An idle draft pick persisted its voice before Zotero clears the
            // staged region with setLanguage(lang). Resolve against that fresh
            // entry, not the one from before the pick (issue #232).
            if (!catalog && deps.documentKey && name === 'setLanguage' && !persist && typeof args[0] === 'string' && args[0]) {
              const target = waive(this);
              const reader = !target.active && inPick.has(target) ? readerForManager(target) : null;
              if (reader) loadEntry(reader, target, memoryLangForLocale(args[0]));
            }
            if (persist && name === 'setLanguage') stageLanguagePick(this, args[0], waive(args[1])?.region);
            if (persist && name === 'selectTier') stageTierPick(this, args[0]);
          } catch (e) {
            deps.error(e);
          }
          let result: unknown;
          // A Player pick, recorded per manager while it runs (pickInFlight)
          let picked: object | null = null;
          try {
            const target = persist && !applying ? waive(this) : null;
            if (target && typeof target === 'object' && !inPick.has(target) && !deps.isVoicePreview?.(readerForManager(target))) picked = target;
          } catch (e) {
            deps.error(e);
          }
          if (persist) picking++;
          if (picked) inPick.add(picked);
          try { result = Reflect.apply(original, this, args); }
          finally {
            if (persist) picking--;
            if (picked) inPick.delete(picked);
          }
          try {
            if (persist) notePick(waive(this));
          } catch (e) {
            deps.error(e);
          }
          return result;
        },
      );
    }
  }

  /**
   * The restore Zotero lacks (issue #59). A document's own language tag —
   * `EN`, `English`, the `/Lang` of 250 of this library's PDFs — reaches
   * the manager as its language, and Zotero's only restore of a fresh tab
   * runs on it and finds no entry. Once the list lands, `_resolveVoice`
   * finds no voice for the tag and moves the manager to the first language
   * it has one for (reader.js ~82419, `resolveLanguage(lang, languages) ||
   * languages[0]`), and nothing restores again: the entry of the language
   * the document now reads in — the user's English voice and speed — is
   * never applied, and Zotero's fallback picks the voice, a metered one
   * included. So `_resolveVoice` is shadowed on the manager itself — an own
   * property, as the wrapper above is on the internal reader, delegating to
   * whatever the prototype holds when called: system-voices.ts shadows the
   * same method on the prototype, and a second prototype shadow would leave
   * a zombie wrapper on dispose, since index.ts disposes this sync first
   * (the #38 shape). When the language before and after the call differ,
   * the move was Zotero's own (`_pendingSetVoice` was not set: not the
   * dropdown, not a tier pick) and the call is not inside this hook's own
   * re-sync, Zotero's restore runs once more, on the language it moved to —
   * synchronously, since every caller of `_resolveVoice` has only
   * `_stateChanged()` left after it, so the state the reader then reads is
   * the restored one. The same move happens inside `setLanguage` when the
   * list is in before the SDT, and Zotero's own restore then follows: one
   * idempotent extra restore, on an idle manager. Zotero fixing either half
   * upstream — a normalized tag, a restore after the move — makes this a
   * no-op: the language then never changes inside a resolution.
   */
  const moveHooks = new WeakMap<object, () => void>();
  const resyncing = new WeakSet<object>();
  const moves = new WeakMap<object, MoveRecord>();

  function attachMoveHook(reader: unknown, internal: object, manager: any): void {
    if (!manager || typeof manager !== 'object' || moveHooks.has(manager)) return;
    const target = waive(manager);
    if (typeof target._resolveVoice !== 'function') return;
    const hook = function (this: unknown, ...args: unknown[]) {
      if (deps.ownsCatalog?.(reader)) { restoreCatalogChoice(reader, internal); return; }
      const before = managerLangOf(manager);
      const pending = !!target._pendingSetVoice;
      // The prototype's method as it stands now: Zotero's, or the shadow system-voices.ts put there
      const original = ownerOf(target, '_resolveVoice')?._resolveVoice;
      const result = typeof original === 'function' ? Reflect.apply(original, this, args) : undefined;
      try {
        const after = managerLangOf(manager);
        if (before && after && after !== before && !pending && !resyncing.has(internal)) {
          resyncing.add(internal);
          try {
            const record = moves.get(internal);
            moves.set(internal, { count: (record?.count ?? 0) + 1, last: `${before} -> ${after}` });
            deps.debug?.(`Zotero moved the manager ${before} -> ${after} inside its resolution; restored again for ${after}`);
            resync(reader, internal);
          } finally {
            resyncing.delete(internal);
          }
        }
      } catch (e) {
        deps.error(e);
      }
      return result;
    };
    target._resolveVoice = deps.exportFunction ? deps.exportFunction(hook, manager) : hook;
    moveHooks.set(manager, () => {
      delete target._resolveVoice;
    });
  }

  function resyncs(reader: any): MoveRecord | null {
    const internal = reader?._internalReader;
    return (internal && moves.get(internal)) || null;
  }

  /** A speed the pref could not carry (issue #59), learned as the observer above learns one: the memory, then the spread. */
  function learnSpeed(speed: number): void {
    const current = memory();
    if (!validSpeed(speed) || current.speed === speed) return;
    const learned = { ...current, speed };
    store(learned);
    deps.debug?.(`read-aloud memory (a speed the pref could not carry): ${describeMemory(learned)}`);
    spread(speed);
  }

  /**
   * The wrapper's own sequence, run from our side: the reader's copy of the
   * pref brought up to date (its own observer may not have run yet — see
   * refreshVoices), the memory in place, then Zotero's restore.
   */
  function resync(reader: unknown, internal: any): void {
    if (deps.ownsCatalog?.(reader)) { restoreCatalogChoice(reader, internal); return; }
    deps.refreshVoices?.(reader);
    apply(internal);
    const original = originals.get(internal) ?? internal?._syncPersistedVoicesToManager;
    if (typeof original === 'function') Reflect.apply(original, internal, []);
  }

  /**
   * Zotero's own restore, run again on every other reader that is reading
   * (`active`; paused counts) once the memory and Zotero's entry say the
   * voice. Zotero's `applyPersistedVoices` clears the manager's voice and
   * tier and resolves from the entry, and `_applyVoice` recreates the
   * controller from the current sentence with the pace and the pause kept
   * — so a reader already on the voice (the one whose popup picked it) is
   * skipped, or its sentence would restart. `selectVoice` is not the tool:
   * it wants the voice in the tier-filtered pool of the manager's language
   * and destroys the controller otherwise, and on an idle manager its
   * persist activates the manager (audio with the popup closed). An idle
   * reader needs nothing here — its next popup open runs the wrapper. The
   * voice reaches every reader whatever its document's language — each is
   * moved to the voice's lane by `apply()`. A reader whose voice list
   * lacks the voice (loaded at its popup's open; Zotero's own voices are in
   * it only while signed in) is skipped: Zotero's restore would land on a
   * fallback and move the reader to some other voice.
   */
  function spreadVoice(choice: VoiceChoice | null): void {
    if (deps.documentKey || !choice || !deps.sameVoice()) return;
    const outcome: string[] = [];
    whileApplying(() => {
      for (const reader of deps.readers()) {
        try {
          const internal = (reader as any)?._internalReader;
          const manager = internal?._readAloudManager;
          if (!manager || !manager.active) continue;
          if (manager.selectedVoiceID === choice.id) continue;
          const docLang = documentLanguageOf(internal, managerLangOf(manager));
          if (!listsVoice(manager, choice.id)) {
            outcome.push(`${docLang}: does not list it until its popup reopens`);
            continue;
          }
          if (deps.deferVoiceChange?.(reader, choice.id, () => whileApplying(() => resync(reader, internal)))) {
            outcome.push(`${docLang}: preparing voice handoff`);
            continue;
          }
          resync(reader, internal);
          outcome.push(`${docLang}: resynced`);
        } catch (e) {
          deps.error(e);
        }
      }
    });
    deps.debug?.(`spread read-aloud voice ${choice.id} (${choice.lang}): ${outcome.join('; ') || 'no other reader is reading'}`);
  }

  function documentLanguage(reader: unknown): string | null {
    const internal = (reader as any)?._internalReader;
    return internal ? documentLanguageOf(internal, managerLangOf(internal._readAloudManager)) : null;
  }

  const lifecycle = new WeakMap<object, (() => void)[]>();
  function attachLifecycle(reader: any, manager: any): void {
    if (!deps.documentKey || !manager || lifecycle.has(manager)) return;
    const target = waive(manager);
    const undo: (() => void)[] = [];
    lifecycle.set(manager, undo);
    for (const name of ['activate', 'deactivate', '_createController', '_persistCurrentVoice', 'setSpeed']) {
      if (typeof target[name] !== 'function') continue;
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      // The method as it stands at each call: an own one found here, else
      // the prototype's at that moment. The speech text settings shadow
      // `activate` on the prototype after this attaches, and a function
      // captured here would bypass that shadow (issue #189).
      const own = descriptor ? target[name] : null;
      const current = () => own ?? ownerOf(target, name)?.[name];
      const hook = function (this: unknown, ...args: unknown[]) {
        const managed = deps.ownsCatalog?.(reader) === true;
        if (name === '_persistCurrentVoice') return managed ? undefined : Reflect.apply(current(), this, args);
        if (name === 'setSpeed') {
          if (!managed || !args[1]) return Reflect.apply(current(), this, args);
          const result = Reflect.apply(current(), this, [args[0], false]);
          if (validSpeed(args[0])) persistSpeed(deps.prefs, documentLanguage(reader), args[0], deps.preferredLanguages?.() ?? []);
          return result;
        }
        if (name === 'deactivate') sessions.delete(manager);
        if (name === 'activate' && !manager.active) {
          if (managed && deps.mayActivate && !deps.mayActivate(reader, documentChoice(reader))) return;
          sessions.delete(manager);
          whileApplying(() => resync(reader, reader._internalReader));
          sessions.set(manager, documentChoice(reader));
        }
        if (name !== 'deactivate' && !picking) {
          const choice = documentChoice(reader);
          const id = target._voice?.id ?? manager.selectedVoiceID;
          if (!choice || id !== choice.id || !listsVoice(manager, choice.id)) {
            // Native auto-activation keys off selectedVoiceID. Clear its
            // fallback to avoid repeatedly activating an unavailable voice.
            target._voiceID = null;
            target._voice = null;
            if (name === '_createController') {
              // During an update the Engine adopts the old controller before
              // redelivery. A changed ID cannot carry on. Leave the Position
              // in the reader, and let the next Play resolve the new list.
              if (deps.ownsCatalog && !managed && target.active && target._controller) {
                target._selectedTier = null;
                target.deactivate();
                return;
              }
              target._destroyController?.();
              target.pause?.();
            }
            // Said again at play, into the same toast as the open's (index.ts announce)
            deps.announce?.(reader, choice
              ? missingVoice(reader?._internalReader, choice.id, listedVoicesOf(manager) ?? []).message
              : t('ztts-default-voice-required'));
            return;
          }
        }
        return Reflect.apply(current(), this, args);
      };
      target[name] = deps.exportFunction ? deps.exportFunction(hook, manager) : hook;
      undo.push(() => {
        if (descriptor) Object.defineProperty(target, name, descriptor);
        else delete target[name];
      });
    }
  }

  function attach(reader: any): boolean {
    const key = reader && deps.documentKey?.(reader);
    if (key) openDocument(key);
    const internal = reader?._internalReader;
    if (!internal || typeof internal._syncPersistedVoicesToManager !== 'function') return false;
    owners.set(internal, reader);
    try {
      const manager = internal._readAloudManager;
      if (manager && typeof manager === 'object') readerOf.set(manager, reader);
      attachPicks(manager);
      attachLifecycle(reader, manager);
      attachMoveHook(reader, internal, manager);
    } catch (e) {
      deps.error(e);
    }
    if (originals.has(internal)) return true;
    const original = internal._syncPersistedVoicesToManager as SyncMethod;
    // `internal` rather than `this`: what the reader's compartment passes as
    // `this` through the export is not something to rely on. Reflect.apply
    // rather than original.apply: the latter is the reader compartment's
    // Function.prototype.apply, which may not read `args`, an array that
    // lives in the plugin sandbox ("Permission denied to access property
    // length"). Reflect.apply reads it here and hands the values over one
    // by one.
    const wrapper: SyncMethod = (...args) => {
      try {
        if (deps.ownsCatalog?.(reader)) return restoreCatalogChoice(reader, internal);
        apply(internal);
      } catch (e) {
        deps.error(e);
      }
      return Reflect.apply(original, internal, args);
    };
    internal._syncPersistedVoicesToManager = deps.exportFunction ? deps.exportFunction(wrapper, internal) : wrapper;
    originals.set(internal, original);
    return true;
  }

  function dispose(): void {
    deps.unregisterObserver(token);
    deps.unregisterObserver(speedToken);
    deps.unregisterObserver(globalSpeedToken);
    pickPatches.restoreAll();
    for (const reader of deps.readers()) {
      try {
        const internal = (reader as any)?._internalReader;
        const original = internal && originals.get(internal);
        if (original) {
          internal._syncPersistedVoicesToManager = original;
          originals.delete(internal);
        }
        const manager = internal?._readAloudManager;
        if (manager) {
          for (const restore of lifecycle.get(manager) ?? []) restore();
          lifecycle.delete(manager);
        }
        const undo = manager && typeof manager === 'object' ? moveHooks.get(manager) : undefined;
        if (undo) {
          undo();
          moveHooks.delete(manager);
        }
      } catch (e) {
        deps.error(e);
      }
    }
  }

  return {
    attach,
    choice: documentChoice,
    memory,
    spreadVoice,
    applySilently: whileApplying,
    documentLanguage,
    opening,
    reconcile,
    substitution,
    learnSpeed,
    resyncs,
    patchCounts: pickPatches.counts,
    dispose,
  };
}
