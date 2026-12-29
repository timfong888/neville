/**
 * Regression tests for issue #536.
 *
 * #536: The library [id] screen (single recording) was titled "Library",
 *       same as the list screen. It reads "Edit Recording" (NEV-79).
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

// ── #536: Screen title uniqueness ─────────────────────────────────────────────

describe("#536: library stack screen titles are unique and descriptive", () => {
  it("the [id] screen is titled 'Edit Recording', not 'Library'", () => {
    // Finds the Stack.Screen for [id] and checks its title option.
    const match = /Stack\.Screen\s+name="\[id\]"[^>]*title:\s*"([^"]+)"/.exec(libLayout);
    expect(match).not.toBeNull();
    expect(match![1]).toBe("Edit Recording");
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
