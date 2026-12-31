import type { EngineClock } from './types';

// A short article usually fits in one turn. Limit each turn even when
// the host clock is coarse, and let rendering and audio run between turns.
const INLINE_LIMIT = 1024;
const STEPS_PER_TURN = 2048;
const TURN_MS = 5;

export interface EstimateContext {
  clock: EngineClock;
  alive?(): boolean;
}

/** Publish only complete indexes. The Engine supplies its wall clock.
 * Pure computations without a scheduler can consume the same steps inline. */
export function prepareEstimate<T>(
  context: EstimateContext | undefined,
  size: number,
  steps: Generator<void, T>,
  publish: (value: T) => void,
  failed: (error: unknown) => void,
): () => void {
  const clock = context?.clock;
  let timer: unknown = null;
  let canceled = false;
  function run() {
    timer = null;
    try {
      if (canceled || context?.alive?.() === false) return;
      const start = clock?.now() ?? 0;
      for (let n = 1; ; n++) {
        const step = steps.next();
        if (canceled) return;
        if (step.done) {
          publish(step.value);
          return;
        }
        if (clock && (n >= STEPS_PER_TURN || (n % 16 === 0 && clock.now() - start >= TURN_MS))) {
          timer = clock.setTimeout(run, 0);
          return;
        }
      }
    } catch (error) {
      if (!canceled) failed(error);
    }
  }
  if (clock && size > INLINE_LIMIT) timer = clock.setTimeout(run, 0);
  else run();
  return () => {
    canceled = true;
    if (timer !== null) clock?.clearTimeout(timer);
  };
}
