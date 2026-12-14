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
