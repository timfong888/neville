// Client-fired telemetry endpoint. Accepts attempt_failed and similar events from
// the native app and web when the network layer catches an error before the server
// can fire attempt_started. Fire-and-forget: 200 is returned immediately.
import { NextResponse } from "next/server";
import { captureEvent } from "@/lib/server/telemetry";
import { accountFailureThreshold } from "@/lib/server/alertFailure";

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
  // Route attempt_failed through durable failure accounting so network-only
  // failures count toward the per-day threshold and can trigger auto-triage.
  if (event === "attempt_failed") {
    const reason = typeof b.reason_code === "string" && b.reason_code ? b.reason_code : "network";
    const attemptId = typeof b.attempt_id === "string" && b.attempt_id ? b.attempt_id : undefined;
    accountFailureThreshold("manifest_network", { reason, attempt_id: attemptId });
  }
  return NextResponse.json({ ok: true });
}
