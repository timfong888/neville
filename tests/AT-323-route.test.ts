// AT-323 (route): all adult models fail returns adult_writer_unavailable, not 200
// AT-2: response carries code, reason, attemptId, supportCode; no script.
// AT-6: fails on main (no_model currently falls through to standard writeScript → 200).

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const ADULT_MODEL = "at323/adult-model";

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({
    lines: ["You are enough.", "You are whole.", "You are present.", "You are calm.", "You are strong.",
            "You are loved.", "You are free.", "You are here now."],
    refrain: "You are enough.",
    source: "model",
    model: "at323-std",
    costUsd: 0.001,
  }),
  writeAdultScript: async () => writeAdultScriptResult,
  scriptModels: async () => ["at323-std"],
  adultScriptModels: async () => [ADULT_MODEL],
}));

vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "v", costUsd: 0 }) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u1", email: "adult@test.com", emailVerified: true }),
}));
vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) => fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => ({ left: null, refund: async () => {}, fulfil: async () => {} }),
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
    nameEveryWords: 50,
    nameMin: 2,
    nameMax: 3,
    minGapWords: 10,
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

type AdultResult = { ok: false; reason: "no_model" | "output_gate"; category?: string } | { ok: true; script: { lines: string[]; refrain: string; source: string; model: string; costUsd: number } };
let writeAdultScriptResult: AdultResult = { ok: false, reason: "no_model" };

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) return res.end(JSON.stringify({ data: [{ id: ADULT_MODEL }] }));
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
});

const req = () =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.7" },
    body: JSON.stringify({ want: "intimate evening with my wife", name: "Alex" }),
  });

describe("AT-2: all adult models fail → error response (AT-6: fails on main which returns 200)", () => {
  it("AT-2a: no_model returns a non-200 status (not silently falling through to standard script)", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    expect(res.status).not.toBe(200);
  });

  it("AT-2b: no_model response body contains code", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    const body = await res.json() as Record<string, unknown>;
    expect(typeof body.code).toBe("string");
    expect(body.code).toBeTruthy();
  });

  it("AT-2c: no_model response body contains reason", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    const body = await res.json() as Record<string, unknown>;
    expect(body.reason).toBeTruthy();
  });

  it("AT-2d: no_model response body contains attemptId and supportCode", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    const body = await res.json() as Record<string, unknown>;
    expect(body.attemptId).toBeTruthy();
    expect(body.supportCode).toBeTruthy();
  });

  it("AT-2e: no_model response body has no lines or script (no auto-fallback to standard)", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    const body = await res.json() as Record<string, unknown>;
    expect(body.lines).toBeUndefined();
    expect(body.script).toBeUndefined();
  });

  it("AT-2f: code is adult_writer_unavailable", async () => {
    writeAdultScriptResult = { ok: false, reason: "no_model" };
    const res = await POST(req());
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("adult_writer_unavailable");
  });

  it("output_gate still refuses with 422 content_policy (unchanged)", async () => {
    writeAdultScriptResult = { ok: false, reason: "output_gate", category: "violence" };
    const res = await POST(req());
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("content_policy");
  });
});
