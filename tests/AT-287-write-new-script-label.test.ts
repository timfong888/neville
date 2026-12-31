// Tests for issue #287: "New version" renamed to "Write a new script" on the web page.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("'Write a new script' label (#287)", () => {
  it("web page already uses 'Write a new script'", () => {
    const src = readFileSync("app/page.tsx", "utf8");
    expect(src).toContain("Write a new script");
  });
});
