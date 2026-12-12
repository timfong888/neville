// Regression guard: resolveLineStarts must reject malformed stored offsets and
// fall back to the character-proportion estimate. Each test case documents a
// specific bad input that the original `stored ?? lineStarts(lines)` accepted
// silently and that breaks read-along highlighting.
//
// Fix location: lib/create.ts resolveLineStarts / lineStartsValid.

import { describe, expect, it } from "vitest";
import { resolveLineStarts } from "@/lib/create";
import { lineStarts as estimate } from "@/lib/audio";

const LINES = ["First line.", "Second line.", "Third line."];
const FALLBACK = estimate(LINES);

describe("675: resolveLineStarts — rejects malformed stored offsets", () => {
  it("wrong length: shorter than line count → falls back", () => {
    // 2 starts for 3 lines — lineAt would map last line to index 1 forever
    const result = resolveLineStarts([0, 0.5], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("wrong length: longer than line count → falls back", () => {
    // Extra entry creates a phantom line boundary inside the last real line
    const result = resolveLineStarts([0, 0.33, 0.67, 0.9], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("contains NaN → falls back", () => {
    const result = resolveLineStarts([0, NaN, 0.67], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("contains Infinity → falls back", () => {
    const result = resolveLineStarts([0, Infinity, 0.67], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("contains -Infinity → falls back", () => {
    const result = resolveLineStarts([0, -Infinity, 0.67], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("value above 1 (out of range high) → falls back", () => {
    // e.g. [0.9, -0.1] from the review comment
    const result = resolveLineStarts([0, 0.5, 1.5], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("value below 0 (out of range low) → falls back", () => {
    const result = resolveLineStarts([0, -0.1, 0.5], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("not monotonically non-decreasing (unordered) → falls back", () => {
    // Descending: line 2 shown before line 1 at any progress
    const result = resolveLineStarts([0, 0.9, 0.5], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("fully reversed order → falls back", () => {
    const result = resolveLineStarts([0.9, 0.5, 0.1], LINES);
    expect(result).toEqual(FALLBACK);
  });

  it("valid offsets pass through unchanged (happy path not broken)", () => {
    const valid = [0, 0.4, 0.75];
    const result = resolveLineStarts(valid, LINES);
    expect(result).toBe(valid); // exact same reference
  });

  it("valid offsets with equal adjacent values pass (plateau OK)", () => {
    // Two lines with the same start share is unusual but valid under >= rule
    const valid = [0, 0.5, 0.5];
    const result = resolveLineStarts(valid, LINES);
    expect(result).toBe(valid);
  });

  it("undefined → falls back to estimate (old recording path)", () => {
    const result = resolveLineStarts(undefined, LINES);
    expect(result).toEqual(FALLBACK);
  });
});
