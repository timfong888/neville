// AT-337 / AT-323: adult writer no_model must return 503 adult_writer_unavailable,
// never fall back to the standard writer and produce a generic PG-rated script.
//
// Root cause (issues #337, #323): when writeAdultScript returns {ok:false, reason:"no_model"},
// the manifest route silently falls through to writeScript, producing a generic script the
// user did not ask for. The fix returns 503 and refunds the charge.
//
// These tests FAIL on main (the route currently returns 200 with a standard-writer script).

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nameFrequencyLimits } from "./name-frequency-fixture";

vi.mock("server-only", () => ({}));

const ADULT_MODEL = "at337/adult-model";

let writeScriptCalled = false;

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => {
    writeScriptCalled = true;
    return {
      lines: ["generic.", "script.", "here.", "calm.", "steady.", "done.", "peace.", "rest."],
      refrain: "rest.",
      source: "template" as const,
      reason: "timeout",
      costUsd: null,
    };
  },
  writeAdultScript: async () => writeAdultScriptResult,
  scriptModels: async () => ["at337-std"],
  adultScriptModels: async () => [ADULT_MODEL],
}));

vi.mock("@/lib/server/vet", () => ({
  vetScript: async () => ({ ok: true, model: "v", costUsd: 0, explicit: false, modelCalls: [] }),
}));
vi.mock("@/lib/server/ledger", () => ({
  record: async () => undefined,
  estimateSpeech: async () => 0,
}));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u1", email: "adult@test.com", emailVerified: true }),
}));

let refundCalls = 0;
let fulfilCalls = 0;

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) =>
    fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => ({
    left: null,
    refund: async () => { refundCalls++; return true; },
    fulfil: async () => { fulfilCalls++; },
  }),
  whoIsAsking: async () => ({ email: "adult@test.com" }),
  timeoutResponse: () => new Response("timeout", { status: 503 }),
  timeoutAnswer: () => new Response("timeout", { status: 503 }),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/limits", () => ({
  LIMITS: {
    maxWantChars: 280,
    maxScriptChars: 800,
    adultTtsFallback: [],
    standardTtsFallback: [],
    ...nameFrequencyLimits,
  },
  generationEnabled: () => true,
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));

vi.mock("@/lib/credits", () => ({
  isFilterRelaxed: () => false,
  isUnlimited: () => false,
  paywallEnabled: () => false,
}));

type AdultResult =
  | { ok: false; reason: "no_model" | "output_gate"; category?: string }
  | { ok: true; script: { lines: string[]; refrain: string; source: string; model: string; costUsd: number } };

let writeAdultScriptResult: AdultResult = { ok: false, reason: "no_model" };

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      return res.end(JSON.stringify({ data: [{ id: ADULT_MODEL }] }));
    }
    if (req.url?.startsWith("/audio/speech")) {
      res.setHeader("Content-Type", "audio/pcm;rate=24000");
      return res.end(Buffer.alloc(480));
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
  ({ POST } = await import("@/app/api/manifest/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

beforeEach(() => {
  writeAdultScriptResult = { ok: false, reason: "no_model" };
  writeScriptCalled = false;
  refundCalls = 0;
  fulfilCalls = 0;
});

const req = () =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.7" },
    body: JSON.stringify({ want: "intimate evening with my wife", name: "Alex" }),
  });

describe("#337/#323: adult writer no_model → 503 adult_writer_unavailable, no fallback (FAILS on main)", () => {
  it("#337: returns 503 with code adult_writer_unavailable", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("adult_writer_unavailable");
  });

  it("#337: never calls writeScript (standard writer)", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    await POST(req());
    expect(writeScriptCalled).toBe(false);
  });

  it("#337: refunds the charge", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    await POST(req());
    expect(refundCalls).toBeGreaterThan(0);
  });

  it("#323: response does not contain a generic script", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    expect(res.headers.get("X-Script")).toBeNull();
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("lines");
  });

  it("output_gate still refuses with 422 content_policy (unchanged)", async () => {
    writeAdultScriptResult = { ok: false, reason: "output_gate", category: "violence" };
    const res = await POST(req());
    expect(res.status).toBe(422);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("content_policy");
  });
});
