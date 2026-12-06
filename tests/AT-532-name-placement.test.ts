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

// ── AT-532-3: 9-word odd lines are always skipped ────────────────────────────

describe("AT-532-3: 9-word odd lines are skipped (line count preserved)", () => {
  it("skips a 9-word odd line even with a natural comma (line count stays at 2)", () => {
    const lines = [
      "Short even line.",
      "You notice a quiet warmth, and it fills you.",  // 9w, odd index 1
    ];
    const result = deterministicNameFallback(lines, "Tim");
    expect(result.length).toBe(2);                   // line count unchanged
    expect(result[1]).toBe("You notice a quiet warmth, and it fills you."); // unchanged
    expect(/\bTim\b/i.test(result[1])).toBe(false);  // name not placed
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

// ── AT-532-4: validatePlacement upper bound and adjacency ─────────────────────

describe("AT-532-4: validatePlacement enforces upper bound and adjacency", () => {
  it("rejects result when more than 50% of lines have the name", () => {
    const sixOrig = TEN_LINES.slice(0, 6);
    // 4/6 = 67% > 50%
    const tooMany = [
      "Tim, you are calm and confident.",
      "Your voice is clear and steady, Tim.",
      "Tim, you feel a quiet strength within you.",
      "Your words flow with ease, Tim.",
      "You connect easily with others.",
      "You notice a gentle warmth in your chest.",
    ];
    expect(validatePlacement(sixOrig, tooMany, "Tim")).toBe(false);
  });

  it("rejects result with two consecutive named lines", () => {
    const fiveLines = TEN_LINES.slice(0, 5);
    const adjacent = [
      "Tim, you are calm and confident.",
      "Your voice is clear and steady, Tim.",  // adjacent to previous
      "You feel a quiet strength within you.",
      "Your words flow with ease.",
      "You connect easily with others.",
    ];
    expect(validatePlacement(fiveLines, adjacent, "Tim")).toBe(false);
  });
});

// ── AT-532-5: Unicode name handling ──────────────────────────────────────────

describe("AT-532-5: validatePlacement works with accented names", () => {
  it("accepts a valid result with an accented name (2 of 5 lines named = 40%)", () => {
    const fiveOrig = [
      "You feel peace settling in.",
      "Let go of all tension.",
      "You are safe here.",
      "Trust the process.",
      "You are whole.",
    ];
    const result = [
      "You feel peace settling in, José.",
      "Let go of all tension.",
      "José, you are safe here.",
      "Trust the process.",
      "You are whole.",
    ]; // 2/5 = 40%
    expect(validatePlacement(fiveOrig, result, "José")).toBe(true);
  });

  it("rejects when accented name appears on only 1 of 5 lines (20%)", () => {
    const fiveLines = TEN_LINES.slice(0, 5);
    const lowFreq = [
      "You are calm and confident, José.",
      "Your voice is clear and steady.",
      "You feel a quiet strength within you.",
      "Your words flow with ease.",
      "You connect easily with others.",
    ]; // 1/5 = 20%
    expect(validatePlacement(fiveLines, lowFreq, "José")).toBe(false);
  });
});

// ── AT-532-6: Fallback casing and one-word line handling ─────────────────────

describe("AT-532-6: deterministicNameFallback preserves 'I' and handles one-word lines", () => {
  it("preserves 'I' at the start of a line in start position", () => {
    // 4 odd lines needed so position cycles: end (line 1), start (line 3)
    const lines = [
      "Even line.",
      "I trust this process deeply.",  // odd index 1 → end position
      "Even line.",
      "I am calm and steady.",         // odd index 3 → start position
    ];
    const result = deterministicNameFallback(lines, "Tim");
    expect(/^Tim,\s/i.test(result[3])).toBe(true);  // start position used
    expect(result[3]).toMatch(/^Tim, I /);           // "I" not lowercased to "i"
  });

  it("falls back to end position for a one-word line in the middle slot", () => {
    // 6 lines, posIdx cycles end (1) → start (3) → middle (5)
    const lines = [
      "Even.",
      "Odd one.",
      "Even.",
      "Odd three.",
      "Even.",
      "Breathe.",  // odd index 5 → middle slot but only 1 word → falls back to end
    ];
    const result = deterministicNameFallback(lines, "Tim");
    expect(result[5]).toBe("Breathe, Tim.");         // end-style output, no corrupt "Breathe., Tim."
    expect(/^Tim,\s/i.test(result[5])).toBe(false);  // not start
  });
});
