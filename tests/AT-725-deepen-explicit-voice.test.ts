/**
 * AT-725 route-level explicit-content voice isolation for Deepen.
 * https://github.com/timfong888/neville/issues/725
 *
 * Create (app/api/manifest/route.ts) and rerecord classify an allowlisted adult script with
 * vetScript and send an explicit one only to the dedicated provider chosen by explicitVoiceRoute
 * from LIMITS.adultExplicitTtsProvider, failing closed when none is configured. Deepen must do
 * the same. These tests do not stub the route decision: the real explicitVoiceRoute and the real
 * config/limits.json are used; only the writer (script text), the classifier verdict and the
 * speech boundary are replaced.
 *
 * AT-12: explicit adult script + standard requested voice → speech goes to the explicit provider.
 * AT-13: non-explicit adult script → speech keeps the requested voice.
 * AT-14: explicit adult script while the dedicated provider is disabled → 422, no speech, refund.
 * AT-15: non-allowlisted caller never reaches the classifier or the explicit route.
 * AT-16: classifier unavailable → the generated script keeps its path, as in Create.
 *
 * AT-12, AT-14 fail on the previous head (speech always used the requested voice).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { state } = vi.hoisted(() => ({
  state: {
    allowlisted: false,
    vet: { ok: true, model: "vet-model", costUsd: 0, explicit: false } as Record<string, unknown>,
    synthCalls: [] as Array<Record<string, unknown>>,
    refunds: 0,
    writerArgs: [] as Array<Record<string, unknown>>,
    limits: null as Record<string, unknown> | null,
  },
}));

const SCRIPT_LINES = ["You breathe out and let the day go.", "Warmth settles into you.", "Rest is yours now."];

vi.mock("@/lib/server/writer", () => ({
  writeVisualizationScript: async (opts: Record<string, unknown>) => {
    state.writerArgs.push({ ...opts });
    return { ok: true, script: { lines: SCRIPT_LINES, refrain: "Rest is yours now.", source: "model", model: "script-model", costUsd: 0 } };
  },
}));

vi.mock("@/lib/server/vet", () => ({
  vetScript: async () => state.vet,
}));

vi.mock("@/lib/adult/tier", () => ({
  isAdultTierUser: () => state.allowlisted,
  adultTierEnabled: () => true,
}));

// Real limits (config/limits.json) so adultExplicitTtsProvider and adultTtsCandidates are the shipped
// values; only the slot and ceiling helpers are replaced. LIMITS is a mutable copy so one test can
// switch the dedicated provider off.
vi.mock("@/lib/server/limits", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/server/limits")>();
  state.limits = { ...(actual.LIMITS as unknown as Record<string, unknown>) };
  return {
    ...actual,
    LIMITS: state.limits,
    takeSlot: async () => null,
    underCeiling: async () => ({ ok: true, usage: 0 }),
  };
});

vi.mock("@/lib/server/tts", () => ({
  synthesize: async (opts: Record<string, unknown>) => {
    state.synthCalls.push({ model: opts.model, voice: opts.voice, format: opts.format, atomic: opts.atomic });
    return { ok: true, audio: new ArrayBuffer(1000), mime: "audio/wav", requests: 1, ids: [], speedApplied: true, sentChars: 10 };
  },
}));

vi.mock("@/lib/server/libraryDb", () => ({
  uploadRefusal: async () => null,
  isPendingUpload: async () => false,
}));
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
    refund: async () => { state.refunds++; return true; },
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

vi.mock("@/lib/credits", () => ({
  isFilterRelaxed: () => false,
  isUnlimited: () => false,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  currentUser: async () => ({ id: "u1", email: "test@test.com" }),
  reserveAudioKey: async () => "audio/u1/test.wav",
  reserveGuestAudioKey: async () => "deepen/test.wav",
  storeAudio: async () => undefined,
  sweepStaleAudio: async () => 0,
}));

vi.mock("@/lib/server/ledger", () => ({
  record: async () => undefined,
  estimateSpeech: async () => 0,
}));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/logger", () => ({ forAttempt: () => ({ info: () => {}, warn: () => {} }) }));

let POST: (req: Request) => Promise<Response>;

// The shipped dedicated explicit provider (config/limits.json adultTtsCandidates).
const EXPLICIT_PROVIDER_ID = "orpheus-tara";
const EXPLICIT_MODEL = "canopylabs/orpheus-3b-0.1-ft";
const EXPLICIT_VOICE = "tara";
// A normal selectable voice the caller asks for (config/voices.json).
const REQUESTED_VOICE_ID = "heygen-bram";
const REQUESTED_MODEL = "heygen/heygen-voice-1-turbo";

beforeAll(async () => {
  process.env.OPENROUTER_API_KEY = "test-key";
  vi.resetModules();
  ({ POST } = await import("@/app/api/deepen/route"));
});

beforeEach(() => {
  state.allowlisted = false;
  state.vet = { ok: true, model: "vet-model", costUsd: 0, explicit: false };
  state.synthCalls = [];
  state.writerArgs = [];
  state.refunds = 0;
  if (state.limits) state.limits.adultExplicitTtsProvider = EXPLICIT_PROVIDER_ID;
});

afterEach(() => {
  if (state.limits) state.limits.adultExplicitTtsProvider = EXPLICIT_PROVIDER_ID;
});

function deepenReq(): Request {
  return new Request("http://localhost/api/deepen", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({
      parentId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      want: "wake up refreshed every morning",
      focus: "I am at peace",
      name: "Sam",
      voiceId: REQUESTED_VOICE_ID,
      durationMinutes: 3,
    }),
  });
}

describe("AT-725-12: explicit adult script routes speech to the dedicated provider (fails on previous head)", () => {
  beforeEach(() => {
    state.allowlisted = true;
    state.vet = { ok: true, model: "vet-model", costUsd: 0, explicit: true };
  });

  it("AT-12a: speech is synthesized with the explicit provider, not the requested standard voice", async () => {
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(state.writerArgs[0]?.isAdult).toBe(true);
    expect(state.synthCalls.length).toBe(1);
    expect(state.synthCalls[0].model).toBe(EXPLICIT_MODEL);
    expect(state.synthCalls[0].voice).toBe(EXPLICIT_VOICE);
    expect(state.synthCalls[0].model).not.toBe(REQUESTED_MODEL);
  });

  it("AT-12b: the response reports the adult voice route, the used voice and the requested voice", async () => {
    const res = await POST(deepenReq());
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
    expect(res.headers.get("X-Voice-Id")).toBe(EXPLICIT_PROVIDER_ID);
    expect(res.headers.get("X-Requested-Voice-Id")).toBe(REQUESTED_VOICE_ID);
    expect(res.headers.get("X-Voice-Provider")).toBe(EXPLICIT_MODEL.split("/")[0]);
  });
});

describe("AT-725-13: non-explicit adult script keeps the requested voice", () => {
  beforeEach(() => {
    state.allowlisted = true;
    state.vet = { ok: true, model: "vet-model", costUsd: 0, explicit: false };
  });

  it("AT-13a: speech is synthesized with the requested voice", async () => {
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(state.synthCalls.length).toBe(1);
    expect(state.synthCalls[0].model).toBe(REQUESTED_MODEL);
    expect(state.synthCalls[0].model).not.toBe(EXPLICIT_MODEL);
  });

  it("AT-13b: the response reports the standard voice route and the requested voice id", async () => {
    const res = await POST(deepenReq());
    expect(res.headers.get("X-Voice-Route")).toBe("standard");
    expect(res.headers.get("X-Voice-Id")).toBe(REQUESTED_VOICE_ID);
    expect(res.headers.get("X-Voice-Provider")).toBeNull();
  });
});

describe("AT-725-14: explicit adult script fails closed while the dedicated provider is disabled (fails on previous head)", () => {
  beforeEach(() => {
    state.allowlisted = true;
    state.vet = { ok: true, model: "vet-model", costUsd: 0, explicit: true };
    if (state.limits) state.limits.adultExplicitTtsProvider = null;
  });

  it("AT-14a: 422 adult_voice_provider_unavailable, the same refusal Create uses", async () => {
    const res = await POST(deepenReq());
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe("adult_voice_provider_unavailable");
    expect(body.creditReturned).toBe(true);
  });

  it("AT-14b: no speech is synthesized and the credit is refunded", async () => {
    await POST(deepenReq());
    expect(state.synthCalls.length).toBe(0);
    expect(state.refunds).toBe(1);
  });
});

describe("AT-725-15: non-allowlisted caller never reaches the explicit route", () => {
  beforeEach(() => {
    state.allowlisted = false;
    // Even a classifier that would say "explicit" is irrelevant: it is not consulted.
    state.vet = { ok: true, model: "vet-model", costUsd: 0, explicit: true };
  });

  it("AT-15a: speech uses the requested voice and no voice-route header is set", async () => {
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(state.writerArgs[0]?.isAdult).toBe(false);
    expect(state.synthCalls.length).toBe(1);
    expect(state.synthCalls[0].model).toBe(REQUESTED_MODEL);
    expect(res.headers.get("X-Voice-Route")).toBeNull();
    expect(res.headers.get("X-Voice-Provider")).toBeNull();
  });

  it("AT-15b: a disabled dedicated provider does not affect a standard caller", async () => {
    if (state.limits) state.limits.adultExplicitTtsProvider = null;
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(state.synthCalls[0].model).toBe(REQUESTED_MODEL);
  });
});

describe("AT-725-16: an unavailable classifier does not change a generated script's path (as in Create)", () => {
  beforeEach(() => {
    state.allowlisted = true;
    state.vet = { ok: false, reason: "unavailable" };
  });

  it("AT-16: speech proceeds with the requested voice on the standard route", async () => {
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(state.synthCalls.length).toBe(1);
    expect(state.synthCalls[0].model).toBe(REQUESTED_MODEL);
    expect(res.headers.get("X-Voice-Route")).toBe("standard");
  });
});
