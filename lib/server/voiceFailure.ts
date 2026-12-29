import { budgetVerdict } from "@/lib/limits";

export type VoiceFailure = { status: number; code: string; error: string; reason: string };
/** `status` is the provider's: 402 means its account is out of money, which no retry can fix. */
export function voiceFailure(refused: boolean, status?: number): VoiceFailure {
  if (refused) return { status: 422, code: "not_recordable", error: "The voice platform cannot record this script.", reason: "voice_refused" };
  if (status === 402) return { ...budgetVerdict(Infinity, null)!, reason: "provider_balance" };
  return { status: 502, code: "voice_failed", error: "The voice could not be recorded just now. Please try again.", reason: "voice_provider_error" };
}
