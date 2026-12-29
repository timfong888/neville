import { budgetVerdict } from "@/lib/limits";

export type WriterFailure = { status: number; code: string; error: string; reason: string };

/** Templates other than the local withheld result are failed writer attempts. */
export function writerFailure(script: { source: string; reason?: string; unfunded?: boolean }): WriterFailure | null {
  if (script.source !== "template" || script.reason === "withheld") return null;
  if (script.reason === "platform_refusal") {
    return { status: 422, code: "not_recordable", error: "The writing platform could not create a script because of its content. Try rewording it.", reason: "writer_refused" };
  }
  // The provider's account is out of money (402), which no retry can fix.
  if (script.unfunded) return { ...budgetVerdict(Infinity, null)!, reason: "provider_balance" };
  return {
    status: 503,
    code: "writer_unavailable",
    error: "The script writer is temporarily unavailable. Please try again.",
    reason: script.reason === "timeout" ? "writer_timeout" : "writer_error",
  };
}
