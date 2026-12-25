// Manifest adult path slot accounting: once the paid writer or a voice call ran,
// the daily slot stays counted. Exact mode calls no writer, so a failure before
// its first voice call gives the slot back.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  release: 0,
  ceilings: [] as boolean[],
  writer: {} as Record<string, unknown>,
  speech: {} as Record<string, unknown>,
  candidates: [] as unknown[],
}));

vi.mock("@/lib/server/writer", () => ({ writeAdultScript: async () => state.writer, writeScript: async () => ({}) }));
vi.mock("@/lib/server/tts", () => ({ synthesize: async () => state.speech }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxWantChars: 280, adultTtsFallback: [], get adultTtsCandidates() { return state.candidates; }, adultExplicitTtsProvider: "orpheus-tara" },
  generationEnabled: () => true,
  takeSlot: async () => ({ refusal: null, release: async () => { state.release++; } }),
  underCeiling: async () => ((state.ceilings.shift() ?? true) ? { ok: true, usage: 0 } : { ok: false, refusal: { status: 503, code: "budget", error: "Paused." } }),
}));
vi.mock("@/lib/server/paywall", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/paywall")>()),
  runPaid: (fn: (s: object) => Promise<Response>) => fn({}),
  whoIsAsking: async () => ({}),
  charge: async () => ({ left: "1", refund: async () => true, fulfil: async () => undefined }),
}));
vi.mock("@/lib/credits", () => ({ isFilterRelaxed: () => false, isUnlimited: () => false, paywallEnabled: () => false }));
vi.mock("@/lib/adult/tier", () => ({ isAdultTierUser: () => true }));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k" }));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => ({ id: "u1", email: "a@x.test" }) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));

import limits from "@/config/limits.json";

const call = async (scriptMode?: "exact") =>
  (await import("@/app/api/manifest/route")).POST(
    new Request("http://localhost/api/manifest", {
      method: "POST",
      headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json" },
      body: JSON.stringify({ want: "I am calm", ...(scriptMode ? { scriptMode } : {}) }),
    }),
  );

beforeEach(() => {
  Object.assign(state, {
    release: 0, ceilings: [], candidates: limits.adultTtsCandidates,
    writer: { ok: true, script: { lines: ["You are calm."], refrain: "Calm.", source: "model", model: "m", costUsd: 0.01 } },
    speech: { ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", sentChars: 10, speedApplied: true },
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("manifest adult slot accounting", () => {
  it.each<[string, () => void]>([
    ["the output check rejects the paid script", () => { state.writer = { ok: false, reason: "output_gate", called: true }; }],
    ["every writer model was asked and failed", () => { state.writer = { ok: false, reason: "no_model", called: true }; }],
    ["no adult voice provider, after the paid writer", () => { state.candidates = []; }],
    ["the ceiling is reached after the paid writer", () => { state.ceilings = [true, false]; }],
    ["the voice fails", () => { state.speech = { ok: false, status: 502, message: "x" }; }],
  ])("keeps the slot when %s", async (_label, arrange) => {
    arrange();
    expect((await call()).ok).toBe(false);
    expect(state.release).toBe(0);
  });

  it("gives the slot back when no writer model could be asked", async () => {
    state.writer = { ok: false, reason: "no_model", called: false };
    expect((await call()).status).toBe(503);
    expect(state.release).toBe(1);
  });

  it("gives the slot back in exact mode with no adult voice provider", async () => {
    state.candidates = [];
    expect((await call("exact")).status).toBe(422);
    expect(state.release).toBe(1);
  });

  it("gives the slot back in exact mode when the ceiling is reached before the first voice call", async () => {
    state.ceilings = [true, false];
    expect((await call("exact")).status).toBe(503);
    expect(state.release).toBe(1);
  });
});
