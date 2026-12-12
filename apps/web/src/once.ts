/**
 * One run at a time per action. A second click, tap or Enter while an action is still running (waiting for a
 * signature, a proof, the relay) does nothing, instead of starting a second send with other notes. The button's
 * disabled state alone isn't enough: it's set only once the action reaches its first status, after the wallet answers.
 */
const running = new Set<string>();

export async function once<T>(key: string, fn: () => Promise<T> | T): Promise<T | undefined> {
  if (running.has(key)) return undefined;
  running.add(key);
  try {
    return await fn();
  } finally {
    running.delete(key);
  }
}

/** For tests: whether an action is running. */
export const isRunning = (key: string) => running.has(key);
