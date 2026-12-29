import { describeVoice } from "@/lib/voices";

/**
 * Which changes alter the audio when a script is re-recorded unchanged. `tone` is true when the voice takes a
 * style instruction. Other voices carry the tone only in the pauses, so it needs two lines or more (#928).
 */
export function deliveryCapabilities(voiceId: string) {
  const voice = describeVoice(voiceId);
  return {
    tone: voice.atomic === true || /^google\/gemini/.test(voice.model),
    speed: voice.paceSupport !== "ignores",
  };
}
