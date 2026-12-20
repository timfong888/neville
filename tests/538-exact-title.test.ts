import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { displayTitle, toYouStatement } from "@/lib/script";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("#538: exact-words recordings get a real I AM title, not FALLBACK_TITLE", () => {
  it("adult-tier exact-mode path sets a title on the script object", () => {
    const src = readFileSync(join(root, "app/api/manifest/route.ts"), "utf8");
    const adultBlock = src.slice(
      src.indexOf("if (isAdult)"),
      src.indexOf("} // end if (isAdult)") + 1,
    );
    expect(
      adultBlock,
      "adult-tier exact-mode script must include a title derived from the wish",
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

  it("both standard and adult-tier exact-mode paths set a title", () => {
    const src = readFileSync(join(root, "app/api/manifest/route.ts"), "utf8");
    const matches = [...src.matchAll(/title:\s*displayTitle\(toYouStatement\(want\)\)/g)];
    expect(matches.length, "both standard and adult-tier exact-mode paths must set a title").toBeGreaterThanOrEqual(2);
  });

  it("manifest route imports displayTitle and toYouStatement from @/lib/script", () => {
    const src = readFileSync(join(root, "app/api/manifest/route.ts"), "utf8");
    expect(src).toContain("displayTitle");
    expect(src).toContain("toYouStatement");
  });
});
