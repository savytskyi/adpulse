import { performance } from 'node:perf_hooks';

/** The longest that one request should compute before waiting requests get a turn. */
const turnMs = 15;

/** Returns a function to await between two pieces of long work. It waits only after the current turn is used up. */
export function createTurns(budgetMs = turnMs) {
  let startedAt = performance.now();
  return async () => {
    if (performance.now() - startedAt < budgetMs) return;
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    startedAt = performance.now();
  };
}

/** Runs a calculation that yields between its steps, so that it does not hold up other requests. */
export async function runInTurns<T>(steps: Generator<void, T>, nextTurn = createTurns()): Promise<T> {
  let step = steps.next();
  while (!step.done) {
    await nextTurn();
    step = steps.next();
  }
  return step.value;
}

/** Runs the same calculation in one go. */
export function runAtOnce<T>(steps: Generator<void, T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
