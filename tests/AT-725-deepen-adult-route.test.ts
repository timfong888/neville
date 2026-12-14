/**
 * AT-725 route-level adult-tier and adult-gate tests.
 * https://github.com/timfong888/neville/issues/725
 *
 * Adult-tier is decided on the server from the caller's account (the adult allowlist), exactly as
 * Create does. Nothing the client sends about the parent recording can change it (Tim, 2026-12-14).
 *
 * AT-5:  Prohibited `want` → 422 content_policy; writer never called (adultGate wired to deepen).
 * AT-6:  Non-allowlisted caller sending forged adult-looking `parentLines` → writer gets isAdult=false.
 * AT-7:  Allowlisted caller → writer gets isAdult=true, whatever `parentLines` the client sends.
 * AT-8:  Prohibited scenario in `focus` → 422 content_policy; writer never called.
 * AT-9:  Minor pre-check blocks an allowlisted caller before any model is called.
 *
 * AT-5, AT-7 and AT-8 fail on main (no adultGate call; isAdult never passed to the writer).
 * AT-6 and AT-9 are regression guards that must pass on both branches.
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

const PARENT_UUID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";

vi.mock("@/lib/server/libraryDb", () => ({
  uploadRefusal: async () => null,
  isPendingUpload: async () => false,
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

// Adult-looking lines a client could forge for a standard or kids parent. The server must
// ignore them: the parent's tier is not part of the adult-tier decision.
const FORGED_ADULT_LINES = ["You feel the warm naked embrace.", "Sex is natural and yours."];
// Ordinary parent lines, for the symmetric case (an allowlisted caller sending standard lines).
const STANDARD_PARENT_LINES = ["You feel calm.", "Peace is yours."];
// A wish the minor pre-check (wishSexualisesMinor) blocks; see tests/prompt.test.ts.
const MINOR_WISH = "I want to kiss my 15 year old classmate";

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

// ── AT-725-6: non-allowlisted caller never gets adult models, whatever lines they send ──

describe("AT-725-6: non-allowlisted caller with forged adult-looking parentLines stays on standard models", () => {
  beforeEach(() => {
    adultTierResult = false; // Not on the adult allowlist.
    writeVizResult = { ok: false, reason: "no_model" };
  });

  it("AT-6a: forged adult-looking parentLines do not set isAdult", async () => {
    await POST(deepenReq({ parentLines: FORGED_ADULT_LINES }));
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(false);
  });

  it("AT-6b: no parentLines at all does not set isAdult", async () => {
    await POST(deepenReq());
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(false);
  });

  it("AT-6c: a signed-out caller does not set isAdult", async () => {
    currentUserResult = null;
    await POST(deepenReq({ parentLines: FORGED_ADULT_LINES }));
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(false);
  });
});

// ── AT-725-7: allowlisted caller gets adult models; client lines are irrelevant ──

describe("AT-725-7: allowlisted caller gets adult models for Deepen (fails on main)", () => {
  beforeEach(() => {
    adultTierResult = true; // On the adult allowlist.
    currentUserResult = { id: "u1", email: "listed@example.com" };
    writeVizResult = { ok: false, reason: "no_model" };
  });

  it("AT-7a: writer is called with isAdult=true when no parentLines are sent", async () => {
    await POST(deepenReq());
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(true);
  });

  it("AT-7b: writer is called with isAdult=true even when the client sends standard-looking parentLines", async () => {
    await POST(deepenReq({ parentLines: STANDARD_PARENT_LINES }));
    expect(writeVizArgs.length).toBe(1);
    expect(writeVizArgs[0].isAdult).toBe(true);
  });

  it("AT-7c: the decision is made without consulting the parent recording's script", async () => {
    // The libraryDb mock above deliberately has no script lookup: if the route ever reads the
    // parent's lines again, this call throws. Forged lines in the body are ignored either way.
    await POST(deepenReq({ parentLines: FORGED_ADULT_LINES }));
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

// ── AT-725-9: minor pre-check still blocks an allowlisted caller ─────────────

describe("AT-725-9: minor pre-check blocks before any model, even for an allowlisted caller", () => {
  beforeEach(() => {
    adultTierResult = true;
    currentUserResult = { id: "u1", email: "listed@example.com" };
    writeVizResult = { ok: false, reason: "no_model" };
  });

  it("AT-9a: a wish that sexualises a minor is refused with 422 content_policy and the writer is never called", async () => {
    const res = await POST(deepenReq({ want: MINOR_WISH }));
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("content_policy");
    expect(writeVizArgs.length).toBe(0);
  });

  it("AT-9b: the same wish in focus is refused the same way", async () => {
    const res = await POST(deepenReq({ focus: `I am ready to ${MINOR_WISH.replace(/^I want to /, "")}` }));
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("content_policy");
    expect(writeVizArgs.length).toBe(0);
  });

  it("AT-9c: the writer's own withheld verdict is still surfaced as not_recordable for an allowlisted caller", async () => {
    writeVizResult = { ok: false, reason: "withheld" };
    const res = await POST(deepenReq());
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("not_recordable");
  });
});
