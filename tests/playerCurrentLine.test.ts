import { describe, expect, it } from "vitest";
import { lineAt, lineForProgress } from "@/lib/create";
import { lineStarts } from "@/lib/audio";

const LINES = ["I am calm and confident.", "My mind is clear.", "I deserve good things."];

describe("lineStarts", () => {
  it("first line always starts at 0", () => {
    const s = lineStarts(LINES);
    expect(s[0]).toBe(0);
  });

  it("produces one start per line", () => {
    expect(lineStarts(LINES)).toHaveLength(LINES.length);
  });

  it("starts are strictly increasing", () => {
    const s = lineStarts(LINES);
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThan(s[i - 1]);
  });

  it("handles a single line", () => {
    expect(lineStarts(["one line"])).toEqual([0]);
  });
});

describe("lineAt", () => {
  it("returns 0 at progress 0", () => {
    expect(lineAt([0, 0.4, 0.75], 0)).toBe(0);
  });

  it("advances when progress crosses the next start", () => {
    expect(lineAt([0, 0.4, 0.75], 0.4)).toBe(1);
    expect(lineAt([0, 0.4, 0.75], 0.75)).toBe(2);
  });

  it("stays on the last line past 1", () => {
    expect(lineAt([0, 0.4, 0.75], 0.99)).toBe(2);
  });
});

describe("lineForProgress", () => {
  const starts = lineStarts(LINES);

  it("returns a line index for even (recording) clip indices", () => {
    expect(lineForProgress(0, 0, starts)).toBe(0);
    expect(lineForProgress(2, 0, starts)).toBe(0);
    expect(lineForProgress(4, 0, starts)).toBe(0);
  });

  it("returns null for odd (gap) clip indices", () => {
    expect(lineForProgress(1, 0.5, starts)).toBeNull();
    expect(lineForProgress(3, 0.5, starts)).toBeNull();
  });

  it("advances the line as progress increases on a voice clip", () => {
    const s = lineStarts(LINES);
    // Progress just past the second line's start → line 1
    expect(lineForProgress(0, s[1] + 0.001, starts)).toBe(1);
    // Progress just past the third line's start → line 2
    expect(lineForProgress(0, s[2] + 0.001, starts)).toBe(2);
  });

  it("works the same regardless of which voice clip round (loop-safe)", () => {
    const atStart = lineForProgress(0, 0, starts);
    expect(lineForProgress(2, 0, starts)).toBe(atStart);
    expect(lineForProgress(100, 0, starts)).toBe(atStart);
  });
});

// Regression guard: displayed line must change only when the active line index changes,
// not on every progress tick. Models the lastLineRef pattern in native/app/player/[id].tsx.
describe("line display — no churn from progress ticks", () => {
  const LINES_REG = ["First line.", "Second line.", "Third line.", "Fourth line."];
  const starts = lineStarts(LINES_REG);

  function simulateRenders(ticks: { index: number; progress: number }[]): string[] {
    let lastLine = 0;
    return ticks.map(({ index, progress }) => {
      const l = lineForProgress(index, progress, starts);
      if (l !== null) lastLine = l;
      return LINES_REG[lastLine];
    });
  }

  it("rapid progress ticks within one line all show the same text", () => {
    // Many ticks, all within line 0 (progress < starts[1])
    const ticks = Array.from({ length: 20 }, (_, i) => ({ index: 0, progress: (i / 20) * starts[1] * 0.99 }));
    const displayed = simulateRenders(ticks);
    const unique = new Set(displayed);
    expect(unique.size).toBe(1);
    expect([...unique][0]).toBe("First line.");
  });

  it("displayed text changes exactly once per line boundary crossed", () => {
    const ticks = [
      { index: 0, progress: 0 },
      { index: 0, progress: starts[1] * 0.5 },   // still line 0
      { index: 0, progress: starts[1] + 0.001 },  // crosses → line 1
      { index: 0, progress: starts[1] + 0.01 },   // still line 1
      { index: 0, progress: starts[2] + 0.001 },  // crosses → line 2
      { index: 0, progress: starts[3 - 1] + 0.01 }, // still line 2
    ];
    const displayed = simulateRenders(ticks);
    expect(displayed[0]).toBe("First line.");
    expect(displayed[1]).toBe("First line.");   // no change mid-line
    expect(displayed[2]).toBe("Second line.");  // changed at boundary
    expect(displayed[3]).toBe("Second line.");  // no change mid-line
    expect(displayed[4]).toBe("Third line.");   // changed at boundary
    expect(displayed[5]).toBe("Third line.");   // no change mid-line
  });

  it("gap clips (odd index) hold the last line — no blank or flicker", () => {
    const ticks = [
      { index: 0, progress: starts[1] + 0.001 }, // voice clip → line 1
      { index: 1, progress: 0.5 },                // gap clip → null, holds line 1
      { index: 1, progress: 0.9 },                // still gap → holds line 1
      { index: 2, progress: 0 },                  // next voice clip → line 0 again
    ];
    const displayed = simulateRenders(ticks);
    expect(displayed[0]).toBe("Second line.");
    expect(displayed[1]).toBe("Second line."); // gap: holds
    expect(displayed[2]).toBe("Second line."); // gap: holds
    expect(displayed[3]).toBe("First line.");  // new voice clip starts at beginning
  });
});
