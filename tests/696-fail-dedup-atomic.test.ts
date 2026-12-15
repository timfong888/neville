// Regression for PR #696: SADD and INCR must be in one atomic EVAL so the
// dedup marker and count are never out of sync if the second HTTP call fails.
// These tests fail on the pre-fix code (two separate HTTP calls).
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => p }));

vi.stubEnv("UPSTASH_REDIS_REST_URL", "http://localhost:19999");
vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "tok");
vi.stubEnv("KV_REST_API_URL", "");
vi.stubEnv("KV_REST_API_TOKEN", "");

async function fresh() {
  vi.resetModules();
  return import("@/lib/server/failureStore");
}

describe("696 — atomic SADD+INCR", () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it("sends exactly one HTTP request when recording with an attempt ID", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([{ result: 1 }]), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { recordFailureDurable, resetFailureStore } = await fresh();
    resetFailureStore();
    await recordFailureDurable("manifest_network:network_error", "aabbccdd-1122-4000-8abc-aabbccddee00");

    // Before the fix: two HTTP calls (SADD pipeline then INCR pipeline).
    // After the fix: exactly one (single EVAL).
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("the single HTTP call wraps a Lua EVAL command, not raw SADD", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([{ result: 1 }]), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { recordFailureDurable, resetFailureStore } = await fresh();
    resetFailureStore();
    await recordFailureDurable("manifest_network:network_error", "aabbccdd-1122-4000-8abc-aabbccddee01");

    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string) as unknown[][];
    expect(body[0][0]).toBe("EVAL");
  });

  it("returns the count from the EVAL reply without a second HTTP call", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([{ result: 7 }]), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { recordFailureDurable, resetFailureStore } = await fresh();
    resetFailureStore();
    const count = await recordFailureDurable("manifest_network:network_error", "aabbccdd-1122-4000-8abc-aabbccddee02");

    expect(count).toBe(7);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
