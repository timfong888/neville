import { describe, expect, it } from "vitest";
import { deepenFallback } from "@/lib/server/deepenFallback";

describe("deepenFallback", () => {
  it("keeps trailing text without sentence punctuation", () => {
    const lines = deepenFallback("A calm beginning. The final thought", 3);
    expect(lines?.join(" ")).toContain("A calm beginning. The final thought");
  });
});
