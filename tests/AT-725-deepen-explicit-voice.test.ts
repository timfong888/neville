import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { state } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
}));
const H = () => import("./helpers/deepen-route-mocks");

vi.mock("@/lib/server/writer", async () => (await H()).writerMock(state));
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
let deepenRequest: (overrides?: Record<string, unknown>) => Request;
let reset: () => void;
const SCRIPT = {
  ok: true as const,
  script: {
    lines: ["You breathe out and let the day go.", "Warmth settles into you.", "Rest is yours now."],
    refrain: "Rest is yours now.",
    source: "model" as const,
    model: "script-model",
    costUsd: 0,
  },
};

beforeAll(async () => {
  process.env.OPENROUTER_API_KEY = "test-key";
  const helpers = await H();
  deepenRequest = helpers.deepenRequest;
  reset = () => helpers.resetDeepenState(state);
  vi.resetModules();
  ({ POST } = await import("@/app/api/deepen/route"));
});

beforeEach(() => {
  reset();
  state.user = { id: "u1", email: "test@test.com" };
  state.writer = SCRIPT;
});

afterEach(() => {
  if (state.limits) state.limits.adultExplicitTtsProvider = "orpheus-tara";
});

describe("AT-725 adult Deepen voice route", () => {
  it("uses the dedicated adult voice and marks the response", async () => {
    state.allowlisted = true;

    const res = await POST(deepenRequest());

    expect(res.status).toBe(200);
    expect(state.synthCalls).toHaveLength(1);
    expect(state.synthCalls[0]).toMatchObject({
      model: "canopylabs/orpheus-3b-0.1-ft",
      voice: "tara",
    });
    expect(res.headers.get("X-Adult")).toBe("1");
    expect(res.headers.get("X-Voice-Route")).toBe("adult");
  });

  it("uses the requested voice for a caller outside the allowlist", async () => {
    const res = await POST(deepenRequest());

    expect(res.status).toBe(200);
    expect(state.synthCalls[0]).toMatchObject({ model: "heygen/heygen-voice-1-turbo" });
    expect(res.headers.get("X-Adult")).toBeNull();
  });

  it("refunds the credit when the adult voice provider is unavailable", async () => {
    state.allowlisted = true;
    if (state.limits) state.limits.adultExplicitTtsProvider = null;

    const res = await POST(deepenRequest());

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "adult_voice_provider_unavailable", creditReturned: true });
    expect(state.synthCalls).toHaveLength(0);
    expect(state.refunds).toBe(1);
  });
});
