// Regression tests for issue #281:
// - Audio timeout returns the written script (not the generic template).
// - Vet stage logs model, ms and outcome on the adult path.
// - Support code present on timeout responses.
// These tests fail without the fix: the timeout response omits the script lines.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/server/writer", () => ({
  writeScript: vi.fn(async () => ({
    lines: ["You are enough.", "You are whole.", "You are present.", "You are calm.", "You are strong.",
            "You are loved.", "You are free.", "You are here now."],
    refrain: "You are enough.",
    source: "model",
    model: "test-model",
    costUsd: 0.001,
  })),
  writeAdultScript: vi.fn(async () => ({
    ok: true,
    script: {
      lines: ["You are powerful.", "You are radiant.", "You are bold.", "You are free.",
              "You are whole.", "You are alive.", "You are present.", "You are ready."],
      refrain: "You are powerful.",
      source: "model",
      model: "adult-model",
      costUsd: 0.002,
    },
  })),
  scriptModels: async () => ["test-model"],
  adultScriptModels: async () => ["adult-model"],
}));

vi.mock("@/lib/server/vet", () => ({
  vetScript: async () => ({ ok: true, model: "vet-model", costUsd: 0, explicit: false, modelCalls: [{ model: "vet-model", costUsd: 0, status: 200 }] }),
}));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u1", email: "user@test.com", emailVerified: true }),
}));

let budgetNull = false;

vi.mock("@/lib/server/paywall", () => ({
  TIMEOUT_MSG: "The recording took too long. Your recording balance was restored.",
  runPaid: vi.fn((fn: (s: { deadlineAt?: number; scriptLines?: string[] }) => Promise<Response>) =>
    fn({ deadlineAt: Date.now() + 60_000 }),
  ),
  charge: async () => ({ left: null, refund: async () => {}, fulfil: async () => {} }),
  whoIsAsking: async () => ({ email: "user@test.com" }),
  timeoutResponse: () => new Response(JSON.stringify({ code: "timeout", error: "timeout" }), { status: 504, headers: { "Content-Type": "application/json" } }),
  timeoutAnswer: async (state: { scriptLines?: string[] }) => new Response(
    JSON.stringify({ code: "timeout", error: "timeout", creditReturned: true, ...(state?.scriptLines ? { lines: state.scriptLines } : {}) }),
    { status: 504, headers: { "Content-Type": "application/json" } },
  ),
  voiceBudget: (_: unknown, ms: number) => (budgetNull ? null : ms),
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/limits", () => ({
  LIMITS: {
    maxWantChars: 280,
    maxScriptChars: 800,
    adultTtsFallback: [],
    standardTtsFallback: [],
    nameEveryWords: 50, nameMin: 5, nameMax: 8, minGapWords: 10,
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

import { createServer, type Server } from "node:http";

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

beforeEach(() => {
  budgetNull = false;
});

afterEach(() => {
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

const stdReq = (overrides: HeadersInit = {}) =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4", ...overrides },
    body: JSON.stringify({ want: "I am calm and confident today", name: "Tim" }),
  });

// ── Standard path: timeout after script returns the written script (#281 F4) ──

describe("#281 — standard path: timeout after script returns the written script", () => {
  it("returns 504 with the model's script lines when voice budget is exhausted", async () => {
    budgetNull = true;
    const res = await POST(stdReq());
    expect(res.status).toBe(504);
    const j = await res.json() as { code: string; lines?: string[]; supportCode?: string };
    expect(j.code).toBe("timeout");
    expect(Array.isArray(j.lines)).toBe(true);
    expect((j.lines ?? []).length).toBeGreaterThan(0);
  });

  it("timeout response includes supportCode and X-Support-Code header", async () => {
    budgetNull = true;
    const res = await POST(stdReq());
    const j = await res.json() as { supportCode?: string };
    expect(typeof j.supportCode).toBe("string");
    expect(j.supportCode!.length).toBe(8);
    expect(res.headers.get("X-Support-Code")).toBe(j.supportCode);
  });

  it("timeout response includes X-Attempt-Id header", async () => {
    budgetNull = true;
    const res = await POST(stdReq());
    expect(res.headers.get("X-Attempt-Id")).toBeTruthy();
  });
});

// ── Adult path: timeout after script returns the written script (#281 F4) ──

describe("#281 — adult path: timeout after script returns the written script", () => {
  beforeEach(() => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "user@test.com";
  });

  it("returns 504 with the adult model's script lines when voice budget is exhausted", async () => {
    budgetNull = true;
    const res = await POST(stdReq());
    expect(res.status).toBe(504);
    const j = await res.json() as { code: string; lines?: string[] };
    expect(j.code).toBe("timeout");
    expect(Array.isArray(j.lines)).toBe(true);
    expect((j.lines ?? []).length).toBeGreaterThan(0);
  });

  it("adult timeout response includes supportCode", async () => {
    budgetNull = true;
    const res = await POST(stdReq());
    const j = await res.json() as { supportCode?: string };
    expect(typeof j.supportCode).toBe("string");
    expect(j.supportCode!.length).toBe(8);
    expect(res.headers.get("X-Support-Code")).toBe(j.supportCode);
  });
});

// ── Outer deadline (#281 P1): handle populates state.scriptLines before timedOut check ──

describe("#281 — outer deadline: state.scriptLines is set before the timedOut check", () => {
  it("standard path: handle sets state.scriptLines from model script", async () => {
    const paywallMock = await import("@/lib/server/paywall");
    let capturedState: { scriptLines?: string[] } = {};

    vi.mocked(paywallMock.runPaid).mockImplementationOnce(async (fn: (s: any) => Promise<Response>) => {
      const state: { deadlineAt: number; scriptLines?: string[] } = { deadlineAt: Date.now() + 60_000 };
      await fn(state);
      capturedState = state;
      // Use the mocked timeoutAnswer to simulate the outer deadline forwarding scriptLines.
      return paywallMock.timeoutAnswer(state);
    });

    const res = await POST(stdReq());
    expect(res.status).toBe(504);
    expect(capturedState.scriptLines).toBeDefined();
    expect(Array.isArray(capturedState.scriptLines)).toBe(true);
    expect((capturedState.scriptLines ?? []).length).toBeGreaterThan(0);
    const j = await res.json() as { lines?: string[] };
    expect(j.lines).toEqual(capturedState.scriptLines);
  });

  it("adult path: handle sets state.scriptLines from adult model script", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "user@test.com";

    const paywallMock = await import("@/lib/server/paywall");
    let capturedState: { scriptLines?: string[] } = {};

    vi.mocked(paywallMock.runPaid).mockImplementationOnce(async (fn: (s: any) => Promise<Response>) => {
      const state: { deadlineAt: number; scriptLines?: string[] } = { deadlineAt: Date.now() + 60_000 };
      await fn(state);
      capturedState = state;
      // Use the mocked timeoutAnswer to simulate the outer deadline forwarding scriptLines.
      return paywallMock.timeoutAnswer(state);
    });

    const res = await POST(stdReq());
    expect(res.status).toBe(504);
    expect(capturedState.scriptLines).toBeDefined();
    expect(Array.isArray(capturedState.scriptLines)).toBe(true);
    expect((capturedState.scriptLines ?? []).length).toBeGreaterThan(0);
    const j = await res.json() as { lines?: string[] };
    expect(j.lines).toEqual(capturedState.scriptLines);
  });
});

// ── timedOut branch (#281): deadline fires during script write; in-route timedOut branch returns lines ──

describe("#281 — timedOut after script write: in-route timedOut branch returns script lines", () => {
  it("standard path: deadline fires during writeScript; timedOut branch returns lines", async () => {
    const paywallMock = await import("@/lib/server/paywall");
    const writerMock = await import("@/lib/server/writer");
    let stateRef: { timedOut?: boolean; deadlineAt?: number } = {};

    vi.mocked(paywallMock.runPaid).mockImplementationOnce(async (fn: (s: any) => Promise<Response>) => {
      const state = { deadlineAt: Date.now() + 60_000 };
      stateRef = state;
      return fn(state);
    });

    // Simulate the outer deadline firing while writeScript is running.
    vi.mocked(writerMock.writeScript).mockImplementationOnce(async () => {
      stateRef.timedOut = true;
      return { lines: ["You are enough.", "You are whole."], refrain: "You are enough.", source: "model" as const, model: "test-model", costUsd: 0.001 };
    });

    const res = await POST(stdReq());
    expect(res.status).toBe(504);
    const j = await res.json() as { code: string; lines?: string[] };
    expect(j.code).toBe("timeout");
    expect(Array.isArray(j.lines)).toBe(true);
    expect((j.lines ?? []).length).toBeGreaterThan(0);
  });

  it("adult path: deadline fires during writeAdultScript; timedOut branch returns lines", async () => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "user@test.com";

    const paywallMock = await import("@/lib/server/paywall");
    const writerMock = await import("@/lib/server/writer");
    let stateRef: { timedOut?: boolean; deadlineAt?: number } = {};

    vi.mocked(paywallMock.runPaid).mockImplementationOnce(async (fn: (s: any) => Promise<Response>) => {
      const state = { deadlineAt: Date.now() + 60_000 };
      stateRef = state;
      return fn(state);
    });

    // Simulate the outer deadline firing while writeAdultScript is running.
    vi.mocked(writerMock.writeAdultScript).mockImplementationOnce(async () => {
      stateRef.timedOut = true;
      return { ok: true as const, script: { lines: ["You are powerful.", "You are radiant."], refrain: "You are powerful.", source: "model" as const, model: "adult-model", costUsd: 0.002 } };
    });

    const res = await POST(stdReq());
    expect(res.status).toBe(504);
    const j = await res.json() as { code: string; lines?: string[] };
    expect(j.code).toBe("timeout");
    expect(Array.isArray(j.lines)).toBe(true);
    expect((j.lines ?? []).length).toBeGreaterThan(0);
  });
});

// ── Vet stage logging (#281 F3) ──

describe("#281 — vet stage logging on adult path", () => {
  beforeEach(() => {
    process.env.ADULT_TIER_ENABLED = "true";
    process.env.ADULT_TIER_EMAILS = "user@test.com";
  });

  it("logs [vet_stage] with model, ok and ms on the adult path", async () => {
    const infoSpy = vi.spyOn(console, "info");
    try {
      await POST(stdReq());
      const vetLogs = infoSpy.mock.calls
        .filter((c) => c[0] === "[vet_stage]")
        .map((c) => { const a = c[1]; return (typeof a === "string" ? JSON.parse(a) : a) as Record<string, unknown>; });
      expect(vetLogs.length).toBeGreaterThanOrEqual(1);
      const v = vetLogs[0];
      expect(v.stage).toBe("vet");
      expect(v.model).toBeDefined();
      expect(typeof v.ok).toBe("boolean");
      expect(typeof v.ms).toBe("number");
      expect(v.attempt_id).toBeDefined();
    } finally {
      infoSpy.mockRestore();
    }
  });
});
