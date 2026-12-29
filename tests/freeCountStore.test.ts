import { afterEach, expect, it, vi } from "vitest";
import { readCount, reserveCount, rollbackCount } from "@/lib/freeCountStore";

afterEach(() => vi.unstubAllGlobals());

it("keeps the successful reservation when another tab fails", async () => {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  vi.stubGlobal("window", { localStorage });

  // Both tabs rendered before either reserved a generation.
  const tabA = readCount();
  const tabB = readCount();
  expect(await reserveCount(tabA, 3)).toEqual({ count: 1, reserved: true });
  expect(await reserveCount(tabB, 3)).toEqual({ count: 2, reserved: true });
  // Tab B succeeds; tab A's operational failure releases only its own reservation.
  expect(await rollbackCount(tabA + 1)).toBe(1);
  expect(readCount()).toBe(1);
});
