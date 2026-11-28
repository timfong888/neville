// Acceptance tests for issue #319: whole-line display, hold through pauses, centred text.
// These tests FAIL on main before the fix is applied.
//   - AT-1, AT-6, AT-7: import `currentLineText` which does not exist on main.
//   - AT-5: imports `PHRASE_TEXT_ALIGN` which does not exist on main.
import { describe, expect, it } from "vitest";
import { PHRASE_BOX_MIN_HEIGHT, PHRASE_TEXT_ALIGN, currentLineText } from "@/lib/phraseBox";
import { lineForProgress } from "@/lib/create";
import { lineStarts as charLineStarts } from "@/lib/audio";

// ── AT-1 ─────────────────────────────────────────────────────────────────────
// The displayed text equals one complete script line, never a sub-phrase.
// Old code split lines > MAX_PHRASE_WORDS; new code always shows the whole line.
describe("AT-1: displayed text equals one complete script line", () => {
  it("returns a 3-word line unchanged", () => {
    const lines = ["You are calm."];
    expect(currentLineText(lines, 0)).toBe("You are calm.");
  });

  it("returns a 13-word line unchanged (no sub-splitting)", () => {
    const lines = [
      "Your breath flows freely and easily through every moment of this beautiful day.",
    ];
    expect(currentLineText(lines, 0)).toBe(
      "Your breath flows freely and easily through every moment of this beautiful day.",
    );
  });

  it("returns null for an empty or whitespace-only line", () => {
    expect(currentLineText([""], 0)).toBeNull();
    expect(currentLineText(["   "], 0)).toBeNull();
  });

  it("returns null for an out-of-range index", () => {
    expect(currentLineText(["Hello."], 5)).toBeNull();
    expect(currentLineText([], 0)).toBeNull();
  });
});

// ── AT-2 ─────────────────────────────────────────────────────────────────────
// Active line changes only when progress crosses a lineStart boundary —
// never mid-line, never during a pause.
describe("AT-2: active line changes only at lineStart boundaries", () => {
  it("stays on line 0 for all progress values strictly before lineStarts[1]", () => {
    const starts = [0, 0.4, 0.75];
    expect(lineForProgress(0, 0.0, starts)).toBe(0);
    expect(lineForProgress(0, 0.2, starts)).toBe(0);
    expect(lineForProgress(0, 0.39, starts)).toBe(0);
  });

  it("advances to line 1 exactly at lineStarts[1]", () => {
    const starts = [0, 0.4, 0.75];
    expect(lineForProgress(0, 0.4, starts)).toBe(1);
  });

  it("stays on the last line until the clip ends", () => {
    const starts = [0, 0.4, 0.75];
    expect(lineForProgress(0, 0.75, starts)).toBe(2);
    expect(lineForProgress(0, 0.99, starts)).toBe(2);
    expect(lineForProgress(0, 1.0, starts)).toBe(2);
  });
});

// ── AT-3 ─────────────────────────────────────────────────────────────────────
// Gap/pause: lineForProgress returns null for gap clips (odd queue index),
// so the caller holds the last line and the box never goes blank.
describe("AT-3: gap clip returns null so caller holds the last line", () => {
  it("returns null for odd-indexed (gap) clips", () => {
    const starts = [0, 0.5];
    expect(lineForProgress(1, 0.0, starts)).toBeNull();
    expect(lineForProgress(1, 0.5, starts)).toBeNull();
    expect(lineForProgress(3, 0.0, starts)).toBeNull();
  });

  it("returns a valid line index for even-indexed (recording) clips", () => {
    const starts = [0, 0.5];
    expect(lineForProgress(0, 0.0, starts)).toBe(0);
    expect(lineForProgress(0, 0.6, starts)).toBe(1);
    expect(lineForProgress(2, 0.0, starts)).toBe(0);
  });
});

// ── AT-4 ─────────────────────────────────────────────────────────────────────
// Audio-based lineStarts give more accurate tracking than character-count.
// "A." is 2 characters; the long second line is 60+ characters.
// Char-count says line 1 starts at ~3%; audio reality (a 0.3 s utterance before
// a 7 s line) puts it at ~40%.
describe("AT-4: audio-based lineStarts used for timing (not character count)", () => {
  const lines = [
    "A.",
    "Your extraordinary intuition and remarkable luck for uncovering the hidden riches.",
  ];

  it("audio starts differ significantly from char-count for a very short first line", () => {
    const charStarts = charLineStarts(lines);
    // charStarts[1] ≈ 0.03 (2 / 84 chars); audio reality ≈ 0.40 — a 37-point gap
    const audioStarts = [0, 0.4];
    expect(Math.abs(audioStarts[1] - charStarts[1])).toBeGreaterThan(0.3);
  });

  it("lineForProgress with audio starts gives the correct line at a given progress", () => {
    const audioStarts = [0, 0.4];
    expect(lineForProgress(0, 0.0, audioStarts)).toBe(0);
    expect(lineForProgress(0, 0.3, audioStarts)).toBe(0);
    expect(lineForProgress(0, 0.4, audioStarts)).toBe(1);
    expect(lineForProgress(0, 0.9, audioStarts)).toBe(1);
  });
});

// ── AT-5 ─────────────────────────────────────────────────────────────────────
// PhraseBox text is centred.
describe("AT-5: PhraseBox text is centred", () => {
  it("PHRASE_TEXT_ALIGN equals 'center'", () => {
    expect(PHRASE_TEXT_ALIGN).toBe("center");
  });
});

// ── AT-6 ─────────────────────────────────────────────────────────────────────
// Fixed-size box (from issue 302) is retained; new exports exist.
describe("AT-6: required exports exist in lib/phraseBox", () => {
  it("exports PHRASE_BOX_MIN_HEIGHT as a positive number", () => {
    expect(typeof PHRASE_BOX_MIN_HEIGHT).toBe("number");
    expect(PHRASE_BOX_MIN_HEIGHT).toBeGreaterThan(0);
  });

  it("exports currentLineText as a function", () => {
    expect(typeof currentLineText).toBe("function");
  });

  it("exports PHRASE_TEXT_ALIGN as a string", () => {
    expect(typeof PHRASE_TEXT_ALIGN).toBe("string");
  });
});

// ── AT-7 ─────────────────────────────────────────────────────────────────────
// currentLineText is a pure function: same inputs always give the same output.
describe("AT-7: whole-line display is deterministic (same input = same output)", () => {
  it("currentLineText returns the same value on repeated calls", () => {
    const lines = ["You are powerful beyond measure.", "Your intuition guides you."];
    for (let i = 0; i < 5; i++) {
      expect(currentLineText(lines, 0)).toBe("You are powerful beyond measure.");
      expect(currentLineText(lines, 1)).toBe("Your intuition guides you.");
    }
  });

  it("call order does not affect the result", () => {
    const lines = ["First line.", "Second line.", "Third line."];
    expect(currentLineText(lines, 2)).toBe("Third line.");
    expect(currentLineText(lines, 0)).toBe("First line.");
    expect(currentLineText(lines, 2)).toBe("Third line.");
  });
});
