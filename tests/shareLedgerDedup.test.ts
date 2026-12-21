import { describe, expect, it } from "vitest";
import { parseShare } from "@/lib/share";

describe("share request identity", () => {
  it("accepts a valid saved manifestation id", () => {
    expect(parseShare({ manifestationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" })).toEqual({
      ok: true,
      manifestationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
  });

  it("does not accept request text in place of a saved copy id", () => {
    expect(parseShare({ title: "Calm", lines: ["Breathe."] })).toEqual({
      ok: false,
      error: "Which manifestation?",
    });
  });
});
