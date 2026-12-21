import { describe, expect, it } from "vitest";
import { frozenCopy } from "@/lib/share";

describe("share routes", () => {
  it("uses the saved account copy rather than request text", () => {
    expect(frozenCopy({
      title: "  Quiet evening  ",
      lines: ["  Breathe slowly.  "],
      voiceName: "Warm voice",
    }, 1_000)).toEqual({
      ok: true,
      title: "Quiet evening",
      lines: ["Breathe slowly."],
      voiceName: "Warm voice",
    });
  });

  it("rejects a saved copy with no shareable lines", () => {
    expect(frozenCopy({ title: "Quiet evening", lines: [], voiceName: "" }, 1_000)).toEqual({
      ok: false,
      error: "Shared scripts need 1 to 40 lines.",
    });
  });
});
