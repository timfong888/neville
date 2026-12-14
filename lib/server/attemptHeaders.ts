// The reference headers every paid route puts on its replies (issues #292, #715). One copy, so the
// three routes answer alike and a copied failure reference can name the deploy that answered.
import { NextResponse } from "next/server";

/** This deploy's short commit sha. Every reply names it in X-Build, so a copied failure reference says which build answered. */
export const BUILD = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ?? "";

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
