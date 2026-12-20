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

  it("the [id].tsx component dynamically sets title to m.title, falling back to 'Recording'", () => {
    const match = /Stack\.Screen\s+options=\{[^<]*title:\s*([^,}\n]+)/.exec(libraryDetail);
    expect(match).not.toBeNull();
    expect(match![1]).toMatch(/m\??\.title/);
    expect(match![1]).toMatch(/["']Recording["']/);
    expect(match![1]).not.toMatch(/["']Library["']/);
  });
});

// ── #533: CurrentLinePanel fixed height ───────────────────────────────────────

describe("#533: CurrentLinePanel line style has a fixed minimum height", () => {
  it("the line style declares minHeight ≥ 72 (3 lines × 24px line-height)", () => {
    // Parse the minHeight value from the source.
    // Looks for: lineBox: { ..., minHeight: <N>, ... }
    // (minHeight lives on the lineBox wrapper since #703 centered the text)
    const match = /lineBox:\s*\{[^}]*minHeight:\s*(\d+)/.exec(currentLinePanel);
    expect(match, "lineBox style must declare minHeight").not.toBeNull();
    const minHeight = parseInt(match![1], 10);
    expect(minHeight).toBeGreaterThanOrEqual(72);
  });

  it("the line style has lineHeight: 24 (anchors the minHeight calculation)", () => {
    expect(/line:\s*\{[^}]*lineHeight:\s*24/.test(currentLinePanel)).toBe(true);
  });
});

// ── #533 / #589: Next-item title lookup ──────────────────────────────────────

describe("#533 / #589: library detail screen shows next-item title from the playing queue", () => {
  it("Next: lookup uses nowPlaying.atIndex() — not idAtClipIndex or a raw UUID", () => {
    // nextAt comes from nowPlaying.atIndex(), which reads the playing session's
    // own Prepared rather than the shared lastQueueItems snapshot (#589).
    expect(libraryDetail).toContain("nowPlaying.atIndex(");
    // The old idAtClipIndex pattern must be gone.
    expect(libraryDetail).not.toContain("idAtClipIndex");
  });

  it("Next: skip button is disabled when hasNextItem is false (last item, single-item loop, or not in playlist)", () => {
    // The queue strip was removed; hasNextItem now gates the ⏭ skip button directly.
    expect(/disabled=\{!hasNextItem\}/.test(libraryDetail)).toBe(true);
  });

  it("hasNextItem requires np.total > 1 for loop playlists — prevents one-item loop showing Next (P3 fix)", () => {
    // Guard added in PR #591: (np.loop && np.total > 1) — must not show Next with a single recording.
    expect(libraryDetail).toContain("np.total > 1");
  });
});
