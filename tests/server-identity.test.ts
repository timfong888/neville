import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn(), ipAddress: () => "127.0.0.1" }));
vi.mock("@/lib/server/accounts", () => ({
  currentUser: async (req: Request) => {
    const id = req.headers.get("X-Test-Account");
    return id ? { id, name: "Private Name", email: "private@example.com", image: null, emailVerified: true } : null;
  },
}));
vi.mock("@/lib/server/failureStore", () => ({ recordFailureDurable: vi.fn().mockResolvedValue(1) }));
vi.mock("@/lib/server/redis", () => ({ redisEnv: () => null }));

import * as accounts from "@/lib/server/accounts";
import { attemptReply } from "@/lib/server/attemptHeaders";
import { captureEvent, resetSentKeys } from "@/lib/server/telemetry";
import { POST } from "@/app/api/events/route";

const anon = "aaaaaaaa-bbbb-4bbb-8bbb-000000000001";
const otherAnon = "aaaaaaaa-bbbb-4bbb-8bbb-000000000002";
let sent: Array<{ event: string; distinct_id: string; properties: Record<string, unknown> }>;

beforeEach(() => {
  sent = [];
  resetSentKeys();
  vi.stubEnv("POSTHOG_KEY", "test");
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
    return new Response("{}");
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const request = (headers: Record<string, string>) => new Request("https://example.test/api/manifest", { headers });
const eventsRequest = (headers: Record<string, string>) => new Request("https://example.test/api/events", {
  method: "POST", headers, body: JSON.stringify({ event: "attempt_started" }),
});

describe("request-scoped server telemetry", () => {
  it("isolates concurrent paid requests and prefers authenticated accounts", async () => {
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const first = attemptReply(request({ "X-Test-Account": "account-one", "X-Neville-Anonymous-Id": anon }), async () => {
      await gate;
      captureEvent("paid_first", { route: "manifest" });
      return new Response();
    });
    const second = attemptReply(request({ "X-Test-Account": "account-two", "X-Neville-Anonymous-Id": otherAnon }), async () => {
      captureEvent("paid_second", { route: "manifest" });
      release();
      return new Response();
    });
    await Promise.all([first, second]);
    await Promise.resolve();
    expect(sent.map(({ event, distinct_id }) => [event, distinct_id])).toEqual([
      ["paid_second", "account-two"], ["paid_first", "account-one"],
    ]);
    expect(JSON.stringify(sent)).not.toContain("private@example.com");
    expect(JSON.stringify(sent)).not.toContain("Private Name");
  });

  it("uses validated anonymous IDs and preserves events from unidentified requests", async () => {
    await Promise.all([
      POST(eventsRequest({ "X-Neville-Anonymous-Id": anon })),
      POST(eventsRequest({ "X-Neville-Anonymous-Id": otherAnon })),
      POST(eventsRequest({ "X-Neville-Anonymous-Id": "private@example.com" })),
      POST(eventsRequest({})),
      POST(eventsRequest({ "X-Test-Account": "account-one", "X-Neville-Anonymous-Id": anon })),
    ]);
    await Promise.resolve();
    const ids = sent.map((row) => row.distinct_id);
    expect(ids).toContain(anon);
    expect(ids).toContain(otherAnon);
    expect(ids).toContain("account-one");
    const fallback = ids.filter((id) => id.startsWith("anonymous:"));
    expect(fallback).toHaveLength(2);
    expect(new Set(fallback).size).toBe(2);
    expect(ids).not.toContain("server");
    expect(JSON.stringify(sent)).not.toContain("private@example.com");
  });

  it("uses one anonymous fallback for all events within a legacy paid request", async () => {
    await attemptReply(request({}), async () => {
      captureEvent("legacy_started", { route: "manifest" });
      captureEvent("legacy_done", { route: "manifest" });
      return new Response();
    });
    await Promise.resolve();
    expect(sent.map((row) => row.event)).toEqual(["legacy_started", "legacy_done"]);
    expect(sent[0].distinct_id).toMatch(/^anonymous:[0-9a-f-]{36}$/);
    expect(sent[1].distinct_id).toBe(sent[0].distinct_id);
  });

  it("starts paid work after a stalled telemetry lookup and retains the anonymous device ID", async () => {
    vi.useFakeTimers();
    vi.spyOn(accounts, "currentUser").mockImplementation(() => Promise.withResolvers<never>().promise);
    const work = vi.fn(async () => {
      captureEvent("paid_started", { route: "manifest" });
      return new Response();
    });
    const result = attemptReply(request({ "X-Neville-Anonymous-Id": anon }), work);
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(work).toHaveBeenCalledOnce();
    expect(sent[0].distinct_id).toBe(anon);
  });
});
