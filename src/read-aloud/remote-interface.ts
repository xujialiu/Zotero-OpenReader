import type { SpeechRequest } from '../core/engine/types';
import { LruMap } from '../core/engine/lru';
import { composeSpeechText, mapTimestampsToDocument, type ReplacedSpan } from '../core/replacements';
import { prepareSegmentSpeech, snapshotSpeechSegment, type SpeechSegment, type TextCleaningContext } from '../core/text-cleaning';
import { fishLanguageHint } from '../core/fish-language-hint';
import { ModelCatalogRequired, type ModelCatalogScope } from '../core/providers/model-voices';
import { SubmissionWithdrawn, SynthesisError, toZoteroError } from '../core/providers/errors';
import { silentWav } from '../core/silence';
import type { ProviderId, SynthesisResult, Timestamp, TTSProvider } from '../core/providers/types';
import { withTimeout } from '../core/timeout';
import { unlistedProviders, type CatalogEntry, type UnlistedProvider } from './catalog';
import { countVoicesResponse, favoritesLimitList, filterCatalogToFavorites, filterVoicesResponseToFavorites } from './favorites';
import { isInvisibleSegment } from './invisible-text';
import { buildVoicesResponse, decodeVoiceId, encodeVoiceId, listVoicesResponse, playableVoices, tierForProvider, withoutTiers,
  type CatalogSource, type CatalogVoice, type ListedVoice, type ListingState, type VoiceCatalogSnapshot } from './voice-catalog';
import { ZOTERO_TIERS } from './zotero-voices';

export const SAMPLE_TEXT = 'The quick brown fox jumps over the lazy dog.';

/**
 * The plugin sandbox has no AbortController. If a chrome window cannot supply
 * one, record cancellation so a late listing cannot publish after timeout.
 * This stand-in cannot interrupt I/O or dispatch events.
 */
function passiveController(): Pick<AbortController, 'signal' | 'abort'> {
  const signal = {
    aborted: false,
    reason: undefined,
    onabort: null,
    throwIfAborted() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  };
  return { signal: signal as unknown as AbortSignal, abort() { signal.aborted = true; } };
}

export interface AudioCache {
  match(key: string): Promise<SynthesisResult | null>;
  put(key: string, value: SynthesisResult): Promise<void>;
  delete?(key: string): Promise<void>;
}

type AudioAnswer = { result: SynthesisResult; cached: boolean };

// Readers share the encoded cache. Invalidate the exact answer synchronously
// so a late decoder can never delete a newer entry under the same key (#426).
// A subsequent put or normal eviction releases the bad answer.
const undecodable = new WeakSet<SynthesisResult>();
/** Ordinary requests shared by the readers of one plugin instance, only until they settle. */
export type PendingAudio = Map<string, {
  answer: Promise<AudioAnswer>;
  submitted: Promise<void>;
  consumers: Array<() => boolean>;
  current?(): boolean;
}>;

// A fresh choice must not join a cache lookup that will fail its setup check.
function pendingFor(jobs: PendingAudio, key: string) {
  const job = jobs.get(key);
  return job?.current?.() === false ? undefined : job;
}

// Foreground validation only. Background catalog refreshes publish independently.
type PendingListing = {
  scope: ModelCatalogScope;
  choice: string;
  text: string;
  languageHint: string;
  promise: Promise<unknown>;
  controller: Pick<AbortController, 'signal' | 'abort'>;
  waiters: Set<() => boolean>;
  // Only the callers already validating this speech can reuse a submission
  // that finishes before their listing. Preparations keep their own group.
  submitted: Map<string, WeakMap<PendingAudio, Promise<SynthesisResult>>>;
};
const coldListings = new WeakMap<PendingAudio, Set<PendingListing>>();

type ZoteroSegment = SpeechSegment | 'sample';
type ZoteroVoice = { id: string; locale?: string; cacheVersion?: string | number };

/**
 * Zotero's own interface for the same reader, as built by
 * ReaderInstance.prototype._getReadAloudRemoteInterface. Its methods return
 * promises of the reader window that resolve with objects cloned into that
 * window; they are awaited, never inspected.
 */
export interface NativeRemoteInterface {
  getVoices(): Promise<any>;
  getAudio(segment: ZoteroSegment, voice: ZoteroVoice): Promise<any>;
  getCreditsRemaining(): Promise<any>;
  resetCredits(): Promise<any>;
}

/** What `listCatalog` hands over: the plugin's voices, per provider, and why a provider has none (read-aloud/catalog.ts). */
export type PluginCatalog = CatalogEntry[];

export type PendingNativeAudio = Map<string, ReturnType<NativeRemoteInterface['getAudio']>>;

// The pending map rotates on account changes and outlives individual
// readers. Share only the last 64 repaired keys, never completed audio (#556).
const nativeRetryVersions = new WeakMap<PendingNativeAudio, LruMap<string, number>>();

export type RemoteInterfaceDeps = {
  listCatalog(onListed?: (entry: CatalogEntry) => void): Promise<PluginCatalog>;
  catalogProviders?(): readonly ProviderId[];
  /**
   * The favorite voice ids while "offer only favorites" is on; null (or
   * empty) offers everything. Read per call so the pane switch applies at
   * the next popup open. They trim every tier, Zotero's own included — only
   * when not one of them is listed any more is everything offered instead,
   * so the popup can never come up empty.
   */
  getFavoriteVoices?(): readonly string[] | null;
  /**
   * Zotero's own tiers switched off in the pane (issue #111), read per
   * call: their voices are dropped from Zotero's answer before anything
   * reads it — neither offered nor published, like a switched-off
   * provider's — so the manager, the language dropdown, Zotero's own
   * fallback and the plugin's memory all see a list without them.
   */
  getHiddenTiers?(): readonly string[];
  /**
   * Whether a Zotero account is signed in, as Zotero tells this reader.
   * Without one Zotero's own voices are not asked for at all — Zotero's
   * player lists them only with an account (reader.js:84271), they cannot
   * play without one, and every open would wait on Zotero's server for
   * them — and the credit calls answer none (issue #130). Read per call;
   * absent, or an answer that throws, counts as signed in.
   */
  signedIn?(): boolean;
  getProvider(provider: ProviderId): TTSProvider;
  cacheVersion(provider: ProviderId): string;
  audioIdentity?(provider: ProviderId, voice: string): string;
  /** Fixed for the active reading session; refreshed at the next activation. */
  getStripAngleBrackets?(): boolean;
  getBracketPairs?(): string;
  /** Reader metadata for a rule's scope, captured before waiting for Replacements. */
  getTextCleaningContext?(voiceId: string): TextCleaningContext;
  /**
   * The replaced spans of a Segment's text under this reader's rows, the
   * document's then the global ones (issue #237, ADR 0023), read at every
   * request, so an edit reaches the next sentence asked for.
   * Regular-expression rows run in a worker under a time limit (ADR 0024).
   */
  replacements?(text: string): Promise<{ spans: ReplacedSpan[] }> | { spans: ReplacedSpan[] };
  /**
   * The audio cache, or undefined while caching is off — asked per call,
   * the way every other setting here is, so a change in the pane reaches a
   * reader that is already open (the interface itself is built once per
   * reader). The prefetch does not need it: the Engine keeps what it
   * fetched ahead for the reading (issue #166).
   */
  cache?(): AudioCache | undefined;
  pendingAudio?: PendingAudio;
  /** Changes on account notifications even when native requests stay reader-local. */
  nativeAccountRevision?(): number;
  /** Only a native interface targeting a stable chrome window can serve another reader (#439). */
  sharedNativeAudio?(): { pending: PendingNativeAudio; remote: Pick<NativeRemoteInterface, 'getAudio'> } | null;
  /** Receives the raw error before it is collapsed to a Zotero error string. */
  log?(e: unknown): void;
  /** One line per synthesized segment, for the debug output: which provider, how many word timestamps. */
  debug?(message: string): void;
  /**
   * Supplies the AbortController for each synthesis. Injected, never a bare
   * global: the plugin sandbox's whitelist (spec §2.10) has no AbortController,
   * so `new AbortController()` throws there — exactly like WebSocket. Optional
   * so unit tests can omit it; when absent, no signal is passed at all.
   */
  newAbortController?(): AbortController | null;
  /**
   * Re-creates the provider's Blob in whatever compartment the caller needs it
   * to live in (in Zotero: the chrome window). Applied before the audio is
   * cached or returned, so nothing outside this module ever touches the
   * sandbox-owned original. Optional: unit tests run in one compartment.
   */
  adoptAudio?(blob: Blob): Blob;
  /**
   * Builds Zotero's own interface for this reader, or returns null when
   * there is none. Called lazily, once. With it present, Zotero's Standard
   * and Premium voices, credits and audio pass straight through and the
   * plugin's voices are merged in under the response's `local` key, the
   * one key Zotero's parser has for them; the player then files them per
   * provider (read-aloud/provider-tiers.ts, issue #110).
   */
  native?(): NativeRemoteInterface | null;
  /**
   * Called synchronously at the start of every getVoices, before anything is
   * awaited. Zotero calls getVoices from its loadVoices() and, on the same
   * tick, restores the persisted voice; whatever must be in place for that
   * restore (read-aloud/memory-sync.ts) hooks in here.
   */
  onVoicesRequested?(): void;
  /**
   * Called with the final list right before it is returned to Zotero — both
   * halves, trimmed to the favorites when they are — and the untrimmed one
   * beside it. Zotero's loadVoices assigns the list and resolves the voice
   * on the same tick it gets it, with no sync in between, so whatever must
   * be planned against that very list (read-aloud/memory-sync.ts reconcile,
   * issue #35) is planned here. A throw is logged; the list is returned all
   * the same. Not called for a reader that is gone by the time the list has
   * settled (`isReaderLive`). `unlisted` names the plugin's providers whose
   * voices this listing could not get, and why (issue #179): a voice of
   * theirs the list lacks is not one that is gone.
   */
  onVoicesListed?(voices: { offered: ListedVoice[]; published: ListedVoice[]; unlisted: UnlistedProvider[] }): void;
  /**
   * Whether the reader this interface serves is still open, asked once an
   * answer has settled. A tab closed while its voice list is on its way
   * leaves its internal reader and window dead wrappers, which throw on
   * every read: the list is then planned for nobody, and the window wrapper
   * drops it (issue #165). Absent means live.
   */
  isReaderLive?(): boolean;
  /**
   * How long to wait for Zotero's side of getVoices. Its promises never
   * reject — an exception inside leaves them pending — so without a limit
   * one failure there would freeze the voice list forever.
   */
  nativeTimeoutMs?: number;
  /** How long one segment may take to synthesize before it is reported as a network error. */
  synthesisTimeoutMs?: number;
  /** How long listing the plugin's voices may take before the plugin's side of the catalog is given up. */
  catalogTimeoutMs?: number;
};

const NO_CREDITS = { standardCreditsRemaining: null, premiumCreditsRemaining: null };

/**
 * Segments this short — a section number, a list marker, "No." — are where
 * some servers fail outright: Chatterbox-TTS-Server answers HTTP 500 for
 * inputs of one or two tokens (its alignment analyzer needs more), while
 * every longer sentence is fine. Such a failure costs the user the whole
 * playback, so it becomes a short pause instead. Longer segments that fail
 * still surface the error: that is a real problem, not a quirk.
 */
export const TINY_SEGMENT_CHARS = 8;
export const SILENT_PAUSE_MS = 400;

/** The trimmed text of a segment short enough to be skipped, else null. Never throws. */
function tinySegmentText(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= TINY_SEGMENT_CHARS ? trimmed : null;
}

/** A failure the server itself produced for this text — not a key, network or quota problem, which a pause would only hide. */
function isServerRefusal(e: unknown): e is SynthesisError {
  return e instanceof SynthesisError && (e.kind === 'unknown' || e.kind === 'decode-failed');
}
const DEFAULT_NATIVE_TIMEOUT_MS = 20_000;
const DEFAULT_SYNTHESIS_TIMEOUT_MS = 60_000;
const DEFAULT_CATALOG_TIMEOUT_MS = 30_000;

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;

/**
 * End time of the whole-segment timestamp. Zotero drops a timestamp whose
 * end lies before the playback offset (RemoteReadAloudController
 * _scheduleWordEvents), so after a pause-and-resume the marker must still
 * be "in the future"; a day is longer than any segment.
 */
export const WHOLE_SEGMENT_END_SECONDS = 86_400;

/**
 * Zotero's word mode highlights the active word and nothing else — reader
 * _resolvePrimarySelector() returns the active word's position or null; it
 * never falls back to the sentence. So a segment without word timestamps
 * shows no highlight at all. One timestamp spanning the whole segment makes
 * word mode show the sentence, exactly what sentence mode shows. It is not
 * an estimate of any word's timing.
 */
function wholeSegmentTimestamp(text: string): Timestamp[] {
  return [{ start: 0, end: WHOLE_SEGMENT_END_SECONDS, charStart: 0, charEnd: text.length }];
}

export interface AudioRequestOptions extends Partial<SpeechRequest> {
  /** Only the Engine can receive a callback. Reader-window results must be cloneable. */
  withDiscard?: boolean;
  signal?: AbortSignal;
  held?: boolean;
  /** Called after the first audio request is submitted, including when joining a pending synthesis. */
  onRequest?: () => void;
}

export interface RemoteInterface {
  /** At takeover an isolated preparation can safely share with ordinary requests. */
  adoptPreparation?(signal: AbortSignal): void;
  /** Discover the Voice catalog on the plugin's side, one Provider at a time. */
  discoverVoices(publish: (catalog: VoiceCatalogSnapshot) => void): Promise<void>;
  getVoices(): Promise<{
    voices?: Record<string, unknown[]>;
    error?: string;
    standardCreditsRemaining: number | null;
    premiumCreditsRemaining: number | null;
    devMode?: boolean;
  }>;
  /**
   * A segment's audio. `options.signal` belongs to a voice being prepared
   * to take the reading over (core/engine/handoff.ts): its requests are
   * shared among themselves only and end when it is called off; the
   * reading's own, the prefetch included, have none. `options.held` asks only
   * for audio already here — cached, or a synthesis of it on its way — and
   * never a provider, answering `not-held` otherwise: the old voice while
   * a switch is pending (issue #163).
   */
  getAudio(
    segment: ZoteroSegment,
    voice: ZoteroVoice,
    options?: AudioRequestOptions,
  ): Promise<{ audio: Blob | null; timestamps?: unknown; error?: string; noStore?: boolean; speechText?: string; discard?: () => void }>;
  getCreditsRemaining(): Promise<{ standardCreditsRemaining: number | null; premiumCreditsRemaining: number | null }>;
  resetCredits(): Promise<{ standardCreditsRemaining: number | null; premiumCreditsRemaining: number | null }>;
  /**
   * Forget the cached answer `getAudio` would give for this segment and
   * voice: its audio would not decode, and Retry must ask the provider
   * again rather than replay the same bytes (issue #133). The cache keeps
   * whatever a provider answers, garbage included. A Zotero voice's answer
   * is in Zotero's own cache, which is not the plugin's to touch.
   */
  forget(segment: ZoteroSegment, voice: ZoteroVoice): Promise<void>;
}

/** No audio is here for a `held` request, and none is asked for (issue #163). */
class NotHeld extends Error {}

export function createRemoteInterface(deps: RemoteInterfaceDeps): RemoteInterface {
  const log = (e: unknown) => deps.log?.(e);
  const cancelled = () => new SynthesisError('network', 'OpenReader: voice preparation cancelled');
  function abortable<T>(job: Promise<T>, signal?: AbortSignal, abort?: () => void): Promise<T> {
    if (!signal) return job;
    return new Promise<T>((resolve, reject) => {
      const stop = () => { abort?.(); reject(cancelled()); };
      const clear = () => signal.removeEventListener('abort', stop);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      job.then(value => { clear(); resolve(value); }, error => { clear(); reject(error); });
    });
  }

  // Zotero's interface, built on first use and kept: building it opens
  // Zotero's audio cache, which there is no reason to do twice.
  let nativeResolved = false;
  let nativeInterface: NativeRemoteInterface | null = null;
  const native = (): NativeRemoteInterface | null => {
    if (!nativeResolved) {
      nativeResolved = true;
      try {
        nativeInterface = deps.native?.() ?? null;
      } catch (e) {
        log(e);
        nativeInterface = null;
      }
    }
    return nativeInterface;
  };

  type VoicesResult = Awaited<ReturnType<RemoteInterface['getVoices']>>;

  /** Whether Zotero's own side may be asked (deps.signedIn); an answer that throws is logged and counts as yes. */
  const zoteroSignedIn = (): boolean => {
    try {
      return deps.signedIn?.() ?? true;
    } catch (e) {
      log(e);
      return true;
    }
  };

  /** The plugin's own catalog, bounded. Favorites are applied later, where Zotero's tiers are in view too. */
  async function ownCatalog(onListed?: (entry: CatalogEntry) => void): Promise<{ catalog: PluginCatalog } | { error: string }> {
    const timeoutMs = deps.catalogTimeoutMs ?? DEFAULT_CATALOG_TIMEOUT_MS;
    try {
      const catalog = await withTimeout(
        deps.listCatalog(onListed),
        timeoutMs,
        () => new SynthesisError('network', `Listing the plugin's voices took longer than ${seconds(timeoutMs)}`),
      );
      return { catalog };
    } catch (e) {
      log(e);
      return { error: toZoteroError(e) };
    }
  }

  /** Zotero's voices, or null when they are unavailable for any reason (logged). */
  async function nativeVoices(): Promise<VoicesResult | null> {
    if (!zoteroSignedIn()) {
      deps.debug?.("Zotero's own voices not asked for: no Zotero account is signed in");
      return null;
    }
    const iface = native();
    if (!iface) return null;
    const timeoutMs = deps.nativeTimeoutMs ?? DEFAULT_NATIVE_TIMEOUT_MS;
    try {
      const result = await withTimeout(
        iface.getVoices(),
        timeoutMs,
        () => new Error(`Zotero's Read Aloud voices did not arrive within ${seconds(timeoutMs)}; continuing without them`),
      );
      if (!result || result.error || !result.voices) {
        log(new Error(`Zotero's Read Aloud voices are unavailable: ${result?.error ?? 'no voices'}`));
        return null;
      }
      return result;
    } catch (e) {
      log(e);
      return null;
    }
  }

  async function synthesize(
    providerId: ProviderId,
    voiceId: string,
    text: string,
    cacheKey: string,
    languageHint: string,
    shouldSubmit: () => boolean,
    signal?: AbortSignal,
  ): Promise<SynthesisResult> {
    const provider = deps.getProvider(providerId);
    const controller = deps.newAbortController?.() ?? passiveController();
    const timeoutMs = deps.synthesisTimeoutMs ?? DEFAULT_SYNTHESIS_TIMEOUT_MS;
    // A provider that never answers must surface as an error, not as a
    // spinner that never stops; the abort also stops the request itself.
    const synthesized = await withTimeout(
      abortable(provider.synthesize(text, { voice: voiceId, signal: controller.signal, shouldSubmit,
        ...(languageHint ? { languageHint } : {}) }), signal, () => controller.abort()),
      timeoutMs,
      () => new SynthesisError('network', `${providerId}: no audio within ${seconds(timeoutMs)}`),
      () => controller.abort(),
    );
    if (signal?.aborted) throw cancelled();
    // Move the audio into the caller's compartment BEFORE it is cached or
    // handed back; the provider's sandbox-owned Blob must not leak past
    // this line (see RemoteInterfaceDeps.adoptAudio).
    const result = deps.adoptAudio ? { ...synthesized, audio: deps.adoptAudio(synthesized.audio) } : synthesized;
    await deps.cache?.()?.put(cacheKey, result);
    return result;
  }

  // Zotero keys its own cache by voice, prepared text and cacheVersion.
  // After a decode failure, reuse a separate version only for that sentence.
  // Never touch the Cache API from the sandbox or issue a request on discard.
  // Without a stable target, only this reader can reuse a pending native reply.
  const localNativePending: PendingNativeAudio = new Map();
  const nativeAttempts = new WeakMap<object, Map<string, () => void>>();
  const creditTimeout = () => new Error('Zotero credit request timed out');

  async function nativeCredits(call: 'getCreditsRemaining' | 'resetCredits') {
    if (!zoteroSignedIn()) return NO_CREDITS;
    const iface = native();
    if (!iface) return NO_CREDITS;
    // The same live controller can span an account change (#525).
    const account = deps.nativeAccountRevision?.();
    try {
      const result = await withTimeout(iface[call](), deps.nativeTimeoutMs ?? DEFAULT_NATIVE_TIMEOUT_MS, creditTimeout);
      return account === deps.nativeAccountRevision?.() ? result : NO_CREDITS;
    } catch (e) {
      log(e);
      return NO_CREDITS;
    }
  }

  const hintFor = (providerId: ProviderId, text: string, locale?: string) =>
    providerId === 'fish' ? fishLanguageHint(text, locale) : '';
  const cacheKeyFor = (providerId: ProviderId, voiceId: string, text: string, languageHint: string) => {
    const identity = deps.audioIdentity?.(providerId, voiceId) ?? [deps.cacheVersion(providerId), providerId, voiceId];
    return JSON.stringify([identity, text, languageHint]);
  };

  const pending: PendingAudio = deps.pendingAudio ?? new Map();
  const listings = coldListings.get(pending) ?? new Set<PendingListing>();
  coldListings.set(pending, listings);

  function startListing(scope: ModelCatalogScope, providerId: ProviderId, choice: string, text: string, languageHint: string) {
    const controller = deps.newAbortController?.() ?? passiveController();
    const promise = deps.getProvider(providerId).listVoices({ signal: controller.signal }).finally(() => listings.delete(job));
    const job: PendingListing = {
      scope, choice, text, languageHint, controller, promise, waiters: new Set(), submitted: new Map(),
    };
    listings.add(job);
    return job;
  }

  /** Each reader has its own deadline. Stop also withdraws ordinary playback
   * demand through shouldSubmit, without an AbortSignal. */
  async function waitForListing(job: PendingListing, shouldSubmit: () => boolean, signal?: AbortSignal) {
    const wanted = () => shouldSubmit();
    job.waiters.add(wanted);
    const leave = () => {
      if (job.waiters.delete(wanted) && !job.waiters.size && listings.delete(job)) job.controller.abort();
    };
    await withTimeout(
      abortable(job.promise, signal, leave),
      deps.catalogTimeoutMs ?? DEFAULT_CATALOG_TIMEOUT_MS,
      () => new SynthesisError('network', 'Voice listing timed out'),
      leave,
    );
  }

  /**
   * One synthesis per cache key, however many callers ask: two tabs reading
   * one document, a voice being prepared beside the reading, a held lookup
   * of the old voice (issue #163). Without this, the same sentence would be
   * synthesized (and billed) more than once. Registered synchronously, before the cache is consulted,
   * so two calls interleaving at the await cannot both start a synthesis.
   */
  const preparations = new WeakMap<AbortSignal, PendingAudio>();
  function requestGroup(signal?: AbortSignal): PendingAudio {
    if (!signal) return pending;
    if (!preparations.has(signal)) preparations.set(signal, new Map());
    return preparations.get(signal)!;
  }

  async function ensureAudio(
    providerId: ProviderId,
    voiceId: string,
    text: string,
    locale?: string,
    signal?: AbortSignal,
    held = false,
    onRequest?: () => void,
    shouldSubmit: () => boolean = () => true,
  ): Promise<AudioAnswer> {
    // A cancelled preparation must not abort an ordinary playback caller
    // sharing this text/voice. Deduplicate within each preparation instead.
    if (signal?.aborted) throw cancelled();
    const languageHint = hintFor(providerId, text, locale);
    let scope: ModelCatalogScope | undefined;
    const current = () => !scope || scope.current();
    const keyForChoice = () => {
      const key = cacheKeyFor(providerId, voiceId, text, languageHint);
      // A newer setup may offer the same ID while discovery or the cache was pending.
      if (!current()) throw cancelled();
      return key;
    };
    const choice = encodeVoiceId(providerId, voiceId);
    let knownKey: string | undefined;
    try {
      knownKey = keyForChoice();
      if (held) return heldAudio(knownKey, keyForChoice);
    } catch (error) {
      if (!(error instanceof ModelCatalogRequired)) throw error;
      if (held) throw new NotHeld();
      scope = error.scope;
    }

    // A different sentence must not inherit a stalled lookup. A paused
    // reader may still need its sentence, but a closed one cannot keep it.
    let listing: PendingListing | undefined;
    for (const active of listings) {
      if (active.choice !== choice || !active.scope.current()) continue;
      if (![...active.waiters].some(wanted => wanted())) {
        listings.delete(active);
        active.controller.abort();
        continue;
      }
      scope ??= active.scope;
      if (active.scope === scope && active.text === text && active.languageHint === languageHint) listing = active;
    }
    // A Handoff can take over during discovery. Retain its original group
    // for completed submissions even after new requests join ordinary playback.
    const initialGroup = requestGroup(signal);
    if (knownKey === undefined && scope) {
      listing ??= startListing(scope, providerId, choice, text, languageHint);
      await waitForListing(listing, shouldSubmit, signal);
      if (signal?.aborted || !shouldSubmit() || !current()) throw cancelled();
    }
    const key = knownKey ?? keyForChoice();
    const jobs = knownKey === undefined ? requestGroup(signal) : initialGroup;
    let job = pendingFor(jobs, key);
    if (!job) {
      const consumers = [shouldSubmit];
      // Other readers can join while the Provider is still resolving a speaker.
      const stillNeeded = () => consumers.some(needed => needed());
      let notify!: () => void;
      const submitted = new Promise<void>(resolve => { notify = resolve; });
      const answer = (async () => {
        // Another reader may have had a published mapping while this one
        // was validating. Only a fresh match of the full audio key admits it.
        const submissions = knownKey === undefined ? listing?.submitted.get(key) : undefined;
        const shared = submissions?.get(initialGroup) ?? submissions?.get(jobs);
        if (shared) notify();
        // A separate preparation may have cached a repair after the original
        // request failed or its bytes were discarded. Never join it in flight.
        const prior = shared && await shared.then(result => ({ result }), error => ({ error }));
        const usable = prior && 'result' in prior && !undecodable.has(prior.result);
        const hit = usable ? prior.result : await deps.cache?.()?.match(key);
        // A listing may have removed this pair while the cache was being read.
        if (signal?.aborted || (deps.audioIdentity && keyForChoice() !== key)) throw cancelled();
        if (hit && !undecodable.has(hit)) return { result: hit, cached: !usable };
        // Without a replacement, a rejected request still needs explicit Retry.
        if (prior && 'error' in prior) throw prior.error;
        // Readers share the cache lookup. A closed reader must not cancel a live one.
        if (!stillNeeded()) throw cancelled();
        if (languageHint) deps.debug?.(`fish: language hint ${languageHint.trim()} for short speech`);
        // Once submitted, the resolved Model and speaker identify shared audio (#429).
        scope = undefined;
        const audio = synthesize(providerId, voiceId, text, key, languageHint, stillNeeded, signal);
        if (listing && listings.has(listing)) {
          const group = listing.submitted.get(key) ?? new WeakMap<PendingAudio, Promise<SynthesisResult>>();
          group.set(jobs, audio);
          listing.submitted.set(key, group);
        }
        notify();
        return { result: await audio, cached: false };
      })();
      job = { answer, submitted, consumers, current };
      jobs.set(key, job);
      void answer.finally(() => {
        if (jobs.get(key) === job) jobs.delete(key);
        if (pending.get(key) === job) pending.delete(key);
      }).catch(() => {});
    } else job.consumers.push(shouldSubmit);
    // Joining an existing synthesis observes its submission too. A cache hit
    // never submits a request and starts the ordinary window when it plays.
    if (onRequest) void job.submitted.then(onRequest).catch(log);
    return job.answer;
  }

  /** The audio already here for a key: cached, or a synthesis of it on its way; never a new one (issue #163). */
  async function heldAudio(key: string, current: () => string): Promise<AudioAnswer> {
    const existing = pendingFor(pending, key);
    if (existing) return existing.answer;
    const hit = await deps.cache?.()?.match(key);
    if (hit && !undecodable.has(hit) && current() === key) return { result: hit, cached: true };
    throw new NotHeld();
  }

  function requestedVoices(): void {
    try { deps.onVoicesRequested?.(); } catch (e) { log(e); }
  }

  async function discoverVoices(publish: (catalog: VoiceCatalogSnapshot) => void): Promise<void> {
    requestedVoices();
    const sources: Partial<Record<CatalogSource, ListingState>> = {};
    for (const id of deps.catalogProviders?.() ?? []) sources[id] = 'loading';
    const hidden = deps.getHiddenTiers?.() ?? [];
    const signedIn = zoteroSignedIn();
    const wantZotero = !!deps.native && signedIn && ZOTERO_TIERS.some(tier => !hidden.includes(tier));
    if (!signedIn) deps.debug?.("Zotero's own voices not asked for: no Zotero account is signed in");
    if (wantZotero) sources.zotero = 'loading';
    const favorites = new Set(deps.getFavoriteVoices?.() ?? []);
    const local = new Map<ProviderId, { entry: CatalogEntry; voices: CatalogVoice[] }>();
    let zotero: VoicesResult | null = null;
    let nativeList: CatalogVoice[] = [];
    const publishNow = () => {
      if (deps.isReaderLive?.() === false) return;
      const published = [...nativeList, ...[...local.values()].flatMap(source => source.voices)];
      const offered = favoritesLimitList(favorites, { published, sources }) ? published.filter(voice => favorites.has(voice.id)) : published;
      const unresolvedFavorites = new Set<CatalogSource>();
      if (published.length && !offered.length) {
        for (const id of favorites) {
          const source = decodeVoiceId(id)?.provider ?? 'zotero';
          if (sources[source] === 'loading' || sources[source] === 'failed') unresolvedFavorites.add(source);
        }
      }
      publish({ offered, published, ...(unresolvedFavorites.size ? { unresolvedFavorites: [...unresolvedFavorites] } : {}),
        sources: { ...sources }, zotero,
        rejectedKeys: [...local.values()].filter(s => s.entry.failure?.reason === 'key').map(s => s.entry.provider) });
    };
    function record(entry: CatalogEntry): boolean {
      const previous = local.get(entry.provider)?.entry;
      if (previous?.voices === entry.voices && previous.name === entry.name && previous.failure === entry.failure
        && previous.notices === entry.notices) return false;
      const tier = tierForProvider(entry.provider, entry.name);
      const voices = playableVoices(buildVoicesResponse([entry], deps.cacheVersion)).map(voice => ({ ...voice, tier }));
      local.set(entry.provider, { entry, voices });
      sources[entry.provider] = unlistedProviders([entry]).length ? 'failed' : 'ready';
      return true;
    }
    publishNow();
    let ownFinished = false;
    await Promise.all([
      ownCatalog(entry => { if (!ownFinished && record(entry)) publishNow(); }).then(result => {
        ownFinished = true;
        if ('catalog' in result) {
          let changed = false;
          for (const entry of result.catalog) changed = record(entry) || changed;
          if (changed) publishNow();
        } else {
          for (const id of deps.catalogProviders?.() ?? []) if (sources[id] === 'loading') sources[id] = 'failed';
          publishNow();
        }
      }),
      wantZotero && nativeVoices().then(result => {
        zotero = result;
        nativeList = playableVoices(withoutTiers(result?.voices ?? {}, hidden)).filter(voice => voice.tier === 'standard' || voice.tier === 'premium');
        sources.zotero = result ? 'ready' : 'failed';
        publishNow();
      }),
    ]);
  }

  return {
    discoverVoices,

    adoptPreparation(signal) {
      const jobs = preparations.get(signal);
      if (jobs) for (const [key, job] of jobs) if (!pendingFor(pending, key)) pending.set(key, job);
      // Text still in preparation will join ordinary synthesis when it is ready.
      preparations.set(signal, pending);
    },

    async getVoices() {
      requestedVoices();
      const [theirs, mine] = await Promise.all([nativeVoices(), ownCatalog()]);
      if (!theirs && 'error' in mine) {
        // RemoteReadAloudProvider checks `error || !voices` and throws,
        // so we return an error field here instead of throwing ourselves.
        return { error: mine.error, ...NO_CREDITS };
      }

      // "Offer only favorite voices" means only those, in every tier — a
      // heart says the same thing wherever it sits, and a tier nobody marked
      // comes up empty (Zotero's Voice Mode then shows it disabled). Both
      // sides are trimmed here, together, because the one case that must not
      // happen is a popup with nothing in it: favorites outlive the voices
      // they name (a provider switched off, a server gone, an account signed
      // out), and when nothing marked is listed anywhere, everything is
      // offered again rather than reading as "the plugin broke".
      const fullCatalog: PluginCatalog = 'catalog' in mine ? mine.catalog : [];
      const hidden = deps.getHiddenTiers?.() ?? [];
      const allTheirs: Record<string, unknown[]> | null = theirs?.voices ? withoutTiers(theirs.voices as Record<string, unknown[]>, hidden) : null;
      let catalog = fullCatalog;
      let theirVoices = allTheirs;
      const favorites = deps.getFavoriteVoices?.() ?? null;
      if (favorites?.length) {
        const trimmedCatalog = filterCatalogToFavorites(catalog, favorites);
        const trimmedTheirs = theirVoices ? filterVoicesResponseToFavorites(theirVoices, favorites) : null;
        const kept = trimmedCatalog.reduce((n, entry) => n + entry.voices.length, 0) + countVoicesResponse(trimmedTheirs);
        if (kept) {
          catalog = trimmedCatalog;
          theirVoices = trimmedTheirs;
        }
      }

      const merge = (theirsHalf: Record<string, unknown[]> | null, ours: PluginCatalog): Record<string, unknown[]> => {
        const out: Record<string, unknown[]> = { ...(theirsHalf ?? {}) };
        for (const [tier, configs] of Object.entries(buildVoicesResponse(ours, deps.cacheVersion))) {
          out[tier] = [...(out[tier] ?? []), ...configs];
        }
        return out;
      };
      const voices = merge(theirVoices, catalog);
      // Past the await the tab may have closed, and its reader with it (issue #165)
      const gone = deps.isReaderLive?.() === false;
      if (gone && deps.onVoicesListed) deps.debug?.('voice list not planned: its reader is gone');
      if (deps.onVoicesListed && !gone) {
        try {
          deps.onVoicesListed({
            offered: listVoicesResponse(voices),
            published: listVoicesResponse(merge(allTheirs, fullCatalog)),
            unlisted: unlistedProviders(fullCatalog),
          });
        } catch (e) {
          log(e);
        }
      }
      return {
        voices,
        standardCreditsRemaining: theirs?.standardCreditsRemaining ?? null,
        premiumCreditsRemaining: theirs?.premiumCreditsRemaining ?? null,
        devMode: theirs?.devMode ?? false,
      };
    },

    async getAudio(segment, voice, options) {
      const signal = options?.signal;
      const held = options?.held === true;
      if (signal?.aborted) return { audio: null, error: 'network' };
      // Everything this needs of `segment` and `voice` is read here, before
      // the first await, and never after it: they are the reader's own objects
      // (the Engine's fetch, or Read Aloud's controller through the window
      // wrapper), and a tab closed while the audio is on its way leaves them
      // dead wrappers, whose every read throws `can't access dead object`
      // (issue #165). Zotero's own interface, for a Zotero voice, is handed
      // them before its await.
      // Snapshot the requested voice, not the manager's current voice: a handoff
      // can prepare a different regional voice while the old one is still active.
      const locale = voice?.locale;
      const strip = deps.getStripAngleBrackets?.() ?? true;
      const pairs = deps.getBracketPairs?.();
      const input = snapshotSpeechSegment(segment === 'sample' ? SAMPLE_TEXT : segment);
      const originalText = input.text;
      const voiceId = voice?.id ?? '';
      // An in-place upgrade can leave an old voice object in an open tab.
      // Never hand its document to Zotero's native speech service.
      if (voiceId.startsWith('openai-official::')) return { audio: null, error: 'unknown' };
      const decoded = decodeVoiceId(voiceId);
      const context: TextCleaningContext = {
        ...(segment !== 'sample' ? deps.getTextCleaningContext?.(voiceId) : {}),
        ...(decoded ? { provider: decoded.provider } : {}),
      };
      // Skip before either speech route. A whole-segment timestamp would put
      // thousands of invisible rectangles back on the display list (#15, #319).
      if (segment !== 'sample' && isInvisibleSegment(segment)) {
        deps.debug?.(`skipping ${originalText.length} chars that are not visible on the page; playing a ${SILENT_PAUSE_MS} ms pause instead`);
        options?.onSilence?.();
        const skipped = silentWav(SILENT_PAUSE_MS);
        return { audio: deps.adoptAudio ? deps.adoptAudio(skipped) : skipped };
      }
      // The replacements may be a worker's answer (ADR 0024): the segment
      // Zotero's own interface is handed is copied before that await, by the
      // rule above. The voice is the reader's own object, with getters a copy
      // would lose: it goes as it is, and a tab closed meanwhile fails the
      // request it no longer wants.
      const found = segment !== 'sample' ? deps.replacements?.(input.openReaderOriginal ?? originalText) ?? null : null;
      const waits = !!found && typeof (found as Promise<unknown>).then === 'function';
      if (waits) options?.onPreparingText?.();
      const nativeSegment = waits && !decoded && typeof segment === 'object' ? { ...segment } : segment;
      const cacheVersion = !decoded ? voice?.cacheVersion : undefined;
      const spans = (waits ? await found : (found as { spans: ReplacedSpan[] } | null))?.spans ?? [];
      if (signal?.aborted) return { audio: null, error: 'network' };
      const prepared = segment === 'sample'
        ? { ...composeSpeechText(originalText, [], []), bracketsRemoved: 0, cleaning: [] }
        : prepareSegmentSpeech(input, spans, { stripBrackets: strip, bracketPairs: pairs, context });
      if (options?.shouldSubmit && !options.shouldSubmit()) return { audio: null, error: 'network' };
      // Reapply late PDF evidence with the same matches, without running
      // the worker again or retaining a reader object in the callback.
      options?.onPrepared?.(prepared.text, updated =>
        prepareSegmentSpeech(snapshotSpeechSegment(updated), spans, { stripBrackets: strip, bracketPairs: pairs, context }));
      if (prepared.changed && !prepared.text.trim()) {
        options?.onSilence?.();
        const pause = silentWav(SILENT_PAUSE_MS);
        deps.debug?.('speech text: nothing left to say; playing a short pause');
        return { audio: deps.adoptAudio ? deps.adoptAudio(pause) : pause, timestamps: wholeSegmentTimestamp(originalText), speechText: prepared.text };
      }
      if (prepared.bracketsRemoved) deps.debug?.(`bracket pairs: removed ${prepared.bracketsRemoved} bracket code unit(s) from ${originalText.length} chars`);
      if (spans.length) deps.debug?.(`replacements: ${spans.length} span(s) replaced in ${originalText.length} chars`);
      for (const rule of prepared.cleaning) deps.debug?.(`text cleaning: ${rule.id} removed ${rule.removed} code unit(s) from ${originalText.length} chars`);
      if (!decoded) {
        // Not one of ours: Zotero's own voice, handled by Zotero's own code,
        // whose audio the plugin does not keep
        if (held) return { audio: null, error: 'not-held' };
        try {
          const account = deps.nativeAccountRevision?.();
          const shared = segment === 'sample' ? null : deps.sharedNativeAudio?.();
          const iface = shared?.remote ?? native();
          if (!iface) return { audio: null, error: 'unknown' };
          const nativePending = shared?.pending ?? localNativePending;
          const retryVersions = nativeRetryVersions.get(nativePending) ?? new LruMap<string, number>(64);
          if (!nativeRetryVersions.has(nativePending)) nativeRetryVersions.set(nativePending, retryVersions);
          const key = JSON.stringify([voiceId, cacheVersion, prepared.text, account]);
          const version = segment === 'sample' ? 0 : retryVersions.get(key) ?? 0;
          const requestKey = segment === 'sample' ? null : JSON.stringify([key, version, locale]);
          let request = requestKey === null ? undefined : nativePending.get(requestKey);
          if (!request) {
            // A shared call must be able to read both inputs after the
            // requesting tab and its reader-realm objects are gone.
            const speechSegment = shared ? { text: prepared.text }
              : prepared.changed && nativeSegment !== 'sample' ? { ...nativeSegment, text: prepared.text } : nativeSegment;
            const selected = version ? { id: voiceId, locale, cacheVersion: `${cacheVersion}-retry-${version}` }
              : shared ? { id: voiceId, locale, cacheVersion } : voice;
            const audio = iface.getAudio(speechSegment, selected);
            request = withTimeout(audio, deps.synthesisTimeoutMs ?? DEFAULT_SYNTHESIS_TIMEOUT_MS,
              () => new SynthesisError('network', 'Zotero speech request timed out'))
              .finally(() => { if (requestKey !== null) nativePending.delete(requestKey); });
            if (requestKey !== null) nativePending.set(requestKey, request);
          }
          options?.onRequest?.();
          const result = await abortable(request, signal);
          if (signal?.aborted) return { audio: null, error: 'network' };
          // An old request can still serve its original waiters, but its
          // refusal cannot start a tier action against a new account (#524).
          if ((result?.error === 'daily-limit-exceeded' || result?.error === 'quota-exceeded')
              && account !== deps.nativeAccountRevision?.()) return { audio: null, error: 'network' };
          if (!result?.audio) return result;
          // The Segment can have newer speech by the time this answer fails
          // decode. Even a no-store reply needs its own (inert) discard (#550).
          const discard = segment === 'sample' || result.noStore ? () => {} : () => {
            if ((retryVersions.get(key) ?? 0) === version) retryVersions.set(key, version + 1);
          };
          if (segment !== 'sample' && !options?.withDiscard) {
            if (!nativeAttempts.has(segment)) nativeAttempts.set(segment, new Map());
            nativeAttempts.get(segment)!.set(voiceId, discard);
          }
          if (result.timestamps?.length) options?.onTimings?.(result.timestamps);
          // The text given, for an edit to compare with (issue #237)
          return {
            ...result, speechText: prepared.text,
            ...(prepared.changed && result.timestamps?.length
              ? { timestamps: mapTimestampsToDocument(result.timestamps, prepared.pieces) } : {}),
            ...(options?.withDiscard ? { discard } : {}),
          };
        } catch (e) {
          if (!signal?.aborted) log(e);
          return { audio: null, error: toZoteroError(e) };
        }
      }

      try {
        const text = originalText;

        // The cache holds exactly what the provider produced; the sentence
        // fallback below is applied on the way out, never stored.
        const { result, cached } = await ensureAudio(decoded.provider, decoded.voiceId, prepared.text, segment === 'sample' ? undefined : locale, signal, held, options?.onRequest, options?.shouldSubmit);
        if (signal?.aborted) return { audio: null, error: 'network' };

        // A clean answer with nothing in it: Azure ends the turn with zero
        // audio frames for asterisk-only text (the "****" scene separators,
        // issue #42). Zotero cannot decode an empty blob, and its decode
        // failure sets no error state — reader.js handleError never writes
        // _error or _failedIndices, only _fetchAudio does — so playback
        // pauses silently, with no message and an inert Retry. Empty means
        // unspeakable text, not a failure, so it plays as the same short
        // pause a refused tiny segment gets, at any length. Applied on the
        // way out, like the sentence fallback: the cache keeps the empty
        // original, and an entry cached before this check existed heals
        // here on its next hit.
        if (result.audio.size === 0) {
          deps.debug?.(
            `${decoded.provider}: empty audio for ${text.length} chars${cached ? ' (cached)' : ''}; playing a ${SILENT_PAUSE_MS} ms pause instead`,
          );
          options?.onSilence?.();
          const pause = silentWav(SILENT_PAUSE_MS);
          return { audio: deps.adoptAudio ? deps.adoptAudio(pause) : pause, timestamps: wholeSegmentTimestamp(text) };
        }

        if (result.timestamps?.length) options?.onTimings?.(result.timestamps);
        const words = result.timestamps?.length ?? 0;
        const why = !words && result.note ? ` (${result.note})` : '';
        deps.debug?.(
          words
            ? `${decoded.provider}: ${words} word timestamp${words === 1 ? '' : 's'} for ${text.length} chars${result.note ? ` (${result.note})` : ''}${cached ? ' (cached)' : ''}`
            : `${decoded.provider}: no word timestamps for ${text.length} chars${why}, highlighting the sentence${cached ? ' (cached)' : ''}`,
        );
        return {
          audio: result.audio,
          timestamps: words ? mapTimestampsToDocument(result.timestamps!, prepared.pieces) : wholeSegmentTimestamp(text),
          speechText: prepared.text,
          ...(options?.withDiscard ? { discard: () => {
            undecodable.add(result);
            deps.debug?.(`${decoded.provider}: forgot the cached audio of ${prepared.text.length} chars, which would not decode`);
          } } : {}),
        };
      } catch (e) {
        if (e instanceof SubmissionWithdrawn) options?.onWithdrawn?.();
        if (signal?.aborted) return { audio: null, error: 'network' };
        if (e instanceof NotHeld) return { audio: null, error: 'not-held' };
        // toZoteroError collapses every failure into the three strings
        // Zotero's UI understands, so the real cause is gone by the time the
        // user sees "unknown error". Record it before collapsing.
        log(e);
        const tiny = tinySegmentText(prepared.text);
        if (tiny !== null && isServerRefusal(e)) {
          // Not cached: the cache holds what the provider produced, and a
          // server that learns to speak "1." should get the chance.
          options?.onSilence?.();
          const clip = silentWav(SILENT_PAUSE_MS);
          deps.debug?.(`${decoded.provider}: the server refused "${tiny}" (${e.message}); playing a ${SILENT_PAUSE_MS} ms pause instead`);
          return { audio: deps.adoptAudio ? deps.adoptAudio(clip) : clip, timestamps: wholeSegmentTimestamp(prepared.changed ? originalText : tiny) };
        }
        return { audio: null, error: toZoteroError(e) };
      }
    },

    async forget(segment, voice) {
      if (segment === 'sample') return;
      const decoded = decodeVoiceId(voice?.id ?? '');
      if (!decoded) {
        nativeAttempts.get(segment)?.get(voice.id)?.();
        return;
      }
      const strip = deps.getStripAngleBrackets?.() ?? true;
      const pairs = deps.getBracketPairs?.();
      const input = snapshotSpeechSegment(segment);
      const locale = voice?.locale;
      const context = { ...deps.getTextCleaningContext?.(voice.id), provider: decoded.provider };
      // Capture all reader metadata before the worker can outlive its tab.
      const spans = (await deps.replacements?.(input.openReaderOriginal ?? input.text))?.spans ?? [];
      const prepared = prepareSegmentSpeech(input, spans, { stripBrackets: strip, bracketPairs: pairs, context });
      const key = cacheKeyFor(decoded.provider, decoded.voiceId, prepared.text, hintFor(decoded.provider, prepared.text, locale));
      for (const listing of listings) listing.submitted.delete(key);
      await deps.cache?.()?.delete?.(key);
      deps.debug?.(`${decoded.provider}: forgot the cached audio of ${prepared.text.length} chars, which would not decode`);
    },

    getCreditsRemaining: () => nativeCredits('getCreditsRemaining'),
    resetCredits: () => nativeCredits('resetCredits'),
  };
}
