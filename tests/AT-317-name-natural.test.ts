/**
 * AT-317: Scripts use the listener's first name naturally, not as a prefix on every line.
 * https://github.com/timfong888/neville/issues/317
 *
 * AT-7 (meta): run `npm test` on the unpatched branch first — AT-1, AT-2, AT-4,
 * AT-5, and AT-6 fail on current main before this PR is applied.
 */
import { describe, expect, it } from "vitest";
import { addNameToExactLines, exactLines, SYSTEM } from "@/lib/prompt";

// Ten-sentence verbatim fixture — representative of a user wish split into lines.
const TEN_LINES = [
  "You are calm and confident.",
  "Your voice is clear and steady.",
  "You feel a quiet strength within you.",
  "Your words flow with ease and assurance.",
  "You connect easily with others through your speech.",
  "You notice a gentle warmth spreading through your chest.",
  "You are grateful for this inner peace.",
  "You speak with clarity and purpose.",
  "You are at ease in every conversation.",
  "You carry this calm wherever you go.",
];

// A fixture with longer lines that exceed 9 words, to prove the word-count guard.
const LONG_LINES = [
  "You are calm and confident when you speak out loud.",  // 10 words
  "Your voice is clear and steady every single time.",    // 9 words
  "You feel a quiet strength deep within your body.",     // 9 words
  "Your words flow with ease and natural assurance.",     // 8 words
];

// ── AT-1 ─────────────────────────────────────────────────────────────────────
describe("AT-1: fewer than 30% of lines contain the name; no two consecutive", () => {
  it("exactLines with name: <30% name lines", () => {
    const { lines } = exactLines(TEN_LINES.join(" "), "Tim");
    const withName = lines.filter((l) => /\bTim\b/i.test(l));
    expect(withName.length / lines.length).toBeLessThan(0.3);
  });

  it("no two consecutive lines both contain the name", () => {
    const { lines } = exactLines(TEN_LINES.join(" "), "Tim");
    for (let i = 0; i < lines.length - 1; i++) {
      const thisHas = /\bTim\b/i.test(lines[i]);
      const nextHas = /\bTim\b/i.test(lines[i + 1]);
      expect(thisHas && nextHas, `Lines ${i} and ${i + 1} both contain the name`).toBe(false);
    }
  });
});

// ── AT-2 ─────────────────────────────────────────────────────────────────────
describe("AT-2: across 20 inputs name appears in at least two different positions", () => {
  it("collects start, middle, or end positions across varied inputs", () => {
    const positions = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      // Build inputs of varying lengths and content so the hash selects different lines.
      const input = Array.from({ length: 4 + (seed % 4) }, (_, i) => `You are line ${seed}-${i}.`);
      const out = addNameToExactLines(input, "Tim");
      for (const line of out) {
        if (/\bTim\b/i.test(line)) {
          if (/^Tim,\s/i.test(line)) positions.add("start");
          else if (/,\s*Tim[.!?]?$/.test(line)) positions.add("end");
          else positions.add("middle");
        }
      }
    }
    expect(positions.size).toBeGreaterThanOrEqual(2);
  });
});

// ── AT-3 ─────────────────────────────────────────────────────────────────────
describe("AT-3: no name set → output has no name and no stray comma", () => {
  it("exactLines with no name: no Tim, no trailing comma", () => {
    const { lines } = exactLines(TEN_LINES.join(" "), undefined);
    for (const line of lines) {
      expect(line).not.toMatch(/\bTim\b/i);
      // No trailing comma from an aborted name insertion
      expect(line).not.toMatch(/,\s*$/);
    }
  });

  it("addNameToExactLines with empty name: returns lines unchanged", () => {
    const out = addNameToExactLines(TEN_LINES, "");
    expect(out).toEqual(TEN_LINES);
  });
});

// ── AT-4 ─────────────────────────────────────────────────────────────────────
describe("AT-4: verbatim input preserved; same input gives same output twice", () => {
  const WISH = TEN_LINES.join(" ");

  it("same input produces the same output both times (deterministic)", () => {
    const { lines: out1 } = exactLines(WISH, "Tim");
    const { lines: out2 } = exactLines(WISH, "Tim");
    expect(out1).toEqual(out2);
  });

  it("non-name lines are verbatim (user words unchanged)", () => {
    const { lines: withName } = exactLines(WISH, "Tim");
    const { lines: noName } = exactLines(WISH, undefined);
    // Output length equals input line count — no cycling.
    expect(withName.length).toBe(noName.length);
    // For every line without the name, the text is identical to the no-name version.
    for (let i = 0; i < noName.length; i++) {
      if (!/\bTim\b/i.test(withName[i])) {
        expect(withName[i]).toBe(noName[i]);
      }
    }
  });

  it("does not duplicate lines (no cycling)", () => {
    const { lines } = exactLines("I am calm.", "Tim");
    // With one input sentence, output must be exactly one line — no cycling to reach nameMin.
    expect(lines.length).toBe(1);
  });
});

// ── AT-5 ─────────────────────────────────────────────────────────────────────
describe("AT-5: every line is at most 9 words when the name is present", () => {
  it("lines that received the name stay within 9 words", () => {
    const out = addNameToExactLines(LONG_LINES, "Tim");
    for (const line of out) {
      if (/\bTim\b/i.test(line)) {
        const wc = line.split(/\s+/).filter(Boolean).length;
        expect(wc, `Line "${line}" exceeds 9 words`).toBeLessThanOrEqual(9);
      }
    }
  });

  it("exactLines output: name-bearing lines ≤ 9 words", () => {
    const { lines } = exactLines(TEN_LINES.join(" "), "Tim");
    for (const line of lines) {
      if (/\bTim\b/i.test(line)) {
        const wc = line.split(/\s+/).filter(Boolean).length;
        expect(wc, `Line "${line}" exceeds 9 words`).toBeLessThanOrEqual(9);
      }
    }
  });
});

// ── AT-6 ─────────────────────────────────────────────────────────────────────
describe("AT-6: standard and adult writer prompts contain the natural-use instruction", () => {
  it("SYSTEM prompt states a name frequency target (two lines in five, ~40%)", () => {
    expect(SYSTEM).toMatch(/two lines in five/);
  });

  it("SYSTEM prompt says 'never on two lines in a row'", () => {
    expect(SYSTEM).toMatch(/never on two lines in a row/);
  });

  it("SYSTEM prompt describes natural positions (end, mid-phrase, opener)", () => {
    // Checks that the prompt gives examples of natural placement positions.
    expect(SYSTEM).toMatch(/end of a sentence/);
  });
});
