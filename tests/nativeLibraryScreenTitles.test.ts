/**
 * Regression tests for issues #533 and #536.
 *
 * #536: The library [id] screen (single recording) was titled "Library",
 *       same as the list screen. It should read "Recording".
 * #533: CurrentLinePanel must have a fixed minimum height so controls
 *       below it do not shift from line to line.
 *
 * Tests read source files directly (no React Native render needed), following
 * the pattern in nativeHiddenTabRoutes.test.ts.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const libLayout = readFileSync(join(root, "native/app/(tabs)/library/_layout.tsx"), "utf8");
const currentLinePanel = readFileSync(join(root, "native/src/ui/CurrentLinePanel.tsx"), "utf8");
const libraryDetail = readFileSync(join(root, "native/app/(tabs)/library/[id].tsx"), "utf8");

// ── #536: Screen title uniqueness ─────────────────────────────────────────────

describe("#536: library stack screen titles are unique and descriptive", () => {
  it("the [id] screen is titled 'Recording', not 'Library'", () => {
    // Finds the Stack.Screen for [id] and checks its title option.
    const match = /Stack\.Screen\s+name="\[id\]"[^>]*title:\s*"([^"]+)"/.exec(libLayout);
    expect(match).not.toBeNull();
    expect(match![1]).toBe("Recording");
    expect(match![1]).not.toBe("Library");
  });

  it("all Stack.Screen titles within the library stack are unique", () => {
    const titles: string[] = [];
    for (const m of libLayout.matchAll(/title:\s*"([^"]+)"/g)) {
      titles.push(m[1]);
    }
    // Filter out empty; every declared title must be unique.
    const unique = new Set(titles);
    expect(unique.size).toBe(titles.length);
  });
});

// ── #533: CurrentLinePanel fixed height ───────────────────────────────────────

describe("#533: CurrentLinePanel line style has a fixed minimum height", () => {
  it("the line style declares minHeight ≥ 72 (3 lines × 24px line-height)", () => {
    // Parse the minHeight value from the source.
    // Looks for: line: { ..., minHeight: <N>, ... }
    const match = /line:\s*\{[^}]*minHeight:\s*(\d+)/.exec(currentLinePanel);
    expect(match, "line style must declare minHeight").not.toBeNull();
    const minHeight = parseInt(match![1], 10);
    expect(minHeight).toBeGreaterThanOrEqual(72);
  });

  it("the line style has lineHeight: 24 (anchors the minHeight calculation)", () => {
    expect(/line:\s*\{[^}]*lineHeight:\s*24/.test(currentLinePanel)).toBe(true);
  });
});

// ── #533: Next-item title lookup ──────────────────────────────────────────────

describe("#533: library detail screen resolves next-item title from library", () => {
  it("declares nextItemTitle state initialized to null", () => {
    expect(/useState<string \| null>\(null\)/.test(libraryDetail) ||
           /useState.*null.*nextItemTitle/.test(libraryDetail) ||
           /nextItemTitle.*useState/.test(libraryDetail)).toBe(true);
  });

  it("Next: row shows title and hides while loading (no raw UUID)", () => {
    // Row uses nextItemTitle directly — never shows the raw UUID nextItemId.
    expect(/Next:.*nextItemTitle/.test(libraryDetail)).toBe(true);
    // Guard requires both nextItemId (exists) and nextItemTitle (loaded) before rendering.
    expect(/nextItemId && nextItemTitle/.test(libraryDetail)).toBe(true);
    // The raw ID must not appear alone as the Next: label.
    expect(/Next:.*nextItemId[^T]/.test(libraryDetail)).toBe(false);
  });

  it("effect clears nextItemTitle before async fetch to avoid stale title on playlist advance", () => {
    // After the nid guard, setNextItemTitle(null) must appear before library.get() so the
    // row is hidden during the loading window and can't show the previous item's title.
    const src = libraryDetail;
    const nidGuardIdx = src.indexOf("if (!nid) { setNextItemTitle(null); return; }");
    const clearBeforeFetchIdx = src.indexOf("setNextItemTitle(null);\n    let live = true;");
    expect(nidGuardIdx, "nid guard must be present").toBeGreaterThan(-1);
    expect(clearBeforeFetchIdx, "setNextItemTitle(null) must appear before the async fetch").toBeGreaterThan(nidGuardIdx);
  });
});
