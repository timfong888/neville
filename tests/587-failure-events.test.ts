// #587: every creation failure reaches PostHog once, with attempt_id, step, reason and build,
// and nothing the user typed.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => p, ipAddress: () => "1.2.3.4" }));
vi.mock("@/lib/server/failureStore", () => ({
  recordFailureDurable: vi.fn().mockResolvedValue(1),
  todayUTC: () => "2026-01-01",
}));

import { recordFailureDurable } from "@/lib/server/failureStore";
import type { withTelemetryIdentity as WithTelemetryIdentity } from "@/lib/server/attemptHeaders";

const ID = "aaaaaaaa-bbbb-4bbb-8bbb-000000000001";
type Sent = { uuid?: string; event: string; properties: Record<string, unknown> };
let sent: Sent[] = [];

let alertFailure: typeof import("@/lib/server/alertFailure").alertFailure;
let resetSentKeys: () => void;
let attemptReply: typeof import("@/lib/server/attemptHeaders").attemptReply;
let withTelemetryIdentity: typeof WithTelemetryIdentity;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abcdef0123456789");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("KV_REST_API_URL", "");
  ({ alertFailure } = await import("@/lib/server/alertFailure"));
  ({ resetSentKeys } = await import("@/lib/server/telemetry"));
  ({ attemptReply, withTelemetryIdentity } = await import("@/lib/server/attemptHeaders"));
  ({ POST } = await import("@/app/api/events/route"));
});

beforeEach(() => {
  sent = [];
  resetSentKeys();
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string) as Sent);
    return new Response("{}");
  }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise<void>((r) => setTimeout(r, 10));
const anonymousHeaders = { "X-Neville-Anonymous-Id": ID };
const post = (body: unknown) =>
  POST(new Request("https://neville.test/api/events", { method: "POST", headers: anonymousHeaders, body: JSON.stringify(body) }));
const inRequest = (work: () => void) =>
  withTelemetryIdentity(new Request("https://neville.test", { headers: anonymousHeaders }), async () => work());

describe("#587 server failures", () => {
  it.each([
    ["script_failed", "script"],
    ["voice_failed", "voice"],
    ["manifest_timeout", "setup"],
    ["adult_models_unavailable", "script"],
  ] as const)("%s carries attempt_id, step, reason and build", async (kind, step) => {
    await inRequest(() => alertFailure(kind, { route: "manifest", attempt_id: ID }));
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].properties).toMatchObject({ attempt_id: ID, step, build: "abcdef01" });
    expect(sent[0].properties.reason).toEqual(expect.any(String));
  });

  it("buckets the failure under the reason PostHog received", async () => {
    vi.mocked(recordFailureDurable).mockClear();
    await inRequest(() => alertFailure("voice_failed", { route: "manifest", attempt_id: ID }));
    await flush();
    expect(recordFailureDurable).toHaveBeenCalledWith("voice_failed:voice_provider_error", ID);
  });

  it("the same occurrence recorded twice is one stored event, across server instances too", async () => {
    await inRequest(() => {
      alertFailure("voice_failed", { route: "manifest", attempt_id: ID });
      alertFailure("voice_failed", { route: "manifest", attempt_id: ID });
      resetSentKeys(); // a second serverless instance has its own memory
      alertFailure("voice_failed", { route: "manifest", attempt_id: ID });
    });
    await flush();
    // PostHog keeps one event per (uuid, event, distinct_id, day).
    expect(sent).toHaveLength(2);
    expect(sent[0].uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(sent.map((s) => s.uuid)).size).toBe(1);
  });

  it("records an unhandled route error, then rethrows it", async () => {
    const req = new Request("https://neville.test/api/manifest", { method: "POST", headers: { ...anonymousHeaders, "X-Attempt-Id": ID } });
    await expect(attemptReply(req, async () => { throw new Error("I am secret wish text"); })).rejects.toThrow("secret wish text");
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("server_error");
    expect(sent[0].properties).toEqual({ route: "manifest", step: "server", reason: "unhandled_exception", attempt_id: ID, build: "abcdef01" });
  });

  it("sends an email-shaped X-Attempt-Id as 'unknown', from a crash or an alert", async () => {
    const email = "tim@example.com";
    const req = new Request("https://neville.test/api/deepen", { method: "POST", headers: { ...anonymousHeaders, "X-Attempt-Id": email } });
    await expect(attemptReply(req, async (attemptId) => {
      alertFailure("voice_failed", { route: "deepen", attempt_id: attemptId });
      throw new Error("boom");
    })).rejects.toThrow("boom");
    await flush();
    expect(sent.map((s) => s.properties.attempt_id)).toEqual(["unknown", "unknown"]);
    expect(JSON.stringify(sent)).not.toContain("example.com");
    expect(recordFailureDurable).toHaveBeenLastCalledWith("voice_failed:voice_provider_error", "unknown");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("example.com");
  });
});

describe("#587 client events carry codes only", () => {
  it("records step, reason and build for attempt_failed", async () => {
    await post({ event: "attempt_failed", attempt_id: ID, route: "rerecord", stage: "network", reason_code: "network_error" });
    await flush();
    expect(sent[0].properties).toMatchObject({ source: "client", attempt_id: ID, route: "rerecord", step: "network", reason: "network_error", build: "abcdef01" });
  });

  it("keeps a known error class and drops any other text (NEV-101)", async () => {
    await post({ event: "attempt_failed", attempt_id: ID, route: "rerecord", error_class: "connection_reset" });
    resetSentKeys();
    await post({ event: "attempt_failed", attempt_id: ID, route: "rerecord", error_class: "my private wish" });
    await flush();
    expect(sent[0].properties.error_class).toBe("connection_reset");
    expect(sent[1].properties).not.toHaveProperty("error_class");
  });

  it("counts a client failure under its own route", async () => {
    vi.mocked(recordFailureDurable).mockClear();
    await post({ event: "attempt_failed", attempt_id: ID, route: "deepen", reason_code: "server_error" });
    expect(recordFailureDurable).toHaveBeenCalledWith("client:deepen:server_error", ID);
  });

  it("drops free text in every field", async () => {
    const text = "I am rich, tim@example.com";
    await post({ event: "attempt_failed", attempt_id: text, route: text, stage: text, reason: text, reason_code: text });
    await flush();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).not.toContain("example.com");
    expect(sent[0].properties).toMatchObject({ reason: "network", step: "network" });
  });
});
