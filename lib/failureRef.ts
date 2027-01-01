// The error reference every failure screen copies (issue #715). Framework-free, like the API client.
import { ApiError } from "@/lib/api/client";

/** What a failure screen copies as its reference: the attempt (full id, short code) and the build that answered. */
export type FailureRef = { attemptId?: string; supportCode?: string; build?: string };

/**
 * The reference a failed request carries. Every catch that shows a failure screen reads it here, so
 * no path drops the build. `fallback` supplies the ids the caller already knows for a failure with
 * no server response (a network error, a timeout). The build is only ever the one the server
 * returned for this request: a build from an earlier, successful request would name the wrong deploy.
 */
export function failureRef(e: unknown, fallback: Omit<FailureRef, "build"> = {}): FailureRef {
  const d = e instanceof ApiError ? e.data : undefined;
  const attemptId = d?.attemptId ?? fallback.attemptId;
  const supportCode = d?.supportCode ?? fallback.supportCode;
  return {
    ...(attemptId ? { attemptId } : {}),
    ...(supportCode ? { supportCode } : {}),
    ...(d?.build ? { build: d.build } : {}),
  };
}

/** A re-record the server still calls "running" this long after it was first sent is dead: its limit is 60 s. */
const RUN_OVER_MS = 90_000;

/**
 * Whether Try again must send the same attempt id (NEV-101): true while the server may hold, or still be making, the
 * paid recording, which it returns for that id with no second charge. False once the server said how the attempt
 * ended: a used id would then only be refused, so the next try needs a new one.
 */
export function keepsAttempt(e: unknown, firstSentAt: number): boolean {
  if (!(e instanceof ApiError) || !e.data?.attemptId) return true; // no answer, or not our server's
  if (e.code === "attempt_already_used") return Date.now() - firstSentAt < RUN_OVER_MS;
  return e.status === 401 || e.status === 503;
}
