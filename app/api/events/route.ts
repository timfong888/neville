// Client-fired telemetry endpoint. Accepts attempt_failed and similar events from
// the native app and web when the network layer catches an error before the server
// can fire attempt_started. Fire-and-forget: 200 is returned immediately.
// NOTE: This endpoint deliberately does NOT feed accountFailureThreshold — it is
// unauthenticated and an attacker could supply arbitrary UUIDs to poison the daily
// failure count and trigger GitHub issue creation. PostHog capture is enough for
// client-side visibility; server-side alertFailure covers the authenticated paths.
import { NextResponse } from "next/server";
import { captureEvent } from "@/lib/server/telemetry";

export const dynamic = "force-dynamic";

const ALLOWED_EVENTS = new Set(["attempt_failed", "attempt_started"]);

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  const b = body as Record<string, unknown>;
  const event = typeof b.event === "string" ? b.event : null;
  if (!event || !ALLOWED_EVENTS.has(event)) {
    return NextResponse.json({ error: "unknown event" }, { status: 400 });
  }
  const props: Record<string, unknown> = { source: "client" };
  if (typeof b.attempt_id === "string" && b.attempt_id) props.attempt_id = b.attempt_id;
  if (typeof b.route === "string" && b.route) props.route = b.route;
  if (typeof b.reason === "string" && b.reason) props.reason = b.reason;
  if (typeof b.stage === "string" && b.stage) props.stage = b.stage;
  if (typeof b.reason_code === "string" && b.reason_code) props.reason_code = b.reason_code;
  captureEvent(event, props);
  return NextResponse.json({ ok: true });
}
