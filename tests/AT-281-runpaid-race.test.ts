// Regression test for issue #281 P1: when runPaid's timer wins the Promise.race,
// the route's POST enrichment adds the written script to the bare timeout response.
// This test simulates the race by having runPaid run work to completion (populating
// ctx.lines) but returning a bare 504 timeout — the same path as the real timer.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nameFrequencyLimits } from "./name-frequency-fixture";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({
    lines: ["You are enough.", "You are whole.", "You are present.", "You are calm.", "You are strong.",
            "You are loved.", "You are free.", "You are here now."],
    refrain: "You are enough.",
    source: "model",
    model: "test-model",
    costUsd: 0.001,
  }),
  writeAdultScript: async () => ({ ok: false, reason: "no_model" }),
  scriptModels: async () => ["test-model"],
  adultScriptModels: async () => ["adult-model"],
}));

vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "v", costUsd: 0, explicit: false, modelCalls: [] }) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u1", email: "user@test.com", emailVerified: true }),
}));

vi.mock("@/lib/server/paywall", () => ({
  // Simulate the runPaid race: run work to completion (so ctx.lines is set),
  // then return a bare 504 timeout as if the timer won Promise.race.
  runPaid: async (fn: (s: Record<string, unknown>) => Promise<Response>) => {
    await fn({ deadlineAt: Date.now() + 60_000 }).catch(() => {});
    return new Response(
      JSON.stringify({ code: "timeout", error: "The recording took too long.", creditReturned: true }),
      { status: 504, headers: { "Content-Type": "application/json" } },
    );
  },
  charge: async () => ({ left: null, refund: async () => {}, fulfil: async () => {} }),
  whoIsAsking: async () => ({ email: "user@test.com" }),
  timeoutResponse: () => new Response(JSON.stringify({ code: "timeout" }), { status: 504, headers: { "Content-Type": "application/json" } }),
  timeoutAnswer: async () => new Response(JSON.stringify({ code: "timeout", creditReturned: true }), { status: 504, headers: { "Content-Type": "application/json" } }),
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

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) return res.end(JSON.stringify({ data: [{ id: "test-model" }] }));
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
  ({ POST } = await import("@/app/api/manifest/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

const stdReq = () =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({ want: "I am calm and confident today", name: "Tim" }),
  });

describe("#281 P1 — runPaid race: timer wins but POST enriches with script lines", () => {
  it("returns 504 with script lines even when runPaid returns a bare timeout", async () => {
    const res = await POST(stdReq());
    expect(res.status).toBe(504);
    const j = await res.json() as { code: string; lines?: string[]; creditReturned?: boolean };
    expect(j.code).toBe("timeout");
    expect(Array.isArray(j.lines)).toBe(true);
    expect((j.lines ?? []).length).toBeGreaterThan(0);
  });

  it("enriched timeout includes supportCode and attempt headers", async () => {
    const res = await POST(stdReq());
    const j = await res.json() as { supportCode?: string };
    expect(typeof j.supportCode).toBe("string");
    expect(j.supportCode!.length).toBe(8);
    expect(res.headers.get("X-Attempt-Id")).toBeTruthy();
    expect(res.headers.get("X-Support-Code")).toBe(j.supportCode);
  });
});
