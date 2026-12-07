// AT-341: Player and Library detail screens hide the tab bar.
//
// Tim (2026-11-29): "I am on the player screen but have no way to go to the
// playlist. Or to my profile."
//
// History: #342 put player/[id] and library/[id] inside (tabs) as hidden tabs (href: null) to
// keep the tab bar. The tabs navigator redirects a focused hidden tab to the first visible
// tab, so a Library row tap opened Create (#516). The tab bar is now kept by a stack inside
// the Library tab (library/_layout.tsx). See tests/nativeHiddenTabRoutes.test.ts.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

describe("AT-341: Player and Library detail inside the tabs layout", () => {
  // AT-1 ── tab bar visible on Library detail: it lives in the Library tab's own stack
  it("AT-1: library/[id] lives inside (tabs) so the tab bar is rendered", () => {
    expect(existsSync(resolve(root, "native/app/(tabs)/library/[id].tsx"))).toBe(true);
  });

  it("AT-1: library/[id] is not on the root Stack (it would cover the tab bar)", () => {
    expect(existsSync(resolve(root, "native/app/library/[id].tsx"))).toBe(false);
    const layout = readFileSync(resolve(root, "native/app/_layout.tsx"), "utf8");
    expect(layout).not.toContain('name="library/[id]"');
  });

  // AT-4 ── cold deep link still lands inside tabs and Back works
  it("AT-4: root _layout still sets initialRouteName=(tabs) for cold deep links", () => {
    const layout = readFileSync(resolve(root, "native/app/_layout.tsx"), "utf8");
    expect(layout).toContain('initialRouteName: "(tabs)"');
  });

  it("AT-4: the Library stack puts the list under a cold-opened recording", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/library/_layout.tsx"), "utf8");
    expect(layout).toContain('initialRouteName: "index"');
  });

  // AT-5 ── back arrow is present: the Library stack shows a header on the recording
  it("AT-5: library/_layout registers [id] on a Stack with a header for the back arrow", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/library/_layout.tsx"), "utf8");
    expect(layout).toContain("<Stack");
    expect(layout).toMatch(/name="\[id\]" options=\{\{ title: "Recording" \}\}/);
  });

  // AT-6 ── tab bar does not cover the Stop button (Screen scrolls above the tab bar)
  it("AT-6: Screen component excludes bottom from SafeAreaView edges (tab bar handles its own inset)", () => {
    const screen = readFileSync(resolve(root, "native/src/ui/Screen.tsx"), "utf8");
    // "bottom" must never appear in the edges — the tab bar handles its own inset.
    expect(screen).not.toContain('"bottom"');
    // The edges are now conditional: when a navigation header is present (header > 0)
    // the top edge is omitted to prevent double-counting the safe area (issue #566).
    expect(screen).toMatch(/header\s*>\s*0\s*\?\s*\["left",\s*"right"\]/);
    // When no navigation header, the top edge is included for the status bar.
    expect(screen).toMatch(/:\s*\["top",\s*"left",\s*"right"\]/);
  });
});
