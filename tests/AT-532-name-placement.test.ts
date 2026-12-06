/**
 * AT-532: Name placement variety — regression tests.
 * https://github.com/timfong888/neville/issues/532
 *
 * Problem: Tim saw the name on 1 of 5 lines (20%), always at the start.
 * Root causes:
 *   1. validatePlacement had no minimum name-frequency check, so the model
 *      could pass with just one name and no retry was triggered.
 *   2. deterministicNameFallback always placed the name at the END of odd lines.
 *
 * These tests fail on main without this PR.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { deterministicNameFallback, validatePlacement } from "@/lib/server/namePlacement";

// ── Shared fixtures ───────────────────────────────────────────────────────────

const TEN_LINES = [
  "You are calm and confident.",
  "Your voice is clear and steady.",
  "You feel a quiet strength within you.",
  "Your words flow with ease.",
  "You connect easily with others.",
  "You notice a gentle warmth in your chest.",
  "You are grateful for this inner peace.",
  "You speak with clarity and purpose.",
  "You are at ease in every conversation.",
  "You carry this calm wherever you go.",
];

// ── AT-532-1: validatePlacement rejects low name frequency ───────────────────

describe("AT-532-1: validatePlacement rejects fewer than 35% named lines", () => {
  it("rejects result when only 1 of 5 lines has the name (20%)", () => {
    const fiveLines = TEN_LINES.slice(0, 5);
    // 1 name out of 5 = 20%, below 35% threshold
    const lowFreq = [
      "Tim, you are calm and confident.",  // 1 name
      "Your voice is clear and steady.",
      "You feel a quiet strength within you.",
      "Your words flow with ease.",
      "You connect easily with others.",
    ];
    expect(validatePlacement(fiveLines, lowFreq, "Tim")).toBe(false);
  });

  it("rejects result when only 2 of 10 lines have the name (20%)", () => {
    const twoNames = [
      "You are calm and confident, Tim.",
      "Your voice is clear and steady.",
      "You feel a quiet strength within you.",
      "Your words flow with ease.",
      "You connect easily with others.",
      "You notice a gentle warmth in your chest.",
      "You are grateful, Tim, for this inner peace.",
      "You speak with clarity and purpose.",
      "You are at ease in every conversation.",
      "You carry this calm wherever you go.",
    ]; // 2/10 = 20% < 35%
    expect(validatePlacement(TEN_LINES, twoNames, "Tim")).toBe(false);
  });

  it("accepts result when 4 of 10 lines have the name (40%)", () => {
    const goodResult = [
      "You are calm and confident, Tim.",
      "Your voice is clear and steady.",
      "You feel a quiet strength within you.",
      "Tim, your words flow with ease.",
      "You connect easily with others.",
      "You notice a gentle warmth in your chest.",
      "You are grateful, Tim, for this inner peace.",
      "You speak with clarity and purpose.",
      "You are at ease in every conversation.",
      "You carry this calm wherever you go, Tim.",
    ]; // 4/10 = 40% ≥ 35%
    expect(validatePlacement(TEN_LINES, goodResult, "Tim")).toBe(true);
  });

  it("accepts result with 1 name for a 3-line script (single name always required)", () => {
    const threeOrig = TEN_LINES.slice(0, 3);
    const threeNamed = [
      "You are calm and confident, Tim.",
      "Your voice is clear and steady.",
      "You feel a quiet strength within you.",
    ]; // 1/3 — 3 lines < 5 so threshold is 1
    expect(validatePlacement(threeOrig, threeNamed, "Tim")).toBe(true);
  });

  it("rejects result with 0 names for a 3-line script", () => {
    const threeOrig = TEN_LINES.slice(0, 3);
    expect(validatePlacement(threeOrig, threeOrig, "Tim")).toBe(false);
  });
});

// ── AT-532-2: deterministicNameFallback varies positions ─────────────────────

describe("AT-532-2: deterministicNameFallback uses end, start, and middle positions", () => {
  it("cycles through end → start → middle across three consecutive eligible odd lines", () => {
    const sixLines = [
      "Even line zero here.",
      "Odd line one here.",
      "Even line two here.",
      "Odd line three here.",
      "Even line four here.",
      "Odd line five here.",
    ];
    const result = deterministicNameFallback(sixLines, "Tim");

    // All three odd lines must carry the name.
    expect(/\bTim\b/i.test(result[1])).toBe(true);
    expect(/\bTim\b/i.test(result[3])).toBe(true);
    expect(/\bTim\b/i.test(result[5])).toBe(true);

    // Position check: end → start → middle (posIdx cycles 0, 1, 2).
    expect(/,\s*Tim\.$/i.test(result[1])).toBe(true);           // end: ", Tim."
    expect(/^Tim,\s/i.test(result[3])).toBe(true);              // start: "Tim, ..."
    // Middle: Tim appears but not at start or end
    expect(/\bTim\b/i.test(result[5])).toBe(true);
    expect(/^Tim,\s/i.test(result[5])).toBe(false);
    expect(/,\s*Tim\.$/i.test(result[5])).toBe(false);
  });

  it("even lines are never changed", () => {
    const lines = ["Even.", "Odd.", "Even.", "Odd."];
    const result = deterministicNameFallback(lines, "Tim");
    expect(result[0]).toBe("Even.");
    expect(result[2]).toBe("Even.");
  });
});

// ── AT-532-3: 9-word lines with a comma split ─────────────────────────────────

describe("AT-532-3: 9-word odd lines with a natural comma split accept the name", () => {
  it("splits a 9-word line at a natural comma, placing the name after the first part", () => {
    const lines = [
      "Short even line.",
      "You notice a quiet warmth, and it fills you.",  // 9w, odd index 1, comma after 'warmth,'
    ];
    const result = deterministicNameFallback(lines, "Tim");
    // Output should have 3 entries: even line + 2 parts of the split
    expect(result.length).toBe(3);
    expect(/\bTim\b/i.test(result[1])).toBe(true);  // first part carries name
    const namedWords = result[1].trim().split(/\s+/).filter(Boolean).length;
    expect(namedWords).toBeLessThanOrEqual(9);       // ≤9 words ✓
    expect(/\bTim\b/i.test(result[2])).toBe(false); // remainder has no name
  });

  it("still skips a 9-word line with no natural comma", () => {
    const lines = [
      "Even.",
      "You are calm and confident and very relaxed now.", // 9w, no comma, odd index 1
    ];
    const result = deterministicNameFallback(lines, "Tim");
    expect(result.length).toBe(2); // no split
    expect(/\bTim\b/i.test(result[1])).toBe(false); // skipped
  });
});
