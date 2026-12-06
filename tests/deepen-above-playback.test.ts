/**
 * Structural order check: Deepen must appear above Playback in the recording view.
 * Tim, 2026-12-06: "yes to 540 deepen above playback"
 *
 * Both tests read the source file and assert position (line number), so they
 * fail if the blocks are reordered back without updating this file.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));

function lineOf(src: string, pattern: RegExp | string): number {
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const re = typeof pattern === "string" ? new RegExp(pattern) : pattern;
    if (re.test(lines[i])) return i + 1; // 1-indexed
  }
  return -1;
}

describe("web: Deepen appears above Playback in app/library/[id]/page.tsx", () => {
  const src = readFileSync(join(root, "app/library/[id]/page.tsx"), "utf8");

  it("DeepenPanel renders before PlaylistPlayer", () => {
    const deepenLine = lineOf(src, /<DeepenPanel/);
    const playbackLine = lineOf(src, /<PlaylistPlayer/);
    expect(deepenLine, "DeepenPanel must be in the JSX").toBeGreaterThan(0);
    expect(playbackLine, "PlaylistPlayer must be in the JSX").toBeGreaterThan(0);
    expect(deepenLine, "DeepenPanel must appear before PlaylistPlayer").toBeLessThan(playbackLine);
  });
});

describe("native: Deepen appears above Playback in native/app/(tabs)/library/[id].tsx", () => {
  const src = readFileSync(join(root, "native/app/(tabs)/library/[id].tsx"), "utf8");

  it("DeepenPanel renders before the Playback accordion", () => {
    // The Playback accordion is identified by its accessibility label comment.
    const deepenLine = lineOf(src, /<DeepenPanel/);
    // Match the comment that marks the playback accordion block.
    const playbackLine = lineOf(src, /Playback accordion/);
    expect(deepenLine, "DeepenPanel must be in the JSX").toBeGreaterThan(0);
    expect(playbackLine, "Playback accordion must be in the JSX").toBeGreaterThan(0);
    expect(deepenLine, "DeepenPanel must appear before the Playback accordion").toBeLessThan(playbackLine);
  });

  it("DeepenPanel renders exactly once (no accidental duplicate)", () => {
    const count = src.split("\n").filter((l) => /<DeepenPanel/.test(l)).length;
    expect(count, "DeepenPanel must appear exactly once").toBe(1);
  });
});
