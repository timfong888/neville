// Regression guard: the player must use Manifestation.lineStarts when present
// rather than the character-proportion estimate from lineStarts(lines).
// A recording with uneven line lengths causes the two to disagree at multiple
// progress points; this test asserts the shown line follows the real offsets.
//
// The fix: native/app/(tabs)/library/[id].tsx:151 uses
//   m?.lineStarts ?? mkLineStarts(lines ?? [])
// instead of always calling mkLineStarts.

import { describe, expect, it } from "vitest";
import { lineAt, lineForProgress, resolveLineStarts } from "@/lib/create";
import { lineStarts as estimateStarts } from "@/lib/audio";

// Lines deliberately uneven: first line is ~70% of all characters, so the
// character-proportion estimate places line 1 at ~0.69 and line 2 at ~0.77.
// A real recording that gives equal time to each line stores lineStarts ≈
// [0, 0.33, 0.67], which is very different.
const LINES = [
  "Long line that occupies most of the script text here.", // 52 chars
  "Brief.",                                                // 6 chars
  "Medium line here.",                                    // 17 chars
];

// Real offsets as stored in Manifestation.lineStarts (fractions 0–1 of recording).
const REAL_STARTS: number[] = [0, 0.33, 0.67];

// Character-proportion estimate (what the old code always used).
const ESTIMATED_STARTS = estimateStarts(LINES);

describe("675: player uses m.lineStarts when present", () => {
  it("estimate and real starts differ on the first line boundary (proves a fix is needed)", () => {
    // Real: line 1 starts at 0.33.  Estimate: line 1 starts at ~0.69.
    expect(ESTIMATED_STARTS[1]).toBeGreaterThan(0.6);
    expect(REAL_STARTS[1]).toBeLessThan(0.4);
  });

  it("at progress=0.4 real starts say line 1; estimate says line 0 (disagree)", () => {
    expect(lineAt(REAL_STARTS, 0.4)).toBe(1);
    expect(lineAt(ESTIMATED_STARTS, 0.4)).toBe(0);
  });

  it("at progress=0.7 real starts say line 2; estimate says line 1 (disagree)", () => {
    expect(lineAt(REAL_STARTS, 0.7)).toBe(2);
    expect(lineAt(ESTIMATED_STARTS, 0.7)).toBe(1);
  });

  it("at progress=0.1 both agree: line 0 (before any boundary)", () => {
    expect(lineAt(REAL_STARTS, 0.1)).toBe(0);
    expect(lineAt(ESTIMATED_STARTS, 0.1)).toBe(0);
  });

  it("lineForProgress with real starts returns correct line at several progress points", () => {
    expect(lineForProgress(0, 0.0,  REAL_STARTS)).toBe(0);
    expect(lineForProgress(0, 0.33, REAL_STARTS)).toBe(1);
    expect(lineForProgress(0, 0.5,  REAL_STARTS)).toBe(1);
    expect(lineForProgress(0, 0.67, REAL_STARTS)).toBe(2);
    expect(lineForProgress(0, 0.9,  REAL_STARTS)).toBe(2);
  });

  it("loop restart: progress=0 on any even index returns line 0 (offsets are per-pass)", () => {
    for (const index of [0, 2, 4, 100]) {
      expect(lineForProgress(index, 0, REAL_STARTS)).toBe(0);
    }
  });

  it("gap clips (odd index) return null regardless of starts source", () => {
    expect(lineForProgress(1, 0.5, REAL_STARTS)).toBeNull();
    expect(lineForProgress(3, 0.5, REAL_STARTS)).toBeNull();
  });

  it("resolveLineStarts falls back to estimate when stored offsets absent (old recording)", () => {
    const starts = resolveLineStarts(undefined, LINES);
    // Falls back to estimate, not real starts, at the disagree point.
    expect(lineAt(starts, 0.4)).toBe(lineAt(ESTIMATED_STARTS, 0.4));
    expect(lineAt(starts, 0.4)).toBe(0); // estimate: still on line 0 at 0.4
  });

  it("resolveLineStarts uses stored offsets when present (new recording path)", () => {
    const starts = resolveLineStarts(REAL_STARTS, LINES);
    // Uses real offsets, so line 1 is active at 0.4 (not 0 as the estimate would say).
    expect(lineAt(starts, 0.4)).toBe(1);
    expect(lineAt(starts, 0.7)).toBe(2);
  });
});
