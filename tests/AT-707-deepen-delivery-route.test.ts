/**
 * AT-707-6: speedStep / cadenceStep reach synthesize in the Deepen route.
 *
 * AT-707-6a: speedStep "faster" sends speed 1.05 to synthesize.
 * AT-707-6b: cadenceStep "long" sends pauseMs 2600 to synthesize.
 * AT-707-6c: speedStep "slower" + cadenceStep "long" give a different digest
 *            than the defaults, so the route doesn't replay the wrong cached answer.
 * AT-707-6d: Omitting both uses pace/tone defaults (no regression).
 *
 * Tests 6a and 6b fail on main because the route called speedFor(pace, tone) and
 * pauseFor(pace, tone) unconditionally, ignoring speedStep/cadenceStep entirely.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── writeVisualizationScript ──────────────────────────────────────────────────
vi.mock("@/lib/server/writer", () => ({
  writeVisualizationScript: async () => ({
    ok: true,
    script: { lines: ["Line 1.", "Line 2.", "Line 3."], refrain: "I am free", title: "Test", source: "model", model: "m", costUsd: 0 },
  }),
}));

// ── synthesize spy — captures speed, pauseMs, and pauseMsPerGap ───────────────
let lastSynthArgs: { speed?: number; pauseMs?: number; pauseMsPerGap?: number[] } | null = null;

vi.mock("@/lib/server/tts", () => ({
  synthesize: async (args: { speed?: number; pauseMs?: number; pauseMsPerGap?: number[] }) => {
    lastSynthArgs = { speed: args.speed, pauseMs: args.pauseMs, pauseMsPerGap: args.pauseMsPerGap };
    return { ok: true, audio: new ArrayBuffer(100_000), mime: "audio/wav", requests: 1, ids: [], speedApplied: true, sentChars: 100 };
  },
}));

// ── Standard mocks (mirror AT-705 pattern) ────────────────────────────────────
vi.mock("@/lib/server/paywall", () => ({
  TIMEOUT_MSG: "The recording took too long. Your recording balance was restored.",
  runPaid: (fn: (s: { deadlineAt?: number; charged?: unknown; charging?: boolean; timedOut?: boolean }) => Promise<Response>) =>
    fn({ deadlineAt: Date.now() + 60_000, timedOut: false }),
  charge: async () => ({ left: 10, refund: async () => true, fulfil: async () => {} }),
  priorAttempt: async () => null,
  whoIsAsking: async () => ({ email: "tim@test.com", id: "u1" }),
  timeoutAnswer: async () => new Response(JSON.stringify({ code: "timeout", error: "The recording took too long. Your recording balance was restored.", creditReturned: true }), { status: 504, headers: { "Content-Type": "application/json" } }),
  parseTimeoutBody: (res: Response) => res.json(),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxWantChars: 280, maxScriptChars: 800, adultTtsFallback: [], standardTtsFallback: [], nameEveryWords: 50, nameMin: 0.35, nameMax: 0.5, minGapWords: 10 },
  generationEnabled: () => true,
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));

vi.mock("@/lib/credits", () => ({ isFilterRelaxed: () => false, isUnlimited: () => false, paywallEnabled: () => false }));
vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  currentUser: async () => null,
  reserveAudioKey: async () => "audio/u1/test.wav",
  reserveGuestAudioKey: async () => "deepen/test.wav",
  storeAudio: async () => {},
  sweepStaleAudio: async () => 0,
}));
vi.mock("@/lib/server/libraryDb", () => ({ uploadRefusal: async () => null, parentRecordingExists: async () => false }));
vi.mock("@/lib/server/db", () => ({ getPool: () => ({}) }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/logger", () => ({ forAttempt: () => ({ info: () => {}, warn: () => {} }) }));
vi.mock("@/lib/adult/tier", () => ({ isAdultTierUser: () => false }));
vi.mock("@/lib/adult/gate", () => ({ adultGate: () => ({ allowed: true }) }));
vi.mock("@/lib/server/variation", () => ({
  createVariationRequest: (p: { focus: string; parentId: string }) => ({ focus: p.focus, parentId: p.parentId }),
}));

// ── server + route import ─────────────────────────────────────────────────────
let server: Server;
let POST: (req: Request) => Promise<Response>;
let inputDigest: (...args: unknown[]) => string;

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
  ({ POST, inputDigest } = await import("@/app/api/deepen/route") as unknown as {
    POST: (req: Request) => Promise<Response>;
    inputDigest: (...args: unknown[]) => string;
  });
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

afterEach(() => { lastSynthArgs = null; });

function req(overrides: Record<string, unknown> = {}, attemptId = "attempt-707-delivery"): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4", "X-Attempt-Id": attemptId },
    body: JSON.stringify({
      parentId: "b1b2b3b4-e5f6-7890-abcd-ef1234567891",
      want: "wake up refreshed every morning",
      focus: "I am at peace",
      name: "Sam",
      voiceId: "heygen-bram",
      durationMinutes: 3,
      ...overrides,
    }),
  });
}

// ── AT-707-6a: speedStep "faster" reaches synthesize ─────────────────────────

describe("AT-707-6a: speedStep reaches synthesize", () => {
  it("speedStep faster sends speed 1.05 to synthesize", async () => {
    const res = await POST(req({ speedStep: "faster" }, "attempt-707-6a"));
    expect(res.status).toBe(200);
    expect(lastSynthArgs?.speed).toBe(1.05);
  });

  it("speedStep slower sends speed 0.78 to synthesize", async () => {
    const res = await POST(req({ speedStep: "slower" }, "attempt-707-6a2"));
    expect(res.status).toBe(200);
    expect(lastSynthArgs?.speed).toBe(0.78);
  });
});

// ── AT-707-6b: cadenceStep reaches synthesize ─────────────────────────────────

describe("AT-707-6b: cadenceStep reaches synthesize", () => {
  it("cadenceStep long sends pauseMs 2600 to synthesize", async () => {
    const res = await POST(req({ cadenceStep: "long" }, "attempt-707-6b"));
    expect(res.status).toBe(200);
    expect(lastSynthArgs?.pauseMs).toBe(2600);
  });

  it("cadenceStep short sends pauseMs 900 to synthesize", async () => {
    const res = await POST(req({ cadenceStep: "short" }, "attempt-707-6b2"));
    expect(res.status).toBe(200);
    expect(lastSynthArgs?.pauseMs).toBe(900);
  });

  it("cadenceStep long omits pauseMsPerGap so selected pauseMs is not shadowed", async () => {
    const res = await POST(req({ cadenceStep: "long" }, "attempt-707-6b3"));
    expect(res.status).toBe(200);
    // pauseMsPerGap must be absent; when present it overrides pauseMs in PCM stitching
    expect(lastSynthArgs?.pauseMsPerGap).toBeUndefined();
  });

  it("omitting cadenceStep preserves pauseMsPerGap for default per-gap timing", async () => {
    const res = await POST(req({}, "attempt-707-6b4"));
    expect(res.status).toBe(200);
    // Without a cadence override the route still passes per-gap pauses
    expect(lastSynthArgs?.pauseMsPerGap).toBeDefined();
  });
});

// ── AT-707-6c: non-default delivery gives a different digest ──────────────────

describe("AT-707-6c: non-default speedStep/cadenceStep changes inputDigest", () => {
  const ARGS = ["I am at peace", 3, "heygen-bram", "wake up refreshed", "b1b2b3b4-e5f6-7890-abcd-ef1234567891", "Sam", 0, "calm"] as const;

  it("faster speed gives a different digest than default (slower)", () => {
    const defaultDigest = inputDigest(...ARGS, "slower", "natural");
    const fasterDigest = inputDigest(...ARGS, "faster", "natural");
    expect(fasterDigest).not.toBe(defaultDigest);
  });

  it("long cadence gives a different digest than default (natural)", () => {
    const defaultDigest = inputDigest(...ARGS, "slower", "natural");
    const longDigest = inputDigest(...ARGS, "slower", "long");
    expect(longDigest).not.toBe(defaultDigest);
  });

  it("omitting delivery params gives the same digest as passing defaults", () => {
    const noDelivery = inputDigest(...ARGS);
    const withDefaults = inputDigest(...ARGS, "slower", "natural");
    expect(noDelivery).toBe(withDefaults);
  });
});

// ── AT-707-6d: omitting both uses pace/tone defaults (no regression) ──────────

describe("AT-707-6d: omitting speedStep/cadenceStep does not break existing behaviour", () => {
  it("request without delivery fields succeeds and uses pace-derived speed", async () => {
    const res = await POST(req({}, "attempt-707-6d"));
    expect(res.status).toBe(200);
    expect(typeof lastSynthArgs?.speed).toBe("number");
    expect(typeof lastSynthArgs?.pauseMs).toBe("number");
  });
});
