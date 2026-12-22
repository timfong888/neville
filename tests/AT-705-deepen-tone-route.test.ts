/**
 * AT-705: Tone in the Deepen route.
 *
 * AT-705-1: A tone sent in the request body reaches writeVisualizationScript.
 * AT-705-2: An unknown tone falls back to the default (calm).
 * AT-705-3: Same inputs with two different tones give two different digests.
 * AT-705-4: Same inputs with the same tone give the same digest (charges once).
 * AT-705-5: Style instruction passed to synthesize based on voice model.
 * AT-705-6: Default-tone digest is backward-compatible with pre-tone legacy hash.
 *
 * Tests 1 and 2 fail on main because the route calls resolveTone(undefined) always.
 * Tests 3 and 4 fail on main because tone is not part of inputDigest.
 */

import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── writeVisualizationScript spy — captures opts per call ─────────────────────
type VizResult =
  | { ok: true; script: { lines: string[]; refrain: string; title?: string; source: "model"; model: string; costUsd: number } }
  | { ok: false; reason: "no_model" | "withheld" | "word_budget" };

let writeVizResult: VizResult = {
  ok: true,
  script: { lines: ["Line 1.", "Line 2.", "Line 3."], refrain: "I am at peace", title: "Test", source: "model", model: "m", costUsd: 0 },
};
let lastWriteVizOpts: { toneNote?: string } | null = null;

vi.mock("@/lib/server/writer", () => ({
  writeVisualizationScript: async (opts: { toneNote?: string }) => {
    lastWriteVizOpts = { toneNote: opts.toneNote };
    return writeVizResult;
  },
}));

// ── Standard mocks (mirror AT-540 pattern) ────────────────────────────────────
let currentUserResult: { id: string; email: string } | null = null;

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number; charged?: unknown; charging?: boolean; timedOut?: boolean }) => Promise<Response>) =>
    fn({ deadlineAt: Date.now() + 60_000, timedOut: false }),
  charge: async () => ({ left: 10, refund: async () => true, fulfil: async () => {} }),
  priorAttempt: async () => null,
  whoIsAsking: async () => ({ email: "tim@test.com", id: "u1" }),
  timeoutResponse: (creditReturned?: boolean) =>
    new Response(JSON.stringify({ code: "timeout", ...(creditReturned === undefined ? {} : { creditReturned }) }), { status: 504 }),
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
  reserveAudioKey: async () => "audio/u1/test.wav",
  reserveGuestAudioKey: async () => "deepen/test.wav",
  storeAudio: async () => {},
  sweepStaleAudio: async () => 0,
}));

vi.mock("@/lib/server/libraryDb", () => ({ uploadRefusal: async () => null, parentRecordingExists: async () => false }));
vi.mock("@/lib/server/db", () => ({ getPool: () => ({}) }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));

// ── synthesize spy — captures args per call ───────────────────────────────────
let lastSynthesizeArgs: Record<string, unknown> | null = null;

vi.mock("@/lib/server/tts", () => ({
  synthesize: async (args: Record<string, unknown>) => {
    lastSynthesizeArgs = args;
    return {
      ok: true, audio: new ArrayBuffer(100_000), mime: "audio/wav",
      requests: 1, ids: [], speedApplied: true, sentChars: 100, starts: undefined,
    };
  },
}));

vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/logger", () => ({ forAttempt: () => ({ info: () => {}, warn: () => {} }) }));

let server: Server;
let POST: (req: Request) => Promise<Response>;
let inputDigest: (focus: string, durationMinutes: number, voiceId: string, want: string, parentId: string, name: string, variant: number, toneId: string) => string;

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
    inputDigest: typeof inputDigest;
  });
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

afterEach(() => {
  lastWriteVizOpts = null;
  lastSynthesizeArgs = null;
  currentUserResult = null;
});

function deepenRequest(opts: { tone?: string; attemptId?: string } = {}): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": "1.2.3.4",
      ...(opts.attemptId ? { "X-Attempt-Id": opts.attemptId } : {}),
    },
    body: JSON.stringify({
      parentId: "parent-uuid-1",
      want: "wake up refreshed every morning",
      focus: "I am a natural early riser",
      name: "Tim",
      voiceId: "bram",
      durationMinutes: 3,
      ...(opts.tone !== undefined ? { tone: opts.tone } : {}),
    }),
  });
}

// ── AT-705-1: tone reaches writeVisualizationScript ───────────────────────────

describe("AT-705-1: chosen tone reaches writeVisualizationScript", () => {
  it("tone:sleep sends sleep scriptNote to writeVisualizationScript", async () => {
    const res = await POST(deepenRequest({ tone: "sleep", attemptId: "attempt-705-1a" }));
    expect(res.status).toBe(200);
    // Sleep tone note = "Drowsy and restful. Lines about letting go, heaviness, warmth and rest."
    expect(lastWriteVizOpts?.toneNote).toMatch(/[Dd]rowsy/);
  });

  it("tone:energetic sends energetic scriptNote to writeVisualizationScript", async () => {
    const res = await POST(deepenRequest({ tone: "energetic", attemptId: "attempt-705-1b" }));
    expect(res.status).toBe(200);
    expect(lastWriteVizOpts?.toneNote).toMatch(/[Uu]pbeat|[Cc]onfident/);
  });
});

// ── AT-705-2: unknown tone falls back to default ──────────────────────────────

describe("AT-705-2: unknown tone falls back to default (calm)", () => {
  it("tone:bogus uses calm scriptNote", async () => {
    const res = await POST(deepenRequest({ tone: "bogus", attemptId: "attempt-705-2a" }));
    expect(res.status).toBe(200);
    // Calm scriptNote = "Steady, warm and grounded."
    expect(lastWriteVizOpts?.toneNote).toMatch(/[Ss]teady|[Ww]arm/);
  });

  it("omitting tone uses calm scriptNote (default)", async () => {
    const res = await POST(deepenRequest({ attemptId: "attempt-705-2b" }));
    expect(res.status).toBe(200);
    expect(lastWriteVizOpts?.toneNote).toMatch(/[Ss]teady|[Ww]arm/);
  });
});

// ── AT-705-3: two different tones give two different digests ──────────────────

describe("AT-705-3: same inputs with different tones give different digests", () => {
  const FOCUS = "I am a natural early riser";
  const DURATION = 3;
  const VOICE = "bram";
  const WANT = "wake up refreshed every morning";
  const PARENT = "parent-uuid-1";
  const NAME = "Tim";
  const VARIANT = 0;

  it("calm and sleep digests differ", () => {
    const calmDigest = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "calm");
    const sleepDigest = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "sleep");
    expect(calmDigest).not.toBe(sleepDigest);
  });

  it("energetic and soft digests differ", () => {
    const energeticDigest = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "energetic");
    const softDigest = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "soft");
    expect(energeticDigest).not.toBe(softDigest);
  });
});

// ── AT-705-4: same tone twice gives same digest (charges once) ────────────────

describe("AT-705-4: same inputs with same tone give the same digest", () => {
  const FOCUS = "I am a natural early riser";
  const DURATION = 3;
  const VOICE = "bram";
  const WANT = "wake up refreshed every morning";
  const PARENT = "parent-uuid-1";
  const NAME = "Tim";
  const VARIANT = 0;

  it("two calls with tone:calm produce the same digest", () => {
    const d1 = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "calm");
    const d2 = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "calm");
    expect(d1).toBe(d2);
  });

  it("digest is a non-empty string of expected length", () => {
    const d = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "calm");
    expect(typeof d).toBe("string");
    expect(d.length).toBe(16);
  });
});

// ── AT-705-5: style instruction reaches synthesize for TAKES_STYLE voices ─────

describe("AT-705-5: style instruction passed to synthesize based on voice model", () => {
  it("TAKES_STYLE voice (google/gemini): synthesize receives a non-empty instructions string", async () => {
    // gemini-achernar uses model google/gemini-3.8-flash-lite-tts which matches TAKES_STYLE
    const req = new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4", "X-Attempt-Id": "attempt-705-5a" },
      body: JSON.stringify({
        parentId: "parent-uuid-1",
        want: "wake up refreshed every morning",
        focus: "I am a natural early riser",
        name: "Tim",
        voiceId: "gemini-achernar",
        durationMinutes: 3,
        tone: "calm",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(typeof lastSynthesizeArgs?.instructions).toBe("string");
    expect((lastSynthesizeArgs?.instructions as string).length).toBeGreaterThan(0);
  });

  it("non-TAKES_STYLE voice (falls back to default orpheus): synthesize receives instructions: undefined", async () => {
    // voiceId "bogus" falls back to default voice orpheus-leah (canopylabs/orpheus-3b-0.1-ft)
    const req = new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4", "X-Attempt-Id": "attempt-705-5b" },
      body: JSON.stringify({
        parentId: "parent-uuid-1",
        want: "wake up refreshed every morning",
        focus: "I am a natural early riser",
        name: "Tim",
        voiceId: "bogus-not-found",
        durationMinutes: 3,
        tone: "calm",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(lastSynthesizeArgs?.instructions).toBeUndefined();
  });
});

// ── AT-705-6: default-tone digest is backward-compatible with pre-tone legacy hash ──

describe("AT-705-6: default-tone digest matches pre-tone legacy hash", () => {
  const FOCUS = "I am a natural early riser";
  const DURATION = 3;
  const VOICE = "bram";
  const WANT = "wake up refreshed every morning";
  const PARENT = "parent-uuid-1";
  const NAME = "Tim";
  const VARIANT = 0;

  function legacyDigest(focus: string, durationMinutes: number, voiceId: string, want: string, parentId: string, name: string, variant: number): string {
    return createHash("sha256").update(JSON.stringify({ focus, durationMinutes, voiceId, want, parentId, name, variant })).digest("hex").slice(0, 16);
  }

  it("default tone (calm) produces the same digest as the pre-tone legacy hash", () => {
    const legacy = legacyDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT);
    const withDefault = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "calm");
    expect(withDefault).toBe(legacy);
  });

  it("non-default tone (sleep) does NOT match the legacy hash", () => {
    const legacy = legacyDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT);
    const withSleep = inputDigest(FOCUS, DURATION, VOICE, WANT, PARENT, NAME, VARIANT, "sleep");
    expect(withSleep).not.toBe(legacy);
  });
});
