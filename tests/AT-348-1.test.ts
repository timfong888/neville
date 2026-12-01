// AT-348: Create flow screens show the persistent tab bar.
//
// Tim (2026-11-30): "I cannot go to profile or settings or list from here.
// Is there a reason to not have a persistent nav bar on every screen?"
//
// Root cause: create/script, voice, and recording lived at native/app/create/,
// outside the (tabs) group. A screen pushed on the root Stack covers the tab bar.
//
// Fix: move all three files into native/app/(tabs)/create/ and register them
// as hidden Tabs.Screen entries (href: null) so the Tabs navigator renders the
// tab bar on every Create screen. Back still works via headerShown: true.
//
// AT-1 fails on main: the files live outside (tabs).
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

describe("AT-348: Create steps inside the tabs layout", () => {
  // AT-1 ── all three create screens live inside (tabs) (fails on main)
  it("AT-1: create/script lives inside (tabs) so the tab bar is rendered", () => {
    expect(existsSync(resolve(root, "native/app/(tabs)/create/script.tsx"))).toBe(true);
  });

  it("AT-1: create/voice lives inside (tabs) so the tab bar is rendered", () => {
    expect(existsSync(resolve(root, "native/app/(tabs)/create/voice.tsx"))).toBe(true);
  });

  it("AT-1: create/recording lives inside (tabs) so the tab bar is rendered", () => {
    expect(existsSync(resolve(root, "native/app/(tabs)/create/recording.tsx"))).toBe(true);
  });

  // AT-2 ── old location removed (fails on main)
  it("AT-2: create/script is removed from the root app/create/ folder", () => {
    expect(existsSync(resolve(root, "native/app/create/script.tsx"))).toBe(false);
  });

  it("AT-2: create/voice is removed from the root app/create/ folder", () => {
    expect(existsSync(resolve(root, "native/app/create/voice.tsx"))).toBe(false);
  });

  it("AT-2: create/recording is removed from the root app/create/ folder", () => {
    expect(existsSync(resolve(root, "native/app/create/recording.tsx"))).toBe(false);
  });

  // AT-3 ── (tabs)/_layout registers the hidden routes with back-arrow support
  it("AT-3: (tabs)/_layout registers create/script as a hidden tab", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/_layout.tsx"), "utf8");
    expect(layout).toContain('name="create/script"');
  });

  it("AT-3: (tabs)/_layout registers create/voice as a hidden tab", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/_layout.tsx"), "utf8");
    expect(layout).toContain('name="create/voice"');
  });

  it("AT-3: (tabs)/_layout registers create/recording as a hidden tab", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/_layout.tsx"), "utf8");
    expect(layout).toContain('name="create/recording"');
  });

  it("AT-3: each create hidden tab has href: null so it does not appear in the tab bar", () => {
    const layout = readFileSync(resolve(root, "native/app/(tabs)/_layout.tsx"), "utf8");
    // Count href: null occurrences — player/[id], library/[id], and all three create routes = 5 minimum
    const count = (layout.match(/href: null/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(5);
  });

  // AT-4 ── draft state survives navigating away and back
  // leave() resets in-flight generation (made/making/savedId) but intentionally
  // does not touch `want`, so the typed draft is still present when the user returns.
  it("AT-4: leave() in session.ts does not clear the want field", () => {
    const session = readFileSync(resolve(root, "native/src/create/session.ts"), "utf8");
    // Extract the leave() function body to verify it does not write want: ""
    const leaveMatch = session.match(/export function leave\(\)[^{]*\{([^}]+)\}/);
    expect(leaveMatch).not.toBeNull();
    const leaveBody = leaveMatch![1];
    expect(leaveBody).not.toMatch(/want\s*:/);
  });
});
