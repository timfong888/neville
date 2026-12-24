// Deepen slot accounting: once a paid call ran (writer or voice) the daily slot
// stays counted, whatever fails afterwards. Before any spend it is given back.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  release: 0,
  adult: false,
  refusal: null as string | null,
  charge: "ok" as "ok" | "refused",
  ceiling: true,
  writer: {} as Record<string, unknown>,
  speech: {} as Record<string, unknown>,
  storeFails: false,
  candidates: [] as unknown[],
}));

vi.mock("@/lib/server/writer", () => ({ writeVisualizationScript: async () => state.writer }));
vi.mock("@/lib/server/tts", () => ({ synthesize: async () => state.speech }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxWantChars: 280, get adultTtsCandidates() { return state.candidates; }, adultExplicitTtsProvider: "none" },
  generationEnabled: () => true,
  takeSlot: async () => ({ refusal: null, release: async () => { state.release++; } }),
  underCeiling: async () => (state.ceiling ? { ok: true, usage: 0 } : { ok: false, refusal: { status: 503, code: "budget", error: "Paused." } }),
}));
vi.mock("@/lib/server/paywall", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/paywall")>()),
  runPaid: (fn: (s: object) => Promise<Response>) => fn({}),
  priorAttempt: async () => null,
  whoIsAsking: async () => ({}),
  charge: async () =>
    state.charge === "ok" ? { left: "1", refund: async () => true, fulfil: async () => undefined } : { response: new Response("{}", { status: 402 }) },
}));
vi.mock("@/lib/credits", () => ({ isFilterRelaxed: () => false, isUnlimited: () => false, paywallEnabled: () => false }));
vi.mock("@/lib/adult/tier", () => ({ isAdultTierUser: () => state.adult }));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k" }));
vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  currentUser: async () => ({ id: "u1", email: "a@x.test" }),
  reserveAudioKey: async () => "audio/u1/x.wav",
  reserveGuestAudioKey: async () => "deepen/x.wav",
  storeAudio: async () => { if (state.storeFails) throw new Error("store down"); },
  sweepStaleAudio: async () => 0,
}));
vi.mock("@/lib/server/libraryDb", () => ({ uploadRefusal: async () => state.refusal, isPendingUpload: async () => false }));
vi.mock("@/lib/server/db", () => ({ getPool: () => ({}) }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

const call = async () =>
  (await import("@/app/api/deepen/route")).POST(
    new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: "p1", want: "I am calm", focus: "I am at peace", durationMinutes: 3 }),
    }),
  );
const wav = (bytes: number) => ({ ok: true, audio: new ArrayBuffer(bytes), mime: "audio/wav", sentChars: 10, speedApplied: true });

beforeEach(() => {
  Object.assign(state, {
    release: 0, adult: false, refusal: null, charge: "ok", ceiling: true, storeFails: false, candidates: [],
    writer: { ok: true, script: { lines: ["You are calm."], refrain: "Calm.", source: "model", model: "m", costUsd: 0.01 } },
    speech: wav(100),
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("deepen: the slot stays counted after spend", () => {
  it.each<[string, () => void]>([
    ["the writer was asked and gave nothing usable", () => { state.writer = { ok: false, reason: "writer_error", tries: [{ model: "m", ms: 1, outcome: "http_500" }] }; }],
    ["the script fails the output check", () => { state.writer = { ok: false, reason: "output_gate", tries: [{ model: "m", ms: 1, outcome: "output_gate" }] }; }],
    ["no adult voice provider is configured", () => { state.adult = true; }],
    ["the voice fails", () => { state.speech = { ok: false, status: 502, message: "x" }; }],
    ["the voice refuses", () => { state.speech = { ok: false, status: 502, message: "x", refused: true }; }],
    ["storage is full", () => { state.speech = wav(5_000_000); state.refusal = "Full."; }],
    ["storing fails", () => { state.speech = wav(5_000_000); state.storeFails = true; }],
  ])("%s", async (_label, arrange) => {
    arrange();
    expect((await call()).ok).toBe(false);
    expect(state.release).toBe(0);
  });
});

describe("deepen: the slot is given back before any spend", () => {
  it.each<[string, () => void]>([
    ["the spend ceiling is reached", () => { state.ceiling = false; }],
    ["the charge is refused", () => { state.charge = "refused"; }],
    ["the request is withheld before any model call", () => { state.writer = { ok: false, reason: "withheld" }; }],
  ])("%s", async (_label, arrange) => {
    arrange();
    expect((await call()).ok).toBe(false);
    expect(state.release).toBe(1);
  });
});
