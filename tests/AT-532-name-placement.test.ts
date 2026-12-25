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

import { deterministicNameFallback, maxNonAdjacentEligibleIndices, repairWordCount, validatePlacement, verbatimInvariant } from "@/lib/server/namePlacement";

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

describe("ordinary words that match the listener's name", () => {
  it.each([
    ["Joy", "You feel joy in your chest."],
    ["Grace", "You move with grace, and feel calm."],
    ["Joy", "Joy, peace, and calm surround you."],
    ["Grace", "With grace, and patience, you grow."],
    ["Grace", "Grace, hope, and joy fill you."],
    ["Joy", "Amazing grace, Joy, and peace surround you."],
    ["Grace", "Grace, you see, is a quiet strength."],
    ["Grace", "Grace, like a river, flows through you."],
    ["Joy", "I cherish peace, Joy."],
  ])("preserves ordinary language for %s", (name, line) => {
    const result = deterministicNameFallback([line, "You are calm and confident and very relaxed now."], name);
    expect(result[0]).toContain(line.slice(0, -1));
    expect(verbatimInvariant(line, result[0], name)).toBe(true);
    expect(verbatimInvariant(line, line.replace(new RegExp(name, "i"), ""), name)).toBe(false);
  });

  it("leaves ambiguous comma-delimited occurrences untouched", () => {
    const lines = [
      "Joy, you feel calm.",
      "Your breathing is steady, Joy.",
      "You know, Joy, you are safe.",
      "Joy, your voice is clear.",
      "I cherish peace, Joy.",
      "You feel, Joy, the warmth within.",
    ];
    expect(deterministicNameFallback(lines, "Joy")).toEqual(lines);
    expect(verbatimInvariant("I cherish peace, Joy.", "I cherish peace.", "Joy")).toBe(false);
    expect(verbatimInvariant("You know, Joy, you are safe.", "You know, you are safe.", "Joy")).toBe(false);
  });

  it("does not accept model output that removes an ordinary matching word", () => {
    const original = ["You feel joy in your chest.", ...TEN_LINES.slice(1, 5)];
    const result = [
      "You feel in your chest, Joy.",
      original[1],
      "Joy, you feel a quiet strength within you.",
      original[3],
      original[4],
    ];
    expect(validatePlacement(original, result, "Joy")).toBe(false);
  });

  it("does not repair an overlong reply by deleting an original ordinary word", () => {
    const original = ["With grace, you feel calm and safe right now."];
    const result = ["With grace, you feel calm and safe right now, Grace."];
    expect(repairWordCount(result, original, "Grace")).toEqual(original);
  });
});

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

// Use 9-word even lines (not eligible) so only the odd lines are selected by
// maxNonAdjacentEligibleIndices, giving a predictable end → start → middle cycle.
const NINE_WORD_LINE = "You are calm and confident and very relaxed now.";

describe("AT-532-2: deterministicNameFallback uses end, start, and middle positions", () => {
  it("cycles through end → start → middle across three consecutive eligible lines", () => {
    const sixLines = [
      NINE_WORD_LINE,         // 9w, not eligible → index 0
      "Odd line one here.",   // 4w, eligible → index 1 (end)
      NINE_WORD_LINE,         // 9w, not eligible → index 2
      "Odd line three here.", // 4w, eligible → index 3 (start)
      NINE_WORD_LINE,         // 9w, not eligible → index 4
      "Odd line five here.",  // 4w, eligible → index 5 (middle)
    ];
    const result = deterministicNameFallback(sixLines, "Tim");

    // All three eligible lines must carry the name.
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

  it("ineligible lines (over word limit) are never changed", () => {
    const lines = [NINE_WORD_LINE, "Odd.", NINE_WORD_LINE, "Odd."];
    const result = deterministicNameFallback(lines, "Tim");
    expect(result[0]).toBe(NINE_WORD_LINE);
    expect(result[2]).toBe(NINE_WORD_LINE);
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
    // 9-word even lines make odd lines the only selected indices.
    // posIdx: index 1 → end, index 3 → start.
    const lines = [
      NINE_WORD_LINE,                 // not eligible → index 0
      "I trust this process deeply.", // 5w, eligible → index 1 (end)
      NINE_WORD_LINE,                 // not eligible → index 2
      "I am calm and steady.",        // 4w, eligible → index 3 (start)
    ];
    const result = deterministicNameFallback(lines, "Tim");
    expect(/^Tim,\s/i.test(result[3])).toBe(true);  // start position used
    expect(result[3]).toMatch(/^Tim, I /);           // "I" not lowercased to "i"
  });

  it("falls back to end position for a one-word line in the middle slot", () => {
    // posIdx: index 1 → end, index 3 → start, index 5 → middle (but 1 word → end).
    const lines = [
      NINE_WORD_LINE,  // not eligible → index 0
      "Odd one.",      // 2w, eligible → index 1 (end)
      NINE_WORD_LINE,  // not eligible → index 2
      "Odd three.",    // 2w, eligible → index 3 (start)
      NINE_WORD_LINE,  // not eligible → index 4
      "Breathe.",      // 1w, eligible → index 5 (middle slot → falls back to end)
    ];
    const result = deterministicNameFallback(lines, "Tim");
    expect(result[5]).toBe("Breathe, Tim.");         // end-style output, no corrupt "Breathe., Tim."
    expect(/^Tim,\s/i.test(result[5])).toBe(false);  // not start
  });
});

// ── AT-532-7: validatePlacement enforces position variety ────────────────────

describe("AT-532-7: validatePlacement rejects same-position model replies", () => {
  it("rejects result where all 4 named lines use end position (no variety)", () => {
    const allEnd = [
      "You are calm and confident, Tim.",              // end
      "Your voice is clear and steady.",
      "You feel a quiet strength within you, Tim.",    // end
      "Your words flow with ease.",
      "You connect easily with others, Tim.",          // end
      "You notice a gentle warmth in your chest.",
      "You are grateful for this inner peace, Tim.",   // end
      "You speak with clarity and purpose.",
      "You are at ease in every conversation.",
      "You carry this calm wherever you go.",
    ]; // 4/10 = 40%, no adjacency — but all end → variety check must reject
    expect(validatePlacement(TEN_LINES, allEnd, "Tim")).toBe(false);
  });

  it("rejects result where 2 named lines use the same position", () => {
    const fiveLines = TEN_LINES.slice(0, 5);
    const samePos = [
      "You are calm and confident, Tim.",  // end
      "Your voice is clear and steady.",
      "You feel a quiet strength within you, Tim.",  // end (same position as line 0)
      "Your words flow with ease.",
      "You connect easily with others.",
    ]; // 2/5 = 40%, no adjacency — but both end → variety check must reject
    expect(validatePlacement(fiveLines, samePos, "Tim")).toBe(false);
  });

  it("accepts result where 2 named lines use different positions", () => {
    const fiveLines = TEN_LINES.slice(0, 5);
    const twoPos = [
      "You are calm and confident, Tim.",  // end
      "Your voice is clear and steady.",
      "Tim, you feel a quiet strength within you.",  // start
      "Your words flow with ease.",
      "You connect easily with others.",
    ]; // 2/5 = 40%, no adjacency, 2 different positions ✓
    expect(validatePlacement(fiveLines, twoPos, "Tim")).toBe(true);
  });
});

// ── AT-532-8: validatePlacement uses adjacency-aware minimum cap ─────────────

describe("AT-532-8: validatePlacement caps minimum at max non-adjacent eligible", () => {
  it("accepts 1 name when only adjacent lines 0–1 are eligible in a 5-line script", () => {
    // Lines 2–4 are 9 words each; only lines 0 and 1 are eligible but they're adjacent.
    // ceil(5×0.35)=2 but max-non-adjacent-eligible=1 → minRequired=1.
    const fiveLines = [
      "You are calm here.",
      "You feel steady and clear.",
      NINE_WORD_LINE,
      NINE_WORD_LINE,
      NINE_WORD_LINE,
    ];
    const oneNameResult = [
      "You are calm here, Tim.",
      "You feel steady and clear.",
      NINE_WORD_LINE,
      NINE_WORD_LINE,
      NINE_WORD_LINE,
    ];
    expect(validatePlacement(fiveLines, oneNameResult, "Tim")).toBe(true);
  });

  it("confirms maxNonAdjacentEligibleIndices returns [0] for two adjacent eligible lines", () => {
    const fiveLines = [
      "You are calm here.",
      "You feel steady and clear.",
      NINE_WORD_LINE,
      NINE_WORD_LINE,
      NINE_WORD_LINE,
    ];
    expect(maxNonAdjacentEligibleIndices(fiveLines)).toEqual([0]);
  });

  it("rejects 0 names even when only 1 non-adjacent eligible line exists", () => {
    const fiveLines = [
      "You are calm here.",
      "You feel steady and clear.",
      NINE_WORD_LINE,
      NINE_WORD_LINE,
      NINE_WORD_LINE,
    ];
    // No name placed → withName=0 < minRequired=1
    expect(validatePlacement(fiveLines, fiveLines, "Tim")).toBe(false);
  });
});
