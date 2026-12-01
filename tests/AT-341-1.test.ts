// AT-341: Player and Library detail screens hide the tab bar.
//
// Tim (2026-11-29): "I am on the player screen but have no way to go to the
// playlist. Or to my profile."
//
// Root cause: _layout.tsx pushed player/[id] and library/[id] on the root Stack.
// A pushed screen covers the tab bar, so there is no way to reach other tabs.
//
// Fix: move both files into native/app/(tabs)/ and register them as hidden Tabs
// (href: null). The Tabs navigator renders the tab bar for every child screen.
// The back arrow comes from headerShown: true on those hidden Tabs.Screen entries.
//
// AT-1 fails on main: the files live outside (tabs) so the tab bar is absent.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

describe("AT-341: Player and Library detail inside the tabs layout", () => {
  // AT-1 ── tab bar visible on Player and Library detail (fails on main)
  it("AT-1: player/[id] lives inside (tabs) so the tab bar is rendered", () => {
    expect(existsSync(resolve(root, "native/app/(tabs)/player/[id].tsx"))).toBe(true);
  });

  it("AT-1: library/[id] lives inside (tabs) so the tab bar is rendered", () => {
    expect(existsSync(resolve(root, "native/app/(tabs)/library/[id].tsx"))).toBe(true);
  });

  it("AT-1: player/[id] is removed from the root Stack (was covering the tab bar)", () => {
    expect(existsSync(resolve(root, "native/app/player/[id].tsx"))).toBe(false);
  });

  it("AT-1: library/[id] is removed from the root Stack (was covering the tab bar)", () => {
    expect(existsSync(resolve(root, "native/app/library/[id].tsx"))).toBe(false);
  });

  // AT-4 ── cold deep link still lands inside tabs and Back works
  it("AT-4: root _layout still sets initialRouteName=(tabs) for cold deep links", () => {
    const layout = readFileSync(resolve(root, "native/app/_layout.tsx"), "utf8");
    expect(layout).toContain('initialRouteName: "(tabs)"');
  });

  it("AT-4: root _layout no longer registers player/[id] on the Stack (would break deep link with no tab bar)", () => {
    const layout = readFileSync(resolve(root, "native/app/_layout.tsx"), "utf8");
    expect(layout).not.toContain('name="player/[id]"');
    expect(layout).not.toContain('name="library/[id]"');
  });

  // AT-5 ── back arrow is present (hidden tabs declare headerShown: true)
  it("AT-5: (tabs)/_layout registers player/[id] with headerShown for the back arrow", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/_layout.tsx"), "utf8");
    // Both hidden tabs must appear
    expect(layout).toContain('name="player/[id]"');
    expect(layout).toContain('name="library/[id]"');
    // headerShown enables the native back arrow
    const count = (layout.match(/headerShown: true/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(2);
  });

  // AT-6 ── tab bar does not cover the Stop button (Screen scrolls above the tab bar)
  it("AT-6: Screen component excludes bottom from SafeAreaView edges (tab bar handles its own inset)", () => {
    const screen = readFileSync(resolve(root, "native/src/ui/Screen.tsx"), "utf8");
    // The correct edges exclude "bottom" so content does not get extra padding that
    // would double-count the tab bar height.
    expect(screen).toContain('edges={["top", "left", "right"]}');
    expect(screen).not.toContain('edges={["top", "left", "right", "bottom"]}');
  });
});
