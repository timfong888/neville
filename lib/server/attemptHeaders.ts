// The reference headers every paid route puts on its replies (issues #292, #715). One copy, so the
// three routes answer alike and a copied failure reference can name the deploy that answered.
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/accounts";
import type { SignedIn } from "@/lib/server/accounts";
import { newAttemptId } from "@/lib/attemptId";
import { BUILD } from "@/lib/server/build";
import { runWithPaidCalls } from "@/lib/server/paidCalls";
import { captureEvent } from "@/lib/server/telemetry";
import { runWithTelemetryIdentity } from "@/lib/server/telemetryIdentity";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IDENTITY_TIMEOUT_MS = 1000;

export async function withTelemetryIdentity<T>(req: Request, work: () => Promise<T>): Promise<T> {
  let user: SignedIn | null = null;
  const timeout = Promise.withResolvers<null>();
  const timer = setTimeout(() => timeout.resolve(null), IDENTITY_TIMEOUT_MS);
  try {
    user = await Promise.race([currentUser(req), timeout.promise]);
  } catch { /* Telemetry must not affect the request. */ }
  finally { clearTimeout(timer); }
  const anonymousId = req.headers.get("X-Neville-Anonymous-Id");
  const identity = user?.id || (anonymousId && UUID.test(anonymousId) ? anonymousId.toLowerCase() : `anonymous:${randomUUID()}`);
  return runWithTelemetryIdentity(identity, () => runWithPaidCalls(work));
}

/** Every reply names the build in X-Build, so a copied failure reference says which build answered. */
export { BUILD };

/** The short support code shown to users: the first 8 hex chars of the attempt id. */
export const supportCodeOf = (attemptId: string): string => attemptId.replace(/-/g, "").slice(0, 8);

/** Attaches X-Attempt-Id, X-Support-Code and X-Build to any response. */
export function withAttemptHeaders(res: Response, attemptId: string): Response {
  res.headers.set("X-Attempt-Id", attemptId);
  res.headers.set("X-Support-Code", supportCodeOf(attemptId));
  if (BUILD) res.headers.set("X-Build", BUILD);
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
  return withTelemetryIdentity(req, async () => {
    try {
      return withAttemptHeaders(await work(attemptId), attemptId);
    } catch (e) {
      // A crash is a creation failure too (#587): record it, then let it propagate as before.
      // Codes only: the error's message can echo the body. captureEvent drops a non-UUID attempt id.
      let route = "";
      try { route = new URL(req.url).pathname.split("/").pop() ?? ""; } catch { /* relative or malformed URL */ }
      captureEvent("server_error", {
        route,
        step: "server",
        reason: "unhandled_exception",
        attempt_id: attemptId,
        ...(BUILD ? { build: BUILD } : {}),
      });
      throw e;
    }
  });
}
