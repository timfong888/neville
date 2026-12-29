const KEY = "nv_free";

export function readCount(fallback = 0): number {
  try {
    return Number(window.localStorage.getItem(KEY) ?? "0") || 0;
  } catch {
    return fallback;
  }
}

export function writeCount(n: number): void {
  try {
    window.localStorage.setItem(KEY, String(n));
  } catch {
    /* private mode: the counter just resets */
  }
}

/**
 * localStorage has no atomic increment, so a read-then-write holds a Web Lock that every tab shares.
 * A browser without locks, or one that refuses them, counts unlocked rather than block Create.
 */
function locked<T>(task: () => T): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? locks.request(KEY, task).catch(task) : Promise.resolve(task());
}

export function reserveCount(fallback: number, limit: number): Promise<{ count: number; reserved: boolean }> {
  return locked(() => {
    const current = readCount(fallback);
    if (current >= limit) return { count: current, reserved: false };
    const count = current + 1;
    writeCount(count);
    return { count, reserved: true };
  });
}

export function rollbackCount(fallback: number): Promise<number> {
  return locked(() => {
    const remaining = Math.max(0, readCount(fallback) - 1);
    writeCount(remaining);
    return remaining;
  });
}

/** Calls `onChange` when another tab changes the count. Returns the unsubscribe. */
export function watchCount(onChange: (count: number) => void): () => void {
  const listener = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) onChange(readCount());
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
