import limits from "@/config/limits.json";

// Retained for compatibility with clients already sending this header.
// Fixed adult voices are a server product rule, independent of client capability.
export const FIXED_VOICE_HEADERS = { "X-Neville-Voice-Contract": "fixed-v1" };

/** Dedicated IDs identify existing marked recordings even after account eligibility changes. */
export function isFixedRecordingVoice(id: string | null | undefined): boolean {
  return limits.adultTtsCandidates.some(voice => voice.id === id);
}
