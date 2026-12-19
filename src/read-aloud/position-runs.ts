import { createSingleFlight } from '../core/single-flight';

/** Each activation owns one queue. Neither a late reply nor its trailing run
 * may cross Disable, even if Enable happened before the reply arrived. */
export function positionRuns(
  enabled: () => boolean,
  sync: (trigger: string, force: boolean, current: () => boolean) => Promise<void>,
  reset: () => void,
) {
  let generation = 0;
  let stopped = false;
  const start = (id: number) => createSingleFlight(async (trigger, force) => {
    if (stopped || id !== generation) return;
    await sync(trigger, force, () => !stopped && id === generation && enabled());
  });
  let flight = start(generation);
  return {
    poke: (trigger: string) => flight.poke(trigger),
    flush: (trigger: string) => flight.flush(trigger),
    running: () => flight.running(),
    invalidate() {
      flight = start(++generation);
      reset();
    },
    stop() { stopped = true; },
  };
}
