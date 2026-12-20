/**
 * #197: Script scroll list during playback in library detail screen.
 *
 * The library detail screen must show a ScrollView listing all script lines
 * during active playback, with the current line highlighted and past lines
 * dimmed. The styles (scriptScroll, scriptLine, scriptCurrent, scriptPast)
 * were wired up in an earlier PR but the JSX was never added.
 *
 * Layer 1 — structural guard: the ScrollView with testID="script-scroll-list"
 *   must exist in the hero section, after CurrentLinePanel and before transport.
 *
 * Layer 2 — style wiring: each style must be referenced in the JSX to ensure
 *   the highlight and dim logic is connected.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = readFileSync(
  join(root, "native/app/(tabs)/library/[id].tsx"),
  "utf8",
);

function lineOf(source: string, pattern: RegExp | string): number {
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const re = typeof pattern === "string" ? new RegExp(pattern) : pattern;
    if (re.test(lines[i])) return i + 1;
  }
  return -1;
}

describe("#197: script scroll list exists during playback", () => {
  it("ScrollView with testID='script-scroll-list' is present", () => {
    expect(src).toContain('testID="script-scroll-list"');
  });

  it("script-scroll-list appears after CurrentLinePanel", () => {
    const panelLine = lineOf(src, /<CurrentLinePanel/);
    const scrollLine = lineOf(src, /script-scroll-list/);
    expect(panelLine, "CurrentLinePanel must exist").toBeGreaterThan(0);
    expect(scrollLine, "script-scroll-list must exist").toBeGreaterThan(0);
    expect(
      scrollLine,
      "script-scroll-list must appear after CurrentLinePanel",
    ).toBeGreaterThan(panelLine);
  });

  it("script-scroll-list appears before active transport controls", () => {
    const scrollLine = lineOf(src, /script-scroll-list/);
    const transportLine = lineOf(src, /testID="library-play-transport-active"/);
    expect(scrollLine, "script-scroll-list must exist").toBeGreaterThan(0);
    expect(transportLine, "active transport testID must exist").toBeGreaterThan(0);
    expect(
      scrollLine,
      "script-scroll-list must appear before active transport",
    ).toBeLessThan(transportLine);
  });
});

describe("#197: script scroll list wires all four styles", () => {
  it("s.scriptScroll is used in JSX", () => {
    expect(src).toMatch(/s\.scriptScroll/);
  });

  it("s.scriptLine is used in JSX (not just in the StyleSheet)", () => {
    const lines = src.split("\n");
    const jsxUses = lines.filter(
      (l) => l.includes("s.scriptLine") && !l.includes("scriptLine:"),
    );
    expect(
      jsxUses.length,
      "s.scriptLine must be referenced in JSX, not only in style definitions",
    ).toBeGreaterThan(0);
  });

  it("s.scriptCurrent is used in JSX", () => {
    const lines = src.split("\n");
    const jsxUses = lines.filter(
      (l) => l.includes("s.scriptCurrent") && !l.includes("scriptCurrent:"),
    );
    expect(jsxUses.length).toBeGreaterThan(0);
  });

  it("s.scriptPast is used in JSX", () => {
    const lines = src.split("\n");
    const jsxUses = lines.filter(
      (l) => l.includes("s.scriptPast") && !l.includes("scriptPast:"),
    );
    expect(jsxUses.length).toBeGreaterThan(0);
  });
});

describe("#197: scroll list is gated on active playback and multi-line script", () => {
  it("conditional includes active/playlistActive check", () => {
    const scrollLine = lineOf(src, /script-scroll-list/);
    expect(scrollLine).toBeGreaterThan(0);
    const lines = src.split("\n");
    const context = lines.slice(Math.max(0, scrollLine - 5), scrollLine).join("\n");
    expect(
      context,
      "scroll list must be gated on active or playlistActive",
    ).toMatch(/active|playlistActive/);
  });

  it("conditional includes m.lines.length > 1 check", () => {
    const scrollLine = lineOf(src, /script-scroll-list/);
    expect(scrollLine).toBeGreaterThan(0);
    const lines = src.split("\n");
    const context = lines.slice(Math.max(0, scrollLine - 5), scrollLine).join("\n");
    expect(
      context,
      "scroll list must only appear when there are multiple lines",
    ).toMatch(/m\.lines\.length\s*>\s*1/);
  });
});
