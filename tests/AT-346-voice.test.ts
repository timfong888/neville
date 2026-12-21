import { describe, expect, it } from "vitest";
import { DEFAULT_VOICE_ID, resolveVoice } from "@/lib/voices";

describe("AT-346 voice selection", () => {
  it("preserves a selectable requested voice", () => {
    expect(resolveVoice("gemini-sulafat").id).toBe("gemini-sulafat");
  });

  it("falls back to the default voice for an unavailable selection", () => {
    expect(resolveVoice("deleted-voice").id).toBe(DEFAULT_VOICE_ID);
  });
});
