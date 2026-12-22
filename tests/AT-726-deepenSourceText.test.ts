/**
 * Unit tests for deepenSourceText (issue #726).
 * Verifies the helper correctly picks lines over want and slices long scripts.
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

  it("falls back to want when all lines are whitespace-only", () => {
    const m = { lines: ["", "   ", "\t"], want: "original wish" };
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

  it("MAX_DEEPEN_SOURCE_CHARS covers a full library script (MAX_LINES × (MAX_LINE + 1))", () => {
    // 40 lines of 400 chars joined with spaces: 40 × 400 + 39 = 16,039 chars max.
    expect(MAX_DEEPEN_SOURCE_CHARS).toBe(16040);
  });

  it("filters empty lines before joining — no double-space artifacts", () => {
    const m = { lines: ["Good morning.", "", "Believe it."], want: "original wish" };
    expect(deepenSourceText(m)).toBe("Good morning. Believe it.");
  });

  it("returns empty string when lines is absent and want is undefined", () => {
    const m = { lines: undefined, want: undefined } as unknown as Parameters<typeof deepenSourceText>[0];
    expect(deepenSourceText(m)).toBe("");
  });

  it("trims leading/trailing whitespace from want fallback", () => {
    const m = { lines: [], want: "  original wish  " };
    expect(deepenSourceText(m)).toBe("original wish");
  });
});
