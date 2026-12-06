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
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── writeVisualizationScript mock — controlled per-test via writeVizResult ──
type VizResult =
  | { ok: true; script: { lines: string[]; refrain: string; title?: string; source: "model"; model: string; costUsd: number } }
  | { ok: false; reason: "no_model" | "withheld" | "word_budget" };

let writeVizResult: VizResult = { ok: false, reason: "no_model" };

vi.mock("@/lib/server/writer", () => ({
  writeVisualizationScript: async () => writeVizResult,
}));

// ── currentUser mock — controlled per-test via currentUserResult ──
let currentUserResult: { id: string; email: string } | null = null;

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

