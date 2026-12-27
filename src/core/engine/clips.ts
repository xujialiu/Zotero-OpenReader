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

import { mapTimestampsToDocument, type SpeechPiece } from '../replacements';
import { RemainingTime } from './remaining-time';
import { LruMap } from './lru';
import { FetchTimer } from './prefetch';
import type { EngineClip, EngineClock, EngineSegment, EngineVoice, FetchResult, SpeechRequest, WordTiming } from './types';

/** Read Aloud keeps 32 decoded clips (reader.js 39901). */
export const CLIP_CACHE_CAPACITY = 32;

interface ClipRequest {
  rawTimings?: ArrayLike<WordTiming>;
}

/** A fetch or decode that produced no clip; `code` is the error word the manager shows. */
export class ClipError extends Error {
  constructor(
    readonly code: string,
    readonly stage: 'fetch' | 'decode' | 'closed',
    readonly cause?: unknown,
  ) {
    super(`OpenReader: no audio (${stage}: ${code})`);
    this.name = 'ClipError';
  }
}

export interface ClipStoreDeps<Clip extends EngineClip> {
  omitted?(index: number): boolean;
  segments: ArrayLike<EngineSegment>;
  voice: EngineVoice;
  clock: EngineClock;
  fetch(segment: EngineSegment, voice: EngineVoice, signal?: unknown, hooks?: SpeechRequest): Promise<FetchResult>;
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
  /** A speech edit removes reuse by index but the old job still occupies a slot (#477). */
  readonly unsettled = new Set<Promise<Clip>>();
  /** One speculative attempt per speech revision, cleared on success or foreground use. */
  private readonly prefetchAttempts = new Set<number>();
  /** Last failed wording until a replacement succeeds or playback takes over.
   * A revised request can still be cancelled before it reaches the Provider. */
  private readonly failedSpeech = new Map<number, string>();
  /** Pending clips still requested at the current location, checked before synthesis. */
  private readonly wanted = new Set<number>();
  /** The text each kept clip was made from, replacements applied (issue #237): an edit asks again only where it differs. */
  readonly speech = new Map<number, string>();
  /** Bumped per segment by `forget`: an answer asked for before it is handed to its caller but not kept. */
  private readonly epochs = new Map<number, number>();
  private readonly rawTimings = new Map<number, ArrayLike<WordTiming>>();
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
  private readonly durations = new Map<number, number>();
  private timeModel: RemainingTime | null = null;
  get remainingTime(): RemainingTime {
    if (!this.timeModel) {
      this.timeModel = new RemainingTime(this.segments, this.deps.omitted);
      for (const [index, duration] of this.durations) this.timeModel.record(index, duration, this.silent.has(index));
    }
    return this.timeModel;
  }
  closed = false;

  constructor(readonly deps: ClipStoreDeps<Clip>) {}

  get voice(): EngineVoice {
    return this.deps.voice;
  }

  get segments(): ArrayLike<EngineSegment> {
    return this.deps.segments;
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
  restoreFailedPrefetch(index: number): void {
    const text = this.failedSpeech.get(index);
    if (text === undefined) return;
    if (this.inflight.has(index)) this.forget([index]);
    this.speech.set(index, text);
    this.prefetchAttempts.add(index);
  }

  /** A Skip drops unsent work. Previously submitted audio still fills this store. */
  leavePosition(): void {
    this.wanted.clear();
  }

  /** The new window can still need a pending clip from the previous location. */
  retainPending(indices: readonly number[]): void {
    for (const index of indices) if (this.inflight.has(index)) this.wanted.add(index);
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
    const segment = this.deps.segments[index];
    // A request `forget` let go of must not take a newer one's place with it
    const job: Promise<Clip> = this.fetchAndDecode(index, segment).finally(() => {
      this.unsettled.delete(job);
      if (this.inflight.get(index) !== job) return;
      const text = this.speech.get(index);
      if (this.prefetchAttempts.has(index) && text !== undefined) this.failedSpeech.set(index, text);
      this.inflight.delete(index);
      this.wanted.delete(index);
      this.preparingText.delete(index);
    });
    this.inflight.set(index, job);
    this.unsettled.add(job);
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
    const lookup = this.deps.held;
    if (!lookup || this.closed) return Promise.resolve(null);
    this.lookups++;
    const segment = this.deps.segments[index];
    return this.decodeInto(index, segment, () => lookup(segment, this.deps.voice)).catch(() => null);
  }

  /** The clip of segment `index` if it is decoded and kept; refreshes it, as Read Aloud's `get` does. */
  cached(index: number): Clip | undefined {
    return this.clips.get(index);
  }

  /** The same sentences, rebuilt as new objects (session.ts `bind`, issue #163): the clips stay, by index. */
  rebase(segments: ArrayLike<EngineSegment>): void {
    this.deps.segments = segments;
    this.timeModel = null;
  }

  /**
   * A handoff's store, now the reading's (session.ts `swapVoice`): its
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
  remap(index: number, pieces: readonly SpeechPiece[]): boolean {
    if (this.inflight.has(index)) this.remapping.set(index, pieces);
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
      this.clips.delete(index);
      this.timings.delete(index);
      this.preparingText.delete(index);
      this.silent.delete(index);
      this.rawTimings.delete(index);
      this.remapping.delete(index);
      this.speech.delete(index);
      this.durations.delete(index);
      this.inflight.delete(index);
      this.wanted.delete(index);
      this.prefetchAttempts.delete(index);
      this.epochs.set(index, (this.epochs.get(index) ?? 0) + 1);
    }
    this.timeModel = null;
  }

  /** Only the decoded clip determines eviction. Reading or remapping timings
   * must never displace another retained clip's original word ranges (#491). */
  private keep(index: number, clip: Clip, mapped?: ArrayLike<WordTiming> | null, raw?: ArrayLike<WordTiming>): void {
    const oldest = this.clips.keys().next().value;
    this.clips.set(index, clip);
    if (oldest !== undefined && !this.clips.has(oldest)) {
      this.timings.delete(oldest);
      this.rawTimings.delete(oldest);
    }
    if (mapped) this.timings.set(index, mapped);
    else this.timings.delete(index);
    if (raw) this.rawTimings.set(index, raw);
    else this.rawTimings.delete(index);
  }

  /** Take over another store's kept clips of the same voice and sentences, except `except` (issue #237). */
  seed(from: ClipStore<Clip>, except: ReadonlySet<number>): void {
    // A same-Voice edit must not grant unchanged failures another attempt.
    const inheritFailure = (index: number) => {
      const text = from.failedSpeech.get(index);
      if (text === undefined || from.speech.get(index) !== text || !from.prefetchFailed(index) || except.has(index)) return;
      this.failedSpeech.set(index, text);
      this.restoreFailedPrefetch(index);
    };
    for (const index of from.failedSpeech.keys()) inheritFailure(index);
    // A pending attempt can fail between the edit and the first Handoff poll.
    for (const [index, job] of from.inflight) {
      if (!from.prefetchAttempts.has(index) || except.has(index)) continue;
      const revision = this.revision(index);
      void job.catch(() => {
        if (!this.closed && this.revision(index) === revision && this.needsPrefetch(index)) inheritFailure(index);
      });
    }
    for (const [index, clip] of from.clips) {
      if (except.has(index)) continue;
      this.keep(index, clip, from.timings.get(index), from.rawTimings.get(index));
      if (from.silent.has(index)) this.silent.add(index);
      const speech = from.speech.get(index);
      if (speech !== undefined) this.speech.set(index, speech);
      this.durations.set(index, clip.duration);
    }
    this.timeModel = null;
  }

  /** Stop keeping anything; answers on their way are decoded no more. */
  close(): void {
    this.closed = true;
    this.clips.clear();
    this.timings.clear();
    this.inflight.clear();
    this.unsettled.clear();
    this.wanted.clear();
    this.prefetchAttempts.clear();
    this.failedSpeech.clear();
    this.speech.clear();
    this.rawTimings.clear();
    this.remapping.clear();
    this.preparingText.clear();
    this.silent.clear();
    this.durations.clear();
    this.timeModel = null;
  }

  private fetchAndDecode(index: number, segment: EngineSegment): Promise<Clip> {
    this.requests++;
    this.preparingText.delete(index);
    this.silent.delete(index);
    this.speech.delete(index);
    this.remapping.delete(index);
    const epoch = this.revision(index);
    const current = () => !this.closed && this.revision(index) === epoch;
    const request: ClipRequest = {};
    const hooks: SpeechRequest = {
      shouldSubmit: () => {
        if (!current()) return false;
        if (this.wanted.has(index) && (this.deps.maySubmit?.() ?? true)) return true;
        // No synthesis was attempted, so a later window may still ask (#421).
        this.prefetchAttempts.delete(index);
        return false;
      },
      onPreparingText: () => {
        if (!current()) return;
        this.preparingText.add(index);
        this.deps.readabilityChanged?.(this, index);
      },
      onPrepared: text => {
        if (!current()) return;
        this.speech.set(index, text);
        if (this.preparingText.delete(index)) this.deps.readabilityChanged?.(this, index);
      },
      onTimings: times => { request.rawTimings = times; },
      onSilence: () => {
        if (!current()) return;
        this.silent.add(index);
        this.deps.readabilityChanged?.(this, index);
      },
    };
    return this.decodeInto(index, segment, () => this.deps.fetch(segment, this.deps.voice, this.deps.signal, hooks), request);
  }

  /** A held lookup has no request and does not feed the fetch timer. */
  private async decodeInto(index: number, segment: EngineSegment, source: () => Promise<FetchResult>, request?: ClipRequest): Promise<Clip> {
    const started = this.deps.clock.now();
    const epoch = this.epochs.get(index) ?? 0;
    let result: FetchResult;
    try {
      result = await source();
    } catch (e) {
      throw new ClipError('unknown', 'fetch', e);
    }
    if (this.closed) throw new ClipError('unknown', 'closed');
    if (!result?.audio) throw new ClipError(result?.error || 'unknown', 'fetch');
    if (request) this.timer.record(segment, this.deps.clock.now() - started);
    let clip: Clip;
    try {
      clip = await this.deps.decode(result.audio);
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
    if (this.closed) throw new ClipError('unknown', 'closed');
    // Asked for before an edit changed its text: its caller has it, the store does not keep it
    if ((this.epochs.get(index) ?? 0) !== epoch) return clip;
    this.prefetchAttempts.delete(index);
    this.failedSpeech.delete(index);
    this.keep(index, clip, result.timestamps, request?.rawTimings);
    this.durations.set(index, clip.duration);
    this.timeModel?.record(index, clip.duration, this.silent.has(index));
    const pieces = this.remapping.get(index);
    if (pieces) {
      this.remap(index, pieces);
      this.remapping.delete(index);
    }
    const speech = (result as { speechText?: unknown }).speechText;
    if (typeof speech === 'string') this.speech.set(index, speech);
    else this.speech.delete(index);
    return clip;
  }
}
