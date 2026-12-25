// Newly generated scripts leave the server only with a successful recording (#823).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCreditsMock, createLimitsMock } from "./name-frequency-fixture";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  synthesize: vi.fn(),
  alertFailure: vi.fn(),
  record: vi.fn(async () => undefined),
  refund: vi.fn(async () => true),
  fulfil: vi.fn(async () => undefined),
  captureEvent: vi.fn(),
  mode: "normal",
  state: {} as { deadlineAt?: number; timedOut?: boolean; scriptLines?: string[] },
}));
const script = () => ({ lines: ["You are calm.", "You are present."], refrain: "You are calm.", source: "model" as const, model: "test-model" });
vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => { if (mocks.mode === "writer-timeout") mocks.state.timedOut = true; return script(); },
  writeAdultScript: async () => { if (mocks.mode === "writer-timeout") mocks.state.timedOut = true; return { ok: true, script: script() }; },
}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "test-key" }));
vi.mock("@/lib/server/tts", () => ({ synthesize: mocks.synthesize }));
vi.mock("@/lib/server/ledger", () => ({ record: mocks.record, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: mocks.alertFailure }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: mocks.captureEvent }));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => ({ id: "u1", email: "user@test.com" }) }));
vi.mock("@/lib/server/paywall", () => ({
  TIMEOUT_MSG: "The recording took too long.",
  runPaid: async (fn: (state: typeof mocks.state) => Promise<Response>) => {
    mocks.state = { deadlineAt: Date.now() + 60_000 };
    const res = await fn(mocks.state);
    return mocks.mode === "outer-timeout" ? new Response(JSON.stringify({ code: "timeout", ...(mocks.state.scriptLines ? { lines: mocks.state.scriptLines } : {}) }), { status: 504 }) : res;
  },
  charge: async () => ({ left: 10, refund: mocks.refund, fulfil: mocks.fulfil }),
  whoIsAsking: async () => ({ email: "user@test.com" }),
  timeoutAnswer: async (state: typeof mocks.state) => new Response(JSON.stringify({ code: "timeout", ...(state.scriptLines ? { lines: state.scriptLines } : {}) }), { status: 504 }),
  parseTimeoutBody: (res: Response) => res.json(),
  voiceBudget: (_: unknown, ms: number) => mocks.mode === "budget-timeout" ? null : ms,
}));
vi.mock("@/lib/server/limits", () => createLimitsMock({
  standardTtsFallback: [],
  adultExplicitTtsProvider: "orpheus-tara",
  adultTtsCandidates: [{ id: "orpheus-tara", model: "canopylabs/orpheus-3b-0.1-ft", voice: "tara", atomic: false }],
}));
vi.mock("@/lib/credits", () => createCreditsMock());
import { POST } from "@/app/api/manifest/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mode = "normal";
  mocks.synthesize.mockResolvedValue({ ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", sentChars: 30 });
});
afterEach(() => vi.unstubAllEnvs());

for (const adult of [false, true]) {
  describe(`${adult ? "adult" : "standard"} generated manifest`, () => {
    beforeEach(() => {
      vi.stubEnv("ADULT_TIER_ENABLED", adult ? "true" : "false");
      vi.stubEnv("ADULT_TIER_EMAILS", "user@test.com");
    });
    const request = () => new Request("http://localhost/api/manifest", { method: "POST", headers: { "X-Neville-Voice-Contract": "fixed-v1" }, body: JSON.stringify({ want: "I am calm and confident", voiceId: "bram" }) });

    it.each([
      ["content refusal", { ok: false, status: 400, message: "refused", refused: true }, 422, "not_recordable"],
      ["operational error", { ok: false, status: 500, message: "unavailable" }, 502, "voice_failed"],
      ["rate limit", { ok: false, status: 429, message: "rate limited" }, 502, "voice_failed"],
      ["provider timeout", { ok: false, status: 504, message: "timeout" }, 502, "voice_failed"],
    ])("withholds lines on %s", async (_label, result, status, code) => {
      mocks.synthesize.mockResolvedValue(result);
      const res = await POST(request());
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.code).toBe(code);
      if (code === "not_recordable") {
        expect(mocks.alertFailure).not.toHaveBeenCalledWith("voice_failed", expect.anything());
        expect(mocks.captureEvent).toHaveBeenCalledWith("attempt_failed", expect.objectContaining({ step: "voice", reason: "voice_refused" }));
      } else {
        expect(mocks.alertFailure).toHaveBeenCalledWith("voice_failed", expect.objectContaining({
          route: "manifest",
          status: result.status,
          reason: "voice_provider_error",
        }));
      }
      expect(body).not.toHaveProperty("lines");
      expect(res.headers.has("X-Script")).toBe(false);
      expect(mocks.refund).toHaveBeenCalledOnce();
      expect(mocks.fulfil).not.toHaveBeenCalled();
    });

    it.each(["budget-timeout", "writer-timeout", "outer-timeout"])("withholds lines on %s", async (mode) => {
      mocks.mode = mode;
      const res = await POST(request());
      expect(res.status).toBe(504);
      expect(await res.json()).not.toHaveProperty("lines");
      expect(res.headers.has("X-Script")).toBe(false);
      expect(mocks.state.scriptLines).toBeUndefined();
      if (mode !== "outer-timeout") expect(mocks.synthesize).not.toHaveBeenCalled();
    });

    it("keeps the script headers on successful audio", async () => {
      const res = await POST(request());
      expect(res.status).toBe(200);
      expect(JSON.parse(Buffer.from(res.headers.get("X-Script")!, "base64").toString())).toEqual(script().lines);
      expect(res.headers.get("X-Script-Source")).toBe("model");
      expect(mocks.fulfil).toHaveBeenCalledOnce();
      expect(mocks.refund).not.toHaveBeenCalled();
    });
  });
}
