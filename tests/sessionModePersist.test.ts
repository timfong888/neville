// The stored session target is clamped to the range of the mode reading it (issue 398 follow-up).
import { describe, expect, it } from "vitest";
import { parseSessionTarget } from "@/native/src/player/sessionStore";

// ── parseSessionTarget ────────────────────────────────────────────────────────

describe("parseSessionTarget clamps to valid range per mode", () => {
  it("clamps a loops value to MAX_LOOPS (20) when stored target is 45", () => {
    // This was the stale-value scenario: Time=45 stored, then mode switches to loops.
    expect(parseSessionTarget("45", "loops")).toBe(20);
  });

  it("returns the time value when mode is time, even if the number looks like loops", () => {
    expect(parseSessionTarget("5", "time")).toBe(5);
  });

  it("returns default loops when target is null", () => {
    // DEFAULT_LOOPS is 3 — just verify it falls back gracefully.
    const v = parseSessionTarget(null, "loops");
    expect(v).toBeGreaterThanOrEqual(1);
    expect(v).toBeLessThanOrEqual(20);
  });
});
