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
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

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

  it("uses validated anonymous IDs for events and never sends unidentified requests", async () => {
    await Promise.all([
      POST(eventsRequest({ "X-Neville-Anonymous-Id": anon })),
      POST(eventsRequest({ "X-Neville-Anonymous-Id": otherAnon })),
      POST(eventsRequest({ "X-Neville-Anonymous-Id": "private@example.com" })),
      POST(eventsRequest({})),
      POST(eventsRequest({ "X-Test-Account": "account-one", "X-Neville-Anonymous-Id": anon })),
    ]);
    await Promise.resolve();
    expect(sent.map((row) => row.distinct_id).sort()).toEqual([anon, otherAnon, "account-one"].sort());
    expect(JSON.stringify(sent)).not.toContain("private@example.com");
  });
});
