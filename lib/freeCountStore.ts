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

export function reserveCount(fallback: number, limit: number): { count: number; reserved: boolean } {
  const current = readCount(fallback);
  if (current >= limit) return { count: current, reserved: false };
  const count = current + 1;
  writeCount(count);
  return { count, reserved: true };
}

export function rollbackCount(fallback: number): number {
  const remaining = Math.max(0, readCount(fallback) - 1);
  writeCount(remaining);
  return remaining;
}
