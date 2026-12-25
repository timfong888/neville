// Regression: voice_failed alertFailure must report the model of the last failed
// fallback candidate, not the originally requested voice's model.
// Without the fix, voice.model (requested) is always used even when the chain
// falls through to a different provider.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nameFrequencyLimits } from "./name-frequency-fixture";

vi.mock("server-only", () => ({}));

const { alertFailureMock, FALLBACK_MODEL, DEDICATED_MODEL, providerEnabled, refundMock } = vi.hoisted(() => ({
  alertFailureMock: vi.fn(),
  FALLBACK_MODEL: "test-tts-fallback-provider/fb-model-unique",
  DEDICATED_MODEL: "test-dedicated-adult-provider/voice",
  providerEnabled: { value: false },
  refundMock: vi.fn(),
}));

let vetExplicit = false;
let audioCalls = 0;
let audioModels: string[] = [];

vi.mock("@/lib/server/alertFailure", () => ({
  alertFailure: alertFailureMock,
}));

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({ lines: ["OK."], refrain: "OK.", source: "model", model: "m", costUsd: 0 }),
  writeAdultScript: async () => ({ ok: true, script: { lines: ["OK."], refrain: "OK.", source: "model" } }),
  scriptModels: async () => ["m"],
  adultScriptModels: async () => ["sao10k/l3.1-euryale-70b"],
}));

vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "v", costUsd: 0, explicit: vetExplicit, modelCalls: [] }) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u1", email: "adult@test.com", emailVerified: true }),
}));

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) => fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => ({ left: null, refund: refundMock, fulfil: async () => {} }),
  whoIsAsking: async () => ({ email: "adult@test.com" }),
  timeoutResponse: () => new Response("timeout", { status: 503 }),
  timeoutAnswer: () => new Response("timeout", { status: 503 }),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/limits", () => ({
  LIMITS: {
    maxWantChars: 280,
    maxScriptChars: 800,
    adultTtsFallback: [
      { id: "fb-voice-1", model: FALLBACK_MODEL, voice: "fb-voice-name", atomic: false },
    ],
    adultTtsCandidates: [{ id: "dedicated-adult", model: DEDICATED_MODEL, voice: "dedicated", atomic: false }],
    get adultExplicitTtsProvider() { return providerEnabled.value ? "dedicated-adult" : null; },
    ...nameFrequencyLimits,
  },
  generationEnabled: () => true,
  takeSlot: async () => null,
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));

vi.mock("@/lib/credits", () => ({
  isFilterRelaxed: () => false,
  isUnlimited: () => false,
  paywallEnabled: () => false,
}));

let server: Server;
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  // All TTS calls fail — simulates both requested and fallback provider being down.
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
    if (req.url?.startsWith("/audio/speech")) {
      audioCalls++;
      audioModels.push((JSON.parse(raw) as { model: string }).model);
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: "tts unavailable" }));
    }
    if (req.url?.startsWith("/models")) {
      return res.end(JSON.stringify({ data: [] }));
    }
    res.statusCode = 404;
    res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
  ({ POST } = await import("@/app/api/manifest/route"));
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ADULT_TIER_ENABLED;
  delete process.env.ADULT_TIER_EMAILS;
});

beforeEach(() => {
  alertFailureMock.mockClear();
  refundMock.mockClear();
  vetExplicit = false;
  providerEnabled.value = false;
  audioCalls = 0;
  audioModels = [];
});

const req = () =>
  new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "1.2.3.4" },
    body: JSON.stringify({ want: "Tim, you are enough", name: "Tim" }),
  });

describe("POST /api/manifest — adult-tier voice_failed model attribution", () => {
  it("blocks an explicit script when no adult provider is configured without calling TTS", async () => {
    vetExplicit = true;
    const res = await POST(req());
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({
      code: "adult_voice_provider_unavailable",
      error: "Explicit scripts need an adult voice provider that is not set up yet.",
    });
    expect(audioCalls).toBe(0);
    expect(refundMock).toHaveBeenCalledOnce();
  });

  it("keeps a non-explicit script on the existing voice chain", async () => {
    const res = await POST(req());
    expect(res.status).toBe(502);
    expect(audioCalls).toBeGreaterThan(0);
  });

  it("does not try an ordinary fallback when the configured dedicated voice fails", async () => {
    vetExplicit = true;
    providerEnabled.value = true;
    const res = await POST(req());
    expect(res.status).toBe(502);
    expect(audioCalls).toBeGreaterThan(0);
    // The TTS helper may retry its dedicated request, but the route must not
    // advance to the ordinary fallback candidate.
    expect(audioModels).toEqual(Array(audioModels.length).fill(DEDICATED_MODEL));
    expect(refundMock).toHaveBeenCalledOnce();
  });

  it("returns 502 voice_failed when all TTS candidates fail", async () => {
    const res = await POST(req());
    expect(res.status).toBe(502);
    const j = await res.json() as { code: string };
    expect(j.code).toBe("voice_failed");
  });

  it("voice_failed alertFailure reports the last fallback's model, not the requested voice's model", async () => {
    const res = await POST(req());
    expect(res.status).toBe(502);

    const call = alertFailureMock.mock.calls.find((args) => args[0] === "voice_failed");
    expect(call).toBeDefined();
    // The event must carry the fallback's model — not the originally requested voice's model.
    // Before the fix this was always voice.model (requested), misattributing the outage.
    expect(call![1].model).toBe(FALLBACK_MODEL);
  });
});
