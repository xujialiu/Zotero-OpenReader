import type { HandoffReport } from '../core/engine/handoff';
import type { EngineSession } from '../core/engine/session';
import type { EngineClip, EngineSegment } from '../core/engine/types';
import type { SpeechText } from '../core/replacements';

export type RefreshOutcome = 'none' | 'dropped' | 'handoff';

export interface RefreshRecord {
  outcome: RefreshOutcome;
  changed: number[];
  at: number;
  report: HandoffReport;
}

export interface ReplacementRefreshDeps {
  session(reader: unknown): EngineSession<EngineClip> | null;
  /** Return the mapping too when the voice supplies word timings. */
  speechText(reader: unknown, segment: EngineSegment): Promise<string | SpeechText> | string | SpeechText;
  now?(): number;
  log?(e: unknown): void;
  debug?(message: string): void;
}

export function createReplacementRefresh(deps: ReplacementRefreshDeps) {
  const records = new WeakMap<object, RefreshRecord>();
  const pending = new WeakMap<object, object>();
  const now = deps.now ?? (() => Date.now());

  async function refresh(reader: unknown): Promise<RefreshOutcome> {
    const session = deps.session(reader);
    const store = session?.store;
    const segments = session?.segments;
    if (!session || session.ended || !store || !segments) return 'none';
    const token = {};
    pending.set(session, token);
    const target = session.handoff?.store;
    const stores = target ? [store, target] : [store];
    const indices = new Set<number>();
    // The current sentence can still be playing or waiting after an edit
    // retired its store entry. Compare it even in that interval.
    if (session.currentSource || session.buffering || session.inGap) indices.add(session.position);
    for (const clips of stores) {
      for (const index of clips.clips.keys()) indices.add(index);
      for (const index of clips.inflight.keys()) indices.add(index);
      for (const index of clips.failedPrefetch.keys()) indices.add(index);
      for (const index of clips.editedIndices()) indices.add(index);
    }
    const prepared = new Map<number, string | SpeechText>();
    try {
      for (const index of [...indices].sort((a, b) => a - b)) {
        if (pending.get(session) !== token || session.ended) return 'none';
        if (segments[index]) prepared.set(index, await deps.speechText(reader, segments[index]));
      }
    } catch (e) {
      deps.log?.(e);
      return 'none';
    }
    if (pending.get(session) !== token || deps.session(reader) !== session || session.ended) return 'none';
    // A takeover during a worker pass can make the prepared store the live one.
    if (session.store !== store || session.handoff?.store !== target) return refresh(reader);
    const changed = new Set<number>(), changedTarget = new Set<number>();
    const source = session.currentSource;
    for (const [index, value] of prepared) {
      const text = typeof value === 'string' ? value : value.text;
      for (const clips of stores) {
        if (clips.failedPrefetch.get(index) === text) {
          clips.restoreFailedPrefetch(index);
          continue;
        }
        if (!clips.clips.has(index) && !clips.inflight.has(index) && !clips.failedPrefetch.has(index)) {
          if (clips === store && index === session.position && source && source.speechText !== text) changed.add(index);
          continue;
        }
        if (clips.speech.get(index) !== text) (clips === store ? changed : changedTarget).add(index);
        else if (typeof value !== 'string' && clips.remap(index, value.pieces) && clips === store) {
          session.refreshWordMapping(index);
        }
      }
    }
    const report: HandoffReport = { pending: null, stage: 'none', prepared: [], last: null, wordDecision: null, audioReady: [] };
    const outcome = session.refreshText(changed, report, changedTarget, prepared);
    const affected = [...new Set([...changed, ...changedTarget])];
    if (reader && typeof reader === 'object') records.set(reader, { outcome, changed: affected, at: now(), report });
    deps.debug?.(`replacements edited: ${outcome}${affected.length ? `, sentences ${affected.join(', ')}` : ''}`);
    return outcome;
  }

  return { refresh, last: (reader: unknown) => reader && typeof reader === 'object' ? records.get(reader) ?? null : null };
}

export type ReplacementRefresh = ReturnType<typeof createReplacementRefresh>;
