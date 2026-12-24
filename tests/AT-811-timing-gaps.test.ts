import { describe, test, expect } from "vitest";
import { resolveLineStarts } from "@/lib/create";
import { segmentLines, phraseStartsToLineStarts, phraseEndsToLineEnds } from "@/lib/speech/pauses";
import { readStarts, readEnds } from "@/lib/api/client";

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

describe("AT-811: phraseStartsToLineStarts / phraseEndsToLineEnds", () => {
  test("single-phrase lines map 1:1", () => {
    const scriptLines = ["Short one.", "Short two.", "Short three."];
    const segments = segmentLines(scriptLines, 0);
    // Each line is one phrase, so mapping is identity
    const phraseStarts = [0, 0.4, 0.75];
    const phraseEnds = [0.38, 0.73, 1.0];
    expect(phraseStartsToLineStarts(phraseStarts, segments)).toEqual([0, 0.4, 0.75]);
    expect(phraseEndsToLineEnds(phraseEnds, segments)).toEqual([0.38, 0.73, 1.0]);
  });

  test("split lines: start is first phrase start, end is last phrase end", () => {
    // maxWords=9; a 10-word sentence splits into two phrases
    const longLine = "one two three four five six seven eight nine ten";
    const shortLine = "Short.";
    const scriptLines = [longLine, shortLine];
    const segments = segmentLines(scriptLines, 0, 9);
    // segments: [phrase0a, phrase0b, phrase1] where phrase0a/0b come from longLine
    expect(segments.length).toBe(3);
    const phraseStarts = [0, 0.3, 0.7];
    const phraseEnds = [0.28, 0.68, 1.0];
    // lineStarts: start of longLine = phraseStarts[0], start of shortLine = phraseStarts[2]
    expect(phraseStartsToLineStarts(phraseStarts, segments)).toEqual([0, 0.7]);
    // lineEnds: end of longLine = phraseEnds[1], end of shortLine = phraseEnds[2]
    expect(phraseEndsToLineEnds(phraseEnds, segments)).toEqual([0.68, 1.0]);
  });

  test("output length equals number of original script lines", () => {
    const scriptLines = ["First line is long enough to split at some natural point here.", "Short.", "Also short."];
    const segments = segmentLines(scriptLines, 0);
    const phraseValues = new Array(segments.length).fill(0).map((_, i) => i / segments.length);
    expect(phraseStartsToLineStarts(phraseValues, segments).length).toBe(scriptLines.length);
    expect(phraseEndsToLineEnds(phraseValues, segments).length).toBe(scriptLines.length);
  });
});

describe("AT-811: repeat-mode timing must match body-line count, not recorded count", () => {
  test("slicing N+1 starts to N body lines preserves correct timing", () => {
    const bodyLines = ["Line one.", "Line two.", "Line three."];
    const refrain = "Be well.";
    const allStarts = [0, 0.25, 0.55, 0.85];
    expect(allStarts.length).toBe(bodyLines.length + 1);
    const bodyStarts = allStarts.slice(0, bodyLines.length);
    expect(bodyStarts).toEqual([0, 0.25, 0.55]);
    expect(readStarts(JSON.stringify(bodyStarts), bodyLines.length)).toEqual(bodyStarts);
  });

  test("N+1 length array is rejected by readStarts when count is N", () => {
    const bodyLines = ["Line one.", "Line two.", "Line three."];
    const allStarts = [0, 0.25, 0.55, 0.85];
    expect(readStarts(JSON.stringify(allStarts), bodyLines.length)).toBeUndefined();
  });
});

describe("AT-811: readEnds parses X-Line-Ends header correctly", () => {
  test("valid monotonic ends are returned", () => {
    const header = JSON.stringify([0.3, 0.65, 1.0]);
    expect(readEnds(header, 3)).toEqual([0.3, 0.65, 1.0]);
  });

  test("wrong-length array is rejected", () => {
    const header = JSON.stringify([0.3, 0.65]);
    expect(readEnds(header, 3)).toBeUndefined();
  });

  test("non-monotonic ends are rejected", () => {
    const header = JSON.stringify([0.3, 0.9, 0.5]);
    expect(readEnds(header, 3)).toBeUndefined();
  });

  test("null header returns undefined", () => {
    expect(readEnds(null, 3)).toBeUndefined();
  });

  test("readStarts and readEnds both accept valid paired data", () => {
    const starts = JSON.stringify([0, 0.25, 0.6]);
    const ends = JSON.stringify([0.24, 0.59, 1.0]);
    expect(readStarts(starts, 3)).toEqual([0, 0.25, 0.6]);
    expect(readEnds(ends, 3)).toEqual([0.24, 0.59, 1.0]);
  });
});
