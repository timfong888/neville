import { describe, test, expect } from "vitest";
import { resolveLineStarts } from "@/lib/create";

describe("AT-811: read-along timing gap fixes", () => {
  const measured = [0, 0.3, 0.65];
  const lines = ["Line one.", "Line two is longer.", "Line three."];

  test("AT-811-1: resolveLineStarts prefers measured starts over character estimate", () => {
    const starts = resolveLineStarts(measured, lines);
    expect(starts).toEqual(measured);
  });

  test("AT-811-2: resolveLineStarts falls back to character estimate when measured is undefined", () => {
    const starts = resolveLineStarts(undefined, lines);
    expect(starts[0]).toBe(0);
    expect(starts.length).toBe(lines.length);
    // Character estimate: each start is proportional to cumulative character length
    const total = lines.reduce((n, l) => n + l.length, 0);
    expect(starts[1]).toBeCloseTo(lines[0].length / total, 5);
  });

});
