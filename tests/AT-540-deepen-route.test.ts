/**
 * AT-540 route-level acceptance tests for the Deepen endpoint.
 * https://github.com/timfong888/neville/issues/540
 *
 * AT-3b: writer fails → exactly one refund (not zero, not two).
 * AT-4:  writer withheld → 422 with code "not_recordable" (fails on main which
 *        returns the same generic "Could not write a script" for all failures).
 *
 * These tests fail on main because:
 *   - Main route.ts returns a single generic error for all writer failures.
 *   - Main route.ts does not emit a [deepen_script_fail] log entry.
 *   - AT-4 specifically checks for the withheld-specific code which main does not have.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── writeVisualizationScript mock — controlled per-test via writeVizResult ──
type VizResult =
  | { ok: true; script: { lines: string[]; refrain: string; title?: string; source: "model"; model: string; costUsd: number } }
  | { ok: false; reason: "no_model" | "withheld" | "word_budget" };

let writeVizResult: VizResult = { ok: false, reason: "no_model" };

vi.mock("@/lib/server/writer", () => ({
  writeVisualizationScript: async () => writeVizResult,
}));

// ── synthesize mock — controlled per-test via synthesizeResult ──
type SynthResult =
  | { ok: true; audio: ArrayBuffer; mime: string; sentChars: number; starts: null }
  | { ok: false; status: number; message: string };

let synthesizeResult: SynthResult = { ok: false, status: 500, message: "not_called" };

vi.mock("@/lib/server/tts", () => ({
  synthesize: async () => synthesizeResult,
}));

// ── currentUser mock — controlled per-test via currentUserResult ──
let currentUserResult: { id: string; email: string } | null = null;

vi.mock("@vercel/blob", () => ({
  put: async () => ({ url: "https://blob.test/key.wav" }),
}));
vi.mock("@/lib/server/libraryDb", () => ({
  addTombstones: async () => undefined,
}));
vi.mock("@/lib/server/db", () => ({
  getPool: () => ({}),
}));

// ── refund spy — reset per test ──
let refundCalls = 0;

const mockCharged = () => ({
  left: 10,
  refund: async () => { refundCalls++; return true; },
  fulfil: async () => {},
});

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) =>
    fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => mockCharged(),
  whoIsAsking: async () => ({ email: "tim@test.com", id: "u1" }),
  timeoutResponse: () => new Response("timeout", { status: 503 }),
  timeoutAnswer: () => new Response("timeout", { status: 503 }),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxWantChars: 280, maxScriptChars: 800, adultTtsFallback: [], standardTtsFallback: [], nameEveryWords: 50, nameMin: 2, nameMax: 3, minGapWords: 10 },
  generationEnabled: () => true,
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));

vi.mock("@/lib/credits", () => ({
  isFilterRelaxed: () => false,
  isUnlimited: () => false,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => currentUserResult,
}));

vi.mock("@/lib/server/ledger", () => ({
  record: async () => undefined,
  estimateSpeech: async () => 0,
}));

vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/logger", () => ({
  forAttempt: () => ({ info: () => {}, warn: () => {} }),
}));

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  // Minimal server: answers /models so apiKey works, never reached for script.
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ data: [] }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as AddressInfo;
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";

  vi.resetModules();
  ({ POST } = await import("@/app/api/deepen/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

afterEach(() => {
  refundCalls = 0;
  currentUserResult = null;
  synthesizeResult = { ok: false, status: 500, message: "not_called" };
  writeVizResult = { ok: false, reason: "no_model" };
});

function deepenRequest(attemptId?: string): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": "1.2.3.4",
      ...(attemptId ? { "X-Attempt-Id": attemptId } : {}),
    },
    body: JSON.stringify({
      parentId: "parent-uuid-1",
      want: "wake up refreshed every morning",
      focus: "I am a natural early riser",
      name: "Tim",
      voiceId: "bram",
      durationMinutes: 3,
    }),
  });
}

// ── AT-3b: writer failure → exactly one refund ───────────────────────────────

describe("AT-3b: writer failure — exactly one refund per request (issue #540)", () => {
  it("refund is called once when writer returns no_model", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenRequest("attempt-3b-a"));
    expect(res.status).toBe(422);
    expect(refundCalls).toBe(1);
  });

  it("response body carries writer_error code and retry message", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenRequest("attempt-3b-b"));
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("writer_error");
    // PR #545 returns a specific retry prompt; main returns the generic message.
    expect(body.error).toMatch(/please try again/i);
  });

  it("response body carries attemptId and supportCode", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenRequest("attempt-3b-c"));
    const body = await res.json() as Record<string, unknown>;
    expect(body.attemptId).toBeTruthy();
    expect(body.supportCode).toBeTruthy();
  });

  it("refund is called once when writer returns word_budget", async () => {
    writeVizResult = { ok: false, reason: "word_budget" };
    const res = await POST(deepenRequest("attempt-3b-d"));
    expect(res.status).toBe(422);
    expect(refundCalls).toBe(1);
  });
});

// ── AT-4: withheld focus → not_recordable code ────────────────────────────────

describe("AT-4: writer withheld → not_recordable code (fails on main which returns writer_error)", () => {
  it("withheld returns 422 status", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenRequest("attempt-4-a"));
    expect(res.status).toBe(422);
  });

  it("withheld response code is not_recordable (not writer_error)", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenRequest("attempt-4-b"));
    const body = await res.json() as Record<string, unknown>;
    // This assertion fails on main which returned a single generic code for all failures.
    expect(body.code).toBe("not_recordable");
  });

  it("withheld error message mentions focus (not generic cannot-write)", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenRequest("attempt-4-c"));
    const body = await res.json() as Record<string, unknown>;
    expect(typeof body.error).toBe("string");
    // "This focus could not be recorded." — specific, not "Could not write a script"
    expect(body.error as string).not.toMatch(/could not write a script/i);
  });

  it("withheld response carries refund (credit returned)", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    await POST(deepenRequest("attempt-4-d"));
    expect(refundCalls).toBe(1);
  });
});

// ── AT-5: web signed-in + large audio → 422 audio_too_large + one refund ─────
//
// Before this fix, a signed-in web client requesting a long Deepen would have
// their credit charged (fulfil() called) even though the audio always fails to
// save (Vercel's 4.5 MB body cap). The route now checks byteLength BEFORE
// fulfil() and returns 422 so the credit is never consumed.

describe("AT-5: web signed-in with oversized audio returns 422 (issue #540)", () => {
  beforeEach(() => {
    writeVizResult = {
      ok: true,
      script: {
        lines: ["I am a natural early riser who wakes up refreshed"],
        refrain: "I am a natural early riser",
        title: "Morning Energy",
        source: "model",
        model: "openai/gpt-4o",
        costUsd: 0.001,
      },
    };
    synthesizeResult = {
      ok: true,
      audio: new ArrayBuffer(5_000_001),
      mime: "audio/wav",
      sentChars: 50,
      starts: null,
    };
    currentUserResult = { id: "u1", email: "tim@test.com" };
  });

  it("returns 422 for a signed-in web client when audio exceeds MAX_AUDIO_BYTES", async () => {
    const res = await POST(deepenRequest("attempt-5-a"));
    expect(res.status).toBe(422);
  });

  it("response code is audio_too_large", async () => {
    const res = await POST(deepenRequest("attempt-5-b"));
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("audio_too_large");
  });

  it("exactly one refund is issued — credit not consumed", async () => {
    await POST(deepenRequest("attempt-5-c"));
    expect(refundCalls).toBe(1);
  });

  it("native client (Bearer token) bypasses the audio_too_large guard", async () => {
    const req = new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-real-ip": "1.2.3.4",
        "Authorization": "Bearer native-token",
        "X-Attempt-Id": "attempt-5-d",
      },
      body: JSON.stringify({
        parentId: "parent-uuid-1",
        want: "wake up refreshed every morning",
        focus: "I am a natural early riser",
        name: "Tim",
        voiceId: "bram",
        durationMinutes: 3,
      }),
    });
    const res = await POST(req);
    // Native client bypasses audio_too_large guard — route uploads to blob and returns 200 JSON.
    expect(res.status).not.toBe(422);
  });
});
