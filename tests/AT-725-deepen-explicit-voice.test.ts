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
 * AT-16: a vet that did not answer (unavailable, empty) is explicit-unknown: dedicated provider only,
 *        refused when none is configured; a vet that rejected the script stops it. Never an ordinary voice.
 * AT-17: a stored (over-cap) answer and its replay carry the voice headers; stale fields are dropped.
 * AT-18: an adult Deepen answer carries X-Adult: 1 like Create, inline, stored and replayed; a
 *        standard caller's answer never does.
 *
 * AT-12, AT-14, AT-16, AT-17 and AT-18 fail on the head before their fix (speech always used the
 * requested voice; a failed vet fell through to the requested voice; the stored answer listed its
 * headers by hand and omitted the new ones; no adult mark was sent).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_AUDIO_BYTES } from "@/lib/delivery";

vi.mock("server-only", () => ({}));

const { state } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
}));
const H = () => import("./helpers/deepen-route-mocks");

vi.mock("@/lib/server/writer", async () => (await H()).writerMock(state));
vi.mock("@/lib/server/vet", async () => (await H()).vetMock(state));
vi.mock("@/lib/adult/tier", async () => (await H()).tierMock(state));
vi.mock("@/lib/server/limits", async (importActual) => (await H()).limitsMock(state, await importActual()));
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/libraryDb", async () => (await H()).libraryDbMock(state));
vi.mock("@/lib/server/db", async () => (await H()).dbMock());
vi.mock("@vercel/functions", async () => (await H()).vercelFunctionsMock());
vi.mock("@/lib/server/paywall", async () => (await H()).paywallMock(state));
vi.mock("@/lib/credits", async () => (await H()).creditsMock());
vi.mock("@/lib/server/accounts", async () => (await H()).accountsMock(state));
vi.mock("@/lib/server/ledger", async () => (await H()).ledgerMock());
vi.mock("@/lib/server/alertFailure", async () => (await H()).alertFailureMock());
vi.mock("@/lib/server/telemetry", async () => (await H()).telemetryMock());
vi.mock("@/lib/server/logger", async () => (await H()).loggerMock());

let POST: (req: Request) => Promise<Response>;
let deepenReq: (overrides?: Record<string, unknown>) => Request;
let reset: () => void;
let okSpeech: (bytes?: number) => typeof state.speech;

const SCRIPT_LINES = ["You breathe out and let the day go.", "Warmth settles into you.", "Rest is yours now."];
const SCRIPT = { ok: true as const, script: { lines: SCRIPT_LINES, refrain: "Rest is yours now.", source: "model" as const, model: "script-model", costUsd: 0 } };

// The shipped dedicated explicit provider (config/limits.json adultTtsCandidates).
const EXPLICIT_PROVIDER_ID = "orpheus-tara";
const EXPLICIT_MODEL = "canopylabs/orpheus-3b-0.1-ft";
const EXPLICIT_VOICE = "tara";
// A normal selectable voice the caller asks for (config/voices.json; the deepenRequest default).
const REQUESTED_VOICE_ID = "heygen-bram";
const REQUESTED_MODEL = "heygen/heygen-voice-1-turbo";

const vetExplicit = () => ({ ok: true, model: "vet-model", costUsd: 0, explicit: true });
const vetClean = () => ({ ok: true, model: "vet-model", costUsd: 0, explicit: false });

beforeAll(async () => {
  process.env.OPENROUTER_API_KEY = "test-key";
  const h = await H();
  deepenReq = h.deepenRequest;
  okSpeech = h.okSpeech;
  reset = () => h.resetDeepenState(state);
  vi.resetModules();
  ({ POST } = await import("@/app/api/deepen/route"));
});

afterAll(() => {
  delete process.env.OPENROUTER_API_KEY;
});

beforeEach(() => {
  state.user = { id: "u1", email: "test@test.com" };
  state.writer = SCRIPT;
});

afterEach(() => {
  reset();
  if (state.limits) state.limits.adultExplicitTtsProvider = EXPLICIT_PROVIDER_ID;
});

describe("AT-725-12: explicit adult script routes speech to the dedicated provider (fails on previous head)", () => {
  beforeEach(() => {
    state.allowlisted = true;
    state.vet = vetExplicit();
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
    state.vet = vetClean();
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
    state.vet = vetExplicit();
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
    state.vet = vetExplicit();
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

describe("AT-725-16: a failed vet never sends the script to an ordinary voice (fails on previous head)", () => {
  const VET_UNAVAILABLE = { ok: false, reason: "unavailable" };
  const VET_EMPTY = { ok: false, reason: "empty", model: "vet-model", costUsd: 0 };
  const VET_REJECTED = { ok: false, reason: "rejected", vetCode: "non_consent", lineIndex: 0, model: "vet-model", costUsd: 0 };

  beforeEach(() => {
    state.allowlisted = true;
  });

  async function expectDedicatedProviderOnly() {
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(state.synthCalls.length).toBe(1);
    expect(state.synthCalls[0].model).toBe(EXPLICIT_MODEL);
    expect(state.synthCalls[0].model).not.toBe(REQUESTED_MODEL);
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
  }

  async function expectRefusedNoSpeech(code: string) {
    const res = await POST(deepenReq());
    expect(res.status).toBe(422);
    const body = await res.json() as Record<string, unknown>;
    expect(body.code).toBe(code);
    expect(body.creditReturned).toBe(true);
    expect(state.synthCalls.length).toBe(0);
    expect(state.refunds).toBe(1);
  }

  it("AT-16a: vet unavailable → explicit-unknown → dedicated provider, not the requested voice", async () => {
    state.vet = VET_UNAVAILABLE;
    await expectDedicatedProviderOnly();
  });

  it("AT-16b: vet empty → explicit-unknown → dedicated provider, not the requested voice", async () => {
    state.vet = VET_EMPTY;
    await expectDedicatedProviderOnly();
  });

  it("AT-16c: vet unavailable with the dedicated provider disabled → refused, nothing synthesized", async () => {
    state.vet = VET_UNAVAILABLE;
    if (state.limits) state.limits.adultExplicitTtsProvider = null;
    await expectRefusedNoSpeech("adult_voice_provider_unavailable");
  });

  it("AT-16d: vet empty with the dedicated provider disabled → refused, nothing synthesized", async () => {
    state.vet = VET_EMPTY;
    if (state.limits) state.limits.adultExplicitTtsProvider = null;
    await expectRefusedNoSpeech("adult_voice_provider_unavailable");
  });

  it("AT-16e: vet rejected → content_policy, nothing synthesized, even with the dedicated provider configured", async () => {
    state.vet = VET_REJECTED;
    await expectRefusedNoSpeech("content_policy");
  });
});

// ── AT-725-17: a stored answer and its replay keep the voice headers ─────────
//
// Audio over MAX_AUDIO_BYTES is stored and answered with JSON naming the file; that answer is
// kept with the spend and served again for a retry of the attempt (priorAttempt). Both must
// carry the same playback headers as the inline answer, including the used voice, the requested
// voice and the provider. Only fields that describe the moment of generation are dropped.

describe("AT-725-17: stored answer and replay carry X-Requested-Voice-Id and X-Voice-Provider (fails on previous head)", () => {
  const VOICE_HEADERS = {
    "X-Voice-Route": "adult",
    "X-Voice-Id": EXPLICIT_PROVIDER_ID,
    "X-Requested-Voice-Id": REQUESTED_VOICE_ID,
    "X-Voice-Provider": EXPLICIT_MODEL.split("/")[0],
  };

  beforeEach(() => {
    state.allowlisted = true;
    state.vet = vetExplicit();
    state.speech = okSpeech(MAX_AUDIO_BYTES + 1);
  });

  function expectVoiceHeaders(res: Response) {
    for (const [k, v] of Object.entries(VOICE_HEADERS)) expect(res.headers.get(k), k).toBe(v);
    expect(JSON.parse(Buffer.from(res.headers.get("X-Script-Lines-B64") ?? "W10=", "base64").toString("utf8"))).toEqual(SCRIPT_LINES);
    expect(res.headers.get("X-Variation-Duration")).toBe("3");
  }

  it("AT-17a: the stored answer is JSON naming the file and carries every voice header", async () => {
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    const body = await res.json() as Record<string, unknown>;
    expect(typeof body.audioUrl).toBe("string");
    expectVoiceHeaders(res);
  });

  it("AT-17b: what is kept for a retry drops only the stale fields", async () => {
    await POST(deepenReq());
    const kept = state.fulfilled[0] as { headers: Record<string, string> };
    expect(kept).toBeTruthy();
    for (const [k, v] of Object.entries(VOICE_HEADERS)) expect(kept.headers[k], k).toBe(v);
    expect(kept.headers["X-Credits-Left"]).toBeUndefined();
    expect(kept.headers["X-Build"]).toBeUndefined();
    expect(kept.headers["X-Attempt-Id"]).toBeUndefined();
    expect(kept.headers["Content-Type"]).toBe("application/json");
  });

  it("AT-17c: a replay of the stored answer carries the same voice headers", async () => {
    await POST(deepenReq());
    const kept = state.fulfilled[0] as { body: Record<string, unknown>; headers: Record<string, string> };
    state.prior = kept;
    state.pendingUpload = true;
    state.synthCalls = [];
    const replay = await POST(deepenReq());
    expect(replay.status).toBe(200);
    expect(state.synthCalls.length).toBe(0); // answered from the stored reply, nothing regenerated
    expectVoiceHeaders(replay);
    expect(replay.headers.get("X-Attempt-Id")).toBeTruthy(); // re-applied for this request
    expect(replay.headers.get("X-Credits-Left")).toBeNull();
  });
});

// ── AT-725-18: adult Deepen answers carry X-Adult: 1, as Create's do ─────────
//
// Create marks an adult-tier item with X-Adult: 1 so clients give it no share link and no
// gallery entry. Deepen mirrors it on every form of the answer: inline audio, the stored JSON
// answer for an over-cap recording, and the replay of that answer for a retry. A caller who is
// not allowlisted never gets the mark.

describe("AT-725-18: adult Deepen answers carry X-Adult: 1 like Create (fails on previous head)", () => {
  beforeEach(() => {
    state.allowlisted = true;
    state.vet = vetClean();
  });

  it("AT-18a: the inline audio answer carries X-Adult: 1", async () => {
    const res = await POST(deepenReq());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/wav");
    expect(res.headers.get("X-Adult")).toBe("1");
  });

  it("AT-18b: an explicit answer on the dedicated voice carries it too", async () => {
    state.vet = vetExplicit();
    const res = await POST(deepenReq());
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
    expect(res.headers.get("X-Adult")).toBe("1");
  });

  it("AT-18c: the stored answer, what is kept for a retry, and the replay all carry it", async () => {
    state.speech = okSpeech(MAX_AUDIO_BYTES + 1);
    const res = await POST(deepenReq());
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("X-Adult")).toBe("1");
    const kept = state.fulfilled[0] as { body: Record<string, unknown>; headers: Record<string, string> };
    expect(kept.headers["X-Adult"]).toBe("1");
    state.prior = kept;
    state.pendingUpload = true;
    const replay = await POST(deepenReq());
    expect(replay.status).toBe(200);
    expect(replay.headers.get("X-Adult")).toBe("1");
  });

  it("AT-18d: a caller who is not allowlisted never gets the mark, inline or stored", async () => {
    state.allowlisted = false;
    expect((await POST(deepenReq())).headers.get("X-Adult")).toBeNull();
    state.speech = okSpeech(MAX_AUDIO_BYTES + 1);
    const stored = await POST(deepenReq());
    expect(stored.headers.get("Content-Type")).toBe("application/json");
    expect(stored.headers.get("X-Adult")).toBeNull();
    const kept = state.fulfilled[1] as { headers: Record<string, string> };
    expect(kept.headers["X-Adult"]).toBeUndefined();
  });
});
