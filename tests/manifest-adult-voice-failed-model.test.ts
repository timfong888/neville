import { describe, expect, it } from "vitest";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";

describe("manifest adult voice configuration", () => {
  it("does not route an adult request to a standard voice when no provider is configured", () => {
    expect(explicitVoiceRoute({
      allowlistedAdult: true,
      providerId: null,
      candidates: [{ id: "orpheus-tara", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara" }],
    })).toEqual({ voiceRoute: "standard", provider: null, voice: null });
  });
});
