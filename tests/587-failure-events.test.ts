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

const ID = "aaaaaaaa-bbbb-4bbb-8bbb-000000000001";
type Sent = { uuid?: string; event: string; properties: Record<string, unknown> };
let sent: Sent[] = [];

let alertFailure: typeof import("@/lib/server/alertFailure").alertFailure;
let resetSentKeys: () => void;
let attemptReply: typeof import("@/lib/server/attemptHeaders").attemptReply;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abcdef0123456789");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("KV_REST_API_URL", "");
  ({ alertFailure } = await import("@/lib/server/alertFailure"));
  ({ resetSentKeys } = await import("@/lib/server/telemetry"));
  ({ attemptReply } = await import("@/lib/server/attemptHeaders"));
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
const post = (body: unknown) =>
  POST(new Request("https://neville.test/api/events", { method: "POST", body: JSON.stringify(body) }));

describe("#587 server failures", () => {
  it.each([
    ["script_failed", "script"],
    ["voice_failed", "voice"],
    ["manifest_timeout", "setup"],
    ["adult_models_unavailable", "script"],
  ] as const)("%s carries attempt_id, step, reason and build", async (kind, step) => {
    alertFailure(kind, { route: "manifest", attempt_id: ID });
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].properties).toMatchObject({ attempt_id: ID, step, build: "abcdef01" });
    expect(sent[0].properties.reason).toEqual(expect.any(String));
  });

  it("buckets the failure under the reason PostHog received", async () => {
    vi.mocked(recordFailureDurable).mockClear();
    alertFailure("voice_failed", { route: "manifest", attempt_id: ID });
    await flush();
    expect(recordFailureDurable).toHaveBeenCalledWith("voice_failed:voice_provider_error", ID);
  });

  it("marks a reply only when a failure event was sent for the attempt", async () => {
    const req = new Request("https://neville.test/api/deepen", { method: "POST", headers: { "X-Attempt-Id": ID } });
    const timedOut = async () => new Response("{}", { status: 504 });
    expect((await attemptReply(req, timedOut)).headers.get("X-Failure-Recorded")).toBeNull();
    alertFailure("voice_failed", { route: "deepen", attempt_id: ID });
    expect((await attemptReply(req, timedOut)).headers.get("X-Failure-Recorded")).toBe("1");
  });

  it("the same occurrence recorded twice is one stored event, across server instances too", async () => {
    alertFailure("voice_failed", { route: "manifest", attempt_id: ID });
    alertFailure("voice_failed", { route: "manifest", attempt_id: ID });
    resetSentKeys(); // a second serverless instance has its own memory
    alertFailure("voice_failed", { route: "manifest", attempt_id: ID });
    await flush();
    // PostHog keeps one event per (uuid, event, distinct_id, day).
    expect(sent).toHaveLength(2);
    expect(sent[0].uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(sent.map((s) => s.uuid)).size).toBe(1);
  });

  it("an unhandled route error returns a stamped 500 with X-Failure-Recorded", async () => {
    const req = new Request("https://neville.test/api/manifest", { method: "POST", headers: { "X-Attempt-Id": ID } });
    const res = await attemptReply(req, async () => { throw new Error("I am secret wish text"); });
    await flush();
    expect(res.status).toBe(500);
    expect(res.headers.get("X-Failure-Recorded")).toBe("1");
    expect(res.headers.get("X-Attempt-Id")).toBe(ID);
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("server_error");
    expect(sent[0].properties).toEqual({ route: "manifest", step: "server", reason: "unhandled_exception", attempt_id: ID, build: "abcdef01" });
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("secret wish text");
  });
});

describe("#587 client events carry codes only", () => {
  it("records step, reason and build for attempt_failed", async () => {
    await post({ event: "attempt_failed", attempt_id: ID, route: "rerecord", stage: "network", reason_code: "network_error" });
    await flush();
    expect(sent[0].properties).toMatchObject({ source: "client", attempt_id: ID, route: "rerecord", step: "network", reason: "network_error", build: "abcdef01" });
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
