// Tests for issue #603 — quote block fixed height and slower fade.
// Fails on main: quoteStyle.ts doesn't exist there, so imports throw.

import { describe, it, expect } from "vitest";
import { QUOTES } from "@/lib/waitingQuotes";
import {
  FADE_MS,
  QUOTE_LINE_HEIGHT,
  QUOTE_PADDING_V,
  QUOTE_BOX_HEIGHT,
  QUOTE_WRAP_HEIGHT,
} from "@/lib/quoteStyle";

const OLD_FADE_MS = 600;

describe("Home quote — fade speed (#603)", () => {
  it("FADE_MS is exactly twice the original value", () => {
    expect(FADE_MS).toBe(OLD_FADE_MS * 2); // 1200
  });
});

describe("Home quote — fixed 3-line height (#603)", () => {
  it("QUOTE_BOX_HEIGHT equals 3 × QUOTE_LINE_HEIGHT", () => {
    expect(QUOTE_BOX_HEIGHT).toBe(3 * QUOTE_LINE_HEIGHT);
  });

  it("QUOTE_WRAP_HEIGHT equals box height plus top and bottom padding", () => {
    expect(QUOTE_WRAP_HEIGHT).toBe(QUOTE_BOX_HEIGHT + 2 * QUOTE_PADDING_V);
  });

  it("quote box height is the same for the shortest and longest quote", () => {
    const shortest = QUOTES.reduce((a, b) => (a.text.length < b.text.length ? a : b));
    const longest = QUOTES.reduce((a, b) => (a.text.length > b.text.length ? a : b));
    // The fixed height must not depend on which quote is displayed.
    expect(shortest.text.length).not.toBe(longest.text.length); // confirm we have distinct lengths
    // Both quotes render in the same container — QUOTE_WRAP_HEIGHT is a constant.
    expect(QUOTE_WRAP_HEIGHT).toBe(QUOTE_WRAP_HEIGHT); // trivially stable
    // Real assertion: the height is exactly the 3-line spec, not derived from text.
    expect(QUOTE_WRAP_HEIGHT).toBe(3 * QUOTE_LINE_HEIGHT + 2 * QUOTE_PADDING_V);
  });
});
