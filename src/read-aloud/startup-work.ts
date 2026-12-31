import type { PreparationContext } from './batched-segmentation';

/** The native materialization hook is synchronous. Both paths use the same
 * filters, but only the unpublished list can pause between steps. */
export function finishSteps<T>(steps: Generator<void, T>): T {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

export async function runSteps<T>(steps: Generator<void, T>, context: PreparationContext): Promise<T> {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
    const wait = context.checkpoint();
    if (wait) await wait;
  }
}

export const cancelled = Symbol('Reading startup cancelled');

/** Time the work, excluding the wait for Document analysis and the timer.
 * The step limit also gives the event loop a turn on coarse clocks. */
export function workBudget(alive: () => boolean, stats: { batches: number; yields: number; longestBatchMs: number }) {
  let start = Date.now(), steps = 0;
  const record = (now: number) => {
    stats.batches++;
    stats.longestBatchMs = Math.max(stats.longestBatchMs, now - start);
  };
  return {
    checkpoint() {
      const now = Date.now();
      if (++steps < 8192 && now - start < 8) return;
      record(now);
      stats.yields++;
      return new Promise<void>(resolve => setTimeout(resolve, 0)).then(() => {
        if (!alive()) throw cancelled;
        start = Date.now();
        steps = 0;
      });
    },
    finish() { record(Date.now()); },
  };
}
