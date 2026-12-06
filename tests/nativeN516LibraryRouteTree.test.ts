// N516 regression: navigating to library/[id] triggers useVisibleTabsWithRedirect
// because the dynamic `[id]` segment conflicts with the visible `library` tab —
// expo-router matches `library` to the visible tab rather than the hidden
// `library/[id]` sub-route, then redirects to the first visible tab (Create).
// Static href:null routes (create/recording, create/script) are unaffected because
// they resolve by exact path, not by dynamic pattern match. player/[id] is
// unaffected because there is no visible `player` tab to clash with.
// The fix: move library/[id] to the root Stack navigator, matching the original
// design intent in _layout.tsx: "Player and Library detail push on top."
//
// Two user flows are broken on main:
//   1. Library tab → tap a row → router.navigate('/library/:id') → redirect to Create
//   2. Create tab → save recording → router.navigate('/library/:id') → redirect to Create
//
// This test validates the route-tree fix via the real filesystem layout.
// No router spies — the assertions read the actual app/ directory and layout files.
// Interaction coverage (router.navigate call sites):
//   - Library row tap: tests/nativeN516LibraryNav.test.ts
//   - PlaybackBar now-playing link: tests/nativeN516OtherCallers.test.ts (RT-5b)
//   - Recording save path: tests/nativeN516OtherCallers.test.ts (RT-5c)

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP_DIR = resolve(__dirname, "../native/app");

describe("N516: library/[id] must be a Stack screen, not a hidden Tab", () => {
  it("library/[id].tsx lives in root app/, not inside app/(tabs)/library/", () => {
    // On main: (tabs)/library/[id].tsx exists → hidden tab → redirect to Create.
    expect(
      existsSync(resolve(APP_DIR, "(tabs)/library/[id].tsx")),
      "library/[id].tsx must NOT be inside (tabs) — the route name conflicts with the " +
        "visible library tab; expo-router's useVisibleTabsWithRedirect then redirects " +
        "to the first visible tab (Create), so the recording screen never appears",
    ).toBe(false);

    // On fix: app/library/[id].tsx exists → root Stack push → shows recording screen.
    expect(
      existsSync(resolve(APP_DIR, "library/[id].tsx")),
      "library/[id].tsx must exist as a root Stack screen (app/library/[id].tsx)",
    ).toBe(true);
  });

  it("root _layout.tsx declares library/[id] as a Stack.Screen", () => {
    const layout = readFileSync(resolve(APP_DIR, "_layout.tsx"), "utf-8");
    expect(
      layout,
      "app/_layout.tsx must declare a Stack.Screen for library/[id] so expo-router " +
        "pushes the recording screen on top of the tab bar",
    ).toContain('name="library/[id]"');
  });

  it("(tabs)/_layout.tsx does NOT declare library/[id] as a Tabs.Screen", () => {
    const tabsLayout = readFileSync(resolve(APP_DIR, "(tabs)/_layout.tsx"), "utf-8");
    expect(
      tabsLayout.includes('name="library/[id]"'),
      "(tabs)/_layout.tsx must not declare library/[id] as a Tabs.Screen — the route " +
        "name conflicts with the visible library tab, causing the redirect-to-Create bug",
    ).toBe(false);
  });
});

// Create flow: open Create → record or submit → save → land on Recording screen.
// recording.tsx calls router.navigate(`/library/${c.savedId}`) on save (line ~138).
// That route must be in the root Stack; routing through the tabs navigator triggers
// the same library-route-conflict redirect-to-Create bug.
describe("N516: Create flow — save must land on Recording screen", () => {
  it("Create tab is accessible (not href:null in tabs layout)", () => {
    const tabsLayout = readFileSync(resolve(APP_DIR, "(tabs)/_layout.tsx"), "utf-8");
    // create must appear as a named tab in the TABS array.
    expect(tabsLayout).toContain('"create"');
    // It must NOT appear in a Tabs.Screen with href:null — that would hide the Create tab.
    const hiddenBlocks = tabsLayout.match(
      /Tabs\.Screen[^/]*href:\s*null[^/]*/gs,
    ) ?? [];
    for (const block of hiddenBlocks) {
      expect(
        block,
        "A Tabs.Screen with href:null must not name 'create'",
      ).not.toContain('"create"');
    }
  });

  it("recording.tsx save path navigates to /library/:id (the fix destination)", () => {
    const rec = readFileSync(resolve(APP_DIR, "(tabs)/create/recording.tsx"), "utf-8");
    // keep() calls router.navigate(`/library/${c.savedId}`) — this is the save-and-open path.
    expect(rec).toMatch(/router\.navigate\(`\/library\/\$\{c\.savedId\}`\)/);
    // Must NOT use push — push fires a PUSH action that the root Stack handles differently.
    expect(rec).not.toMatch(/router\.push\(`\/library\/\$\{c\.savedId\}`\)/);
  });

  it("save destination /library/:id is a Stack screen, not a hidden Tab", () => {
    // This is the decisive route-tree check for the Create flow — same root cause as
    // the Library row tap. Both broken on main; both fixed by moving library/[id] to root Stack.
    expect(
      existsSync(resolve(APP_DIR, "(tabs)/library/[id].tsx")),
      "library/[id].tsx must NOT be inside (tabs) — the Create save also navigates here, " +
        "so the same library-route-conflict triggers the useVisibleTabsWithRedirect redirect",
    ).toBe(false);

    expect(
      existsSync(resolve(APP_DIR, "library/[id].tsx")),
      "library/[id].tsx must exist as a root Stack screen for the Create save flow",
    ).toBe(true);
  });
});
