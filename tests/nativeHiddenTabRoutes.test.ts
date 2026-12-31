// Regression for #435 (Create does nothing) and #516 (Library row tap opens Create).
//
// Cause, read in expo-router 58 (standard-navigation/useVisibleTabsWithRedirect.js) and
// reproduced in a browser build of main c84acad: `href: null` on a Tabs.Screen marks the tab
// hidden, and the tabs navigator replaces a focused hidden tab with the first visible tab.
// The first visible tab is Create. So /create/script, /create/voice, /create/recording,
// /library/:id and /player/:id could never stay on screen: each bounced to Create.
//
// Rule: a screen a user navigates to is never a hidden tab. Detail screens live in a stack
// inside their tab, which also keeps the tab bar (#341, #348).
//
// Every test below fails on main c84acad.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const tabsDir = join(root, "native/app/(tabs)");
const tabsLayout = readFileSync(join(tabsDir, "_layout.tsx"), "utf8");

/** Names of the Tabs.Screen entries hidden with `href: null`. */
function hiddenTabs(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<Tabs\.Screen\s+name="([^"]+)"([\s\S]*?)\/>/g)) {
    if (/href:\s*null/.test(m[2])) out.push(m[1]);
  }
  return out;
}

/** Every route file under a directory, as a route name ("create/script"). */
function routes(dir: string): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...routes(p));
    else if (/\.tsx$/.test(f) && f !== "_layout.tsx") out.push(relative(tabsDir, p).replace(/\.tsx$/, ""));
  }
  return out;
}

describe("no screen a user opens is a hidden tab (#435, #516)", () => {
  it("no tab is hidden — index is now the Home screen, not a redirect", () => {
    expect(hiddenTabs(tabsLayout)).toEqual([]);
  });

  it("the tabs layout declares no nested route (a name with a slash) as a tab", () => {
    const names = [...tabsLayout.matchAll(/<Tabs\.Screen\s+name="([^"]+)"/g)].map((m) => m[1]);
    expect(names.filter((n) => n.includes("/"))).toEqual([]);
  });

  it("every nested route under (tabs) sits in a folder with its own stack layout", () => {
    const nested = routes(tabsDir).filter((r) => r.includes("/"));
    expect(nested.length).toBeGreaterThan(0);
    for (const r of nested) {
      const folder = join(tabsDir, r.split("/")[0]);
      const layout = join(folder, "_layout.tsx");
      expect(existsSync(layout), `${r} needs ${relative(root, layout)}`).toBe(true);
      expect(readFileSync(layout, "utf8")).toContain("<Stack");
    }
  });

  it("Create and Library are folders with an index screen, so their stack owns the tab", () => {
    for (const tab of ["create", "library"]) {
      expect(existsSync(join(tabsDir, tab, "index.tsx"))).toBe(true);
      expect(existsSync(join(tabsDir, `${tab}.tsx`))).toBe(false);
    }
  });

  it("the routes the app navigates to all exist under a stack", () => {
    const all = routes(tabsDir);
    for (const r of ["create/script", "library/[id]"]) expect(all).toContain(r);
  });
});

const appDir = join(root, "native/app");
const layoutSource = (file: string) => readFileSync(join(appDir, file), "utf8");

describe("Record returns Home: the routes no screen opens are gone (#952)", () => {
  it("AT-952-4a: the app has no player route", () => {
    expect(readdirSync(appDir, { recursive: true }).filter((f) => String(f).startsWith("player"))).toEqual([]);
    expect(layoutSource("_layout.tsx")).not.toContain('name="player');
  });

  it("AT-952-4b: Create has only its index and script steps", () => {
    expect(routes(tabsDir).filter((r) => r.startsWith("create/")).sort()).toEqual(["create/index", "create/script"]);
    const registered = [...layoutSource("(tabs)/create/_layout.tsx").matchAll(/<Stack\.Screen\s+name="([^"]+)"/g)].map((m) => m[1]);
    expect(registered).toEqual(["index", "script"]);
  });

  it("AT-952-4d: no app code links or navigates to /create/recording", () => {
    const files = ["native/app", "native/src", "native/targets", "native/modules", "app", "lib"]
      .map((d) => join(root, d))
      .filter((d) => existsSync(d))
      .flatMap((d) => readdirSync(d, { recursive: true }).map((f) => join(d, String(f))))
      .filter((f) => /\.(tsx?|swift|json)$/.test(f) && !/__tests__|node_modules/.test(f) && statSync(f).isFile());
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => /create\/recording\b/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
