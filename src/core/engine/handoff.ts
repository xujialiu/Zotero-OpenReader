/**
 * The Handoff: the reading passing from one voice to another without
 * stopping (issues #95, #108), inside the Engine (issue #133).
 *
 * A voice picked while a document is read is prepared in the background
 * while the old voice goes on: its audio for the sentence being read and
 * the ones after it, as many at once as the prefetch's requests at once
 * (issue #226), then up to eight sentences ahead when it is late. The new
 * voice takes over at the first word boundary both voices time at least
 * 40 ms ahead (the word-boundary matcher of core/voice-switch.ts), cut on
 * the audio clock, once the next sentence can be in before the new voice's
 * clip runs out (issue #226: a cut near the end of a sentence left the
 * next one waiting on "Preparing…"); failing that, at the start of the
 * next sentence it has audio for. Picks
 * in quick succession coalesce for 120 ms before anything is requested. A
 * request may take 60 s and the whole switch 120 s (the clock stops while
 * paused), then the switch fails and the old voice reads on. A speed
 * change or Stop calls it off.
 *
 * Meanwhile the old voice asks for nothing new (issue #163): it reads only
 * the audio it already has (session.ts, clips.ts `held`), and at the first
 * sentence it has none for the reading waits for the new voice, which
 * takes that sentence from its start (`waitAt`). A skip, a jump, or the
 * same sentences rebuilt (Zotero's restart from a selection, session.ts
 * `bind`) keeps the switch and applies the same rule where it lands
 * (`moved`): the new
 * voice's audio for that sentence first, else the old voice's, else a wait
 * for the new voice. The manager is told of the new voice only once that
 * voice's audio is in hand, so a switch that fails or is called off while
 * the reading waits leaves the old voice to ask for the sentence.
 * (Until #163 a skip took the switch at once, before any audio, #154.)
 *
 * Paused, the preparation is silent; on Play the new voice starts at the
 * paused word when that word is identified exactly in both voices' timings,
 * else the old voice resumes and hands over later.
 *
 * Until now this was a second controller of Read Aloud's, built behind the
 * manager's back and made to play by moving sixteen of its private fields
 * (read-aloud/voice-switch.ts). Here the new voice's clips are a second
 * ClipStore of the session, and taking over is the session swapping its
 * voice and clips; the manager is then told of the new voice through its
 * own selection (`commit`), and its rebuild of the controller carries on
 * (session.ts `bind`).
 */

import { inspectWordHandoff, pausedWordHandoff, type WordBoundary } from '../voice-switch';
import { ClipError, ClipStore } from './clips';
import type { SessionDeps } from './session';
import type { EngineSession } from './session';
import type { EngineClip, EngineSegment, EngineVoice } from './types';

export type VoiceNotice = 'preparing' | 'ready' | 'cancelled' | 'selected' | 'failed' | 'unavailable';

/** Picks within this long of each other are one switch. */
export const HANDOFF_COALESCE_MS = 120;
/** How often the preparation looks at where playback is. */
export const HANDOFF_POLL_MS = 25;
/** One request of the new voice's audio. */
export const HANDOFF_REQUEST_MS = 60_000;
class HandoffRequestTimeout extends Error {}
/** The whole switch, while not paused. */
export const HANDOFF_SWITCH_MS = 120_000;
/** A word boundary must lie at least this far ahead on the audio clock, in seconds. */
export const HANDOFF_LEAD_SECONDS = 0.04;
/** How many sentences ahead the new voice is prepared when it cannot catch the current one. */
export const HANDOFF_AHEAD = 8;
/**
 * The next sentence is expected within this many times the slowest request
 * of the preparation, plus the padding (issue #226; the padding is Read
 * Aloud's `LATENCY_PADDING_MS`, prefetch.ts).
 */
export const HANDOFF_NEXT_MARGIN = 1.25;
export const HANDOFF_NEXT_PADDING_MS = 250;
/** How long a suspended output may take to run again. */
export const OUTPUT_OPEN_MS = 3000;

export interface HandoffBoundary {
  kind: 'word' | 'sentence';
  index: number;
  offset: number;
  charStart: number;
  from: string;
  to: string;
}

export interface AudioReady {
  index: number;
  elapsedMs: number;
  playingIndex: number;
  progress: number;
  oldTimings: number;
  newTimings: number;
}

/** What `diagnostics.voiceSwitch()` reports of a reader's switches. */
export interface HandoffReport {
  pending: string | null;
  stage: string;
  prepared: number[];
  last: HandoffBoundary | null;
  wordDecision: string | null;
  audioReady: AudioReady[];
  /** The sentence the reading last waited at for the new voice (issue #163). */
  waitedAt?: number | null;
  /** Requests the old voice's clips made since the switch began: none, by issue #163. */
  oldRequests?: number;
  /** The most requests of the preparation open at once: the prefetch's requests at once (issue #226). */
  atOnce?: number;
  /** The longest a request of the preparation took, in ms: what the next sentence is expected in (issue #226). */
  slowestMs?: number;
}

export interface HandoffOptions {
  target: EngineVoice;
  textEdit?: boolean;
  /**
   * The manager's own selection of the new voice, made once the new voice
   * has the reading; false when the manager did not take it (its rebuild
   * left no controller of the Engine's).
   */
  commit(): boolean | void;
  /** What else calls the switch off: the manager's voice or voice list moved under it. */
  valid?(): boolean;
  notice(kind: VoiceNotice): void;
  /** Aborts the preparation's requests when the switch is called off. */
  abort?: { signal: unknown; abort(): void } | null;
  /** Written as the switch goes, for the diagnostics. */
  report: HandoffReport;
}

export class Handoff<Clip extends EngineClip> {
  readonly ready = new Set<number>();
  readonly store: ClipStore<Clip>;
  private segments: ArrayLike<EngineSegment>;
  private readonly originalVoice: string;
  private readonly rate: number;
  private readonly started: number;
  private deadline: number;
  /** The sentences being asked for now, as many at once as the prefetch's requests at once (issue #226). */
  private readonly loads = new Set<number>();
  /** The longest a request of this preparation took, in ms. */
  private slowest = 0;
  private loadedFirst = false;
  /** A page check can still be pending when a Skip changes the landing. */
  private landingRevision = 0;
  private missed = 0;
  private sentenceOnlyIndex: number | null = null;
  /** The sentence the reading waits at for this voice (issue #163). */
  private waitingAt: number | null = null;
  private readonly oldStore: ClipStore<Clip> | null;
  private readonly oldRequestsAtStart: number;
  private noticeReady = false;
  private resumePending = false;
  private timer: unknown = null;
  private armed: unknown = null;
  private done = false;

  constructor(
    private readonly session: EngineSession<Clip>,
    private readonly deps: SessionDeps<Clip>,
    private readonly options: HandoffOptions,
  ) {
    this.segments = session.segments!;
    this.originalVoice = session.voice!.id;
    this.rate = session.speed;
    this.started = deps.clock.now();
    this.deadline = this.started + HANDOFF_SWITCH_MS;
    this.oldStore = session.store;
    this.oldRequestsAtStart = session.store?.requests ?? 0;
    this.store = new ClipStore<Clip>({
      segments: this.segments,
      omitted: session.notePages?.omitted,
      readabilityChanged: (store, index) => session.clipReadabilityChanged(store, index),
      voice: options.target,
      clock: deps.clock,
      fetch: (segment, voice, signal, hooks, submitted) => deps.fetch(segment, voice, signal, submitted, hooks),
      copyTimings: deps.copyTimings,
      maySubmit: () => this.valid(),
      held: deps.held,
      decode: (audio) => deps.audio.decode(audio),
      discard: deps.discard,
      signal: options.abort?.signal,
    });
  }

  get target(): EngineVoice {
    return this.options.target;
  }

  get textEdit(): boolean { return this.options.textEdit === true; }

  get pending(): boolean {
    return !this.done;
  }

  /** The voices the switch is between, which the reading guard must not take away (issue #121). */
  get voices(): string[] {
    return [this.originalVoice, this.options.target.id];
  }

  begin(): void {
    this.options.notice('preparing');
    // A quick run of key presses is one switch: nothing is requested before this
    this.timer = this.deps.clock.setTimeout(() => this.poll(), HANDOFF_COALESCE_MS);
  }

  /** The same voice picked again: the preparation goes on, with the newest selection. */
  retarget(commit: () => void): void {
    this.options.commit = commit;
  }

  valid(): boolean {
    const s = this.session;
    if (this.done || s.handoff !== this || s.ended || s.segments !== this.segments) return false;
    if (s.voice?.id !== this.originalVoice || s.speed !== this.rate) return false;
    try {
      return this.options.valid?.() ?? true;
    } catch (e) {
      this.deps.log?.(e);
      return false;
    }
  }

  // ---- Preparing ------------------------------------------------------------

  private poll(): void {
    this.timer = null;
    try {
      if (!this.valid()) {
        this.cancel();
        return;
      }
      this.updatePausedNotice();
      this.noteOldRequests();
      const now = this.deps.clock.now();
      if (this.session.waitsForPlay) this.deadline = now + HANDOFF_SWITCH_MS;
      if (now > this.deadline) {
        this.fail(new Error('OpenReader: no prepared handoff boundary was reached'));
        return;
      }
      if (this.waitingAt !== null && this.waitingAt !== this.session.position) this.waitingAt = null;
      // Playing Skips may move again before the debounce ends. Keep the pick
      // and any prepared audio, but ask only for the final landing (#425).
      const free = !this.session.skipPending && this.loads.size < this.width();
      if (!this.loadedFirst) {
        // After a skip or a jump too: the sentence where the reading is, once a request is free
        if (free) {
          this.loadedFirst = true;
          this.ask(this.session.position);
        }
      } else if (this.waitingAt !== null) {
        // A speculative request can fail after playback starts waiting for it.
        if (!this.session.waitsForPlay && this.textEdit && this.store.prefetchFailed(this.waitingAt)) {
          this.commit('sentence', this.waitingAt, 0, 0);
          return;
        }
        // The reading waits for this voice: its sentence, before anything ahead
        if (free && !this.ready.has(this.waitingAt) && !this.loads.has(this.waitingAt)) this.ask(this.waitingAt);
      } else if (!this.session.waitsForPlay && !this.armWord() && free) {
        // Only a moving reading can outrun preparation. While paused, a
        // failed neighboring load must stay optional until Play or Skip (#480).
        const position = this.session.position;
        let future = false;
        for (const index of this.ready) if (index > position) future = true;
        for (const index of this.loads) if (index > position) future = true;
        const awaitingTransition = this.ready.has(position) && this.session.currentIndex !== position;
        if (!future && !awaitingTransition) {
          const index = Math.min(this.lastIndex(), position + Math.min(HANDOFF_AHEAD, this.missed + 1));
          if (index > position && !this.ready.has(index) && !this.loads.has(index)) {
            this.options.report.stage = 'sentence';
            this.ask(index);
          }
        }
      }
      if (!this.done) this.timer = this.deps.clock.setTimeout(() => this.poll(), HANDOFF_POLL_MS);
    } catch (e) {
      this.fail(e);
    }
  }

  /** How many sentences the preparation asks for at once: the prefetch's requests at once (issue #226). */
  private width(): number {
    const requests = Math.floor(Number(this.session.prefetchSettings().requests));
    return Number.isFinite(requests) && requests >= 1 ? requests : 1;
  }

  /** The last sentence the reading reaches. */
  private lastIndex(): number {
    const last = this.segments.length - 1;
    const forward = this.session.forwardStopIndex;
    return Math.min(last, forward === null ? last : forward - 1);
  }

  /** Ask for sentence `index`, and for the ones after it while requests are free, up to the width from it (issue #226). */
  private ask(index: number): void {
    const width = this.width();
    let count = 0;
    for (let i = index; i <= this.lastIndex() && count < width && this.loads.size < width; i++) {
      if (this.session.notePages?.omitted(i)) continue;
      count++;
      // A poll can ask for a future sentence as its first load. An unchanged
      // Prefetch failure still waits for the actual landing (#421).
      const landing = this.session.landing && i === this.session.position;
      if (this.textEdit && !landing) {
        if (this.store.prefetchFailed(i)) continue;
        // A partial reversal can keep the original clip alongside corrected
        // sentences. Never arm a word cut from that clip back to itself (#421).
        if (i === this.session.position && i === this.session.currentIndex && this.store.cached(i) === this.session.clip) continue;
      }
      // The first readable sentence is primary even when the requested
      // index was omitted. Otherwise every poll retries it as optional.
      if (!this.ready.has(i) && !this.loads.has(i)) void this.load(i, count > 1);
    }
  }

  refreshSpeech(indices: ReadonlySet<number>): void {
    this.disarm();
    this.loadedFirst = false;
    for (const index of indices) this.ready.delete(index);
    this.store.forget(indices);
  }

  forget(indices: ReadonlySet<number>): void {
    if (indices.has(this.session.position)) {
      this.disarm();
      if (this.session.isPlaying) this.sentenceOnlyIndex = this.session.position;
    }
    for (const index of indices) this.ready.delete(index);
    this.store.forget(indices);
  }

  /**
   * Prepare sentence `index`. A failure fails the switch, except for a
   * sentence asked for beside the one needed first (`beside`), which the
   * prefetch or playback asks for again when the reading gets there.
   */
  private async load(index: number, beside = false): Promise<void> {
    if (this.loads.has(index) || !this.valid()) return;
    this.loads.add(index);
    const report = this.options.report;
    report.atOnce = Math.max(report.atOnce ?? 0, this.loads.size);
    const asked = this.deps.clock.now();
    let speechRevision: number | undefined;
    const ahead = this.textEdit && index !== this.session.position;
    const landing = this.landingRevision;
    try {
      const pages = this.session.notePages;
      const checking = pages?.prepare(index, false);
      if (checking) await checking;
      if (!this.valid() || landing !== this.landingRevision || pages?.omitted(index)) return;
      speechRevision = this.store.revision(index);
      const request = ahead ? this.store.prepareAhead(index) : this.store.get(index);
      if (!request) return;
      await this.within(request, HANDOFF_REQUEST_MS, 'OpenReader: preparing the next voice timed out');
      if (!this.valid()) return;
      this.slowest = Math.max(this.slowest, this.deps.clock.now() - asked);
      report.slowestMs = this.slowest;
      if (!this.session.waitsForPlay) await this.openOutput();
      if (!this.valid()) return;
      if (pages?.omitted(index) || this.store.revision(index) !== speechRevision) return;
      this.ready.add(index);
      report.prepared = [...this.ready];
      const observed: AudioReady = {
        index,
        elapsedMs: this.deps.clock.now() - this.started,
        playingIndex: this.session.position,
        progress: this.session.currentPlaybackTime(),
        oldTimings: Number(this.session.timings?.length ?? 0),
        newTimings: Number(this.store.timings.get(index)?.length ?? 0),
      };
      report.audioReady.push(observed);
      if (report.audioReady.length > 8) report.audioReady.shift();
      this.deps.debug?.(
        `voice audio ready: segment ${index}, ${observed.elapsedMs} ms, playing ${observed.playingIndex} at ${observed.progress}, timings ${observed.oldTimings}/${observed.newTimings}`,
      );
      this.missed = Math.max(this.missed, this.session.position - index);
      if (this.waitingAt === index && this.session.position === index && !this.session.waitsForPlay) {
        // The reading waited for this: the new voice takes the sentence from its start
        this.waitingAt = null;
        this.commit('sentence', index, 0, 0);
        return;
      }
      // Audio is here: the first safe word boundary is armed at once, not at the next look
      this.armWord();
      this.updatePausedNotice();
    } catch (e) {
      if (speechRevision !== undefined && this.store.revision(index) !== speechRevision) return;
      if (e instanceof ClipError && e.stage === 'withdrawn') {
        if (index === this.session.position) this.loadedFirst = false;
        return;
      }
      // An abandoned request cannot undo a ready destination. Keep the
      // request deadline for a stalled switch and the separate output bound.
      if (landing !== this.landingRevision && index !== this.session.position) {
        if (e instanceof ClipError || (e instanceof HandoffRequestTimeout && this.ready.has(this.session.position))) return;
      }
      if (beside || ahead) this.deps.debug?.(`voice audio not prepared: segment ${index}: ${String(e)}`);
      else this.fail(e);
    } finally {
      this.loads.delete(index);
      // The replacement could not take this slot while the obsolete request
      // was settling. Recheck the window even if a later sentence is ready.
      if (speechRevision !== undefined && this.store.revision(index) !== speechRevision
        && (this.textEdit || index === this.session.position)) {
        this.loadedFirst = false;
      }
    }
  }

  // ---- At a word, playing ---------------------------------------------------

  /** Arm the cut at the first word boundary both voices time far enough ahead; true while one is armed. */
  private armWord(): boolean {
    const s = this.session;
    const report = this.options.report;
    if (s.waitsForPlay) return false;
    const index = s.position;
    if (this.sentenceOnlyIndex === index) {
      report.wordDecision = 'paused-sentence-fallback';
      return false;
    }
    if (this.armed !== null && this.armed !== s.playingSource) this.disarm();
    if (this.armed !== null) return true;
    if (!this.ready.has(index)) {
      report.wordDecision = 'audio-not-ready-for-current-segment';
      return false;
    }
    if (s.currentIndex !== index || !s.isPlaying) {
      report.wordDecision = 'old-source-not-playing';
      return false;
    }
    if (!s.playingSource || !this.deps.audio.running()) {
      report.wordDecision = 'old-output-not-running';
      return false;
    }
    const progress = s.currentPlaybackTime();
    const decision = inspectWordHandoff(
      String(this.segments[index]?.text ?? ''),
      s.timings,
      this.store.timings.get(index),
      progress + this.rate * HANDOFF_LEAD_SECONDS,
      Number(s.clip?.duration),
      Number(this.store.clips.get(index)?.duration),
    );
    report.wordDecision = decision.reason;
    const boundary = decision.boundary;
    if (!boundary) return false;
    // The clock that plays the old clip, mapped back from its unstretched time
    const when = s.clipStartedAt + (boundary.end - s.clipOffset) / s.clipRate;
    if (!Number.isFinite(when) || when - this.deps.audio.now() < HANDOFF_LEAD_SECONDS) {
      report.wordDecision = 'boundary-too-close';
      return false;
    }
    if (!this.nextInTime(index, when, boundary.offset)) {
      report.wordDecision = 'next-sentence-late';
      return false;
    }
    let armed: unknown = null;
    armed = s.cutAt(when, () => this.cut(armed, index, boundary));
    if (armed === null) return false;
    this.armed = armed;
    report.stage = 'word';
    return true;
  }

  /**
   * Whether the sentence after `index` can be in before the new voice's
   * clip, cut in at its `offset` at context time `when`, runs out (issue
   * #226): in hand, or expected by then — a whole request from now when
   * it is on its way, or from the cut, when the prefetch asks for it. On
   * its way earns no credit: on a server that makes one at a time it waits
   * behind the sentence asked with it, and a cut that counted the wait as
   * progress left the next sentence late (measured, issue #226).
   */
  private nextInTime(index: number, when: number, offset: number): boolean {
    let next = index + 1;
    while (next <= this.lastIndex() && this.session.notePages?.omitted(next)) next++;
    if (next > this.lastIndex() || this.ready.has(next)) return true;
    const untilCut = (when - this.deps.audio.now()) * 1000;
    const neededIn = untilCut + ((Number(this.store.clips.get(index)?.duration) - offset) / this.rate) * 1000;
    const expected = this.slowest * HANDOFF_NEXT_MARGIN + HANDOFF_NEXT_PADDING_MS;
    return (this.loads.has(next) ? expected : untilCut + expected) <= neededIn;
  }

  /** The old voice has played up to the boundary. */
  private cut(armed: unknown, index: number, boundary: WordBoundary): void {
    this.armed = null;
    const s = this.session;
    if (!this.valid() || s.playingSource !== armed) {
      this.cancel();
      // Called off between the last look and the cut: the old voice reads on from that word's end
      if (!s.ended && !s.waitsForPlay && s.playingSource === armed) s.continueFrom(boundary.end);
      return;
    }
    this.commit('word', index, boundary.offset, boundary.charStart);
  }

  private disarm(): void {
    const armed = this.armed;
    this.armed = null;
    if (armed !== null) this.session.uncut(armed);
  }

  // ---- At a sentence --------------------------------------------------------

  private canTakeSentence(index: number): boolean {
    // A text edit keeps the same Voice. Use the foreground retry path for
    // a failed Prefetch so a second failure cannot send the same speech
    // through the old store as a fallback (#421).
    return this.ready.has(index) || (this.textEdit && this.store.prefetchFailed(index));
  }

  /**
   * The session is about to speak segment `index`: the new voice takes it
   * when it has its audio — a sentence started afresh, not the old voice's
   * clip resumed, unless a skip or a jump landed on it.
   */
  sentenceStart(index: number): boolean {
    const s = this.session;
    if (!this.valid() || s.waitsForPlay || !this.canTakeSentence(index) || (s.currentIndex === index && !s.landing)) return false;
    return this.commit('sentence', index, 0, 0);
  }

  /**
   * The old voice has no audio for segment `index` and asks for none
   * (issue #163): the reading waits there, and the new voice takes the
   * sentence from its start once its audio is in.
   */
  waitAt(index: number): void {
    if (!this.valid()) {
      this.cancel();
      return;
    }
    const report = this.options.report;
    report.waitedAt = index;
    if (this.ready.has(index) && !this.session.waitsForPlay) {
      this.commit('sentence', index, 0, 0);
      return;
    }
    this.waitingAt = index;
    report.stage = 'waiting';
    // Not inside the first 120 ms: a quick run of picks still asks for one voice only
    if (this.loadedFirst && !this.loads.has(index) && this.loads.size < this.width()) this.ask(index);
  }

  // ---- At a skip or a jump --------------------------------------------------

  /** The same sentences, rebuilt as new objects (session.ts `bind`): the prepared clips stay, by index. */
  rebase(segments: ArrayLike<EngineSegment>): void {
    this.segments = segments;
    this.store.rebase(segments);
  }

  /** A skip or a jump moved the reading (issue #163): the preparation starts over where it landed. */
  moved(): void {
    if (this.done) return;
    this.landingRevision++;
    if (this.textEdit) this.store.withdrawUnsent();
    else this.store.leavePosition();
    this.disarm();
    this.loadedFirst = false;
    this.missed = 0;
    this.sentenceOnlyIndex = null;
    this.waitingAt = null;
    this.options.report.stage = 'preparing';
  }

  // ---- Paused ---------------------------------------------------------------

  private pausedBoundary(): WordBoundary | null {
    const s = this.session;
    const index = s.position;
    // Even a Skip back to the paused index is a fresh sentence start (#483).
    if (!this.valid() || !s.waitsForPlay || s.landing || !this.ready.has(index) || s.currentIndex !== index) return null;
    return pausedWordHandoff(
      String(this.segments[index]?.text ?? ''),
      s.timings,
      this.store.timings.get(index),
      s.currentPlaybackTime(),
      Number(s.clip?.duration),
      Number(this.store.clips.get(index)?.duration),
    );
  }

  private updatePausedNotice(): void {
    const s = this.session;
    if (!this.valid() || !s.waitsForPlay) return;
    // Play continues with the new voice: at the paused word, or from the start of the sentence it will speak
    const ready = !!this.pausedBoundary() || (this.ready.has(s.position) && (s.currentIndex !== s.position || s.landing));
    if (ready === this.noticeReady) return;
    this.noticeReady = ready;
    this.options.notice(ready ? 'ready' : 'preparing');
  }

  /** The manager's `pause`, with a switch pending: `proceed` pauses. */
  pause(proceed: () => void): void {
    this.resumePending = false;
    this.disarm();
    proceed();
    this.updatePausedNotice();
  }

  /** The manager's `play`, with a switch pending: `proceed` plays, after the new voice has taken the paused word if it can. */
  play(proceed: () => void): void {
    const s = this.session;
    if (this.valid() && s.waitsForPlay && this.ready.has(s.position) && !this.deps.audio.running()) {
      if (!this.resumePending) {
        this.resumePending = true;
        this.openOutput().then(
          () => {
            if (!this.valid() || !this.resumePending) return;
            this.resumePending = false;
            this.resumePrepared();
            proceed();
          },
          (error: unknown) => {
            if (!this.valid() || !this.resumePending) return;
            this.fail(error);
            proceed();
          },
        );
      }
      return;
    }
    this.resumePrepared();
    proceed();
  }

  resumePrepared(): void {
    const s = this.session;
    const index = s.position;
    if (!this.valid() || !s.waitsForPlay || !this.ready.has(index) || !this.deps.audio.running()) return;
    const boundary = this.pausedBoundary();
    // Never jump over an unaligned word to reach a later usable cut
    if (!boundary) {
      this.sentenceOnlyIndex = index;
      return;
    }
    this.options.report.wordDecision = 'paused-word-boundary';
    this.commit('word', index, boundary.offset, boundary.charStart);
  }

  // ---- Taking over ----------------------------------------------------------

  private commit(kind: HandoffBoundary['kind'], index: number, offset: number, charStart: number): boolean {
    const s = this.session;
    const ready = kind === 'sentence' ? this.canTakeSentence(index) : this.ready.has(index);
    if (!this.valid() || !ready || s.position !== index) {
      this.cancel();
      return false;
    }
    return this.handOver(kind, index, offset, charStart, () => s.takeOver(this.options.target, this.store, index, offset));
  }

  /** The switch is made: `take` gives the session the new voice, then the manager is told. */
  private handOver(kind: HandoffBoundary['kind'], index: number, offset: number, charStart: number, take: () => void): boolean {
    const last: HandoffBoundary = { kind, index, offset, charStart, from: this.originalVoice, to: this.options.target.id };
    const report = this.options.report;
    this.finish('committed');
    report.last = last;
    this.deps.debug?.(`voice handoff ${kind}: ${last.from} -> ${last.to}, segment ${index}, char ${charStart}, offset ${offset}`);
    take();
    let taken = true;
    try {
      // The manager's own selection: its rebuild of the controller carries on (session.ts bind)
      taken = this.options.commit() !== false;
    } catch (e) {
      this.deps.log?.(e);
      taken = false;
    }
    if (!taken) {
      report.stage = 'failed';
      this.deps.log?.(new Error('OpenReader: the manager did not take the new voice'));
      this.options.notice('failed');
      return true;
    }
    this.watchStart();
    return true;
  }

  /** "Selected" once the new voice is heard, or at once while paused; "failed" if it has not started by the deadline. */
  private watchStart(): void {
    const target = this.options.target.id;
    const check = (): void => {
      const s = this.session;
      if (s.ended || s.voice?.id !== target || (s.handoff !== null && s.handoff !== this)) {
        this.options.notice('cancelled');
        return;
      }
      // Paused, the new voice is selected and Play reads in it: nothing to wait for (issue #154)
      if (s.waitsForPlay || (s.isPlaying && this.deps.audio.running())) {
        this.options.notice('selected');
        return;
      }
      if (this.deps.clock.now() > this.deadline) {
        this.options.report.stage = 'failed';
        this.deps.log?.(new Error('OpenReader: the new voice did not start'));
        this.options.notice('failed');
        return;
      }
      this.deps.clock.setTimeout(check, HANDOFF_POLL_MS);
    };
    // The new voice's clip starts once its (cached) clip is handed over, a microtask on
    this.deps.clock.setTimeout(check, 0);
  }

  // ---- Ending ---------------------------------------------------------------

  cancel(): void {
    if (this.done) return;
    this.finish('cancelled');
    this.options.notice('cancelled');
  }

  fail(error: unknown): void {
    if (this.done) return;
    this.finish('failed');
    this.deps.log?.(error);
    this.options.notice('failed');
  }

  private finish(stage: string): void {
    this.noteOldRequests();
    this.done = true;
    this.options.report.stage = stage;
    this.options.report.pending = null;
    if (this.timer !== null) {
      this.deps.clock.clearTimeout(this.timer);
      this.timer = null;
    }
    this.disarm();
    const active = this.session.handoff === this;
    if (active) this.session.handoff = null;
    if (stage !== 'committed') {
      try {
        this.options.abort?.abort();
      } catch (e) {
        this.deps.log?.(e);
      }
      // A reading that waited for this voice has the old one ask
      if (active) this.session.handoffEnded(this);
      if (this.store !== this.session.store) this.store.close();
    }
  }

  private noteOldRequests(): void {
    if (this.oldStore) this.options.report.oldRequests = this.oldStore.requests - this.oldRequestsAtStart;
  }

  // ---- Small things ---------------------------------------------------------

  private async openOutput(): Promise<void> {
    if (this.deps.audio.running()) return;
    this.deps.audio.resume();
    const until = this.deps.clock.now() + OUTPUT_OPEN_MS;
    while (!this.deps.audio.running()) {
      if (this.deps.clock.now() >= until) throw new Error('OpenReader: the new voice audio output is blocked');
      await new Promise<void>((resolve) => this.deps.clock.setTimeout(resolve, HANDOFF_POLL_MS));
    }
  }

  private within<T>(job: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = this.deps.clock.setTimeout(() => reject(new HandoffRequestTimeout(message)), ms);
      job.then(
        (value) => {
          this.deps.clock.clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          this.deps.clock.clearTimeout(timer);
          reject(error);
        },
      );
    });
  }
}
