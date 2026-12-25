import { describeVoice } from "@/lib/voices";

/** Tone cannot affect non-style voices when explicit speed/cadence override its defaults. */
export function deliveryCapabilities(voiceId: string) {
  const voice = describeVoice(voiceId);
  return {
    tone: voice.atomic === true || /^google\/gemini/.test(voice.model),
    speed: voice.paceSupport !== "ignores",
  };
}
