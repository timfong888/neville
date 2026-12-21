// Regression: manifest route voice_failed must carry a hint with actionable
// suggestions (issue #253). Without the fix, the response has only `error`
// and no `hint`, leaving the create failure screen without recovery guidance.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({
    lines: ["You are calm.", "You are strong."],
    refrain: "You are calm.",
    source: "model",
    model: "test-writer",
    costUsd: 0,
  }),
  writeAdultScript: async () => ({
    ok: true,
    script: { lines: ["You are calm."], refrain: "You are calm.", source: "model" },
  }),
  scriptModels: async () => ["test-writer"],
  adultScriptModels: async () => ["sao10k/l3.1-euryale-70b"],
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
vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) =>
    fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => ({
    left: null,
    refund: async () => {},
    fulfil: async () => {},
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

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  // All TTS calls fail so the route hits the voice_failed path.
  server = createServer((req, res) => {
    if (req.url?.startsWith("/audio/speech")) {
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: "tts unavailable" }));
    }
    if (req.url?.startsWith("/models")) {
      return res.end(JSON.stringify({ data: [] }));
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

const req = () =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({ want: "I am calm and confident", name: "Alex" }),
  });

describe("#253 — manifest voice_failed carries a hint", () => {
  it("voice_failed response includes a hint with actionable suggestions — fails on main without this fix", async () => {
    const res = await POST(req());
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; error: string; hint?: string };
    expect(body.code).toBe("voice_failed");
    expect(body.error).toBeTruthy();
    expect(body.hint).toBeTruthy();
    expect(body.hint).toContain("Retry");
    expect(body.hint).toContain("device");
  });

  it("voice_failed response still includes script lines when available", async () => {
    const res = await POST(req());
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; lines?: string[] };
    expect(body.code).toBe("voice_failed");
    expect(body.lines).toBeDefined();
    expect(Array.isArray(body.lines)).toBe(true);
    expect(body.lines!.length).toBeGreaterThan(0);
  });
});
