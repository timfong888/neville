import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { displayTitle, toYouStatement } from "@/lib/script";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("#538: exact-words recordings get a real I AM title, not FALLBACK_TITLE", () => {
  it("manifest route sets a title on the exact-mode script object", () => {
    const src = readFileSync(join(root, "app/api/manifest/route.ts"), "utf8");
    const exactBlock = src.slice(
      src.indexOf("const { lines, refrain } = exactLines(want, name);"),
      src.indexOf("const { lines, refrain } = exactLines(want, name);") + 300,
    );
    expect(
      exactBlock,
      "exact-mode script must include a title derived from the wish",
    ).toMatch(/title:\s*displayTitle\(toYouStatement\(want\)\)/);
  });

  it("displayTitle(toYouStatement(want)) produces a non-fallback title for a typical wish", () => {
    const title = displayTitle(toYouStatement("I want to sleep deeply every night"));
    expect(title).not.toBe("A moment of calm");
    expect(title.length).toBeGreaterThan(0);
    expect(title).toBe("Sleep deeply every night");
  });

  it("displayTitle(toYouStatement(want)) handles 'I am confident' style wishes", () => {
    const title = displayTitle(toYouStatement("I am confident and calm"));
    expect(title).not.toBe("A moment of calm");
    expect(title).toBe("Confident and calm");
  });

  it("adult-tier exact-mode path also sets a title", () => {
    const src = readFileSync(join(root, "app/api/manifest/route.ts"), "utf8");
    const matches = [...src.matchAll(/source:\s*"exact",\s*refrain,\s*title:\s*displayTitle\(toYouStatement\(want\)\)/g)];
    expect(matches.length, "both standard and adult exact-mode paths must set a title").toBeGreaterThanOrEqual(2);
  });

  it("manifest route imports displayTitle and toYouStatement from @/lib/script", () => {
    const src = readFileSync(join(root, "app/api/manifest/route.ts"), "utf8");
    expect(src).toContain("displayTitle");
    expect(src).toContain("toYouStatement");
  });
});
