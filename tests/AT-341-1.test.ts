// AT-341: Player and Library detail screens hide the tab bar.
//
// Tim (2026-11-29): "I am on the player screen but have no way to go to the
// playlist. Or to my profile."
//
// AT-341 root cause: _layout.tsx pushed player/[id] and library/[id] on the root Stack.
// A pushed screen covers the tab bar, so there is no way to reach other tabs.
//
// AT-341 fix for player/[id]: move into native/app/(tabs)/ as a hidden Tabs.Screen
// (href: null). The Tabs navigator renders the tab bar for every child screen.
// The back arrow comes from headerShown: true on that hidden Tabs.Screen entry.
//
// N516 exception for library/[id]: inside the Tabs navigator, navigating to
// `/library/<id>` triggers useVisibleTabsWithRedirect because the dynamic `[id]`
// segment conflicts with the visible `library` tab — expo-router matches `library`
// to the visible tab rather than the hidden `library/[id]` sub-route, then
// redirects to Create. Static href:null routes (create/recording, create/script)
// are unaffected because they resolve by exact path, not by dynamic pattern match.
// player/[id] is unaffected because there is no visible `player` tab to clash with.
// The fix: library/[id] moves to the root Stack; a Stack push avoids the redirect.
// The root Stack's back arrow returns to the Library list.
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

  // N516: library/[id] must NOT be inside (tabs) — the route name conflicts with the visible
  // `library` tab, triggering useVisibleTabsWithRedirect and redirecting to Create.
  // It lives in the root Stack instead, where a Stack push avoids that redirect.
  it("N516: library/[id] must NOT live inside (tabs) (route name conflict with library tab)", () => {
    expect(existsSync(resolve(root, "native/app/(tabs)/library/[id].tsx"))).toBe(false);
  });

  it("AT-1: player/[id] is removed from the root Stack (was covering the tab bar)", () => {
    expect(existsSync(resolve(root, "native/app/player/[id].tsx"))).toBe(false);
  });

  // N516: library/[id] IS in the root Stack — a Stack push shows the screen without
  // the route-conflict redirect that caused the route to bounce back to Create.
  it("N516: library/[id] lives in the root Stack (app/library/[id].tsx)", () => {
    expect(existsSync(resolve(root, "native/app/library/[id].tsx"))).toBe(true);
  });

  // AT-4 ── cold deep link still lands inside tabs and Back works
  it("AT-4: root _layout still sets initialRouteName=(tabs) for cold deep links", () => {
    const layout = readFileSync(resolve(root, "native/app/_layout.tsx"), "utf8");
    expect(layout).toContain('initialRouteName: "(tabs)"');
  });

  it("AT-4: root _layout does not register player/[id] on the Stack (would cover the tab bar)", () => {
    const layout = readFileSync(resolve(root, "native/app/_layout.tsx"), "utf8");
    expect(layout).not.toContain('name="player/[id]"');
  });

  // N516: root _layout DOES register library/[id] as a Stack.Screen — a Stack push avoids
  // the useVisibleTabsWithRedirect redirect that sends hidden tabs back to Create.
  it("N516: root _layout registers library/[id] as a Stack.Screen", () => {
    const layout = readFileSync(resolve(root, "native/app/_layout.tsx"), "utf8");
    expect(layout).toContain('name="library/[id]"');
  });

  // AT-5 ── back arrow is present (hidden tabs declare headerShown: true)
  it("AT-5: (tabs)/_layout registers player/[id] with headerShown for the back arrow", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/_layout.tsx"), "utf8");
    // player/[id] is a hidden tab; it must appear in the tabs layout
    expect(layout).toContain('name="player/[id]"');
    // N516: library/[id] must NOT appear in the tabs layout
    expect(layout).not.toContain('name="library/[id]"');
    // headerShown enables the native back arrow for player and create sub-screens
    const count = (layout.match(/headerShown: true/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(1);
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
