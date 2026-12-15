// Regression for two P1 rate-limit bypass issues:
//
// 1. x-forwarded-for rotation bypass: old clientIp() fell back to x-forwarded-for
//    so each rotated IP got its own Redis bucket (count always 1, limit never hit).
//    Fix: ipAddress() reads only x-real-ip; absent → "unknown" bucket for all.
//
// 2. captureEvent before rate-limit: even blocked requests recorded a PostHog row.
//    Fix: rate-limit is checked first; captureEvent only fires when the request passes.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn((p: Promise<unknown>) => p),
  // ipAddress returns undefined: simulates request arriving with no x-real-ip
  // (the platform header is absent, e.g. a direct connection bypassing Vercel edge).
  ipAddress: vi.fn().mockReturnValue(undefined),
}));
vi.mock("@/lib/server/failureStore", () => ({
  recordFailureDurable: vi.fn().mockResolvedValue(1),
}));
vi.mock("@/lib/server/alertFailure", () => ({
  accountFailureThreshold: vi.fn(),
}));
const mockCaptureEvent = vi.fn();
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: (...a: unknown[]) => mockCaptureEvent(...a) }));

// Enable the Redis code path so rate-limit logic actually runs.
vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.test");
vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
vi.stubEnv("KV_REST_API_URL", "");
vi.stubEnv("KV_REST_API_TOKEN", "");

let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  ({ POST } = await import("@/app/api/events/route"));
});

function makeReqWithForwardedFor(xff: string): Request {
  return new Request("https://neville.test/api/events", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": xff },
    body: JSON.stringify({ event: "attempt_failed", reason_code: "network" }),
  });
}

describe("696 — IP spoof: x-forwarded-for rotation cannot bypass rate limit", () => {
  let redisCounts: Record<string, number>;

  beforeEach(() => {
    redisCounts = {};
    mockCaptureEvent.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url: string, opts: RequestInit) => {
        const pipeline = JSON.parse(opts.body as string) as Array<[string, ...unknown[]]>;
        const key = pipeline[0][1] as string; // first pipeline command is INCR <key>
        redisCounts[key] = (redisCounts[key] ?? 0) + 1;
        return new Response(
          JSON.stringify([{ result: redisCounts[key] }, { result: 1 }]),
          { status: 200 },
        );
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("22 requests with rotating x-forwarded-for all share one Redis bucket and are blocked after 20", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) {
      // Each request pretends to come from a different IP via x-forwarded-for
      const res = await POST(makeReqWithForwardedFor(`10.0.${Math.floor(i / 256)}.${i % 256 + 1}`));
      statuses.push(res.status);
    }

    // Requests 21 and 22 (index 20, 21) must be rate-limited
    const blocked = statuses.filter((s) => s === 429);
    expect(blocked.length).toBeGreaterThanOrEqual(2);

    // All requests must share exactly one Redis key — the "unknown" bucket —
    // confirming x-forwarded-for rotation had no effect.
    const rateLimitKeys = Object.keys(redisCounts).filter((k) =>
      k.startsWith("neville:events:ip:"),
    );
    expect(rateLimitKeys).toHaveLength(1);
    expect(rateLimitKeys[0]).toBe("neville:events:ip:unknown");
  });

  it("rate-limited requests do not produce a PostHog telemetry row", async () => {
    // Send exactly IP_RATE_LIMIT+1 requests with the same (absent) x-real-ip.
    // The first 20 pass; the 21st must not call captureEvent.
    for (let i = 0; i < 21; i++) {
      await POST(makeReqWithForwardedFor("10.0.0.1")); // same xff — same "unknown" bucket
    }

    // 21 requests sent; first 20 each fire captureEvent, 21st is blocked before it
    expect(mockCaptureEvent).toHaveBeenCalledTimes(20);
  });
});
