import { describe, expect, it } from "vitest";
import { displayTitle, toYouStatement } from "@/lib/script";

describe("#538: exact-words recordings get a real I AM title, not FALLBACK_TITLE", () => {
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
});
