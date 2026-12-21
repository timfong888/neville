import { describe, expect, it } from "vitest";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";

const candidates = [{ id: "orpheus-tara", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara", atomic: true }];

describe("adult orpheus-tara route", () => {
  it("selects the dedicated adult voice for an allowlisted caller", () => {
    expect(explicitVoiceRoute({
      allowlistedAdult: true,
      providerId: "orpheus-tara",
      candidates,
    })).toMatchObject({
      voiceRoute: "adult",
      provider: "canopylabs",
      voice: candidates[0],
    });
  });

  it("does not select the adult voice for an unlisted caller", () => {
    expect(explicitVoiceRoute({
      allowlistedAdult: false,
      providerId: "orpheus-tara",
      candidates,
    })).toEqual({ voiceRoute: "standard", provider: null, voice: null });
  });
});
