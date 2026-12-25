/**
 * Unit tests for deepenSourceText (issue #726).
 * Verifies the helper picks the current script and preserves valid long scripts.
 */
import { describe, expect, it } from "vitest";
import { deepenSourceText, MAX_DEEPEN_SOURCE_CHARS } from "@/lib/library/model";

describe("deepenSourceText", () => {
  it("returns joined lines when lines exist", () => {
    const m = { lines: ["Line one.", "Line two.", "Line three."], want: "original wish" };
    expect(deepenSourceText(m)).toBe("Line one. Line two. Line three.");
  });

  it("falls back to want when lines is empty", () => {
    const m = { lines: [], want: "original wish" };
    expect(deepenSourceText(m)).toBe("original wish");
  });

  it("slices to MAX_DEEPEN_SOURCE_CHARS when script exceeds limit", () => {
    const longLine = "W".repeat(MAX_DEEPEN_SOURCE_CHARS + 1000);
    const m = { lines: [longLine], want: "short wish" };
    expect(deepenSourceText(m).length).toBe(MAX_DEEPEN_SOURCE_CHARS);
  });

  it("does not slice when script is within limit", () => {
    const m = { lines: ["A short script."], want: "short wish" };
    expect(deepenSourceText(m)).toBe("A short script.");
  });

  it("preserves all 40 maximum-length lines and their separators", () => {
    const lines = Array.from({ length: 40 }, (_, i) => String(i % 10).repeat(400));
    expect(deepenSourceText({ lines, want: "wish" })).toBe(lines.join(" "));
    expect(lines.join(" ").length).toBe(MAX_DEEPEN_SOURCE_CHARS);
  });

  it("falls back to the wish for whitespace-only lines", () => {
    expect(deepenSourceText({ lines: [" ", "\t"], want: "original wish" })).toBe("original wish");
  });
});
