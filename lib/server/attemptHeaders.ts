// The reference headers every paid route puts on its replies (issues #292, #715). One copy, so the
// three routes answer alike and a copied failure reference can name the deploy that answered.
import { NextResponse } from "next/server";
import { newAttemptId, isValidAttemptId } from "@/lib/attemptId";
import { BUILD } from "@/lib/server/build";
import { captureEvent } from "@/lib/server/telemetry";
import { failureRecorded } from "@/lib/server/failureMarker";

/** Every reply names the build in X-Build, so a copied failure reference says which build answered. */
export { BUILD };

/** The short support code shown to users: the first 8 hex chars of the attempt id. */
export const supportCodeOf = (attemptId: string): string => attemptId.replace(/-/g, "").slice(0, 8);

/** Attaches X-Attempt-Id, X-Support-Code and X-Build to any response, and X-Failure-Recorded once a failure event was sent. */
export function withAttemptHeaders(res: Response, attemptId: string): Response {
  res.headers.set("X-Attempt-Id", attemptId);
  res.headers.set("X-Support-Code", supportCodeOf(attemptId));
  if (BUILD) res.headers.set("X-Build", BUILD);
  if (res.status >= 400 && failureRecorded(attemptId)) res.headers.set("X-Failure-Recorded", "1");
  return res;
}

/** Builds a JSON error response with X-Attempt-Id, X-Support-Code, X-Build, and attemptId + supportCode in the body. */
export function reply(attemptId: string, status: number, body: Record<string, unknown>): Response {
  return withAttemptHeaders(NextResponse.json({ ...body, attemptId, supportCode: supportCodeOf(attemptId) }, { status }), attemptId);
}

/**
 * Runs a route's work under the request's attempt id (X-Attempt-Id, else a new one) and stamps the
 * reply it produces, whichever path produced it: a guard, a refusal, a timeout, a provider error or a
 * recording. Every paid route's POST goes through here, so no exit can forget the headers.
 */
export async function attemptReply(req: Request, work: (attemptId: string) => Promise<Response>): Promise<Response> {
  const attemptId = req.headers.get("X-Attempt-Id") || newAttemptId();
  try {
    return withAttemptHeaders(await work(attemptId), attemptId);
  } catch (e) {
    // A crash is a creation failure too (#587). Codes only: the error's message can echo the body.
    // Validate the header-supplied id before forwarding to PostHog — arbitrary header text must not reach telemetry.
    const safeId = isValidAttemptId(attemptId) ? attemptId : undefined;
    let route = "";
    try { route = new URL(req.url).pathname.split("/").pop() ?? ""; } catch { /* relative or malformed URL */ }
    captureEvent("server_error", {
      route,
      step: "server",
      reason: "unhandled_exception",
      ...(safeId ? { attempt_id: safeId } : {}),
      ...(BUILD ? { build: BUILD } : {}),
    });
    // Return a stamped 500 so withAttemptHeaders sets X-Failure-Recorded.
    // Rethrowing would skip withAttemptHeaders; the framework-generated 500 carries no header,
    // so the native client would also fire attempt_failed — counting the same crash twice in PostHog.
    return reply(safeId ?? newAttemptId(), 500, { error: "server_error" });
  }
}
