/**
 * One voice's clips for one run of segments: fetched, decoded and kept the
 * way Read Aloud's engine keeps them (`_getAudioData` / `_fetchAudio`,
 * reader.js 40329-40380) — up to 32 decoded clips and their word timings,
 * least recently used out first, and one fetch per segment however many
 * callers ask while it is on its way.
 *
 * Two of Read Aloud's faults are left behind here (issue #133). A clip that
 * arrives but will not decode fails as `unknown`, where Read Aloud's engine
 * set no error at all, so the reading stopped without a word and Retry did
 * nothing (40177-40184, issue #42). A failed Prefetch holds off later
 * windows until the speech changes or playback asks again (issue #421).
 *
 * While a voice switch is pending, the old voice asks for nothing new
 * (issue #163): `held` answers only what it already has — a decoded clip,
 * a fetch on its way, or audio the interface holds (the plugin's cache, a
 * request of the same audio on its way) — through a lookup that never
 * reaches a provider, and `null` otherwise.
 */

import { mapTimestampsToDocument, type SpeechPiece, type SpeechText } from '../replacements';
import { RemainingTime, type Measurement } from './remaining-time';
import { LruMap } from './lru';
import { FetchTimer } from './prefetch';
import type { EngineClip, EngineClock, EngineSegment, EngineVoice, FetchResult, SpeechRequest, WordTiming } from './types';

/** Read Aloud keeps 32 decoded clips (reader.js 39901). */
export const CLIP_CACHE_CAPACITY = 32;

/** An edit can change how a later PDF omission affects otherwise identical speech. */
export interface EditedSpeech extends SpeechText {
  recheck?(segment: EngineSegment): SpeechText;
}

/** Audio and its original timings. Each store applies its own revision
 * check and document mapping before keeping the result. */
export interface Decoding<Clip> {
  clip: Promise<Clip>;
  speechText?: string | null;
  timings?: ArrayLike<WordTiming> | null;
  rawTimings?: ArrayLike<WordTiming>;
  silent: boolean;
}

interface PriorSpeech<Clip> {
  index: number;
  /** A failed speculative attempt has no reusable audio. */
  audio?: Decoding<Clip>;
}

/** One submission and one decode, even if a text Handoff replaces the
 * originating store before the Provider replies (#421). */
class ClipRequest<Clip extends EngineClip> implements Decoding<Clip> {
  /** Stores counting this job. Only a matching pending entry can use it. */
  readonly stores = new Set<ClipStore<Clip>>();
  readonly clip: Promise<Clip>;
  stage: 'preparing' | 'submitted' | 'decoding' = 'preparing';
  withdrawn = false;
  speechText?: string | null;
  timings?: ArrayLike<WordTiming> | null;
  rawTimings?: ArrayLike<WordTiming>;
  silent = false;

  constructor(start: (request: ClipRequest<Clip>) => Promise<Clip>) {
    this.clip = start(this);
  }
}

/** A fetch or decode that produced no clip; `code` is the error word the manager shows. */
export class ClipError extends Error {
  constructor(
    readonly code: string,
    readonly stage: 'fetch' | 'decode' | 'closed' | 'withdrawn',
    readonly cause?: unknown,
  ) {
    super(`OpenReader: no audio (${stage}: ${code})`);
    this.name = 'ClipError';
  }
}

export interface ClipStoreDeps<Clip extends EngineClip> {
  omitted?(index: number): boolean;
  estimateAlive?(): boolean;
  segments: ArrayLike<EngineSegment>;
  voice: EngineVoice;
  clock: EngineClock;
  fetch(segment: EngineSegment, voice: EngineVoice, signal?: unknown, hooks?: SpeechRequest, onRequest?: () => void): Promise<FetchResult>;
  maySubmit?(): boolean;
  readabilityChanged?(store: ClipStore<Clip>, index: number): void;
  copyTimings?(times: ArrayLike<WordTiming>): ArrayLike<WordTiming>;
  decode(audio: unknown): Promise<Clip>;
  /** Audio that would not decode: whatever keeps the answer must drop it, so asking again reaches the provider. */
  discard?(segment: EngineSegment, voice: EngineVoice): void;
  /** Passed to every fetch: a handoff's preparation can be called off (handoff.ts). */
  signal?: unknown;
  /** The audio the interface already holds for a segment, never asking a provider; no audio when it holds none. */
  held?(segment: EngineSegment, voice: EngineVoice): Promise<FetchResult>;
}

export class ClipStore<Clip extends EngineClip> {
  readonly clips = new LruMap<number, Clip>(CLIP_CACHE_CAPACITY);
  readonly timings = new Map<number, ArrayLike<WordTiming>>();
  readonly inflight = new Map<number, Promise<Clip>>();
  private readonly pending = new Map<number, Decoding<Clip>>();
  /** A cache miss is a normal Handoff outcome, never a failed Provider request. */
  private readonly heldLookups = new Map<number, { request: Decoding<Clip>; result: Promise<Clip | null> }>();
  /** Displaced wording during edits of the same passage. Text Handoffs
   * share this space. Current clips always have first claim on the 32 slots. */
  private undo = new LruMap<string, PriorSpeech<Clip>>(CLIP_CACHE_CAPACITY);
  /** One slot per underlying operation, independent of reuse by index (#477). */
  private readonly jobs = new Set<Decoding<Clip>>();

  /** One speculative attempt per speech revision, cleared on success or foreground use. */
  private readonly prefetchAttempts = new Set<number>();
  /** Last failed wording until a replacement succeeds or playback takes over.
   * A revised request can still be canceled before it reaches the Provider. */
  private readonly failedSpeech = new Map<number, string>();
  /** Pending clips still requested at the current location, checked before synthesis. */
  private readonly wanted = new Set<number>();
  /** The text each kept clip was made from, replacements applied (issue #237): an edit asks again only where it differs. */
  readonly speech = new Map<number, string>();
  /** Bumped per segment by `forget`: an answer asked for before it is handed to its caller but not kept. */
  private readonly epochs = new Map<number, number>();
  private readonly rawTimings = new Map<number, ArrayLike<WordTiming>>();
  private readonly footnoteChecks = new Map<number, (segment: EngineSegment) => SpeechText>();
  private readonly remapping = new Map<number, readonly SpeechPiece[]>();
  private readonly silent = new Set<number>();
  private readonly preparingText = new Set<number>();

  canPreview(index: number): boolean {
    return !this.preparingText.has(index) && !this.silent.has(index);
  }
  readonly timer = new FetchTimer();
  /** Fetches issued, for the diagnostics and the tests. */
  requests = 0;
  /** Lookups of held audio (`held`), which ask no provider: for the diagnostics and the tests. */
  lookups = 0;
  private readonly durations = new Map<number, Measurement>();
  private timeModel: RemainingTime | null = null;
  get remainingTime(): RemainingTime {
    return this.timeModel ??= new RemainingTime(this.segments, this.deps.omitted, {
      clock: this.deps.clock, measurements: this.durations, alive: this.deps.estimateAlive,
    });
  }

  cancelEstimate(): void {
    this.timeModel?.cancel();
    this.timeModel = null;
  }

  closed = false;

  constructor(readonly deps: ClipStoreDeps<Clip>) {}

  get voice(): EngineVoice {
    return this.deps.voice;
  }

  get segments(): ArrayLike<EngineSegment> {
    return this.deps.segments;
  }

  get unsettled(): Iterable<Promise<Clip>> {
    return Array.from(this.jobs, job => job.clip);
  }

  needsPrefetch(index: number): boolean {
    return !this.clips.has(index) && !this.inflight.has(index) && !this.prefetchAttempts.has(index);
  }

  get failedPrefetch(): ReadonlyMap<number, string> {
    return this.failedSpeech;
  }

  /** An edit can reopen the index while retaining the old wording for undo. */
  prefetchFailed(index: number): boolean {
    return this.prefetchAttempts.has(index) && !this.inflight.has(index);
  }

  /** Undo a revised Prefetch without submitting the original failed text again (#421). */
  restoreFailedPrefetch(index: number, recheck?: EditedSpeech['recheck']): void {
    const text = this.failedSpeech.get(index);
    if (text === undefined) return;
    if (this.inflight.has(index)) this.forget([index]);
    this.speech.set(index, text);
    this.prefetchAttempts.add(index);
    this.setFootnoteCheck(index, recheck);
  }

  /** A Skip drops unsent work. Previously submitted audio still fills this store. */
  leavePosition(): void {
    this.wanted.clear();
    this.undo.clear();
  }

  /** A text Handoff follows a Skip. Retire unsent preparations so their
   * cancellation cannot fail the new landing. Submitted work stays usable. */
  withdrawUnsent(): void {
    for (const [index, job] of this.pending) {
      if (job instanceof ClipRequest && job.stage === 'preparing') this.forget([index]);
    }
  }

  /** Refresh every decoded hit before filling the window. Otherwise an
   * unread clip can become older than the clips just played (#540). */
  retainWindow(indices: readonly number[]): void {
    for (const index of indices) {
      if (this.inflight.has(index)) this.wanted.add(index);
      else this.clips.get(index);
    }
  }

  prefetch(index: number): Promise<Clip> | undefined {
    // A page check can outlast another window's attempt. Recheck at submission.
    if (!this.needsPrefetch(index)) return;
    this.prefetchAttempts.add(index);
    return this.load(index);
  }

  /** A text Handoff needs the cached clip too, but a fresh request for a
   * future sentence counts as its Prefetch attempt (#421). */
  prepareAhead(index: number): Promise<Clip> | undefined {
    if (this.prefetchFailed(index)) return;
    return this.prefetch(index) ?? this.load(index);
  }

  /** Playback can retry a failed Prefetch or join a pending one. */
  get(index: number): Promise<Clip> {
    this.failedSpeech.delete(index);
    this.prefetchAttempts.delete(index);
    return this.load(index);
  }

  private load(index: number): Promise<Clip> {
    const cached = this.clips.get(index);
    if (cached) return Promise.resolve(cached);
    // Playback can reclaim a request still preparing text after a Skip (#424).
    this.wanted.add(index);
    const inflight = this.inflight.get(index);
    if (inflight) return inflight;
    const request = new ClipRequest<Clip>(job => this.fetchAndDecode(index, this.deps.segments[index], job));
    return this.track(index, request);
  }

  private release(index: number): void {
    const request = this.pending.get(index);
    if (request instanceof ClipRequest && request.stage === 'preparing') this.releaseSlot(request);
    this.pending.delete(index);
    this.inflight.delete(index);
    this.wanted.delete(index);
    this.preparingText.delete(index);
    // A failed Prefetch still needs to recognize unchanged speech when
    // PDF evidence arrives before foreground playback (#644).
    if (!this.clips.has(index) && !this.prefetchAttempts.has(index)) this.footnoteChecks.delete(index);
  }

  private count(request: Decoding<Clip>): void {
    if (this.jobs.has(request)) return;
    this.jobs.add(request);
    if (request instanceof ClipRequest) request.stores.add(this);
    const settled = () => this.releaseSlot(request);
    void request.clip.then(settled, settled);
  }

  private releaseSlot(request: Decoding<Clip>): void {
    this.jobs.delete(request);
    if (request instanceof ClipRequest) request.stores.delete(this);
  }

  private track(index: number, request: Decoding<Clip>): Promise<Clip> {
    this.pending.set(index, request);
    this.count(request);
    // A request `forget` let go of must not take a newer one's place with it
    const job: Promise<Clip> = this.acceptDecode(index, this.revision(index), request).finally(() => {
      if (this.inflight.get(index) !== job) return;
      this.release(index);
      const text = this.speech.get(index);
      if (this.prefetchAttempts.has(index) && text !== undefined) this.failedSpeech.set(index, text);
    });
    this.inflight.set(index, job);
    return job;
  }

  /**
   * The clip of segment `index` only if it needs no new request: decoded,
   * on its way, or held by the interface; `null` otherwise, and on any
   * failure — the caller then has another voice ask for it (issue #163).
   */
  held(index: number): Promise<Clip | null> {
    const cached = this.clips.get(index);
    if (cached) return Promise.resolve(cached);
    const inflight = this.inflight.get(index);
    if (inflight) return inflight.catch(() => null);
    const held = this.heldLookups.get(index);
    if (held) return held.result;
    const lookup = this.deps.held;
    if (!lookup || this.closed) return Promise.resolve(null);
    this.lookups++;
    const segment = this.deps.segments[index];
    const request = new ClipRequest<Clip>(job => this.decodeReply(segment, () => lookup(segment, this.deps.voice), job));
    const result = this.acceptDecode(index, this.revision(index), request).catch(() => null).finally(() => {
      if (this.heldLookups.get(index)?.request !== request) return;
      this.heldLookups.delete(index);
      if (!this.inflight.has(index)) this.remapping.delete(index);
    });
    this.heldLookups.set(index, { request, result });
    return result;
  }

  /** Include cache lookups even if Skip has since moved away (#594). */
  *pendingIndices(): Iterable<number> {
    yield* this.inflight.keys();
    yield* this.heldLookups.keys();
  }

  /** Undefined means there is nothing to refresh. A pending lookup whose
   * text is still unknown must be reconsidered on an edit. */
  speechForRefresh(index: number): string | null | undefined {
    const held = this.heldLookups.get(index);
    if (held) return held.request.speechText ?? null;
    if (this.clips.has(index) || this.inflight.has(index) || this.failedSpeech.has(index)) return this.speech.get(index) ?? null;
  }

  /** The clip of segment `index` if it is decoded and kept; refreshes it, as Read Aloud's `get` does. */
  cached(index: number): Clip | undefined {
    return this.clips.get(index);
  }

  /** The same sentences, rebuilt as new objects (session.ts `bind`, issue #163): the clips stay, by index. */
  rebase(segments: ArrayLike<EngineSegment>): void {
    this.deps.segments = segments;
    this.cancelEstimate();
  }

  /**
   * A handoff's store, now the reading's (session.ts `adoptStore`): its
   * requests from here on are the reading's own, no longer a preparation's
   * that can be called off (issue #162).
   */
  dropSignal(): void {
    this.deps.signal = undefined;
  }

  /** A pending request must still match the text revision it started with. */
  revision(index: number): number {
    return this.epochs.get(index) ?? 0;
  }

  /** Reuse the provider timings when the same audio now covers different document text. */
  remap(index: number, speech: EditedSpeech): boolean {
    // Keep the latest matches even when no word timing moved (#633).
    if (this.clips.has(index) || this.inflight.has(index)) this.setFootnoteCheck(index, speech.recheck);
    return this.applyMapping(index, speech.pieces);
  }

  private setFootnoteCheck(index: number, recheck?: EditedSpeech['recheck']): void {
    if (this.deps.omitted && recheck) this.footnoteChecks.set(index, recheck);
    else this.footnoteChecks.delete(index);
  }

  /** A link can update every piece of a divided sentence. Reconsider the
   * complete original text, but only discard speech that actually changed. */
  changedByFootnotes(indices: ReadonlySet<number>): Set<number> {
    const changed = new Set<number>();
    for (const index of indices) {
      const check = this.footnoteChecks.get(index);
      if (!check || this.deps.omitted?.(index)) {
        changed.add(index);
        continue;
      }
      const prepared = check(this.segments[index]);
      if (prepared.text !== this.speech.get(index)) {
        // A pending edit may still protect this marker (#660). Retire the
        // clip now, but allow an exact speech match to recover the result.
        this.rememberEdits([index], true);
        changed.add(index);
      } else this.applyMapping(index, prepared.pieces);
    }
    return changed;
  }

  private applyMapping(index: number, pieces: readonly SpeechPiece[]): boolean {
    if (this.inflight.has(index) || this.heldLookups.has(index)) this.remapping.set(index, pieces);
    const raw = this.rawTimings.get(index);
    if (!raw) return false;
    const times = mapTimestampsToDocument(raw, pieces);
    const current = this.timings.get(index);
    if (current && current.length === times.length) {
      let i = 0;
      while (i < times.length && current[i].charStart === times[i].charStart && current[i].charEnd === times[i].charEnd) i++;
      if (i === times.length) return false;
    }
    this.timings.set(index, this.deps.copyTimings?.(times) ?? times);
    return true;
  }

  forget(indices: Iterable<number>): void {
    for (const index of indices) {
      this.heldLookups.delete(index);
      this.clips.delete(index);
      this.timings.delete(index);
      this.prefetchAttempts.delete(index);
      this.release(index);
      this.silent.delete(index);
      this.rawTimings.delete(index);
      this.remapping.delete(index);
      this.speech.delete(index);
      this.durations.delete(index);
      this.epochs.set(index, (this.epochs.get(index) ?? 0) + 1);
    }
    this.cancelEstimate();
  }

  clearEdits(): void {
    this.undo.clear();
  }

  /** During a pause an edit may leave only the previous wording to compare. */
  *editedIndices(): Iterable<number> {
    for (const entry of this.undo.values()) yield entry.index;
  }

  /** Keep the speech and original word timings with the audio the source
   * actually started, even if the next visit gets a different store. */
  snapshot(index: number, clip: Clip): Decoding<Clip> {
    return {
      clip: Promise.resolve(clip), speechText: this.speech.get(index), timings: this.timings.get(index),
      rawTimings: this.rawTimings.get(index), silent: this.silent.has(index),
    };
  }

  /** Keep an already submitted result for an exact reversal. This entry
   * alone never authorizes a submission or publishes a clip. */
  rememberEdits(indices: Iterable<number>, retiring = false): void {
    const undo = this.undo;
    for (const index of indices) {
      const speechText = this.speech.get(index);
      if (speechText === undefined) continue;
      const clip = this.clips.get(index);
      const audio = clip ? this.snapshot(index, clip) : this.pending.get(index);
      if (!audio || (audio instanceof ClipRequest && audio.stage === 'preparing')) continue;
      // Move a retiring clip's slot to history before enforcing the limit.
      if (retiring && clip) this.clips.delete(index);
      const key = index + ':' + speechText;
      const entry: PriorSpeech<Clip> = { index, audio };
      undo.set(key, entry);
      const speculative = this.prefetchAttempts.has(index);
      if (!clip) void audio.clip.catch(() => {
        if (undo.get(key) !== entry) return;
        // Opening a connection can precede the first billable frame (#421).
        if (speculative && !(audio instanceof ClipRequest && audio.withdrawn)) entry.audio = undefined;
        else undo.delete(key);
      });
    }
    this.trimEdits();
  }

  private trimEdits(): void {
    while (this.undo.size + this.clips.size > CLIP_CACHE_CAPACITY) this.undo.delete(this.undo.keys().next().value!);
  }

  restoreEdits(prepared: ReadonlyMap<number, string | EditedSpeech> | undefined, position: number, source?: Decoding<Clip>): void {
    if (!prepared || (!source && !this.undo.size)) return;
    for (const [index, value] of prepared) {
      if (!this.needsPrefetch(index) || this.deps.omitted?.(index)) continue;
      const text = typeof value === 'string' ? value : value.text;
      const key = index + ':' + text;
      const prior = this.undo.get(key);
      const audio = index === position && source?.speechText === text ? source : prior?.audio;
      if (!prior && !audio) continue;
      this.undo.delete(key);
      if (audio) {
        this.joinDecode(index, audio, index !== position);
        if (typeof value !== 'string') this.remap(index, value);
      } else {
        this.failedSpeech.set(index, text);
        this.restoreFailedPrefetch(index, typeof value === 'string' ? undefined : value.recheck);
      }
    }
  }

  /** Only the decoded clip determines eviction. Reading or remapping timings
   * must never displace another retained clip's original word ranges (#491). */
  private keep(index: number, clip: Clip, mapped?: ArrayLike<WordTiming> | null, raw?: ArrayLike<WordTiming>): void {
    const oldest = this.clips.keys().next().value;
    this.clips.set(index, clip);
    this.trimEdits();
    if (oldest !== undefined && !this.clips.has(oldest)) {
      this.timings.delete(oldest);
      this.rawTimings.delete(oldest);
      this.footnoteChecks.delete(oldest);
    }
    if (mapped) this.timings.set(index, mapped);
    else this.timings.delete(index);
    if (raw) this.rawTimings.set(index, raw);
    else this.rawTimings.delete(index);
  }

  /** Take over another store's kept clips of the same voice and sentences, except `except` (issue #237). */
  seed(from: ClipStore<Clip>, except: ReadonlySet<number> = new Set()): void {
    this.undo = from.undo;
    // Superseded submissions still occupy slots until they settle. Only
    // matching speech below can contribute audio or a failed attempt.
    for (const job of from.jobs) {
      if (job instanceof ClipRequest && job.stage !== 'preparing') this.count(job);
    }
    // A same-Voice edit must not grant unchanged failures another attempt.
    for (const [index, text] of from.failedSpeech) {
      if (except.has(index) || !this.needsPrefetch(index)) continue;
      if (from.speech.get(index) !== text || !from.prefetchFailed(index)) continue;
      this.failedSpeech.set(index, text);
      this.restoreFailedPrefetch(index, from.footnoteChecks.get(index));
    }
    for (const [index, request] of from.pending) {
      if (except.has(index) || !this.needsPrefetch(index)) continue;
      // An outstanding worker or cache lookup has not submitted anything.
      // Its old demand cannot authorize a new request in the receiving store.
      if (request instanceof ClipRequest && request.stage === 'preparing') continue;
      this.joinDecode(index, request, from.prefetchAttempts.has(index), from.remapping.get(index));
      const check = from.footnoteChecks.get(index);
      if (check) this.footnoteChecks.set(index, check);
    }
    for (const [index, clip] of from.clips) {
      if (except.has(index) || !this.needsPrefetch(index)) continue;
      this.failedSpeech.delete(index);
      this.keep(index, clip, from.timings.get(index), from.rawTimings.get(index));
      const check = from.footnoteChecks.get(index);
      if (check) this.footnoteChecks.set(index, check);
      if (from.silent.has(index)) this.silent.add(index);
      const speech = from.speech.get(index);
      if (speech !== undefined) this.speech.set(index, speech);
      this.durations.set(index, { seconds: clip.duration, silent: this.silent.has(index) });
    }
    this.cancelEstimate();
  }

  private joinDecode(index: number, decoding: Decoding<Clip>, speculative: boolean, pieces?: readonly SpeechPiece[]): void {
    if (typeof decoding.speechText !== 'string') return;
    this.speech.set(index, decoding.speechText);
    if (speculative) this.prefetchAttempts.add(index);
    if (decoding.silent) this.silent.add(index);
    if (pieces) this.remapping.set(index, pieces);
    // The new store may never ask for this speculative result.
    void this.track(index, decoding).catch(() => {});
  }

  /** Stop keeping anything; answers on their way are decoded no more. */
  close(): void {
    this.closed = true;
    // A surviving text Handoff can still be using the shared edit history.
    this.undo = new LruMap(CLIP_CACHE_CAPACITY);
    this.clips.clear();
    this.timings.clear();
    this.heldLookups.clear();
    for (const index of this.pending.keys()) this.release(index);
    for (const request of this.jobs) this.releaseSlot(request);
    this.wanted.clear();
    this.prefetchAttempts.clear();
    this.failedSpeech.clear();
    this.speech.clear();
    this.rawTimings.clear();
    this.footnoteChecks.clear();
    this.remapping.clear();
    this.preparingText.clear();
    this.silent.clear();
    this.durations.clear();
    this.cancelEstimate();
  }

  private fetchAndDecode(index: number, segment: EngineSegment, request: ClipRequest<Clip>): Promise<Clip> {
    this.requests++;
    this.footnoteChecks.delete(index);
    this.preparingText.delete(index);
    this.silent.delete(index);
    this.speech.delete(index);
    this.remapping.delete(index);
    const epoch = this.revision(index);
    const current = () => !this.closed && this.revision(index) === epoch;
    // A native fetch can check demand synchronously, before track returns.
    this.pending.set(index, request);
    request.stores.add(this);
    const hooks: SpeechRequest = {
      shouldSubmit: () => {
        for (const store of request.stores) {
          if (store.pending.get(index) === request && store.wanted.has(index) && (store.deps.maySubmit?.() ?? true)) return true;
        }
        // No synthesis was attempted, so a later window may still ask (#421).
        request.withdrawn = true;
        for (const store of request.stores) {
          if (store.pending.get(index) === request) store.prefetchAttempts.delete(index);
        }
        return false;
      },
      onWithdrawn: () => { request.withdrawn = true; },
      onPreparingText: () => {
        if (!current()) return;
        this.preparingText.add(index);
        this.deps.readabilityChanged?.(this, index);
      },
      onPrepared: (text, recheck) => {
        if (!current()) return;
        this.setFootnoteCheck(index, recheck);
        request.speechText = text;
        this.speech.set(index, text);
        if (this.preparingText.delete(index)) this.deps.readabilityChanged?.(this, index);
      },
      onTimings: times => { request.rawTimings = times; },
      onSilence: () => {
        request.silent = true;
        for (const store of request.stores) {
          if (store.pending.get(index) !== request) continue;
          store.silent.add(index);
          store.deps.readabilityChanged?.(store, index);
        }
      },
    };
    const submitted = () => {
      if (request.stage === 'preparing') request.stage = 'submitted';
    };
    return this.decodeReply(segment, () => this.deps.fetch(segment, this.deps.voice, this.deps.signal, hooks, submitted), request);
  }

  private async decodeReply(segment: EngineSegment, source: () => Promise<FetchResult>, request: ClipRequest<Clip>): Promise<Clip> {
    const started = this.deps.clock.now();
    let result: FetchResult;
    try {
      result = await source();
    } catch (e) {
      throw new ClipError('unknown', 'fetch', e);
    }
    // An open store still checks superseded bytes for cache discard (#426).
    if (this.closed && !request.stores.size) throw new ClipError('unknown', 'closed');
    if (!result?.audio) throw new ClipError(result?.error || 'unknown', request.withdrawn ? 'withdrawn' : 'fetch');
    for (const store of request.stores) store.timer.record(segment, this.deps.clock.now() - started);
    request.stage = 'decoding';
    request.timings = result.timestamps;
    if ('rawTimings' in result) request.rawTimings = result.rawTimings;
    if ('speechText' in result) request.speechText = result.speechText;
    try {
      return await this.deps.decode(result.audio);
    } catch (e) {
      // Retry must not be answered with the same bytes again
      try {
        if (result.discard) result.discard();
        else this.deps.discard?.(segment, this.deps.voice);
      } catch {
        // The error below is what matters
      }
      throw new ClipError('unknown', 'decode', e);
    }
  }

  private async acceptDecode(index: number, epoch: number, decoding: Decoding<Clip>): Promise<Clip> {
    const clip = await decoding.clip;
    if (this.closed) throw new ClipError('unknown', 'closed');
    // Asked for before an edit changed its text: its caller has it, the store does not keep it
    if ((this.epochs.get(index) ?? 0) !== epoch) return clip;
    this.prefetchAttempts.delete(index);
    this.failedSpeech.delete(index);
    this.keep(index, clip, decoding.timings, decoding.rawTimings);
    this.durations.set(index, { seconds: clip.duration, silent: this.silent.has(index) });
    this.timeModel?.record(index, clip.duration, this.silent.has(index));
    const pieces = this.remapping.get(index);
    if (pieces) {
      this.applyMapping(index, pieces);
      this.remapping.delete(index);
    }
    const speech = decoding.speechText;
    if (typeof speech === 'string') this.speech.set(index, speech);
    else this.speech.delete(index);
    return clip;
  }
}
