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
import { withTelemetryIdentity } from "@/lib/server/attemptHeaders";
import { recordFailureDurable } from "@/lib/server/failureStore";
import { redisEnv } from "@/lib/server/redis";
import { BUILD } from "@/lib/server/build";
import { isValidAttemptId } from "@/lib/attemptId";

export const dynamic = "force-dynamic";

const ALLOWED_EVENTS = new Set(["attempt_failed", "attempt_started"]);
const KNOWN_REASON_CODES = new Set(["network_error", "network", "timeout", "settings_error", "save_error", "server_error"]);
const KNOWN_ROUTES = new Set(["manifest", "deepen", "rerecord"]);
const KNOWN_STAGES = new Set(["network", "settings", "save"]);
const KNOWN_ERROR_CLASSES = new Set(["timeout", "offline", "connection_reset", "connect_failed", "server", "save", "other"]);
const IP_RATE_LIMIT = 20; // max events per IP per 60-second window (all event types)
const MAX_BODY_BYTES = 2048; // 2 KB cap — all fields in this endpoint are short strings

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
  // Payload size cap — read raw text first so oversized requests are rejected
  // without JSON-parsing attacker-controlled input.
  const raw = await req.text().catch(() => null);
  if (raw === null) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "payload too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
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
  // Rate-limit before telemetry: applies to all event types so attempt_started
  // cannot be used to generate unlimited PostHog rows.
  if (!(await ipRateOk(req))) {
    return NextResponse.json({ error: "rate limit exceeded" }, { status: 429 });
  }
  // This endpoint is open to anyone, and no user text may reach PostHog (#587): every
  // property is either an allowlisted code or a UUID. Anything else is dropped.
  const code = (value: unknown, known: Set<string>): string | undefined =>
    typeof value === "string" && known.has(value) ? value : undefined;
  const attemptId = typeof b.attempt_id === "string" && isValidAttemptId(b.attempt_id) ? b.attempt_id : undefined;
  const route = code(b.route, KNOWN_ROUTES);
  const reason = code(b.reason_code, KNOWN_REASON_CODES) ?? "network";
  const errorClass = code(b.error_class, KNOWN_ERROR_CLASSES);
  await withTelemetryIdentity(req, async () => {
    captureEvent(event, {
      source: "client",
      ...(attemptId ? { attempt_id: attemptId } : {}),
      ...(route ? { route } : {}),
      ...(BUILD ? { build: BUILD } : {}),
      ...(event === "attempt_failed" ? { step: code(b.stage, KNOWN_STAGES) ?? "network", reason, ...(errorClass ? { error_class: errorClass } : {}) } : {}),
    });
  });
  if (event === "attempt_failed") {
    // Write under a client-only namespace so the privileged daily triage reader
    // (app/api/admin/triage) can exclude these entries and forged events cannot
    // open GitHub issues. The dashboard still counts them separately.
    const work = recordFailureDurable(`client:${route ?? "unknown"}:${reason}`, attemptId ?? "unknown").catch(() => {});
    try {
      waitUntil(work);
    } catch {}
  }
  return NextResponse.json({ ok: true });
}
