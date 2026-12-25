export type VoiceFailure = { status: number; code: string; error: string; reason: string };
export function voiceFailure(refused: boolean): VoiceFailure {
  return refused
    ? { status: 422, code: "not_recordable", error: "The voice platform cannot record this script.", reason: "voice_refused" }
    : { status: 502, code: "voice_failed", error: "The voice could not be recorded just now. Please try again.", reason: "voice_provider_error" };
}
