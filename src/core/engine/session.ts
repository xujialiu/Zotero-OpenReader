/**
 * One reader tab's reading, played by the Engine (issue #133, ADR 0005).
 *
 * Read Aloud's manager asks the selected voice for a controller and talks
 * only to what comes back (reader.js 82653-82718). The Engine answers every
 * such request of a tab with a controller bound to this session, so the
 * session outlives the manager's rebuilds: a voice list that lands on the
 * voice already playing, or a handoff's switch, rebuilds the controller
 * (#75, #95) and the sentence carries on. A rebuild the manager was told to
 * make somewhere — a jump, new segments, another voice — starts afresh, as
 * a new controller of Read Aloud's does; only a jump, or the same sentences
 * rebuilt, while a voice switch is pending moves the run instead, keeping
 * the switch (issue #163). Zotero's restart from a selection is the latter:
 * `clearSegments` ends the session, and the same sentences come back as new
 * objects a microtask later (reader.js 83880-83885, 84048-84073), so an end
 * the manager's teardown causes parks a pending switch for that bind.
 *
 * Everything else is Read Aloud's engine, `RemoteReadAloudController` and
 * its bases (reader.js 39296-39512, 39906-40403), line for line where the
 * manager can tell the difference: the order and timing of every event, the
 * position after each, what a skip, a pause, the end of the document or an
 * error does. The departures settled on 2026-09-23:
 *
 * - The word comes from the audio clock (words.ts), not from a timer per
 *   word armed at the start.
 * - A paused offset is used only by the resume of that pause. Read Aloud's
 *   engine never resets `_indexAtPause` or its offset (40147, 40163-40166,
 *   39318), so a later return to a sentence once paused on starts midway,
 *   or past its end and so not at all.
 * - A failed prefetch is asked for once more when playback reaches it;
 *   only the fetch playback waits on can fail the segment (clips.ts).
 * - A clip that will not decode fails as `unknown`, so the error shows and
 *   Retry works (clips.ts, issue #42).
 * - The 600 ms skip debounce dies with the session (40222 against
 *   40397-40402): a skip, then Stop, no longer fetches and bills the target.
 * - The output is asked to run on Play (39931-39962): a reading started
 *   without a click or key press in the reader no longer plays silently.
 *
 * And what the plugin adds: the pause between sentences of the pane's
 * settings (gap.ts, issues #44 and #142), the prefetch's reach and requests
 * at once of the pane's settings, one runner per session (prefetch.ts,
 * issue #166), the "Preparing…" notice after 300 ms of
 * waiting for audio (issue #120), and the voice switch (handoff.ts): while
 * one is pending, the old voice reads only the audio it already has, asks
 * for nothing new and reads nothing ahead, and the reading waits for the
 * new voice at the first sentence the old one has no audio for (issue #163).
 */

import type { SpeechText } from '../replacements';
import { ClipError, ClipStore, type Decoding } from './clips';
import { gapBefore, retainedSegment, type PauseSettings } from './gap';
import { Handoff, type HandoffOptions, type HandoffReport } from './handoff';
import { prefetchOrder, PrefetchRunner, READ_ALOUD_PREFETCH, type PrefetchSettings } from './prefetch';
import { RemainingTimeDisplay } from './remaining-time';
import { skipAheadTarget, skipBackTarget } from './skip';
import type {
  EngineAudio,
  EngineClip,
  EngineClock,
  EngineEventType,
  EngineSegment,
  EngineVoice,
  FetchResult,
  PlayingSource,
  SpeechRequest,
  WordTiming,
} from './types';
import { untilNextWord, wordAt, wordAtPosition } from './words';

/** Read Aloud's wait after a skip before the target is fetched (reader.js 39904). */
export const SKIP_DEBOUNCE_MS = 600;
/** How long a device-change probe waits for the clock to move (reader.js 39905). */
export const STALL_PROBE_MS = 400;
/** How long playback waits for audio before "Preparing…" shows (issue #120). */
export const PREPARING_AFTER_MS = 300;
/** Retry a just-early boundary without adding another 15 ms (issue #144). */
export const WORD_TICK_MIN_MS = 1;
/** A frozen audio clock backs off to the previous polling floor. */
const WORD_TICK_STALLED_MS = 15;
const STARTUP_PREFETCH_MS = 50;

export interface RemainingSnapshot {
  status: 'ready' | 'estimating' | 'unavailable' | 'finished';
  scope: 'document' | 'selection';
  seconds: number | null;
  sectionSeconds?: number;
  sectionTitle?: string;
}

export type PlaybackNotice = 'idle' | 'preparing' | 'failed';

/** Page-local decisions indexed by the original reading list (ADR 0029). */
export interface SegmentPageChecks {
  prepare(index: number, foreground?: boolean): Promise<void> | undefined;
  omitted(index: number): boolean;
  revision(index: number): number;
}

export interface SessionDeps<Clip extends EngineClip> {
  clock: EngineClock;
  /** A window can disappear before the reader's close hook (#143). */
  estimateAlive?(): boolean;
  audio: EngineAudio<Clip>;
  fetch(segment: EngineSegment, voice: EngineVoice, signal?: unknown, onRequest?: () => void, hooks?: SpeechRequest): Promise<FetchResult>;
  adoptPreparation?(signal: unknown): void;
  copyTimings?(times: ArrayLike<WordTiming>): ArrayLike<WordTiming>;
  /** The audio the interface already holds for a segment, never asking a provider (clips.ts `held`). */
  held?(segment: EngineSegment, voice: EngineVoice): Promise<FetchResult>;
  /** A fetched answer whose audio would not decode: drop it wherever it is kept (clips.ts). */
  discard?(segment: EngineSegment, voice: EngineVoice): void;
  /** The pane's pause settings, read at every sentence boundary. */
  pauses(): PauseSettings;
  /** The pane's prefetch numbers, read at every start (issue #166); absent, Read Aloud's own (prefetch.ts). */
  prefetch?(): PrefetchSettings;
  /** Refresh only the reader views when the foreground audio target changes. */
  waitingChanged?(): void;
  /** An active Skip can wait for page inspection before it lands. */
  beforeSkip?(): void;
  /** A Skip reached its target, including after an asynchronous footnote check. */
  skipped?(): void;
  /** The events Read Aloud's manager listens for. */
  emit(type: EngineEventType, segment: EngineSegment | null): void;
  /** The playback notice: "Preparing…" while audio is late, "failed" on an error, idle otherwise. */
  notice?(kind: PlaybackNotice): void;
  /** A failure worth a line in the error console: why a segment has no audio. */
  log?(e: unknown): void;
  debug?(message: string): void;
}

/** What the manager asked for when it built a controller (`getController`, reader.js 82664). */
export interface BindRequest {
  voice: EngineVoice;
  segments: ArrayLike<EngineSegment>;
  backwardStopIndex: number | null;
  forwardStopIndex: number | null;
  /** The manager was told where to start (`repositionTo`): never a carry-on. */
  jump?: boolean;
}

/** Where a pause left a clip: the only resume that may use it (a departure, see above). */
interface ResumePoint {
  index: number;
  offset: number;
  at: number;
  /** A pause belongs to that clip. A Handoff supplies its own offset. */
  pausedClip?: EngineClip;
}

interface RelativeSkip {
  direction: number;
  granularity: string;
  accelerate: boolean;
}

export class EngineSession<Clip extends EngineClip = EngineClip> {
  // The run
  voice: EngineVoice | null = null;
  segments: ArrayLike<EngineSegment> | null = null;
  store: ClipStore<Clip> | null = null;
  position = 0;
  completed = false;
  private readonly documentTime = new RemainingTimeDisplay();
  private readonly sectionTime = new RemainingTimeDisplay();
  private timeScope: string | null = null;
  private timeSection: number | null = null;
  private listened = 0;
  private completedScope: 'document' | 'selection' = 'document';
  backwardStopIndex: number | null = null;
  forwardStopIndex: number | null = null;

  // ReadAloudController (reader.js 39298-39312)
  paused = false;
  /**
   * Stopped by an `Error` or `Complete` this session sent, until the next
   * speak. Read Aloud's manager pauses itself on both and writes nothing to
   * the controller (reader.js 85139-85150 in 11.0), so `paused` stays false,
   * as the copied controller has it, while the Player shows the play arrow
   * (issue #194).
   */
  private halted = false;
  speed = 1;
  error: string | null = null;
  buffering = false;
  lastSkipGranularity: string | null = null;
  activeTimestampIndex: number | null = null;
  private gapTimer: unknown = null;
  private skipTimer: unknown = null;

  // RemoteReadAloudControllerBase (reader.js 39907-39930)
  private source: PlayingSource | null = null;
  clip: Clip | null = null;
  isPlaying = false;
  private startedAt = 0;
  private playbackOffset = 0;
  private playbackRate = 1;
  timings: ArrayLike<WordTiming> | null = null;
  /** A voice being prepared to take the reading over (handoff.ts). */
  handoff: Handoff<Clip> | null = null;
  /** Keep the original clips for a rule reversal, but never start stale speech (#478). */
  private readonly editedSpeech = new WeakMap<Handoff<Clip>, ReadonlySet<number>>();
  /** Speech changed during a Voice pick. Keep it through pause and resume
   * of this source, but retire it before a fresh visit (#479). */
  private readonly editedCurrent = new WeakMap<ClipStore<Clip>, number>();
  private wordTimer: unknown = null;
  private lastWord: number | null = null;
  private lastWordElapsed: number | null = null;
  private wordRetryMs = WORD_TICK_MIN_MS;
  /** Mechanism evidence for issue #144; counts last for the reading session. */
  readonly wordClock = { ticks: 0, shortWaits: 0, backoffs: 0, lastWaitMs: 0 };

  // RemoteReadAloudController (reader.js 40146-40154)
  currentIndex: number | null = null;
  private lastFinishedSegment: EngineSegment | null = null;
  private resumePoint: ResumePoint | null = null;
  private readonly failed = new Set<number>();

  /** Bumped at every fresh start and at the end: an answer for an older run is dropped. */
  private generation = 0;
  /** The prefetch: one per session, so requests an earlier start sent keep their slots (prefetch.ts). */
  private readonly prefetcher = new PrefetchRunner();
  /** The last start's prefetch, for the diagnostics (issue #166). */
  private lastPrefetch: { from: number; sentences: number; requests: number; order: number[]; startup?: boolean } | null = null;
  /** No controller holds the session: the manager destroyed the last one and asked for no other. */
  ended = true;
  /** Set by a carry-on bind: the manager's first `paused` write only restates what plays. */
  private carriedOn = false;
  private selectingDraft = false;
  private speechAttempt = 0;

  private draftPending = false;

  suspendPrefetch(): void {
    this.draftPending = true;
    // Selecting the same Voice reuses this store. Only Play may renew
    // pending demand after the selection clears the draft flag (#549).
    this.store?.leavePosition();
    this.prefetcher.cancel();
  }

  /** A draft commits at the session position, even when the manager is between sentences. */
  selectFromDraft(select: () => void): void {
    this.selectingDraft = true;
    try { select(); }
    finally { this.selectingDraft = false; }
  }
  /** The sentence the reading waits at for a pending switch's new voice, which the old one has no audio for (issue #163). */
  private awaitingHandoff: number | null = null;
  /** A skip or a jump landed, and the sentence there has not started since. */
  private landed = false;
  /** A pending switch and the old voice's clips, kept over an end for a bind of the same sentences (issue #163). */
  private parked: { handoff: Handoff<Clip>; store: ClipStore<Clip> } | null = null;

  /** The last pause between sentences waited, and how many: what proves the pane's settings reached the gap (issue #44). */
  lastGap: { ms: number; paragraph: boolean; speed: number; at: number } | null = null;
  gaps = 0;
  /** The playback notice's counts (issue #120): waits begun, "Preparing…" shown, waits ended by a source starting, failures shown. */
  readonly noticeCounts = { waits: 0, shown: 0, starts: 0, failed: 0 };

  // The playback notice (issue #120)
  private waiting = false;
  private preparingShown = false;
  private failedShown = false;
  private noticeTimer: unknown = null;

  // The foreground target for the views, independent of the delayed notice.
  private previewIndex: number | null = null;

  get waitingSegment(): EngineSegment | null {
    // Word events for the preceding source may still be reaching the output.
    // Its final state push will ask again when that audible tail ends (#396).
    if (this.previewIndex === null || (this.tailEnd && this.tailEnd > this.deps.audio.now())) return null;
    const store = this.awaitingHandoff === this.previewIndex ? this.handoff?.store : this.store;
    if (!this.error && store && !store.canPreview(this.previewIndex)) return null;
    return this.segments?.[this.previewIndex] ?? null;
  }

  get waitingIndex(): number | null {
    return this.waitingSegment ? this.previewIndex : null;
  }

  clipReadabilityChanged(store: ClipStore<Clip>, index: number): void {
    if (this.previewIndex === index && (store === this.store || (this.awaitingHandoff === index && store === this.handoff?.store))) {
      this.deps.waitingChanged?.();
    }
  }

  private showWaiting(index: number | null): void {
    if (this.previewIndex === index) return;
    this.previewIndex = index;
    this.deps.waitingChanged?.();
  }

  notePages?: SegmentPageChecks;
  private navigation = 0;
  private advancing = false;
  private pageSkips: { commands: RelativeSkip[]; playOnLanding: boolean } | null = null;
  private playingRevision = 0;
  private playingVoice: string | undefined;
  private playingAudio?: Decoding<Clip>;

  footnotesChanged(indices: ReadonlySet<number>): void {
    // The live source owns its decoded audio and word clock until its end.
    // A later visit (and any not-yet-started clip) needs the new decision.
    this.store?.clearEdits();
    this.store?.forget(this.store.changedByFootnotes(indices));
    this.handoff?.forget(this.handoff.store.changedByFootnotes(indices));
    const preview = this.previewIndex;
    if (preview !== null && indices.has(preview) && this.notePages?.omitted(preview)) {
      this.showWaiting(null);
      // The old fetch, debounce or pause still owns playback. Page evidence
      // alone can already tell the views where the next readable sentence is.
      this.readableAt(preview + 1, 1, next => this.showWaiting(next), 0, true);
    }
    if (this.awaitingHandoff !== null && indices.has(this.position) && this.notePages?.omitted(this.position)) {
      this.handoff?.moved();
      this.speakInternal();
    }
  }

  private readableAt(index: number, direction: number, found: (index: number | null, lower: number) => void, minimum = 0, displayOnly = false): void {
    const token = displayOnly ? this.navigation : ++this.navigation;
    const checks = this.notePages;
    const inSelection = this.forwardStopIndex !== null && this.position < this.forwardStopIndex;
    const upper = inSelection ? this.forwardStopIndex! : this.segments?.length ?? 0;
    const lower = Math.max(minimum, inSelection ? this.backwardStopIndex ?? 0 : 0);
    if (direction < 0) index = Math.min(index, upper - 1);
    const search = (): void => {
      if (this.ended || token !== this.navigation) return;
      while (index >= lower && index < upper) {
        const wait = checks?.prepare(index, !displayOnly);
        if (wait) {
          if (!displayOnly && !this.paused) this.waitForAudio();
          void wait.then(search).catch(e => {
            if (!displayOnly && token === this.navigation && (this.pageSkips || this.advancing)) {
              this.cancelNavigation();
              this.setBuffering(false);
              this.settleNotice();
            }
            this.deps.log?.(e);
          });
          return;
        }
        if (!checks?.omitted(index)) { found(index, lower); return; }
        index += direction;
      }
      found(null, lower);
    };
    search();
  }

  constructor(private readonly deps: SessionDeps<Clip>) {}

  // ---- Binding ------------------------------------------------------------

  /**
   * A controller was asked for: carry on when it is the same voice over the
   * same segments and nobody said where to start, else start afresh where
   * the manager says. Answers which it did.
   */
  bind(request: BindRequest): 'carried-on' | 'started' {
    const sameVoice = this.voice?.id === request.voice.id && this.voice.lang === request.voice.lang;
    if (this.selectingDraft && !this.ended && this.segments === request.segments) {
      const fresh = { ...request, backwardStopIndex: this.position };
      if (sameVoice) this.reset(fresh);
      else this.start(fresh);
      return 'started';
    }
    if (!this.ended && sameVoice && this.segments === request.segments && !request.jump) {
      // A carry-on keeps the run's own start for the end-of-document rewind
      this.voice = request.voice;
      this.carriedOn = true;
      return 'carried-on';
    }
    const kept = this.keptSwitch(request, sameVoice);
    if (kept) {
      // A jump, or the same sentences rebuilt, keeps a pending switch and what the old voice has (issue #163)
      this.store = kept.store;
      this.handoff = kept.handoff;
      // A restart can replace the PDF page checks while keeping both voices.
      for (const store of [kept.store, kept.handoff.store]) {
        if (store.deps.omitted === this.notePages?.omitted) continue;
        store.deps.omitted = this.notePages?.omitted;
        store.cancelEstimate();
      }
      if (request.segments !== this.segments) {
        kept.store.rebase(request.segments);
        kept.handoff.rebase(request.segments);
      }
      this.reset(request);
      kept.handoff.moved();
      return 'started';
    }
    this.start(request);
    return 'started';
  }

  /** The pending switch a bind keeps: the live one, or the one an end parked, when the voice and the sentences' texts are the same. */
  private keptSwitch(request: BindRequest, sameVoice: boolean): { handoff: Handoff<Clip>; store: ClipStore<Clip> } | null {
    const parked = this.parked;
    this.parked = null;
    const live = !this.ended && this.handoff?.pending && this.store ? { handoff: this.handoff, store: this.store } : null;
    const candidate = live ?? (parked?.handoff.pending ? parked : null);
    if (candidate && sameVoice && sameTexts(this.segments, request.segments)) return candidate;
    if (parked) {
      parked.handoff.cancel();
      parked.store.close();
    }
    return null;
  }

  private start(request: BindRequest): void {
    this.awaitingHandoff = null;
    this.handoff?.cancel();
    this.store?.close();
    // A fresh store inherits no Prefetch slots, including from a parked
    // switch that this bind declined. A same-store reset keeps them (#476).
    this.prefetcher.release();
    this.store = new ClipStore<Clip>({
      segments: request.segments,
      estimateAlive: this.deps.estimateAlive,
      omitted: this.notePages?.omitted,
      readabilityChanged: (store, index) => this.clipReadabilityChanged(store, index),
      voice: request.voice,
      clock: this.deps.clock,
      fetch: (segment, voice, signal, hooks, submitted) => {
        const startup = this.startupRequest(segment);
        return this.deps.fetch(segment, voice, signal, () => { submitted?.(); startup?.(); }, hooks);
      },
      maySubmit: () => !this.ended && !this.handoff && !this.draftPending,
      copyTimings: this.deps.copyTimings,
      held: this.deps.held,
      decode: (audio) => this.deps.audio.decode(audio),
      discard: this.deps.discard,
    });
    this.reset(request);
  }

  /** A new run where the manager says, over the store in place. */
  private reset(request: BindRequest): void {
    this.store?.clearEdits();
    this.retireEditedClip();
    this.showWaiting(null);
    this.clearTail();
    this.draftPending = false;
    this.awaitingHandoff = null;
    this.landed = false;
    this.generation++;
    this.cancelNavigation();
    this.prefetcher.cancel();
    this.clearGap();
    this.cancelSkip();
    this.stopSource();
    this.resetRemainingTime();
    this.listened = 0;
    this.settleNotice();
    this.voice = request.voice;
    this.segments = request.segments;
    // A new controller of Read Aloud's (reader.js 39396-39404)
    this.position = request.backwardStopIndex ?? 0;
    this.backwardStopIndex = request.backwardStopIndex;
    this.forwardStopIndex = request.forwardStopIndex;
    this.completedScope = 'document';
    this.completed = false;
    this.paused = false;
    this.halted = false;
    this.error = null;
    this.buffering = false;
    this.lastSkipGranularity = null;
    this.activeTimestampIndex = null;
    this.clip = null;
    this.playingAudio = undefined;
    this.isPlaying = false;
    this.playbackOffset = 0;
    this.playbackRate = 1;
    this.timings = null;
    this.currentIndex = null;
    this.lastFinishedSegment = null;
    this.resumePoint = null;
    this.failed.clear();
    this.carriedOn = false;
    this.ended = false;
  }

  /**
   * The manager destroyed its controller and asked for no other: stop
   * everything, fetch nothing more. With `park`, a pending switch and the
   * old voice's clips are kept for a bind of the same sentences that may
   * follow at once (Zotero's restart from a selection, issue #163); one no
   * bind takes back is called off at its next look.
   */
  end(options: { park?: boolean } = {}): void {
    if (this.deviceProbe !== null) this.deps.clock.clearTimeout(this.deviceProbe);
    this.deviceProbe = null;
    this.checkDeviceOnStart = false;
    this.showWaiting(null);
    this.awaitingHandoff = null;
    this.clearTail();
    this.dropParked();
    if (options.park && this.handoff?.pending && this.store) {
      this.store.cancelEstimate();
      this.handoff.store.cancelEstimate();
      this.parked = { handoff: this.handoff, store: this.store };
      this.handoff = null;
      this.store = null;
    }
    this.handoff?.cancel();
    this.generation++;
    this.cancelNavigation();
    this.prefetcher.cancel();
    this.ended = true;
    this.halted = false;
    this.carriedOn = false;
    this.clearGap();
    this.cancelSkip();
    this.stopSource();
    this.store?.close();
    if (!this.parked) this.prefetcher.release();
    this.store = null;
    this.setBufferingQuietly(false);
    this.settleNotice();
  }

  // ---- The controller's members ---------------------------------------------

  /** The reading waits for Play: paused, or stopped by an error or the end of the document (issue #194). */
  get waitsForPlay(): boolean {
    return this.paused || this.halted;
  }

  /** `paused = …` (reader.js 39316-39323). */
  setPaused(paused: boolean): void {
    if (this.carriedOn) {
      this.carriedOn = false;
      if (paused === this.paused) return;
    }
    if (this.ended) return;
    // Replacement edits have no manager pick hook. Apply the same word boundary
    // before the resume consumes the old pause point (#359).
    if (!paused && this.paused && this.handoff?.textEdit) {
      this.handoff.resumePrepared();
      // A speed change can leave the next visit's clip in the store while
      // the original source plays on. Only that source can resume here.
      const resume = this.resumePoint;
      if (!this.landed && resume?.pausedClip && resume.index === this.position
        && this.store?.cached(this.position) !== resume.pausedClip) this.handoff?.cancel();
    }
    if (paused) {
      const renderedEnd = this.completionPending;
      this.clearTail();
      if (renderedEnd) {
        // The final source has already ended. Pause can drop its remaining
        // word events, but must settle completion before a new Play (#482).
        this.paused = true;
        this.finishRun();
        return;
      }
      const now = this.deps.clock.now();
      if (this.isPlaying && this.clip && this.currentIndex !== null) {
        this.resumePoint = { index: this.currentIndex, offset: this.currentPlaybackTime(), at: now, pausedClip: this.clip };
      } else if (this.resumePoint) {
        // Every pause restarts Read Aloud's pause clock, a repeated one too (`_pausedAt`, reader.js 39317-39319)
        this.resumePoint.at = now;
      }
    }
    this.paused = paused;
    this.cancelSkip();
    if (paused && (this.pageSkips || this.advancing)) {
      // Pause stops sound, but the next readable index still belongs to this navigation.
      this.settleNotice();
      return;
    }
    if (!paused) {
      this.draftPending = false;
      if (this.completed) {
        this.resetRemainingTime();
        this.lastFinishedSegment = null;
      }
      this.completed = false;
      this.halted = false;
      if (this.advancing) { this.waitForAudio(); return; }
      if (this.pageSkips) {
        this.pageSkips.playOnLanding = true;
        this.waitForAudio();
        return;
      }
    }
    if (!paused) this.cancelNavigation();
    this.clearGap();
    this.speak();
  }

  /** `speed = …` (reader.js 39327-39330, 40051-40058): a clip playing is re-stretched where it is. */
  setSpeed(speed: number): void {
    this.handoff?.cancel();
    if (speed !== this.speed) this.resetRemainingTime();
    this.speed = speed;
    if (this.ended) return;
    if (this.isPlaying && this.clip) {
      this.playClip(this.clip, this.currentPlaybackTime(), this.speed, this.timings);
    }
  }

  skipBack(granularity: string = 'paragraph', accelerate = false): void {
    this.skip(-1, granularity, accelerate);
  }

  skipAhead(granularity: string = 'paragraph', accelerate = false): void {
    this.skip(1, granularity, accelerate);
  }

  private skip(direction: number, granularity: string, accelerate: boolean): void {
    const segments = this.segments;
    if (this.ended || !segments) return;
    if (!this.waitsForPlay) this.deps.beforeSkip?.();
    this.clearTail();
    this.lastSkipGranularity = granularity;
    this.store?.leavePosition();
    if (!this.notePages) {
      const target = direction < 0 ? skipBackTarget : skipAheadTarget;
      this.skipTo(target(segments, this.position, granularity, accelerate));
      return;
    }
    const command = { direction, granularity, accelerate };
    if (this.pageSkips) {
      this.pageSkips.commands.push(command);
      this.pageSkips.playOnLanding = false;
      return;
    }
    // Resolve each relative Skip from its predecessor's readable target.
    // Only publish the last landing or let it start audio.
    const pending = { commands: [command], playOnLanding: false };
    this.advancing = false;
    this.pageSkips = pending;
    this.showWaiting(null);
    this.navigation++;
    this.generation++;
    // The old voice may already be waiting for the Handoff at the position we are leaving.
    if (this.handoff) {
      this.awaitingHandoff = null;
      this.handoff?.moved();
    }
    this.clearGap();
    this.cancelSkip();
    this.stop();
    const advance = (from: number, i: number): void => {
      if (this.pageSkips !== pending) return;
      this.pdfSkipTarget(segments, from, pending.commands[i], index => {
        if (i + 1 < pending.commands.length) {
          // A long burst queued behind one page check need not share a call stack.
          void Promise.resolve().then(() => advance(index, i + 1));
        } else {
          this.pageSkips = null;
          this.skipTo(index, pending.playOnLanding);
        }
      });
    };
    advance(this.position, 0);
  }

  private cancelNavigation(): void {
    this.navigation++;
    this.advancing = false;
    this.pageSkips = null;
  }

  private pdfSkipTarget(
    segments: ArrayLike<EngineSegment>,
    start: number,
    { direction, granularity, accelerate }: RelativeSkip,
    found: (index: number) => void,
  ): void {
    const target = direction < 0 ? skipBackTarget : skipAheadTarget;
    const beginsParagraph = (i: number) => retainedSegment(segments, i, this.notePages?.omitted).anchor === 'paragraphStart';
    const backParagraph = direction < 0 && granularity === 'paragraph';
    // For Previous paragraph the first boundary belongs to the current one.
    let remaining = (accelerate ? 5 : 1) + (backParagraph ? 1 : 0);
    let cursor: number | null = null;
    let scanning = false;
    // A page check may answer immediately. Consume those answers in a loop
    // even across thousands of omitted anchors. A delayed answer resumes it.
    const advance = (index: number): void => {
      cursor = index;
      if (scanning) return;
      scanning = true;
      while (cursor !== null) {
        const from: number = cursor;
        cursor = null;
        step(from);
      }
      scanning = false;
    };
    const step = (from: number): void => {
      if (backParagraph) {
        // Inspect each paragraph from its end, then check its opening in
        // reading order for text that inherits the skipped anchor.
        this.readableAt(from, -1, (last, lower) => {
          let first = last ?? lower;
          while (first > lower && segments[first].anchor !== 'paragraphStart') first--;
          this.readableAt(first, 1, index => {
            if (index === null || first === lower) { found(index ?? start); return; }
            if (beginsParagraph(index)) remaining--;
            if (remaining === 0) found(index);
            else advance(first - 1);
          });
        });
        return;
      }
      const next = target(segments, from, granularity);
      if (next === from) { found(from); return; }
      this.readableAt(next, direction, index => {
        if (index === null) {
          // The target paragraph and everything after it may be omitted. Clamp
          // to the last readable sentence between here and that target.
          if (direction > 0 && next > from + 1) {
            this.readableAt(next - 1, -1, last => found(last ?? from), from + 1);
          } else found(from);
          return;
        }
        if (granularity !== 'paragraph' || index === next || beginsParagraph(index)) remaining--;
        if (remaining === 0) found(index);
        else advance(index);
      });
    };
    advance(start);
  }

  /** `retry()` (reader.js 40247-40257): only a segment that failed is asked for again. */
  retry(): void {
    if (this.ended) return;
    const index = this.position;
    if (!this.failed.has(index)) return;
    this.cancelNavigation();
    this.cancelSkip();
    this.failed.delete(index);
    this.error = null;
    this.deps.emit('ErrorCleared', this.currentSegment);
    this.paused = false;
    this.speak();
  }

  /**
   * `clearFailures()` (10.0.7 reader.js 40287-40293), which Zotero 10.0.7's
   * Play calls before it unpauses (82616): every failed segment is asked for
   * again, and a set error goes (issue #238).
   */
  clearFailures(): void {
    this.failed.clear();
    if (this.error) {
      this.error = null;
      this.deps.emit('ErrorCleared', this.currentSegment);
    }
  }

  /** The word timings of a segment's clip, if it has any (reader.js 40381-40385). */
  getTimestampsForSegment(segment: unknown): ArrayLike<WordTiming> | null {
    const index = this.indexOf(segment);
    if (index < 0 || !this.store) return null;
    if (this.currentIndex === index && this.isPlaying) return this.timings;
    return this.tailTimings.get(index)?.times ?? this.store.timings.get(index) ?? null;
  }

  /** Mapping edits reuse the playing source. The manager needs a new segment
   * event to clear the old word index before hearing the same index again. */
  refreshWordMapping(index: number): void {
    const tail = this.tailTimings.get(index);
    if (tail) {
      // The next source can be playing already. Refresh the views without
      // publishing another Position, and never use a different Voice's clip.
      const clip = this.store?.cached(index);
      const times = this.store?.timings.get(index);
      if (clip && tail.source.has(clip) && times) {
        tail.times = times;
        this.deps.waitingChanged?.();
      }
      return;
    }
    if (this.position !== index || this.currentIndex !== index || !this.isPlaying) return;
    if (!this.store || this.store.cached(index) !== this.clip) return;
    this.timings = this.store.timings.get(index) ?? null;
    if (this.lastWord !== null) {
      this.deps.emit('ActiveSegmentChange', this.currentSegment);
      this.restateWord();
    }
  }

  /** The segment an annotation made now belongs to: the previous one while under half and under 3 s into this one (reader.js 39386-39395). */
  getSegmentToAnnotate(): EngineSegment | null {
    if (!this.segments) return null;
    // During a gap or after completion the cursor already points to the
    // next start. The listener can still mark the sentence just heard.
    if (this.inGap || this.completionPending || this.completed) return this.lastFinishedSegment;
    const seconds = this.currentPlaybackTime();
    const fraction = this.clip ? seconds / this.clip.duration : 0;
    if (fraction < 0.5 && seconds < 3) {
      let previous = this.position - 1;
      while (previous >= 0 && this.notePages?.omitted(previous)) previous--;
      if (previous >= 0) return this.segments[previous];
    }
    return this.currentSegment;
  }

  /** The word playing now, at once, when the highlight switches to Word (reader.js 40122-40137). */
  syncActiveWordToPlayback(): void {
    const timings = this.timings;
    if (!timings?.length || !this.isPlaying) return;
    const index = wordAtPosition(timings, this.heardPosition());
    if (index === null || this.activeTimestampIndex === index) return;
    this.activeTimestampIndex = index;
    this.lastWord = index;
    this.deps.emit('ActiveWordChange', this.currentSegment);
  }

  /**
   * After a carry-on the manager has dropped the word it highlighted
   * (`_destroyController`, reader.js 82726): say it again, once the new
   * controller's listeners are in place.
   */
  restateWord(): void {
    if (this.ended || this.activeTimestampIndex === null || !this.isPlaying) return;
    this.deps.emit('ActiveWordChange', this.currentSegment);
  }

  get currentSegment(): EngineSegment | null {
    return this.segments?.[this.position] ?? null;
  }

  /** The source can outlive its store, but not a fresh landing or a change
   * to the Voice or page evidence for this Segment. */
  get currentSource(): Decoding<Clip> | undefined {
    if (this.landed || this.currentIndex !== this.position || this.playingVoice !== this.voice?.id) return;
    if (this.playingRevision !== (this.notePages?.revision(this.position) ?? 0)) return;
    return this.playingAudio;
  }

  // ---- The handoff ----------------------------------------------------------

  private retireEditedClip(): void {
    const store = this.store;
    if (!store) return;
    const index = this.editedCurrent.get(store);
    if (index === undefined) return;
    this.editedCurrent.delete(store);
    store.forget([index]);
  }

  /** An existing playback attempt, distinct from a pause or a queued Skip. */
  private get waitingForClip(): boolean {
    return this.buffering && !this.waitsForPlay && !this.skipPending;
  }

  /** Prepare `options.target` to take the reading over (handoff.ts); a switch already pending is called off. */
  prepareHandoff(options: HandoffOptions): Handoff<Clip> | null {
    if (this.ended || !this.voice || !this.segments) return null;
    this.handoff?.cancel();
    const handoff = new Handoff<Clip>(this, this.deps, options);
    this.handoff = handoff;
    handoff.store.deps.estimateAlive = this.deps.estimateAlive;
    handoff.begin();
    return handoff;
  }

  /**
   * A replacement edit changed the speech text of the sentences in
   * `changed` (issue #237). The one being read, if among them, hands over
   * the way a voice switch does, to the same voice with the new text: at a
   * word both versions time, else at the start of the next sentence; the
   * new store starts with every clip the edit left alone. Otherwise the
   * changed clips go and the prefetch asks for them again. A voice switch
   * already pending keeps its course; the old voice's changed clips ahead
   * go. Answers what it did.
   */
  refreshText(
    changed: ReadonlySet<number>, report: HandoffReport, changedTarget = new Set<number>(),
    prepared?: ReadonlyMap<number, string | SpeechText>,
  ): 'none' | 'dropped' | 'handoff' {
    const store = this.store;
    const voice = this.voice;
    if (this.ended || !store || !voice || !this.segments) return 'none';
    const position = this.position;
    const source = this.currentSource;
    const started = !this.buffering && !!source;
    const pending = this.handoff;
    if (!pending && !changed.size) store.restoreEdits(prepared, position, source);
    if (!pending || pending.textEdit) store.rememberEdits(changed);
    if (pending?.textEdit) {
      // Each comparison covers both stores. Keep the original clips for a
      // possible reversal, but never let an older edit decide a later Skip,
      // cancellation or failure (#421, #478).
      const restored = started && store.clips.has(position) && !changed.has(position)
        && this.editedSpeech.get(pending)?.has(position);
      this.editedSpeech.set(pending, changed);
      if (changedTarget.size) {
        pending.store.rememberEdits(changedTarget);
        pending.refreshSpeech(changedTarget);
      }
      // A partial reversal can restore any of the original sentences.
      pending.store.seed(store, changed);
      pending.store.restoreEdits(prepared, position, source);
      if ((restored || (changedTarget.size && !changed.size))
        && [...changed].every(index => pending.store.needsPrefetch(index))) {
        pending.cancel();
      }
      // A held lookup may already be waiting on the old wording. Replace
      // that playback attempt even when the original store stays available.
      if (this.waitingForClip && (changed.has(position) || changedTarget.has(position))) this.speakInternal();
      return restored || changed.size || changedTarget.size ? 'dropped' : 'none';
    }
    if (pending && changedTarget.size) pending.refreshSpeech(changedTarget);
    // The refresh compares the entire retained store, including a reversal.
    if (!changed.has(this.position)) this.editedCurrent.delete(store);
    if (!changed.size) return changedTarget.size ? 'dropped' : 'none';
    // A Provider or Language draft has no Voice to prepare. Even a return
    // to the original Voice starts fresh on Play (#423).
    if (this.draftPending) {
      store.forget(changed);
      return 'dropped';
    }
    const ahead = [...changed].filter((index) => index !== position);
    if (this.handoff?.pending || !changed.has(position) || !started) {
      if (started && changed.has(position) && !this.handoff?.textEdit) this.editedCurrent.set(store, position);
      store.forget(started ? ahead : changed);
      if (!pending) store.restoreEdits(prepared, position, source);
      if (this.waitingForClip && changed.has(position)) this.speakInternal();
      if (!this.handoff && !this.paused && this.isPlaying) this.prefetchFrom(position + 1);
      return 'dropped';
    }
    report.pending = voice.id;
    report.stage = 'preparing';
    const handoff = this.prepareHandoff({
      target: voice,
      textEdit: true,
      // The same voice: nothing for the manager to select
      commit: () => true,
      notice() {},
      report,
    });
    if (!handoff) return 'none';
    this.editedSpeech.set(handoff, changed);
    handoff.store.seed(store, changed);
    handoff.store.restoreEdits(prepared, position, source);
    return 'handoff';
  }

  /**
   * The handoff's new voice takes the reading: its clips become the
   * session's, and segment `index` plays from `offset` of the new voice's
   * clip — now, or on Play when paused — through the same start as any
   * other segment, so the manager hears what a new controller of Read
   * Aloud's would tell it.
   */
  takeOver(voice: EngineVoice, store: ClipStore<Clip>, index: number, offset: number): void {
    this.swapVoice(voice, store);
    this.stopSource();
    this.resumePoint = { index, offset, at: this.deps.clock.now() };
    if (!this.paused) this.speakInternal();
  }

  /**
   * A pending switch failed or was called off while the reading waited for
   * its new voice (issue #163): the old voice asks for that sentence, as
   * before the switch. One task later, so a deactivate or new segments that
   * called it off can end the run first and nothing is asked for a reading
   * that is gone.
   */
  handoffEnded(handoff: Handoff<Clip>): void {
    // Canceling the cut does not undo the Replacements. Keep the latest
    // store, including requests still in flight, without stopping the source.
    const stale = this.editedSpeech.get(handoff);
    if (stale && this.store && !this.ended) {
      handoff.store.seed(this.store, stale);
      this.adoptStore(handoff.store);
      if (this.waitingForClip) this.awaitingHandoff = this.position;
    }
    const index = this.awaitingHandoff;
    // The caller may still be stopping, rebinding or starting a Voice pick.
    // Even a native Provider that submits synchronously must see that choice.
    if (index === null && (!stale || !this.isPlaying)) return;
    const generation = this.generation;
    this.deps.clock.setTimeout(() => {
      if (this.ended || this.paused || this.generation !== generation) return;
      if (index === null) {
        if (this.store === handoff.store && this.isPlaying) this.prefetchFrom(this.position + 1);
      } else if (this.awaitingHandoff === index && this.position === index) {
        this.speakInternal();
      }
    }, 0);
  }

  /** A skip or a jump landed on the sentence at the position, which has not started since: its start is a fresh one. */
  get landing(): boolean {
    return this.landed;
  }

  private dropParked(): void {
    const parked = this.parked;
    this.parked = null;
    if (!parked) return;
    parked.handoff.cancel();
    parked.store.close();
  }

  private swapVoice(voice: EngineVoice, store: ClipStore<Clip>): void {
    this.resetRemainingTime();
    this.voice = voice;
    this.adoptStore(store);
    // A new controller of Read Aloud's knows no failures of the old voice.
    this.failed.clear();
  }

  private adoptStore(store: ClipStore<Clip>): void {
    const old = this.store;
    this.store = store;
    // Its requests are the reading's own from now on, not a preparation's (issue #162)
    if (store.deps.signal) this.deps.adoptPreparation?.(store.deps.signal);
    store.dropSignal();
    store.deps.maySubmit = () => !this.ended && !this.handoff && !this.draftPending;
    if (old && old !== store) old.close();
    // Only unsettled work in the surviving store holds Prefetch slots (#226, #477).
    this.prefetcher.release(store.unsettled);
  }

  /** The source playing now, which a handoff's cut is armed on. */
  get playingSource(): PlayingSource | null {
    return this.source;
  }

  /** Where the clip playing started on the audio clock, from where in it, at what rate (reader.js 39913-39922). */
  get clipStartedAt(): number {
    return this.startedAt;
  }

  get clipOffset(): number {
    return this.playbackOffset;
  }

  get clipRate(): number {
    return this.playbackRate;
  }

  /** Stop the clip playing at context time `when` and call `onCut` then, instead of its end; answers the source armed, or null. */
  cutAt(when: number, onCut: () => void): PlayingSource | null {
    const source = this.source;
    if (!source || !this.isPlaying) return null;
    source.stopAt(when, () => {
      if (this.source === source) onCut();
    });
    return source;
  }

  /** Take a cut back: the clip plays to its end, reported as ever. */
  uncut(armed: unknown): void {
    if (!this.source || armed !== this.source || !this.clip) return;
    const remaining = Math.max(0, this.clip.duration - this.currentPlaybackTime()) / this.playbackRate;
    this.source.restoreEnd(this.deps.audio.now() + remaining + 1);
  }

  /** Play the current clip on from `offset`: a cut whose switch was called off at the last moment. */
  continueFrom(offset: number): void {
    if (this.ended || this.paused || !this.clip) return;
    this.playClip(this.clip, offset, this.speed, this.timings);
  }

  // ---- Speaking -------------------------------------------------------------

  private speak(cause?: 'skip'): void {
    if (cause === 'skip') {
      // Read Aloud's lodash debounce: the target is fetched 600 ms after the last skip
      this.cancelSkip();
      this.skipTimer = this.deps.clock.setTimeout(() => {
        this.skipTimer = null;
        this.speakInternal();
      }, SKIP_DEBOUNCE_MS);
      return;
    }
    this.speakInternal();
  }

  /** `_speakInternal` (reader.js 40162-40221). */
  private speakInternal(): void {
    this.awaitingHandoff = null;
    this.halted = false;
    if (this.ended || !this.segments || !this.store) return;
    if (this.paused) {
      this.stop();
      this.settleNotice();
      return;
    }
    if (this.notePages && !this.landed && this.resumePoint?.index === this.position && this.currentIndex === this.position
      && this.clip && this.playingVoice === this.voice?.id && this.playingRevision !== this.notePages.revision(this.position)) {
      // A late incoming link cannot change the rest of a sentence the listener paused.
      this.playClip(this.clip, this.resumeOffset(this.position, this.clip), this.speed, this.timings);
      return;
    }
    if (this.notePages) {
      this.advancing = true;
      this.readableAt(this.position, 1, index => {
        this.advancing = false;
        if (index === null) { this.finishRun(); return; }
        this.position = index;
        if (this.paused) {
          this.showWaiting(this.position);
          return;
        }
        this.speakAtPosition();
      });
      return;
    }
    this.speakAtPosition();
  }

  private speakAtPosition(): void {
    if (!this.segments || !this.store) return;
    const index = this.position;
    const segment = this.segments[index];
    if (!segment) return;
    if (!this.isPlaying) this.showWaiting(index);
    // A voice being prepared takes the next sentence it has audio for
    if (this.handoff?.sentenceStart(index)) return;
    const generation = this.generation;
    const store = this.store;
    const handoff = this.handoff;
    const speechRevision = store.revision(index);
    const pageRevision = this.notePages?.revision(index);
    const attempt = ++this.speechAttempt;
    const obsolete = () => this.draftPending || generation !== this.generation || this.position !== index || this.store !== store
      || (speechRevision !== store.revision(index) && pageRevision === this.notePages?.revision(index)) || attempt !== this.speechAttempt;
    const handleError = (): void => {
      if (generation !== this.generation || this.position !== index) return;
      this.setBuffering(false);
      this.segmentStart(segment, index);
      this.haltOnError(segment);
    };
    if (!handoff && this.failed.has(index)) {
      handleError();
      return;
    }
    // A context made without user activation starts suspended; Read Aloud's never resumed it
    if (!this.deps.audio.running()) this.deps.audio.resume();
    this.setBuffering(true);
    this.waitForAudio();
    const changed = () => pageRevision !== this.notePages?.revision(index) && speechRevision !== store.revision(index);
    const start = (clip: Clip): void => {
      if (changed()) { this.speakInternal(); return; }
      this.setBuffering(false);
      if (this.ended || this.paused) return;
      this.currentIndex = index;
      this.playingVoice = this.voice?.id;
      this.playingRevision = this.notePages?.revision(index) ?? 0;
      this.playingAudio = store.snapshot(index, clip);
      this.landed = false;
      this.segmentStart(segment, index);
      const offset = this.resumeOffset(index, clip);
      if (this.playClip(clip, offset, this.speed, store.timings.get(index) ?? null)) {
        this.prefetchFrom(index + 1);
      }
    };
    if (handoff) {
      // A switch is pending: the old voice reads only the audio it already has (issue #163)
      // An ordinary Voice may finish the sentence already playing. A new
      // sentence affected by an edit must wait for its revised audio.
      const edited = (this.landed || this.currentIndex !== index) && this.editedSpeech.get(handoff)?.has(index);
      const held = edited ? Promise.resolve(null) : store.held(index);
      void held.then((clip) => {
        if (obsolete()) return;
        if (clip) {
          start(clip);
          return;
        }
        if (this.ended || this.paused) {
          this.setBuffering(false);
          return;
        }
        // A page changed while held audio was pending, before waitAt
        // could register this position for footnotesChanged (#588).
        if (changed()) { this.speakInternal(); return; }
        if (this.handoff === handoff) {
          // It has none: the reading waits here for the new voice
          this.awaitingHandoff = index;
          this.deps.waitingChanged?.();
          handoff.waitAt(index);
          return;
        }
        // The switch ended while this looked: the old voice asks for it, as before the switch
        this.speakInternal();
      });
      return;
    }
    // A takeover replaces the store within the run: the old voice's late answer is not the reading's (issue #196)
    store.get(index).then(
      (clip) => {
        if (obsolete()) return;
        start(clip);
      },
      (e: unknown) => {
        if (obsolete()) return;
        if (changed()) { this.speakInternal(); return; }
        if (this.paused && e instanceof ClipError && e.stage === 'withdrawn') {
          this.setBuffering(false);
          return;
        }
        if (this.handoff?.pending && !this.waitsForPlay) {
          this.awaitingHandoff = index;
          this.deps.waitingChanged?.();
          this.handoff.waitAt(index);
          return;
        }
        if (!(e instanceof ClipError && e.stage === 'closed')) this.deps.log?.(e);
        this.failPlayback(index, e instanceof ClipError ? e.code : 'unknown');
        handleError();
      },
    );
  }

  /** Where a clip starts: 0, or the pause this start resumes (reader.js 40200-40216). */
  private resumeOffset(index: number, clip: Clip): number {
    const resume = this.resumePoint;
    this.resumePoint = null;
    if (!resume || resume.index !== index || (resume.pausedClip && resume.pausedClip !== clip)) return 0;
    const pausedFor = (this.deps.clock.now() - resume.at) / 1000;
    // Short pause (under 5 seconds): resume from exact position
    if (pausedFor < 5) return resume.offset;
    // Medium pause (5-20 seconds): jump back one word boundary; long (20+): two
    if (this.voice?.lang.startsWith('en')) {
      return this.deps.audio.wordOnset(clip, resume.offset, pausedFor >= 20 ? 2 : 1);
    }
    return resume.offset;
  }

  private failPlayback(index: number, code: string): void {
    this.error = code;
    this.failed.add(index);
  }

  private haltOnError(segment: EngineSegment | null): void {
    this.halted = true;
    this.deps.emit('Error', segment);
    this.showFailed();
  }

  /** `_handleSegmentStart` (reader.js 39480-39483). */
  private segmentStart(segment: EngineSegment, index: number): void {
    this.position = index;
    this.afterTail(() => this.deps.emit('ActiveSegmentChange', segment));
  }

  /** `_handleSegmentEnd` (reader.js 39484-39511). */
  private segmentEnd(segment: EngineSegment, index: number): void {
    if (this.paused || !this.segments) return;
    this.lastFinishedSegment = segment;
    this.retireEditedClip();
    this.lastSkipGranularity = null;
    this.afterTail(() => {
      this.tailTimings.delete(index);
      this.deps.emit('ActiveSegmentChanging', null);
      this.deps.emit('ActiveSegmentChange', null);
    });
    if (this.position !== index) return;
    const next = this.position + 1;
    this.advancing = true;
    this.readableAt(next, 1, target => {
      this.advancing = false;
      if (target === null) {
        this.completionPending = true;
        this.afterTail(() => this.finishRun());
        return;
      }
      this.position = target;
      if (this.paused) {
        this.showWaiting(target);
        return;
      }
      const upcoming = retainedSegment(this.segments!, target, this.notePages?.omitted);
      const paragraph = upcoming.anchor === 'paragraphStart';
      let gap: number;
      try {
        gap = gapBefore(upcoming, this.speed, this.deps.pauses());
      } catch (e) {
        // A broken setting must not stall the reading: the voice's own delay, as Read Aloud waits
        this.deps.log?.(e);
        gap = Math.max(0, this.voice?.sentenceDelay ?? 0) + (paragraph ? 200 : 0);
      }
      this.lastGap = { ms: gap, paragraph, speed: this.speed, at: this.deps.clock.now() };
      this.gaps++;
      this.scheduleSpeak(gap);
    });
  }

  private finishRun(): void {
    this.completionPending = false;
    this.showWaiting(null);
    if (!this.segments) return;
    this.settleNotice();
    this.setBuffering(false);
    if (this.forwardStopIndex !== null && this.position < this.forwardStopIndex) {
      this.position = Math.min(this.forwardStopIndex, this.segments.length - 1);
      this.forwardStopIndex = null;
      this.deps.emit('ActiveSegmentChanging', this.currentSegment);
      this.deps.emit('ActiveSegmentChange', this.currentSegment);
      this.completedScope = 'selection';
    } else {
      this.position = this.backwardStopIndex ?? 0;
      this.completedScope = 'document';
    }
    this.completed = true;
    // A replay is a fresh start even when the last and first indices are identical.
    this.currentIndex = null;
    this.resumePoint = null;
    this.halted = true;
    // A switch picked during the last sentence now prepares the replay
    // landing. Keep its clips and defer selection until Play (#481).
    this.handoff?.moved();
    this.deps.emit('Complete', null);
  }

  private scheduleSpeak(delay: number): void {
    this.settleNotice();
    this.gapTimer = this.deps.clock.setTimeout(() => {
      this.listened += this.gapListening();
      this.gapTimer = null;
      this.speak();
    }, delay);
  }

  /** `_skipTo` (reader.js 39460-39469). */
  private skipTo(position: number, playNow = false): void {
    this.generation++;
    this.lastFinishedSegment = null;
    this.retireEditedClip();
    this.resetRemainingTime();
    this.clearGap();
    // Retry belongs to the failed sentence. Leave the halt in place until
    // Play, and keep Retry if navigation was clamped to that sentence (#475).
    if (this.error && position !== this.position) {
      this.clearFailures();
      this.settleNotice();
    }
    this.position = position;
    this.awaitingHandoff = null;
    this.landed = true;
    // Nothing more is asked for the place it left; what is on its way finishes (issue #166)
    this.prefetcher.cancel();
    // A pending switch goes on from where the skip lands (issue #163)
    this.handoff?.moved();
    this.completed = false;
    this.stop();
    this.showWaiting(this.position);
    this.deps.emit('ActiveSegmentChanging', this.currentSegment);
    if (this.waitsForPlay) {
      this.setBuffering(false);
      this.deps.emit('ActiveSegmentChange', this.currentSegment);
    } else {
      this.waitForAudio();
      this.speak(playNow ? undefined : 'skip');
    }
    this.deps.skipped?.();
  }

  /** Give the first Provider request a head start before using one Prefetch slot (#286). */
  private startupRequest(segment: EngineSegment): (() => void) | undefined {
    if (this.currentIndex !== null || this.landed || this.handoff || this.currentSegment !== segment) return;
    const index = this.position;
    const generation = this.generation;
    const navigation = this.navigation;
    const store = this.store;
    const waiting = () => this.store === store && this.generation === generation && this.navigation === navigation
      && this.currentIndex === null && !this.waitsForPlay && !this.handoff;
    return () => {
      if (!waiting() || this.prefetchSettings().requests <= 1) return;
      this.deps.clock.setTimeout(() => {
        if (waiting()) this.prefetchFrom(index + 1, true);
      }, STARTUP_PREFETCH_MS);
    };
  }

  /**
   * Fetch ahead after a clip starts (reader.js 40258-40328): as far, and
   * with as many requests at once, as the pane says at this start (issue
   * #166).
   */
  private prefetchFrom(startIndex: number, startup = false): void {
    const store = this.store;
    const segments = this.segments;
    // While a switch is pending the old voice asks for nothing ahead (issue #163)
    if (!store || !segments || this.handoff || this.draftPending) return;
    const generation = this.generation;
    const { sentences, requests } = this.prefetchSettings();
    if (startup && requests <= 1) return;
    const navigation = this.navigation;
    const stopped = () => generation !== this.generation || store.closed || this.handoff !== null || this.draftPending
      || (startup && (navigation !== this.navigation || this.waitsForPlay || this.currentIndex !== null));
    const order = prefetchOrder({
      segments,
      startIndex,
      playingIndex: this.currentIndex ?? this.position,
      remaining: Math.max(0, (this.clip?.duration ?? 0) - this.currentPlaybackTime()),
      speed: this.speed,
      forwardStopIndex: this.forwardStopIndex,
      timer: store.timer,
      window: startup ? 1 : sentences,
      omitted: this.notePages?.omitted,
    });
    this.lastPrefetch = { from: startIndex, sentences, requests, order, ...(startup ? { startup } : {}) };
    store.retainWindow(order);
    this.prefetcher.run(order, {
      fetch: async (index) => {
        const end = this.forwardStopIndex ?? segments.length;
        do {
          const wait = this.notePages?.prepare(index, false);
          if (wait) await wait;
          if (stopped()) return;
          if (!this.notePages?.omitted(index)) return store.prefetch(index);
          // Recompute the readable window after inspection. Other slots may
          // already have filled some of it, so keep their in-flight work.
          if (!startup && this.lastPrefetch?.order === order) {
            this.prefetchFrom(startIndex);
            return;
          }
          // A page check can newly omit the candidate. At startup the runner
          // has only one slot to fill, with the next readable sentence.
          index++;
        } while (startup && index < end);
      },
      needed: (index) => !this.notePages?.omitted(index) && store.needsPrefetch(index),
      stopped,
      requests,
    });
  }

  /** The last start's numbers and targets, and the prefetch requests open now and at most (issue #166). */
  get prefetchReport(): { from: number; sentences: number; requests: number; order: number[]; startup?: boolean; open: number; peak: number } | null {
    const last = this.lastPrefetch;
    return last ? { ...last, order: [...last.order], open: this.prefetcher.open, peak: this.prefetcher.peak } : null;
  }

  /** The pane's prefetch numbers now; a voice switch's preparation asks for as many at once (handoff.ts, issue #226). */
  prefetchSettings(): PrefetchSettings {
    try {
      return this.deps.prefetch?.() ?? READ_ALOUD_PREFETCH;
    } catch (e) {
      // A broken setting must not stop the reading: Read Aloud's own numbers
      this.deps.log?.(e);
      return READ_ALOUD_PREFETCH;
    }
  }

  // ---- Playing a clip -------------------------------------------------------

  /** A speed change and other restarts bypass the foreground fetch. They need the same error and Retry (#677). */
  private playClip(clip: Clip, offset: number, rate: number, timings: ArrayLike<WordTiming> | null): boolean {
    try {
      this.startSource(clip, offset, rate, timings);
      return true;
    } catch (e) {
      this.deps.log?.(e);
      this.stopSource();
      this.failPlayback(this.position, 'unknown');
      this.haltOnError(this.currentSegment);
      return false;
    }
  }

  /** `_playAudioBuffer` (reader.js 40019-40050). */
  private startSource(clip: Clip, offset: number, rate: number, timings: ArrayLike<WordTiming> | null): void {
    this.stopSource();
    this.clip = clip;
    this.playbackOffset = offset;
    this.playbackRate = rate;
    this.timings = timings;
    let source: PlayingSource | null = null;
    const started = this.deps.audio.start(clip, offset, rate, () => {
      if (this.source !== source) return;
      this.listened += this.sourceListening();
      this.isPlaying = false;
      // A Replacement can remap the words without replacing this source.
      if (this.timings?.length && this.wordTimer !== null) this.scheduleTail(this.timings, clip, offset, rate);
      this.clearWordClock();
      const segment = this.currentSegment;
      if (segment) this.segmentEnd(segment, this.position);
    });
    source = started.source;
    this.source = source;
    this.startedAt = started.startedAt;
    this.isPlaying = true;
    if (this.checkDeviceOnStart) this.deviceChanged();
    this.outputStarted();
    if (timings?.length) this.startWordClock();
  }

  /** `_stop` (reader.js 40059-40064). */
  private stop(): void {
    const offset = this.currentPlaybackTime();
    this.stopSource();
    this.playbackOffset = offset;
  }

  /** `_stopSource` (reader.js 40065-40078). */
  private stopSource(): void {
    this.listened += this.sourceListening();
    if (this.source) {
      const source = this.source;
      this.source = null;
      try {
        source.stop();
      } catch (e) {
        this.deps.log?.(e);
      }
    }
    this.isPlaying = false;
    this.clearWordClock();
  }

  /**
   * Where playback is in the unstretched clip, by the audio clock
   * (`_currentPlaybackTime`, reader.js 39998-40004): the stretched clip plays
   * at 1×, so the time since its start times the rate.
   */
  currentPlaybackTime(): number {
    if (!this.isPlaying || !this.clip) return this.playbackOffset;
    const elapsed = (this.deps.audio.now() - this.startedAt) * this.playbackRate;
    return Math.min(this.playbackOffset + elapsed, this.clip.duration);
  }

  /** What the listener hears now: the same, less the output latency. */
  private heardPosition(): number {
    if (!this.isPlaying || !this.clip) return this.playbackOffset;
    return this.playbackOffset + this.heardElapsed();
  }

  /** Seconds of unstretched audio heard since the clip started; negative before its first sound arrives. */
  private heardElapsed(): number {
    return (this.deps.audio.now() - this.startedAt - this.deps.audio.latency()) * this.playbackRate;
  }

  // ---- The word, off the audio clock ---------------------------------------

  // A source can finish rendering while its last word is still on the way
  // to the output device. Only the remaining highlight events wait, never the
  // next source or its configured gap (#396).
  private readonly tailTimers = new Set<unknown>();
  // A sentence Handoff can close the old store before its final word
  // reaches the manager. Several short clips can share the output delay.
  private readonly tailTimings = new Map<number, { times: ArrayLike<WordTiming>; source: WeakSet<Clip> }>();
  private tailEnd = 0;
  private completionPending = false;

  private clearTail(): void {
    this.completionPending = false;
    for (const timer of this.tailTimers) this.deps.clock.clearTimeout(timer);
    this.tailTimers.clear();
    this.tailTimings.clear();
    this.tailEnd = 0;
  }

  private onOutputClock(at: number, fn: () => void): void {
    const ms = (at - this.deps.audio.now()) * 1000;
    if (ms <= 0.001) { fn(); return; }
    const timer = this.deps.clock.setTimeout(() => {
      this.tailTimers.delete(timer);
      this.onOutputClock(at, fn);
    }, Math.max(1, ms));
    this.tailTimers.add(timer);
  }

  private afterTail(fn: () => void): void {
    if (!this.tailEnd) fn();
    else this.onOutputClock(this.tailEnd, fn);
  }

  private scheduleTail(times: ArrayLike<WordTiming>, clip: Clip, offset: number, rate: number): void {
    const segment = this.currentSegment;
    const latency = this.deps.audio.latency();
    if (!segment || latency <= 0) return;
    const audibleStart = this.startedAt + latency;
    const duration = clip.duration;
    const end = audibleStart + (duration - offset) / rate;
    const now = this.deps.audio.now();
    if (end <= now) return;
    // Keep the mapping editable through output latency without pinning audio.
    const tail = { times, source: new WeakSet([clip]) };
    this.tailTimings.set(this.position, tail);
    let previous = this.lastWord;
    const tick = () => {
      const elapsed = (this.deps.audio.now() - audibleStart) * rate;
      if (elapsed + offset >= duration) return;
      const index = wordAt(tail.times, offset, elapsed);
      if (index !== null && index !== previous) {
        this.tailEnd = Math.max(this.tailEnd, end);
        previous = this.activeTimestampIndex = index;
        this.deps.emit('ActiveWordChange', segment);
      }
      const delay = untilNextWord(tail.times, offset, elapsed);
      if (delay !== null && elapsed + delay + offset < duration) {
        this.tailEnd = Math.max(this.tailEnd, end);
        this.onOutputClock(this.deps.audio.now() + Math.max(0.001, delay / rate), tick);
      }
    };
    tick();
  }

  private startWordClock(): void {
    this.lastWord = null;
    this.clearWordClock();
    this.lastWordElapsed = null;
    this.wordRetryMs = WORD_TICK_MIN_MS;
    // Read Aloud's first word timers fire from a setTimeout too (reader.js 40094)
    this.wordTimer = this.deps.clock.setTimeout(() => this.wordTick(), 0);
  }

  private wordTick(): void {
    this.wordTimer = null;
    const timings = this.timings;
    if (this.ended || !this.isPlaying || !timings?.length) return;
    const elapsed = this.heardElapsed();
    this.wordClock.ticks++;
    // Quantization can repeat a read even while sound plays. Back off
    // gradually, and reset as soon as audio time advances; never spin on
    // a suspended output just before a boundary.
    this.wordRetryMs = elapsed === this.lastWordElapsed
      ? Math.min(WORD_TICK_STALLED_MS, this.wordRetryMs * 2)
      : WORD_TICK_MIN_MS;
    this.lastWordElapsed = elapsed;
    const index = wordAt(timings, this.playbackOffset, elapsed);
    if (index !== null && index !== this.lastWord) {
      this.lastWord = index;
      this.activeTimestampIndex = index;
      this.deps.emit('ActiveWordChange', this.currentSegment);
    }
    const next = untilNextWord(timings, this.playbackOffset, elapsed);
    if (next === null) return;
    const ms = Math.max(this.wordRetryMs, (next / this.playbackRate) * 1000);
    if (ms < WORD_TICK_STALLED_MS) this.wordClock.shortWaits++;
    if (this.wordRetryMs > WORD_TICK_MIN_MS) this.wordClock.backoffs++;
    this.wordClock.lastWaitMs = ms;
    this.wordTimer = this.deps.clock.setTimeout(() => this.wordTick(), ms);
  }

  private clearWordClock(): void {
    if (this.wordTimer !== null) {
      this.deps.clock.clearTimeout(this.wordTimer);
      this.wordTimer = null;
    }
  }

  // ---- The output device ----------------------------------------------------

  private deviceProbe: unknown = null;
  private checkDeviceOnStart = false;

  /**
   * An audio device came or went. Gecko on Windows leaves a context on a
   * removed output silent: if the clock has not moved 400 ms later, the
   * output is rebuilt and the clip replays from where it stopped
   * (reader.js 39964-39993).
   */
  deviceChanged(): void {
    if (this.ended) return;
    // Sources can change on the same stalled AudioContext. Only the end
    // of the session retires its check, and an idle source waits for Play.
    if (this.deviceProbe !== null) this.deps.clock.clearTimeout(this.deviceProbe);
    this.deviceProbe = null;
    this.checkDeviceOnStart = !this.isPlaying && !this.tailTimers.size;
    if (this.checkDeviceOnStart) return;
    const sampled = this.deps.audio.now();
    this.deviceProbe = this.deps.clock.setTimeout(() => {
      this.deviceProbe = null;
      if (this.ended || this.deps.audio.now() > sampled) return;
      if (!this.isPlaying || !this.clip) {
        this.checkDeviceOnStart = true;
        const renderedEnd = this.completionPending;
        this.clearTail();
        if (renderedEnd) this.finishRun();
        return;
      }
      const clip = this.clip;
      const offset = this.currentPlaybackTime();
      const rate = this.playbackRate;
      const timings = this.timings;
      const delayedStart = this.tailEnd > sampled;
      this.stopSource();
      this.clearTail();
      this.deps.audio.rebuild();
      if (!this.deps.audio.running()) this.deps.audio.resume();
      if (delayedStart) this.deps.emit('ActiveSegmentChange', this.currentSegment);
      this.playClip(clip, offset, rate, timings);
    }, STALL_PROBE_MS);
  }

  /** The output started or stopped running: a source already started is now heard. */
  outputChanged(): void {
    if (this.isPlaying && this.waiting) this.outputStarted();
  }

  // ---- Buffering and the notice ---------------------------------------------

  private setBuffering(buffering: boolean): void {
    if (this.buffering === buffering) return;
    this.buffering = buffering;
    this.deps.emit('BufferingChange', this.currentSegment);
  }

  private setBufferingQuietly(buffering: boolean): void {
    this.buffering = buffering;
  }

  /** Playback wants audio it does not have yet: "Preparing…" if that lasts 300 ms. */
  private waitForAudio(): void {
    if (this.waitsForPlay || this.waiting) return;
    if (this.failedShown) {
      this.failedShown = false;
      this.deps.notice?.('idle');
    }
    this.waiting = true;
    this.noticeCounts.waits++;
    this.noticeTimer = this.deps.clock.setTimeout(() => {
      this.noticeTimer = null;
      if (!this.waiting || this.paused || this.ended) return;
      this.preparingShown = true;
      this.noticeCounts.shown++;
      this.deps.notice?.('preparing');
    }, PREPARING_AFTER_MS);
  }

  /** A source started: the wait is over once the output runs (issue #120). */
  private outputStarted(): void {
    if (!this.deps.audio.running()) return;
    this.showWaiting(null);
    if (!this.waiting) return;
    this.noticeCounts.starts++;
    this.settleNotice();
  }

  private settleNotice(): void {
    if (this.noticeTimer !== null) {
      this.deps.clock.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    this.waiting = false;
    if (this.preparingShown || this.failedShown) {
      this.preparingShown = false;
      this.failedShown = false;
      this.deps.notice?.('idle');
    }
  }

  private showFailed(): void {
    this.settleNotice();
    this.failedShown = true;
    this.noticeCounts.failed++;
    this.deps.notice?.('failed');
  }

  // ---- Small things ----------------------------------------------------------

  private clearGap(): void {
    if (this.gapTimer !== null) {
      this.listened += this.gapListening();
      this.deps.clock.clearTimeout(this.gapTimer);
      this.gapTimer = null;
    }
  }

  private cancelSkip(): void {
    if (this.skipTimer !== null) {
      this.deps.clock.clearTimeout(this.skipTimer);
      this.skipTimer = null;
    }
  }

  /** A segment's index in the run, by identity, walked by index (types.ts). */
  indexOf(segment: unknown): number {
    const segments = this.segments;
    if (!segments || !segment) return -1;
    // The manager asks for the active word on every update. A Jump can
    // put that Segment at the end of a long reader list.
    if (this.currentIndex !== null && segments[this.currentIndex] === segment) return this.currentIndex;
    if (segments[this.position] === segment) return this.position;
    for (let i = 0; i < segments.length; i++) if (segments[i] === segment) return i;
    return -1;
  }

  private sourceListening(): number {
    return this.isPlaying && this.clip
      ? Math.max(0, this.currentPlaybackTime() - this.playbackOffset) / this.playbackRate : 0;
  }

  private gapListening(): number {
    return this.inGap && this.lastGap
      ? Math.max(0, Math.min(this.lastGap.ms, this.deps.clock.now() - this.lastGap.at)) / 1000 : 0;
  }

  /** Cumulative audible-source progress and consumed configured gaps, in listening seconds. */
  get listeningTime(): number {
    return this.listened + this.sourceListening() + this.gapListening();
  }

  private resetRemainingTime(): void {
    this.documentTime.reset();
    this.sectionTime.reset();
    this.timeScope = null;
    this.timeSection = null;
  }

  /** Listening time, read without fetching audio or walking the document again. */
  remainingTime(section?: { title: string; end: number }): RemainingSnapshot {
    const scope = this.completed ? this.completedScope
      : this.forwardStopIndex !== null && this.position < this.forwardStopIndex ? 'selection' : 'document';
    if (this.completed) return { status: 'finished', scope, seconds: 0 };
    if (this.ended || !this.store || !this.segments) return { status: 'estimating', scope, seconds: null };
    if (!this.segments.length) return { status: 'unavailable', scope, seconds: null };
    const end = scope === 'selection' ? this.forwardStopIndex! : this.segments.length;
    const offset = this.currentIndex === this.position && !this.inGap && !this.skipPending
      ? this.resumePoint?.offset ?? (this.isPlaying ? this.currentPlaybackTime() : 0) : 0;
    const gap = this.inGap && this.lastGap ? Math.max(0, this.lastGap.ms - (this.deps.clock.now() - this.lastGap.at)) / 1000 : 0;
    const pauses = this.deps.pauses();
    const estimate = (to: number) => this.store!.remainingTime.seconds(this.position, to, this.speed, pauses, offset);
    const seconds = estimate(end);
    if (seconds === null) return { status: 'estimating', scope, seconds: null };
    const scopeKey = `${scope}:${end}`;
    if (this.timeScope !== scopeKey) { this.resetRemainingTime(); this.timeScope = scopeKey; }
    const listening = this.listeningTime;
    const result: RemainingSnapshot = { status: 'ready', scope, seconds: this.documentTime.update(seconds + gap, listening) };
    if (scope === 'document' && section) {
      const remaining = estimate(section.end);
      if (this.timeSection !== section.end) { this.sectionTime.reset(); this.timeSection = section.end; }
      if (remaining !== null) {
        result.sectionSeconds = Math.min(result.seconds!, this.sectionTime.update(remaining + gap, listening));
        result.sectionTitle = section.title;
      }
    }
    return result;
  }

  /** Whether a gap between sentences is running. */
  get inGap(): boolean {
    return this.gapTimer !== null;
  }

  /** A Skip waits for a readable target and then for its debounce. */
  get skipPending(): boolean {
    return this.pageSkips !== null || this.skipTimer !== null;
  }
}

/** Whether two runs of segments read the same texts in the same order: the same sentences, whatever objects carry them. */
function sameTexts(a: ArrayLike<EngineSegment> | null, b: ArrayLike<EngineSegment>): boolean {
  if (!a) return false;
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i]?.text !== b[i]?.text) return false;
  return true;
}
