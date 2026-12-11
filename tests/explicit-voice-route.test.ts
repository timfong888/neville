import { describe, expect, it } from "vitest";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";

const candidates = [{ id: "reviewed-adult-voice", model: "provider/reviewed-voice", voice: "reviewed" }];

describe("explicitVoiceRoute", () => {
  it("routes an explicit script from an allowlisted adult to the configured adult provider", () => {
    expect(explicitVoiceRoute({ allowlistedAdult: true, explicit: true, providerId: "reviewed-adult-voice", candidates }))
      .toMatchObject({ voiceRoute: "adult", provider: "provider", voice: candidates[0] });
  });

  it("keeps non-explicit scripts on the current voice path", () => {
    expect(explicitVoiceRoute({ allowlistedAdult: true, explicit: false, providerId: "reviewed-adult-voice", candidates }))
      .toEqual({ voiceRoute: "standard", provider: null, voice: null });
  });

  it("never routes a non-allowlisted account to the adult provider", () => {
    expect(explicitVoiceRoute({ allowlistedAdult: false, explicit: true, providerId: "reviewed-adult-voice", candidates }))
      .toEqual({ voiceRoute: "standard", provider: null, voice: null });
  });

  it("never routes a kids path to the adult provider", () => {
    expect(explicitVoiceRoute({ allowlistedAdult: false, explicit: true, providerId: "reviewed-adult-voice", candidates }))
      .toEqual({ voiceRoute: "standard", provider: null, voice: null });
  });
});
