// Tests for issue #287: "New version" renamed to "Write a new script" on native screens.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("'Write a new script' label replaces 'New version' (#287)", () => {
  it("recording screen uses 'Write a new script' (not 'New version')", () => {
    const src = readFileSync("native/app/(tabs)/create/recording.tsx", "utf8");
    expect(src).toContain("Write a new script");
    expect(src).not.toMatch(/New version/);
  });

  it("script review screen uses 'Write a new script' (not 'New version')", () => {
    const src = readFileSync("native/app/(tabs)/create/script.tsx", "utf8");
    expect(src).toContain("Write a new script");
    expect(src).not.toMatch(/New version/);
  });

  it("web page already uses 'Write a new script'", () => {
    const src = readFileSync("app/page.tsx", "utf8");
    expect(src).toContain("Write a new script");
  });
});
