/**
 * The Engine in Zotero (issue #133, ADR 0005): every voice of the Player
 * plays on the plugin's own engine, behind Read Aloud's manager.
 *
 * The manager builds its engine in one place: `_createController` asks the
 * selected voice for a controller (reader.js 82653-82718). The plugin's
 * Voice catalog builds reader-realm voices implementing that contract
 * without running native discovery (#261). The same `getController`
 * hook covers older native voice objects on a reader carried across an
 * update. Both answer with a controller of the tab's session
 * (controller.ts, core/engine/session.ts).
 *
 * Three more shadows, on the manager's prototype, per tab:
 *
 * - `activeTimestamp`, the getter the word highlight is drawn from
 *   (82229-82235, via `_computeActiveWordSourcePosition`, 83939): it
 *   answers null unless the controller is an `instanceof
 *   RemoteReadAloudController` (82230). For the Engine's controller the
 *   shadow answers what the getter would, without that test.
 * - `setSegments`, the public call a session's first controller follows
 *   (84074, 82543-82549): the voice prototype is reached from a live voice
 *   only, and on a tab's first open the voice list lands a microtask before
 *   the manager activates, so it is patched here, just in time.
 * - `repositionTo`, the public jump (82621-82628): the controller it builds
 *   starts where it was told, never carrying on.
 *
 * Everything else the reader does with reading state goes through the
 * manager, not the controller, so Segmentation, the Highlight, the Follow
 * and the Position carry on as Zotero's (ADR 0005, "The seam").
 *
 * A session outlives the controllers: the manager destroys and rebuilds its
 * controller whenever a voice is applied, and a rebuild onto the same voice
 * over the same segments carries on mid-sentence (#75). A destroyed
 * controller no other follows within the task ends the session: the sound
 * stops and the tab's AudioContext closes.
 *
 * A plugin update pauses the reading (a departure settled 2026-09-23): at
 * shutdown the manager is paused at the active segment and left holding a
 * retired controller, and the successor, at its attach, has the manager
 * build a controller of its own there, paused (`adopt`); Play carries on
 * from that segment with the new version.
 */

import { createReadingSections } from '../reading-sections';
import type { AudioRequestOptions } from '../remote-interface';
import type { RemainingSnapshot } from '../../core/engine/session';
import type { PauseSettings } from '../../core/engine/gap';
import type { PrefetchSettings } from '../../core/engine/prefetch';
import { EngineSession, type PlaybackNotice } from '../../core/engine/session';
import type { EngineClock, EngineSegment, EngineVoice, FetchResult, WordTiming } from '../../core/engine/types';
import { createProtoPatches } from '../proto-patches';
import { ownerOf } from '../system-voices';
import type { CatalogVoice, VoiceCatalogSnapshot } from '../voice-catalog';
import { createPdfFootnotes } from '../pdf-footnotes';
import type { NoteChoices } from '../epub-footnotes';
import { createAudioOutput, type AudioOutput, type DecodedClip } from './audio-output';
import { createEngineController, type EngineController } from './controller';

type AnyFn = (...args: any[]) => any;

/** What a tab's fetch needs of the voice: the reader's own, whose `impl` the interface is asked with. */
export interface TabVoice extends EngineVoice {
  readonly reader: any;
}

/**
 * A Zotero voice Zotero will not read for its account (issue #140): its
 * credits used up — as Zotero said, or as the Engine knew and never asked
 * — or Zotero's daily limit. The plugin switches the tier off or reminds
 * (read-aloud/zotero-refusals.ts).
 */
export interface ZoteroRefusal {
  code: 'quota-exceeded' | 'daily-limit-exceeded';
  tier: 'standard' | 'premium';
  /** The voice's time left as the plugin knew it: 0 or less when it never asked; null unknown. */
  minutes: number | null;
}

/** The plugin's composite interface of one reader (remote-interface.ts), called on the plugin's side. */
export interface SegmentAudioSource {
  /** With `held`, only audio the interface already has: no provider is asked (issue #163). */
  adoptPreparation?(signal: AbortSignal): void;
  getAudio(segment: unknown, voice: unknown, options?: AudioRequestOptions): Promise<any>;
  /** Drop a cached answer whose audio would not decode (remote-interface.ts). */
  forget?(segment: unknown, voice: unknown): Promise<void>;
}

export interface EngineDeps {
  /** Opt in only on hosts where the Engine may query the output device (#691). */
  useOutputLatency?: boolean;
  beforeSkip?(reader: unknown): void;
  followSkip?(reader: unknown): void;
  /** Whether an unfinished start still matches the saved Document voice on update. */
  canAdoptStart?(reader: unknown, id: string, language: string): boolean;
  pdfChoices?(): NoteChoices;
  exportFunction(fn: AnyFn, target: object): AnyFn;
  waiveXrays<T>(value: T): T;
  isDead(value: unknown): boolean;
  /** `Components.utils.cloneInto(value, target)`. */
  cloneInto<T>(value: T, target: unknown): T;
  /** A copy of a reader Float32Array on the plugin's side. */
  toLocal(value: Float32Array): Float32Array;
  /** The interface built for this reader, which fetches every voice's audio as Read Aloud's engine had it fetched. */
  audioSource(reader: unknown): SegmentAudioSource | null;
  /** Whether a voice id is one of the plugin's (voice-catalog.ts decodeVoiceId). */
  isPluginVoice(id: string): boolean;
  /** The pane's pause settings, read at every sentence boundary. */
  pauses(): PauseSettings;
  /** The pane's prefetch numbers, read at every start, for every voice (issue #166); absent, Read Aloud's own. */
  prefetch?(): PrefetchSettings;
  /** The volume pref, in percent. */
  volume(): number;
  /** The playback notice of a reader (ui/voice-notice.ts). */
  notice(reader: unknown, kind: PlaybackNotice): void;
  /**
   * Zotero refused a Zotero voice for its account (issue #140): when the
   * reading's own voice fails playback — not at a prefetch, so the
   * sentence being heard is not cut — or at once for a voice being
   * switched to, whose switch fails while the old voice reads on.
   */
  refused?(reader: unknown, refusal: ZoteroRefusal): void;
  error(e: unknown): void;
  debug?(message: string): void;
  /** Injected by the tests; timers and Date.now otherwise. */
  clock?: EngineClock;
  /** Injected by the tests; a resolved promise's `then` otherwise. */
  microtask?(fn: () => void): void;
}

/** One reader tab. */
interface Tab {
  pdfNotes?: ReturnType<typeof createPdfFootnotes>;
  reader: any;
  manager: any;
  window: any;
  session: EngineSession<DecodedClip>;
  audio: AudioOutput;
  controller: EngineController | null;
  /** Set around `repositionTo`: the controller it builds starts where told. */
  jump: boolean;
  /** Continuous speech between explicit landings, independent of controller rebuilds. */
  followRun: number;
  stats: { controllers: number; carriedOn: number; started: number; ended: number; adopted: number; late: number; fallbacks: number };
}

export interface EngineReport {
  attached: boolean;
  hooks: { getController: boolean; activeTimestamp: boolean; setSegments: boolean; repositionTo: boolean };
  controller: { ours: boolean; live: boolean } | null;
  session: Record<string, unknown> | null;
  audio: ReturnType<AudioOutput['inspect']> | null;
  stats: Tab['stats'] | null;
}

export interface Engine {
  /** Patch the reader's manager and voices, and take over a reading someone else's controller holds; true once attached. Idempotent. */
  attach(reader: unknown): boolean;
  /** The reader's tab is closing: stop its sound. */
  detach(reader: unknown): void;
  /** Whether a controller the manager holds is the Engine's. */
  owns(controller: unknown): boolean;
  /** The session of a reader, for the handoff and the diagnostics. */
  session(reader: unknown): EngineSession<DecodedClip> | null;
  /** Materialize the plugin's already discovered voices for the reader, without running Zotero's discovery. */
  catalogVoices(reader: unknown, snapshot: VoiceCatalogSnapshot): any[] | null;
  /** A reader's voice as the Engine plays it. */
  voiceOf(voice: any): TabVoice;
  /** Whether the reader's manager holds a live controller of the Engine's. */
  bound(reader: unknown): boolean;
  /** Move every tab's volume. */
  setVolume(level: number): void;
  remainingTime(reader: unknown): RemainingSnapshot;
  inspect(reader: unknown): EngineReport;
  patchCounts(): { total: number; live: number };
  /**
   * Stop: pause every reading at its segment, silence every tab, put
   * every prototype back. `handBack` (a disable or uninstall) then has each
   * paused manager build a controller of Zotero's own, so Play works
   * without the plugin; an update leaves that to the successor.
   */
  dispose(options?: { handBack?: boolean }): void;
}

const defaultClock: EngineClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The prototype in `obj`'s chain that owns the accessor `name`. */
function accessorOwnerOf(obj: unknown, name: string): any {
  let proto = obj && typeof obj === 'object' ? Object.getPrototypeOf(obj) : null;
  for (let depth = 0; depth < 8 && proto && proto !== Object.prototype; depth++) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (descriptor) return typeof descriptor.get === 'function' ? proto : null;
    proto = Object.getPrototypeOf(proto);
  }
  return null;
}

const ACCOUNT_CODES: ReadonlySet<string> = new Set(['quota-exceeded', 'daily-limit-exceeded']);

/** Zotero's tier of a reader's voice (`RemoteReadAloudVoice.tier`), null for any other voice or a dead one. */
function zoteroTierOf(readerVoice: any): ZoteroRefusal['tier'] | null {
  try {
    const tier = readerVoice?.tier;
    return tier === 'standard' || tier === 'premium' ? tier : null;
  } catch {
    return null;
  }
}

/**
 * A Zotero voice's own `minutesRemaining`: the tier's credits over its
 * price (reader.js 39256-39263), fed by the voice list and the manager's
 * minute-by-minute credits request; null when unknown.
 */
function minutesOf(readerVoice: any): number | null {
  try {
    const minutes = readerVoice?.minutesRemaining;
    return typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : null;
  } catch {
    return null;
  }
}

/** Whether the plugin already knows a Zotero voice has nothing left: then Zotero is not asked at all (issue #140). */
function usedUp(readerVoice: any): boolean {
  const minutes = minutesOf(readerVoice);
  return minutes !== null && minutes <= 0;
}

export function createEngine(deps: EngineDeps): Engine {
  const estimateErrors = new WeakSet<object>();
  const patches = createProtoPatches({ exportFunction: deps.exportFunction, isDead: deps.isDead, error: deps.error });
  const clock = deps.clock ?? defaultClock;
  const microtask = deps.microtask ?? ((fn: () => void) => void Promise.resolve().then(fn));
  const waive = <T>(value: T): T => (value && (typeof value === 'object' || typeof value === 'function') ? deps.waiveXrays(value) : value);
  const alive = (value: unknown): boolean => {
    try {
      return !!value && !deps.isDead(value);
    } catch {
      return false;
    }
  };
  /** Per manager, so a tab's record dies with it. */
  const tabs = new WeakMap<object, Tab>();
  /** Every tab attached, for the volume and the dispose; pruned of the dead. */
  const all = new Set<Tab>();
  /** Every controller the Engine made, the reader-window object it hands out. */
  const controllers = new WeakSet<object>();
  const adapterVoices = new WeakMap<Tab, { proto: any; provider: any; credits: VoiceCatalogSnapshot['zotero']; voices: WeakMap<CatalogVoice, object> }>();
  let disposed = false;

  const managerOf = (reader: any): any => {
    try {
      return alive(reader) && alive(reader._internalReader) ? waive(reader._internalReader._readAloudManager) : null;
    } catch {
      return null;
    }
  };

  const tabOfReader = (reader: unknown): Tab | null => {
    const manager = managerOf(reader);
    return manager ? (tabs.get(manager) ?? null) : null;
  };

  const sectionFor = createReadingSections(clock, reader => !disposed && alive(tabOfReader(reader)?.window));

  function createTab(reader: any, manager: any, window: any): Tab {
    let session: EngineSession<DecodedClip> | null = null;
    const audio = createAudioOutput({
      useOutputLatency: deps.useOutputLatency === true,
      window: () => (alive(window) ? window : null),
      toWindow: (value, target) => deps.cloneInto(value, target),
      toLocal: deps.toLocal,
      exportFunction: deps.exportFunction,
      level: deps.volume,
      onStateChange: () => session?.outputChanged(),
      onDeviceChange: () => session?.deviceChanged(),
      error: deps.error,
    });
    const tab: Tab = {
      reader,
      manager,
      window,
      session: null as unknown as EngineSession<DecodedClip>,
      audio,
      controller: null,
      jump: false, followRun: 0,
      stats: { controllers: 0, carriedOn: 0, started: 0, ended: 0, adopted: 0, late: 0, fallbacks: 0 },
    };
    let refreshQueued = false;
    session = new EngineSession<DecodedClip>({
      clock,
      estimateAlive: () => !disposed && alive(tab.window),
      audio,
      adoptPreparation: signal => deps.audioSource(reader)?.adoptPreparation?.(signal as AbortSignal),
      copyTimings: times => deps.cloneInto(times, tab.window),
      fetch: (segment, voice, signal, onRequest, hooks) => {
        const options = { signal: signal as AbortSignal | undefined, onRequest, ...hooks };
        return fetchFor(tab, segment, voice as TabVoice, options);
      },
      held: async (segment, voice) => {
        // A cache hit bypasses the ordinary fetch hooks. Keep the Provider's
        // original offsets for later Replacement edits (#617).
        let rawTimings: ArrayLike<WordTiming> | undefined;
        const result = await fetchFor(tab, segment, voice as TabVoice, {
          held: true, onTimings: times => { rawTimings = times; },
        });
        return result.audio && rawTimings ? { ...result, rawTimings } : result;
      },
      discard: (segment, voice) => {
        const source = deps.audioSource(tab.reader);
        if (source?.forget) void source.forget(segment, (voice as TabVoice).reader.impl).catch(deps.error);
      },
      pauses: deps.pauses,
      prefetch: deps.prefetch,
      emit: (type, segment) => tab.controller?.dispatch(type, segment),
      waitingChanged: () => {
        // The reader builds a fresh snapshot; leave manager events and savedPosition alone.
        if (refreshQueued) return;
        refreshQueued = true;
        microtask(() => {
          refreshQueued = false;
          if (disposed || !tab.controller?.live || !alive(tab.window)) return;
          try { tab.reader._internalReader?._pushReadAloudToViews?.(); }
          catch (e) { deps.error(e); }
        });
      },
      beforeSkip: () => deps.beforeSkip?.(reader),
      skipped: () => {
        tab.followRun++;
        const controller = tab.controller;
        const segment = tab.session.currentSegment;
        // The manager publishes to the views in its already-queued microtask.
        microtask(() => {
          if (disposed || !controller?.live || tab.controller !== controller || !alive(tab.manager)) return;
          try { if (tab.session.currentSegment === segment) deps.followSkip?.(reader); }
          catch (e) { deps.error(e); }
        });
      },
      notice: (kind) => {
        try {
          deps.notice(tab.reader, kind);
        } catch (e) {
          deps.error(e);
        }
        // Playback failed on the reading's own voice: the refusal now counts (a prefetch's did not)
        if (kind === 'failed' && session?.voice && session.error) refused(tab, session.error, session.voice as TabVoice);
      },
      log: deps.error,
      debug: deps.debug,
    });
    tab.session = session;
    return tab;
  }

  function refused(tab: Tab, code: string, voice: TabVoice): void {
    const tier = zoteroTierOf(voice.reader);
    if (!tier || !ACCOUNT_CODES.has(code)) return;
    try {
      deps.refused?.(tab.reader, { code: code as ZoteroRefusal['code'], tier, minutes: minutesOf(voice.reader) });
    } catch (e) {
      deps.error(e);
    }
  }

  /**
   * A segment's audio, through the reader's interface: the plugin's
   * providers for its voices, Zotero's own call for Zotero's (ADR 0005);
   * `held`, only what the interface already has (issue #163).
   */
  async function fetchFor(tab: Tab, segment: EngineSegment, voice: TabVoice, options?: AudioRequestOptions): Promise<FetchResult> {
    const source = deps.audioSource(tab.reader);
    if (!source) return { audio: null, error: 'unknown' };
    // A window gone without Zotero's close (issue #143) ends no session: the prefetch's queue asks nobody for it (issues #116, #166)
    if (!alive(tab.window)) return { audio: null, error: 'unknown' };
    const held = options?.held;
    const switching = tab.session.handoff;
    // A held lookup asks nobody; otherwise a Zotero voice with nothing left is not asked for: the answer would be a refusal (issue #140)
    const result = !held && zoteroTierOf(voice.reader) && usedUp(voice.reader)
      ? { audio: null, error: 'quota-exceeded' }
      : await source.getAudio(segment, voice.reader.impl, { ...options, withDiscard: true });
    // A voice being switched to, not the reading's own: its switch fails, so the refusal counts at once
    if (!held && result?.error && switching?.pending && switching.target === voice
      && voice.id !== tab.session.voice?.id && tab.session.currentSegment === segment) {
      refused(tab, String(result.error), voice);
    }
    if (!alive(tab.window)) {
      // The tab closed while this was on its way: nothing is waiting for it (issue #116)
      tab.stats.late++;
      deps.debug?.('late audio dropped: its reader window was gone');
      return { audio: null, error: 'unknown' };
    }
    const timestamps = result?.timestamps;
    return {
      audio: result?.audio ?? null,
      discard: result?.discard,
      // The manager reads them in its own window (activeTimestamp): cloned in once, here
      timestamps: timestamps ? deps.cloneInto(timestamps, tab.window) : null,
      error: result?.error ?? null,
      // The text the voice was given (issue #237): a replacement edit asks again only where it differs
      speechText: typeof result?.speechText === 'string' ? result.speechText : null,
    } as FetchResult;
  }

  /** A reader's voice, waived, as the session plays it. */
  function voiceOf(voice: any): TabVoice {
    return {
      id: String(voice.id ?? ''),
      lang: String(voice.language ?? ''),
      sentenceDelay: Number(voice.sentenceDelay) || 0,
      reader: voice,
    };
  }

  function attachPdfNotes(tab: Tab, segments: ArrayLike<EngineSegment>): void {
    if (tab.pdfNotes && tab.session.segments === segments && !tab.session.ended) return;
    tab.pdfNotes?.dispose();
    tab.pdfNotes = undefined;
    tab.session.notePages = undefined;
    const internal = waive(tab.reader?._internalReader);
    if (internal?._type !== 'pdf') return;
    const choices = deps.pdfChoices?.();
    if (!choices || (!choices.notes && !choices.markers)) return;
    const collection = waive(internal._readAloudSegments);
    const sdt = waive(internal._sdt);
    const pdf = waive(internal._primaryView?._iframeWindow?.PDFViewerApplication?.pdfDocument);
    if (!pdf || !sdt?.mapper || waive(collection?.segments) !== segments) return;
    const checks = createPdfFootnotes({
      pdf, collection, mapper: waive(sdt.mapper), content: sdt.structure.content, choices, waive,
      textOptions: deps.cloneInto({ includeMarkedContent: true }, pdf),
      clone: value => deps.cloneInto(value, tab.window),
      changed: indices => tab.session.footnotesChanged(indices),
      alive: () => !disposed && alive(tab.window) && tab.manager.active && tab.pdfNotes === checks,
      schedule: fn => { clock.setTimeout(fn, 0); },
      error: deps.error,
    });
    tab.pdfNotes = checks;
    tab.session.notePages = checks;
  }

  /** The controller for a voice's `getController`: a new one on the tab's session. */
  function controllerFor(tab: Tab, voice: any, segments: ArrayLike<EngineSegment>, backwardStopIndex: unknown, forwardStopIndex: unknown): EngineController {
    tab.controller?.retire();
    const tabVoice = voiceOf(voice);
    const id = tabVoice.id;
    const jump = tab.jump;
    tab.jump = false;
    if (tab.session.segments !== segments) sectionFor.cancel(tab.reader);
    attachPdfNotes(tab, segments);
    const result = tab.session.bind({
      voice: tabVoice,
      segments,
      backwardStopIndex: typeof backwardStopIndex === 'number' ? backwardStopIndex : null,
      forwardStopIndex: typeof forwardStopIndex === 'number' ? forwardStopIndex : null,
      jump,
    });
    const controller: EngineController = createEngineController(
      { session: tab.session, voice, zoteroVoice: !deps.isPluginVoice(id) },
      {
        window: tab.window,
        exportFunction: deps.exportFunction,
        waiveXrays: waive,
        promise: (job) => new tab.window.Promise((resolve: (value: unknown) => void, reject: (e: unknown) => void) => job.then(resolve, reject)),
        destroyed: () => destroyed(tab, controller),
        error: deps.error,
      },
    );
    controllers.add(controller.object);
    tab.controller = controller;
    tab.stats.controllers++;
    if (result === 'carried-on') {
      tab.stats.carriedOn++;
      // The manager forgot the lit word with the old controller; its listeners are wired once this returns
      microtask(() => {
        if (tab.controller === controller) tab.session.restateWord();
      });
    } else {
      tab.followRun++;
      tab.stats.started++;
    }
    deps.debug?.(`engine: controller ${result} for ${id}`);
    return controller;
  }

  /**
   * The manager destroyed a controller: unless another follows in this
   * task, the session ends — parking a pending voice switch, which the
   * same sentences rebuilt right after take back (Zotero's restart from a
   * selection, issue #163). A decoded clip plays in the next context too.
   */
  function destroyed(tab: Tab, controller: EngineController): void {
    if (tab.controller !== controller) return;
    tab.controller = null;
    microtask(() => {
      if (tab.controller !== null || tab.session.ended) return;
      sectionFor.cancel(tab.reader);
      tab.pdfNotes?.dispose();
      tab.session.end({ park: true });
      tab.audio.close();
      tab.stats.ended++;
    });
  }

  function patchVoice(tab: Tab, proto: object) {
    patches.shadow(proto, 'getController', (original) =>
      function (this: unknown, segments: unknown, backwardStopIndex: unknown, forwardStopIndex: unknown) {
        if (!disposed && alive(tab.window)) {
          try {
            return controllerFor(tab, waive(this), waive(segments) as ArrayLike<EngineSegment>, backwardStopIndex, forwardStopIndex).object;
          } catch (e) {
            deps.error(e);
            tab.stats.fallbacks++;
          }
        }
        return Reflect.apply(original, this, [segments, backwardStopIndex, forwardStopIndex]);
      },
    );
  }

  /** Adapt the catalog's records using only the voice fields the manager and Engine read. */
  function catalogVoices(reader: unknown, snapshot: VoiceCatalogSnapshot): any[] | null {
    if (!attach(reader)) return null;
    const tab = tabOfReader(reader);
    if (!tab) return null;
    const win = tab.window;
    const clone = <T>(value: T): T => waive(deps.cloneInto(value, win));
    let adapter = adapterVoices.get(tab);
    if (!adapter) {
      const proto = clone({});
      Object.defineProperties(proto, {
        getController: { value: deps.exportFunction(() => { throw new Error('No Engine for the catalog voice'); }, win), writable: true, configurable: true },
        minutesRemaining: { get: deps.exportFunction(function (this: unknown) {
          const voice = waive(this) as any;
          const credits = voice.tier === 'standard' ? voice.provider.standardCreditsRemaining
            : voice.tier === 'premium' ? voice.provider.premiumCreditsRemaining : null;
          return typeof credits === 'number' && voice.creditsPerMinute > 0 ? credits / voice.creditsPerMinute : null;
        }, win) },
      });
      const provider: any = clone({ standardCreditsRemaining: null, premiumCreditsRemaining: null });
      // Zotero's native interface still supplies its voices' audio, cache and credits.
      provider.remote = tab.manager._options.remoteInterface;
      adapter = { proto, provider, credits: null, voices: new WeakMap() };
      adapterVoices.set(tab, adapter);
      patchVoice(tab, proto);
    }
    if (snapshot.zotero && snapshot.zotero !== adapter.credits) {
      adapter.credits = snapshot.zotero;
      adapter.provider.standardCreditsRemaining = snapshot.zotero.standardCreditsRemaining ?? null;
      adapter.provider.premiumCreditsRemaining = snapshot.zotero.premiumCreditsRemaining ?? null;
    }
    const list: any[] = clone([]);
    for (const info of snapshot.offered) {
      let voice = adapter.voices.get(info);
      if (!voice) {
        voice = clone({ ...info, default: true, score: 999, provider: null, impl: { ...info, locale: info.language } });
        Object.setPrototypeOf(voice, adapter.proto);
        Object.defineProperty(voice, 'provider', { value: adapter.provider });
        adapter.voices.set(info, voice);
      }
      // Use the array's own method, not sandbox values as a native array of arguments.
      Reflect.apply(list.push, list, [voice]);
    }
    return list;
  }

  /** Shadow legacy native voices too, including a voice retained during an in-place update. */
  function patchVoices(tab: Tab): void {
    const current = tab.manager._voice;
    const currentProto = current?.provider?.remote ? ownerOf(waive(current), 'getController') : null;
    if (currentProto) patchVoice(tab, currentProto);
    let voices: any;
    try {
      voices = tab.manager.allVoices;
    } catch {
      return;
    }
    const length = voices ? Number(voices.length) || 0 : 0;
    for (let i = 0; i < length; i++) {
      const voice = waive(voices[i]);
      if (!voice?.provider?.remote) continue;
      const proto = ownerOf(voice, 'getController');
      if (!proto) continue;
      patchVoice(tab, proto);
      return;
    }
  }

  function patchManager(tab: Tab): void {
    const manager = tab.manager;
    const internal = waive(tab.reader._internalReader);
    const snapshotProto = ownerOf(internal, '_composeReadAloudStateSnapshot');
    if (snapshotProto) {
      patches.shadow(snapshotProto, '_composeReadAloudStateSnapshot', original => function(this: unknown) {
        const snapshot = Reflect.apply(original, this, []);
        const state = waive(snapshot);
        const manager = waive(waive(this as any)._readAloudManager);
        const current = tabs.get(manager);
        const waiting = current?.session.waitingSegment;
        // A target can be published before a source starts, on a failed
        // start, or on Skip while paused. Only speech can resume Follow.
        if (current && state.active) {
          const session = current.session;
          state.openReaderFinished = session.completed;
          state.openReaderRun = current.controller?.live && !state.paused && !waiting
            && !session.completed && !session.error && current.audio.running()
            && ((session.isPlaying && waive(state.activeSegment) === session.currentSegment)
              || (state.activeWordSourcePosition && session.activeTimestampIndex !== null)) ? current.followRun : null;
        }
        if (waiting && current?.controller?.live && current.controller.object === waive(manager._controller)
          && state.active && state.popupOpen && waive(state.segments) === current.session.segments) {
          state.activeSegment = waiting;
          state.activeWordSourcePosition = null;
          state.highlightGranularity = 'sentence';
          state.segmentGranularity = 'sentence';
          state.lastSkipGranularity = null;
          state.openReaderWaiting = true;
          // Match the preceding speech across a gap, without allowing a
          // waiting Highlight to resume manual Follow (#664, #693).
          state.openReaderWaitingRun = current.followRun;
        }
        return snapshot;
      });
    }
    const getterProto = accessorOwnerOf(manager, 'activeTimestamp');
    if (getterProto) {
      patches.shadowGetter(getterProto, 'activeTimestamp', (original) =>
        function (this: unknown) {
          const m = waive(this) as any;
          const controller = m?._controller;
          if (!controller || !controllers.has(waive(controller))) return Reflect.apply(original, this, []);
          // reader.js 82229-82235, less the instanceof test
          const index = m._activeTimestampIndex;
          const segment = m._activeSegment;
          if (index === null || index === undefined || !segment) return null;
          const timings = tabs.get(m)?.session.getTimestampsForSegment(waive(segment));
          return timings?.[index] ?? null;
        },
      );
    }
    const setSegmentsProto = ownerOf(manager, 'setSegments');
    if (setSegmentsProto) {
      patches.shadow(setSegmentsProto, 'setSegments', (original) =>
        function (this: unknown, ...args: unknown[]) {
          const tab = tabs.get(waive(this) as object);
          if (tab) patchVoices(tab);
          return Reflect.apply(original, this, args);
        },
      );
    }
    const repositionProto = ownerOf(manager, 'repositionTo');
    if (repositionProto) {
      patches.shadow(repositionProto, 'repositionTo', (original) =>
        function (this: unknown, ...args: unknown[]) {
          const tab = tabs.get(waive(this) as object);
          if (!tab) return Reflect.apply(original, this, args);
          patchVoices(tab);
          tab.jump = true;
          try {
            return Reflect.apply(original, this, args);
          } finally {
            tab.jump = false;
          }
        },
      );
    }
  }

  /** The index of the manager's active segment in its segments, walked by index; -1 when none. */
  function activeIndex(manager: any): number {
    const segments = manager.segments;
    const active = manager.activeSegment;
    const length = segments ? Number(segments.length) || 0 : 0;
    if (!active) return -1;
    for (let i = 0; i < length; i++) if (segments[i] === active) return i;
    return -1;
  }

  /**
   * A reading open under a controller that is not this Engine's — a previous
   * instance's, retired at its shutdown, or Read Aloud's own from before
   * the Engine — pauses, and the manager builds one of the Engine's where
   * it stands (`setSegments` recomputes the start from the active segment,
   * reader.js 82659-82663).
   */
  function adopt(tab: Tab): void {
    const manager = tab.manager;
    const controller = manager._controller;
    if (!manager.active || (controller && controllers.has(waive(controller)))) return;
    if (!manager.paused) manager.pause();
    if (!controller) {
      // Segmentation can finish on either side of the update. Older builds
      // also left a live Voice with no controller if its factory threw.
      const voice = manager._voice;
      if (!voice || deps.canAdoptStart?.(tab.reader, voice.id, voice.language) === false) {
        manager._voice = manager._voiceID = manager._selectedTier = null;
        manager.deactivate();
        return;
      }
    }
    const segments = manager.segments;
    if (!segments || !Number(segments.length)) return;
    const index = activeIndex(manager);
    const start = index >= 0 ? index : typeof manager._backwardStopIndex === 'number' ? manager._backwardStopIndex : 0;
    // The upgrade resolves both boundaries against the new EPUB (#695).
    const end = tab.reader._internalReader?._type === 'epub' ? manager._forwardStopIndex : null;
    manager.setSegments(segments, start, end ?? null);
    tab.stats.adopted++;
    deps.debug?.(`engine: took over a reading at segment ${start}`);
  }

  function attach(reader: any): boolean {
    if (disposed) return false;
    try {
      const manager = managerOf(reader);
      const window = reader?._iframeWindow;
      if (!manager || !alive(window)) return false;
      let tab = tabs.get(manager);
      const first = !tab;
      if (!tab) {
        tab = createTab(reader, manager, window);
        tabs.set(manager, tab);
        all.add(tab);
      }
      if (first && manager._openReaderPendingVoice) {
        if (manager.active && !manager._voice) manager._voice = manager._openReaderPendingVoice;
        delete manager._openReaderPendingVoice;
      }
      patchManager(tab);
      patchVoices(tab);
      // Only a tab this instance meets for the first time can hold another
      // instance's reading; later, a controller not ours is a fallback the
      // log already reported, and taking it over would pause the reading
      if (first) adopt(tab);
      return true;
    } catch (e) {
      deps.error(e);
      return false;
    }
  }

  function remainingTime(reader: unknown): RemainingSnapshot {
    const session = tabOfReader(reader)?.session;
    if (!session || session.ended) return { status: 'estimating', scope: 'document', seconds: null };
    const report = (error: unknown) => {
      if (reader && typeof reader === 'object' && !estimateErrors.has(reader)) {
        estimateErrors.add(reader);
        deps.error(error);
      }
    };
    let section: ReturnType<typeof sectionFor> | undefined;
    try { section = session.segments ? sectionFor(reader, session.segments, session.position) : undefined; }
    catch (error) { report(error); }
    try { return session.remainingTime(section); }
    catch (error) {
      report(error);
      return { status: 'unavailable', scope: 'document', seconds: null };
    }
  }

  function silence(tab: Tab): void {
    sectionFor.cancel(tab.reader);
    tab.pdfNotes?.dispose();
    tab.controller?.retire();
    tab.controller = null;
    tab.session.end();
    tab.audio.close();
  }

  function prune(): void {
    for (const tab of all) {
      if (alive(tab.manager) && alive(tab.window)) continue;
      sectionFor.cancel(tab.reader);
      tab.session.store?.cancelEstimate();
      all.delete(tab);
    }
  }

  return {
    attach,

    detach(reader) {
      const tab = tabOfReader(reader);
      if (!tab) return;
      try {
        silence(tab);
      } catch (e) {
        deps.error(e);
      }
      all.delete(tab);
    },

    owns: (controller) => !!controller && controllers.has(waive(controller as object)),

    session: (reader) => tabOfReader(reader)?.session ?? null,

    catalogVoices,

    voiceOf: (voice) => voiceOf(waive(voice)),

    bound: (reader) => tabOfReader(reader)?.controller?.live === true,

    setVolume(level) {
      prune();
      for (const tab of all) {
        try {
          tab.audio.setVolume(level);
        } catch (e) {
          deps.error(e);
        }
      }
    },

    remainingTime,

    inspect(reader) {
      const tab = tabOfReader(reader);
      const manager = managerOf(reader);
      const read = <T>(fn: () => T): T | null => {
        try {
          return fn();
        } catch {
          return null;
        }
      };
      const voiceProto = read(() => {
        const voices = manager?.allVoices;
        for (let i = 0; i < (Number(voices?.length) || 0); i++) {
          const voice = waive(voices[i]);
          if (voice?.provider?.remote) return ownerOf(voice, 'getController');
        }
        return null;
      });
      const held = read(() => manager?._controller) ?? null;
      const session = tab?.session;
      return {
        attached: !!tab,
        hooks: {
          getController: !!voiceProto && patches.has(voiceProto, 'getController'),
          activeTimestamp: !!manager && patches.has(accessorOwnerOf(manager, 'activeTimestamp'), 'activeTimestamp'),
          setSegments: !!manager && patches.has(ownerOf(manager, 'setSegments'), 'setSegments'),
          repositionTo: !!manager && patches.has(ownerOf(manager, 'repositionTo'), 'repositionTo'),
        },
        controller: held ? { ours: controllers.has(waive(held)), live: !!tab?.controller && tab.controller.object === waive(held) && tab.controller.live } : null,
        session: session
          ? {
              pdfFootnotes: tab?.pdfNotes?.inspect() ?? null,
              remainingTime: remainingTime(reader),
              remainingCalibration: session.store?.remainingTime.calibration ?? null,
              // The section lookup alone, even before audio allows an estimate (issue #156).
              readingSection: read(() => {
                const section = !session.ended && session.segments ? sectionFor(reader, session.segments, session.position) : undefined;
                return section ? { title: section.title, start: section.start, end: section.end } : null;
              }),
              listeningTime: session.listeningTime,
              voice: session.voice?.id ?? null,
              position: session.position,
              currentIndex: session.currentIndex,
              waitingIndex: session.waitingIndex,
              paused: session.paused,
              speed: session.speed,
              buffering: session.buffering,
              error: session.error,
              playing: session.isPlaying,
              inGap: session.inGap,
              skipPending: session.skipPending,
              ended: session.ended,
              activeTimestampIndex: session.activeTimestampIndex,
              playbackTime: session.currentPlaybackTime(),
              clipDuration: session.clip?.duration ?? null,
              gaps: { count: session.gaps, last: session.lastGap },
              notices: { ...session.noticeCounts },
              wordClock: { ...session.wordClock },
              handoff: session.handoff ? { target: session.handoff.target.id, pending: session.handoff.pending } : null,
              prefetch: session.prefetchReport,
              store: session.store
                ? {
                    // A preparation's signal on the reading's own store would mark its requests as a handoff's (issue #162)
                    signal: session.store.deps.signal !== undefined,
                    requests: session.store.requests,
                    lookups: session.store.lookups,
                    clips: session.store.clips.size,
                    timings: session.store.timings.size,
                    inflight: session.store.inflight.size,
                    msPerChar: session.store.timer.perCharMs,
                  }
                : null,
            }
          : null,
        audio: tab ? tab.audio.inspect() : null,
        stats: tab ? { ...tab.stats } : null,
      };
    },

    patchCounts: () => patches.counts(),

    dispose(options = {}) {
      if (disposed) return;
      prune();
      // A plugin update pauses the reading at its segment (ADR 0005)
      const paused: Tab[] = [];
      for (const tab of all) {
        try {
          const manager = tab.manager;
          if (manager.active && !manager.paused) manager.pause();
          // setSegments stores the target index before asking the Voice for
          // a controller. Park that reader-realm Voice while its Engine is
          // absent so delivery can finish safely even during teardown (#519).
          if (!options.handBack && manager.active && !manager._controller && manager._voice) {
            manager._openReaderPendingVoice = manager._voice;
            manager._voice = null;
          }
          if (tab.controller?.live) paused.push(tab);
        } catch (e) {
          deps.error(e);
        }
        try {
          silence(tab);
        } catch (e) {
          deps.error(e);
        }
      }
      disposed = true;
      patches.restoreAll();
      if (options.handBack) {
        for (const tab of paused) {
          try {
            const segments = tab.manager.segments;
            if (!tab.manager.active || !segments) continue;
            const index = activeIndex(tab.manager);
            tab.manager.setSegments(segments, index >= 0 ? index : 0, null);
          } catch (e) {
            deps.error(e);
          }
        }
      }
      all.clear();
    },
  };
}
