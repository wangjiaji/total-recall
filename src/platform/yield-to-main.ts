interface SchedulerYieldHost {
  yield: () => Promise<void>;
}

function schedulerYield(host: typeof globalThis): (() => Promise<void>) | undefined {
  const candidate: unknown = Reflect.get(host, 'scheduler');
  if (typeof candidate !== 'object' || candidate === null || !('yield' in candidate)) {
    return undefined;
  }
  if (typeof candidate.yield !== 'function') return undefined;
  // Boundary: the DOM lib types `scheduler` as always present, but Safari and
  // Node omit it. The feature detect narrows the unknown value, and `yield`
  // is called as a method so `this` stays bound.
  const scheduler = candidate as SchedulerYieldHost;
  return () => scheduler.yield();
}

export function yieldToMain(): Promise<void> {
  const yieldNow = schedulerYield(globalThis);
  if (yieldNow) return yieldNow();
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
