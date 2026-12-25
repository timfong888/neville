// Tests the dedup key in captureEvent: the same attempt_id+try+event fires only once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({ waitUntil: (_p: Promise<unknown>) => _p }));
vi.mock("@/lib/server/telemetryIdentity", () => ({ telemetryIdentity: () => "account-1" }));

describe("captureEvent dedup", () => {
  let posthogCalls = 0;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    posthogCalls = 0;
    process.env.POSTHOG_KEY = "test-ph-key";
    // Intercept PostHog capture requests only
    globalThis.fetch = (async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
      if (url.includes("posthog")) {
        posthogCalls++;
        return new Response("{}", { status: 200 });
      }
      return originalFetch(input, _init);
    }) as typeof globalThis.fetch;

    // Reset dedup state before each test
    const telemetry = await import("@/lib/server/telemetry");
    telemetry.resetSentKeys();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.POSTHOG_KEY;
  });

  it("same attempt_id+try+event fires to PostHog only once", async () => {
    const { captureEvent } = await import("@/lib/server/telemetry");
    captureEvent("adult_script_try", { attempt_id: "x1", try: 1 });
    captureEvent("adult_script_try", { attempt_id: "x1", try: 1 }); // duplicate — should be suppressed
    // Let the promise microtasks resolve
    await Promise.resolve();
    await Promise.resolve();
    expect(posthogCalls).toBe(1);
  });

  it("different try numbers each fire once", async () => {
    const { captureEvent } = await import("@/lib/server/telemetry");
    captureEvent("adult_script_try", { attempt_id: "x2", try: 1 });
    captureEvent("adult_script_try", { attempt_id: "x2", try: 2 });
    await Promise.resolve();
    await Promise.resolve();
    expect(posthogCalls).toBe(2);
  });

  it("different attempt_ids fire independently", async () => {
    const { captureEvent } = await import("@/lib/server/telemetry");
    captureEvent("adult_script_try", { attempt_id: "x3", try: 1 });
    captureEvent("adult_script_try", { attempt_id: "x4", try: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(posthogCalls).toBe(2);
  });
});
