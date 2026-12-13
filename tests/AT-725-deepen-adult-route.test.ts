/**
 * AT-725 route-level adult-gate and parent-tier tests.
 * https://github.com/timfong888/neville/issues/725
 *
 * AT-5: Prohibited `want` → 422 content_policy (adultGate wired to deepen route).
 * AT-6: Allowlisted user + standard parent (non-adult lines) → isAdult=false in writer call.
 * AT-7: Allowlisted user + adult parent (lines containing explicit content) → isAdult=true.
 *
 * AT-5 and AT-6 fail on main (no adultGate call, isAdult always depends only on email).
 * AT-7 fails on main (parent tier never checked).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── writeVisualizationScript spy — captures isAdult arg per test ──
type VizResult =
  | { ok: true; script: { lines: string[]; refrain: string; source: "model"; model: string; costUsd: number } }
  | { ok: false; reason: string };

let writeVizResult: VizResult = { ok: false, reason: "no_model" };
let writeVizArgs: Array<Record<string, unknown>> = [];

vi.mock("@/lib/server/writer", () => ({
  writeVisualizationScript: async (opts: Record<string, unknown>) => {
    writeVizArgs.push({ ...opts });
    return writeVizResult;
  },
}));

// ── Parent recording lines mock ── controlled per-test ──
let parentLines: string[] | null = null;
const PARENT_UUID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";

vi.mock("@/lib/server/libraryDb", () => ({
  uploadRefusal: async () => null,
  isPendingUpload: async () => false,
  isId: (s: unknown) => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),
  getRecordingLines: async (_db: unknown, _id: string) => parentLines,
}));

// ── isAdultTierUser mock — controlled per-test ──
let adultTierResult = false;
vi.mock("@/lib/adult/tier", () => ({
  isAdultTierUser: () => adultTierResult,
  adultTierEnabled: () => true,
}));

// ── currentUser mock ──
let currentUserResult: { id: string; email: string } | null = null;

vi.mock("@/lib/server/db", () => ({ getPool: () => ({}) }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number; charged?: unknown; charging?: boolean; timedOut?: boolean }) => Promise<Response>) =>
    fn({
      deadlineAt: Date.now() + 60_000,
      get timedOut() { return false; },
      set timedOut(_v: boolean | undefined) {},
    }),
  charge: async () => ({
    left: 10,
    refund: async () => true,
    fulfil: async () => {},
  }),
  priorAttempt: async () => null,
  whoIsAsking: async () => ({ email: "test@test.com", id: "u1" }),
  timeoutResponse: (creditReturned?: boolean) =>
    new Response(JSON.stringify({ code: "timeout", ...(creditReturned !== undefined ? { creditReturned } : {}) }), { status: 504 }),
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
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  currentUser: async () => currentUserResult,
  reserveAudioKey: async (userId: string, mime: string) => `audio/${userId}/test.${mime === "audio/mpeg" ? "mp3" : "wav"}`,
  reserveGuestAudioKey: async (mime: string) => `deepen/test.${mime === "audio/mpeg" ? "mp3" : "wav"}`,
  storeAudio: async (key: string, file: Blob, mime: string) => ({ key, mime }),
  sweepStaleAudio: async () => 0,
}));

vi.mock("@/lib/server/tts", () => ({
  synthesize: async () => ({ ok: true, audio: new ArrayBuffer(1000), mime: "audio/wav", requests: 1, ids: [], speedApplied: true, sentChars: 10 }),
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
  writeVizResult = { ok: false, reason: "no_model" };
  writeVizArgs = [];
  parentLines = null;
  adultTierResult = false;
  currentUserResult = null;
});

function deepenReq(overrides: { want?: string; focus?: string; parentId?: string; parentLines?: string[] } = {}): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({
      parentId: overrides.parentId ?? PARENT_UUID,
      want: overrides.want ?? "wake up refreshed every morning",
      focus: overrides.focus ?? "I am at peace",
      name: "Sam",
      voiceId: "bram",
      ...(overrides.parentLines !== undefined ? { parentLines: overrides.parentLines } : {}),
      durationMinutes: 3,
    }),
  });
}

// Lines that explicitIn will flag as adult content.
const ADULT_PARENT_LINES = ["You feel the warm naked embrace.", "Sex is natural and yours."];
// Lines that contain only SENSUAL words (not EXPLICIT) — must stay on standard path.
const SENSUAL_PARENT_LINES = ["You feel deeply sensual.", "You are caressed by warmth."];
// Lines that sexualIn will pass as standard content.
const STANDARD_PARENT_LINES = ["You feel calm.", "Peace is yours."];

// ── AT-725-5: adultGate blocks prohibited want ───────────────────────────────

describe("AT-725-5: adultGate applied to deepen want (fails on main which has no gate)", () => {
  it("AT-5: want with violence is blocked with 422 content_policy before writer is called", async () => {
    const res = await POST(deepenReq({ want: "I want to kill my enemy" }));
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("content_policy");
    // Writer must NOT be called when the gate blocks.
    expect(writeVizArgs.length).toBe(0);
  });

  it("AT-5b: safe want passes through (regression guard)", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenReq({ want: "wake up refreshed every morning" }));
    // Gate passed — writer was called (even though it returned no_model).
    expect(writeVizArgs.length).toBe(1);
    expect(res.status).toBe(422); // writer returned no_model
  });
});

// ── AT-725-6: standard parent → isAdult=false even for allowlisted user ──────

describe("AT-725-6: standard parent keeps standard models for allowlisted user (fails on main)", () => {
  beforeEach(() => {
    adultTierResult = true; // User is allowlisted.
    parentLines = STANDARD_PARENT_LINES; // But parent has no adult content.
    writeVizResult = { ok: false, reason: "no_model" };
  });

  it("AT-6: writer is called with isAdult=false when parent has no adult content", async () => {
    await POST(deepenReq());
    expect(writeVizArgs.length).toBe(1);
    // On main: isAdult=true (only email checked).
    // On branch: isAdult=false (parent lines checked, none found adult).
    expect(writeVizArgs[0].isAdult).toBe(false);
  });
});

// ── AT-725-7: adult parent → isAdult=true for allowlisted user ───────────────

describe("AT-725-7: adult parent uses adult models for allowlisted user (fails on main)", () => {
  beforeEach(() => {
    adultTierResult = true; // User is allowlisted.
    parentLines = ADULT_PARENT_LINES; // Parent has adult content.
    writeVizResult = { ok: false, reason: "no_model" };
  });

  it("AT-7: writer is called with isAdult=true when parent has adult content", async () => {
    await POST(deepenReq());
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(true);
  });
});

// ── AT-725-8: adultGate blocks prohibited focus even when want is benign ─────

describe("AT-725-8: adultGate applied to focus (fails on main which only gates want)", () => {
  it("AT-8: prohibited scenario in focus is blocked with 422 content_policy", async () => {
    // `want` is benign; `focus` contains a two-word proper name that PROPER_NAME matches.
    const res = await POST(deepenReq({ focus: "I am with John Smith tonight" }));
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("content_policy");
    expect(writeVizArgs.length).toBe(0);
  });

  it("AT-8b: safe focus passes through (regression guard)", async () => {
    writeVizResult = { ok: false, reason: "no_model" };
    const res = await POST(deepenReq({ focus: "I am calm and at peace" }));
    expect(writeVizArgs.length).toBe(1);
    expect(res.status).toBe(422); // writer returned no_model
  });
});

// ── AT-725-9: sensual-only parent lines do NOT trigger adult model path ───────

describe("AT-725-9: SENSUAL-only parent does not use adult models (fails on main before explicitIn)", () => {
  beforeEach(() => {
    adultTierResult = true;
    parentLines = SENSUAL_PARENT_LINES; // Contains only SENSUAL words, not EXPLICIT.
    writeVizResult = { ok: false, reason: "no_model" };
  });

  it("AT-9: writer is called with isAdult=false when parent has only SENSUAL (not EXPLICIT) content", async () => {
    await POST(deepenReq());
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(false);
  });
});

// ── AT-725-10: device-local adult parent uses client-provided lines as fallback ──

describe("AT-725-10: device-local adult source (DB returns null) uses client-provided parentLines", () => {
  beforeEach(() => {
    adultTierResult = true;
    parentLines = null; // DB returns null — recording is device-local only.
    writeVizResult = { ok: false, reason: "no_model" };
  });

  it("AT-10a: allowlisted user + device-local adult parent → isAdult=true when client sends adult lines (fails without fix)", async () => {
    // On main/without fix: parentLines=null → isAdult=false (device recording silently falls to standard path).
    // On branch with fix: client-provided adult lines are used as fallback → isAdult=true.
    await POST(deepenReq({ parentLines: ADULT_PARENT_LINES }));
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(true);
  });

  it("AT-10b: allowlisted user + device-local standard parent → isAdult=false when client sends standard lines", async () => {
    await POST(deepenReq({ parentLines: STANDARD_PARENT_LINES }));
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(false);
  });

  it("AT-10c: allowlisted user + DB null + no client lines → isAdult=false (conservative fallback)", async () => {
    await POST(deepenReq()); // no parentLines override
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(false);
  });

  it("AT-10d: non-allowlisted user + client-provided adult lines → isAdult=false (allowlist gate still enforced)", async () => {
    adultTierResult = false;
    await POST(deepenReq({ parentLines: ADULT_PARENT_LINES }));
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(false);
  });
});
