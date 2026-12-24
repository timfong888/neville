import { describe, expect, it } from "vitest";
import { deepenFallback } from "@/lib/server/deepenFallback";

describe("deepenFallback", () => {
  it.each([
    ["decimals", "The value is 3.14 today. Another thought follows."],
    ["abbreviations", "Dr. Smith uses e.g. examples. Another thought follows."],
    ["URLs", "Visit https://example.com/path?item=1 today. Another thought follows."],
    ["trailing unpunctuated text", "A calm beginning. The final thought"],
  ])("preserves text containing %s", (_case, source) => {
    const lines = deepenFallback(source, 3);
    expect(lines?.join(" ")).toContain(source);
  });
});
