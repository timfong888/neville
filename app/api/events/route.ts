// Client-fired telemetry endpoint. Accepts attempt_failed and similar events from
// the native app and web when the network layer catches an error before the server
// can fire attempt_started. Fire-and-forget: 200 is returned immediately.
//
// Pick 3 (decision record 2026-12-13): this endpoint writes only to Redis.
// It never triggers a GitHub write. Triage opens from the server-side threshold
// check (accountFailureThreshold / alertFailure) that reads those counts.
import { NextResponse } from "next/server";
import { ipAddress, waitUntil } from "@vercel/functions";
import { captureEvent } from "@/lib/server/telemetry";
import { recordFailureDurable } from "@/lib/server/failureStore";
import { redisEnv } from "@/lib/server/redis";

export const dynamic = "force-dynamic";

const ALLOWED_EVENTS = new Set(["attempt_failed", "attempt_started"]);
const KNOWN_REASON_CODES = new Set(["network_error", "network", "timeout", "settings_error"]);
const ATTEMPT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IP_RATE_LIMIT = 20; // max attempt_failed events per IP per 60-second window

// Returns false when the IP has exceeded the rate limit; true when within limits
// or when Redis is unavailable (fail open — never block on Redis downtime).
// Uses the platform's trusted x-real-ip (via ipAddress()) — not client-supplied
// x-forwarded-for, which can be rotated to bypass per-IP limits.
async function ipRateOk(req: Request): Promise<boolean> {
  const env = redisEnv();
  if (!env) return true;
  const ip = ipAddress(req) ?? "unknown";
  try {
    const res = await fetch(`${env.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
      body: JSON.stringify([
        ["INCR", `neville:events:ip:${ip}`],
        ["EXPIRE", `neville:events:ip:${ip}`, 60, "NX"],
      ]),
      signal: AbortSignal.timeout(500),
    });
    if (!res.ok) return true;
    const [incrReply] = (await res.json()) as Array<{ result: unknown }>;
    return Number(incrReply?.result ?? 0) <= IP_RATE_LIMIT;
  } catch {
    return true;
  }
}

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
  if (event === "attempt_failed") {
    // Rate-limit before telemetry: a blocked request must not produce a PostHog row.
    if (!(await ipRateOk(req))) {
      return NextResponse.json({ error: "rate limit exceeded" }, { status: 429 });
    }
    captureEvent(event, props);
    const rawReason = typeof b.reason_code === "string" && b.reason_code ? b.reason_code : "network";
    const reason = KNOWN_REASON_CODES.has(rawReason) ? rawReason : "network";
    const rawId = typeof b.attempt_id === "string" ? b.attempt_id : "";
    const attemptId = ATTEMPT_ID_RE.test(rawId) ? rawId : undefined;
    // Write only to Redis — no GitHub write from this public endpoint.
    const work = recordFailureDurable(`manifest_network:${reason}`, attemptId ?? "unknown").catch(() => {});
    try {
      waitUntil(work);
    } catch {}
  } else {
    captureEvent(event, props);
  }
  return NextResponse.json({ ok: true });
}
