// Regression for PR #696 (Pick 3): the /api/events POST route must
//   (a) validate reason_code (allowlist) and attempt_id (UUID v4), and
//   (b) write only to Redis — never trigger a GitHub write directly.
// These tests fail on the pre-fix code.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn((p: Promise<unknown>) => p),
  ipAddress: vi.fn().mockReturnValue("1.2.3.4"),
}));

// Track Redis-only writes (the allowed path).
const mockRecordFailureDurable = vi.fn().mockResolvedValue(1);
vi.mock("@/lib/server/failureStore", () => ({
  recordFailureDurable: (...args: unknown[]) => mockRecordFailureDurable(...args),
}));

// Track whether the GitHub-write gateway is ever invoked — it must not be.
const mockAccountFailureThreshold = vi.fn();
vi.mock("@/lib/server/alertFailure", () => ({
  accountFailureThreshold: (...args: unknown[]) => mockAccountFailureThreshold(...args),
}));

vi.mock("@/lib/server/telemetry", () => ({ captureEvent: vi.fn() }));

// No Redis → rate limit is skipped (fail open), so all 100 POSTs reach the write path.
vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
vi.stubEnv("KV_REST_API_URL", "");
vi.stubEnv("KV_REST_API_TOKEN", "");

let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  ({ POST } = await import("@/app/api/events/route"));
});

beforeEach(() => {
  mockRecordFailureDurable.mockClear();
  mockAccountFailureThreshold.mockClear();
});

function makeReq(body: unknown, ip = "1.2.3.4"): Request {
  return new Request("https://neville.test/api/events", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": ip },
    body: JSON.stringify(body),
  });
}

function fakeUuid(i: number): string {
  return `aaaaaaaa-bbbb-4bbb-8bbb-${String(i).padStart(12, "0")}`;
}

describe("696 — events route: reason_code validation", () => {
  it("passes known reason_code 'network_error' through to Redis under client namespace", async () => {
    await POST(makeReq({ event: "attempt_failed", route: "manifest", reason_code: "network_error" }));
    expect(mockRecordFailureDurable).toHaveBeenCalledWith(
      "client:manifest_network:network_error",
      expect.any(String),
    );
  });

  it("passes 'settings_error' through as its own bucket under client namespace", async () => {
    await POST(makeReq({ event: "attempt_failed", route: "manifest", reason_code: "settings_error" }));
    expect(mockRecordFailureDurable).toHaveBeenCalledWith(
      "client:manifest_network:settings_error",
      expect.any(String),
    );
  });

  it("replaces an unknown reason_code with 'network' under client namespace", async () => {
    await POST(makeReq({ event: "attempt_failed", route: "manifest", reason_code: "__proto__injection" }));
    expect(mockRecordFailureDurable).toHaveBeenCalledWith(
      "client:manifest_network:network",
      expect.any(String),
    );
  });

  it("replaces an overlong reason_code with 'network' under client namespace", async () => {
    await POST(makeReq({ event: "attempt_failed", route: "manifest", reason_code: "x".repeat(500) }));
    expect(mockRecordFailureDurable).toHaveBeenCalledWith(
      "client:manifest_network:network",
      expect.any(String),
    );
  });
});

describe("696 — events route: attempt_id validation", () => {
  it("passes a valid UUID v4 attempt_id as the dedup key", async () => {
    const uuid = "a1b2c3d4-e5f6-4789-8abc-b1c2d3e4f5a6";
    await POST(makeReq({ event: "attempt_failed", attempt_id: uuid }));
    expect(mockRecordFailureDurable).toHaveBeenCalledWith(
      expect.any(String),
      uuid,
    );
  });

  it("falls back to 'unknown' when attempt_id does not match UUID v4", async () => {
    await POST(makeReq({ event: "attempt_failed", attempt_id: "not-a-valid-uuid" }));
    expect(mockRecordFailureDurable).toHaveBeenCalledWith(
      expect.any(String),
      "unknown",
    );
  });

  it("falls back to 'unknown' when attempt_id is overlong", async () => {
    await POST(makeReq({ event: "attempt_failed", attempt_id: "a".repeat(500) }));
    expect(mockRecordFailureDurable).toHaveBeenCalledWith(
      expect.any(String),
      "unknown",
    );
  });
});

describe("696 — events route: no GitHub write from public endpoint", () => {
  // The triage cron route is deleted (Pick 3 decision record 2026-12-13): client failures
  // stay in Redis only. Neither the public endpoint nor any cron opens a GitHub issue.
  it("100 forged POSTs create no GitHub call and no cron-driven issue", async () => {
    for (let i = 0; i < 100; i++) {
      await POST(makeReq(
        { event: "attempt_failed", reason_code: "network_error", attempt_id: fakeUuid(i) },
        `10.0.0.${i % 254 + 1}`, // vary IP to stay within per-IP rate limit
      ));
    }
    expect(mockAccountFailureThreshold).not.toHaveBeenCalled();
  });
});
