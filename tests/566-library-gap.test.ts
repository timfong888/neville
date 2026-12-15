// Layout regression guard for issue #566:
// Library recording view had ~160 px of dead space between the navigation "Library" header
// and the first (hero) card.  Root cause: Screen.tsx applied SafeAreaView edges=["top"]
// inside a content area that the navigation framework already places below the header,
// doubling the safe-area inset.
//
// Tests:
//   566-1  Screen skips the top edge when a nav header is present  (fails on main w/o fix)
//   566-2  Hero top padding is exactly space.lg (the one allowed spacing token)

import * as fs from "fs";
import * as path from "path";
import { describe, it, expect } from "vitest";

const SCREEN_SRC = path.resolve(__dirname, "../native/src/ui/Screen.tsx");
const DETAIL_SRC = path.resolve(__dirname, "../native/app/(tabs)/library/[id].tsx");

describe("Library detail layout — issue #566", () => {
  it("566-1: Screen removes the top SafeAreaView edge when a navigation header is present", () => {
    const src = fs.readFileSync(SCREEN_SRC, "utf-8");
    // The edges prop must be conditional: when header > 0, the "top" edge is omitted.
    // This is the fix that eliminates the dead space on the Library recording view.
    expect(src).toMatch(/header\s*>\s*0\s*\?/);
    // When header > 0, edges must NOT include "top"
    expect(src).toMatch(/header\s*>\s*0\s*\?\s*\["left",\s*"right"\]/);
  });

  it("566-2: hero padding-top is space.lg — first card starts exactly one spacing token below the header", () => {
    const src = fs.readFileSync(DETAIL_SRC, "utf-8");
    // The hero StyleSheet entry must use space.lg for padding (16 px), not a larger value.
    // Extracting the hero style block and checking for space.lg.
    const match = src.match(/hero:\s*\{([^}]+)\}/);
    expect(match).toBeTruthy();
    const heroBlock = match![1];
    expect(heroBlock).toMatch(/padding:\s*space\.lg/);
    // Must not use a larger token (space.xl = 24 px would exceed the 16 px budget)
    expect(heroBlock).not.toMatch(/padding:\s*space\.xl/);
  });
});
