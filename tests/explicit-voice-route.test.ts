import { describe, expect, it } from "vitest";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";

const candidates = [{ id: "reviewed-adult-voice", model: "provider/reviewed-voice", voice: "reviewed" }];

describe("explicitVoiceRoute", () => {
  it("routes every allowlisted adult request to the configured adult provider", () => {
    expect(explicitVoiceRoute({ allowlistedAdult: true, providerId: "reviewed-adult-voice", candidates }))
      .toMatchObject({ voiceRoute: "adult", provider: "provider", voice: candidates[0] });
  });

  it("never routes a non-allowlisted account to the adult provider", () => {
    expect(explicitVoiceRoute({ allowlistedAdult: false, providerId: "reviewed-adult-voice", candidates }))
      .toEqual({ voiceRoute: "standard", provider: null, voice: null });
  });

  it("fails closed when the configured adult voice is absent", () => {
    expect(explicitVoiceRoute({ allowlistedAdult: true, providerId: null, candidates }))
      .toEqual({ voiceRoute: "standard", provider: null, voice: null });
  });
});
