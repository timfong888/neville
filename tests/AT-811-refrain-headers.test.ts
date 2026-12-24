// SAT-811: the adult path keeps the recorded refrain's timing entry.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let adultLines = ["One.", "Two."];

vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({
    lines: ["You are enough."], refrain: "You are enough.", source: "model", model: "m", costUsd: 0.001,
  }),
  writeAdultScript: async () => ({ ok: true, script: { lines: adultLines, refrain: "Again.", source: "model" } }),
  scriptModels: async () => ["m"],
  adultScriptModels: async () => ["sao10k/l3.1-euryale-70b"],
}));

vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => ({ id: "u1", email: "adult@test.com", emailVerified: true }),
}));

vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (s: { deadlineAt?: number }) => Promise<Response>) => fn({ deadlineAt: Date.now() + 60_000 }),
  charge: async () => ({ left: null, refund: async () => {}, fulfil: async () => {} }),
  whoIsAsking: async () => ({ email: "adult@test.com" }),
  timeoutResponse: () => new Response("timeout", { status: 503 }),
  timeoutAnswer: () => new Response("timeout", { status: 503 }),
  voiceBudget: (_: unknown, ms: number) => ms,
  paywallEnabled: () => false,
}));

vi.mock("@/lib/server/limits", () => ({
  LIMITS: {
    standardTtsFallback: [],
    maxWantChars: 280,
    maxScriptChars: 800,
    adultTtsFallback: [],
    // The allowlisted adult route; a Gemini voice here, so the refrain can be recorded and cut.
    adultExplicitTtsProvider: "gemini-sulafat",
    adultTtsCandidates: [{ id: "gemini-sulafat", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat", atomic: true }],
    nameEveryWords: 50, nameMin: 5, nameMax: 8, minGapWords: 10,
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

let tailDropped = false;
vi.mock("@/lib/server/tts", async (original) => ({
  ...(await original<typeof import("@/lib/server/tts")>()),
  synthesize: async () => ({
    ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", requests: 1, ids: [], sentChars: 10, speedApplied: false,
    starts: tailDropped ? [0, 0.4] : [0, 0.4, 0.8],
    lineEnds: tailDropped ? [0.4, 1] : [0.4, 0.8, 1],
    ...(tailDropped ? { tailDropped: true } : {}),
  }),
}));

let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.ADULT_TIER_ENABLED = "true";
  process.env.ADULT_TIER_EMAILS = "adult@test.com";
  ({ POST } = await import("@/app/api/manifest/route"));
});

const record = () =>
  POST(new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ want: "I am calm.", name: "", repeat: true, voiceId: "gemini-sulafat" }),
  }));

describe("SAT-811: adult repeat timing headers", () => {
  it("sends one entry per line plus the refrain's", async () => {
    const res = await record();
    expect(res.headers.get("X-Refrain")).toBeTruthy();
    expect(JSON.parse(res.headers.get("X-Line-Starts")!)).toEqual([0, 0.4, 0.8]);
    expect(JSON.parse(res.headers.get("X-Line-Ends")!)).toEqual([0.4, 0.8, 1]);
  });

  it("sends the script's entries alone when the refrain was left out", async () => {
    tailDropped = true;
    const res = await record();
    expect(res.headers.get("X-Refrain")).toBeNull();
    expect(JSON.parse(res.headers.get("X-Line-Starts")!)).toEqual([0, 0.4]);
  });

  it("sends one entry per line when a line is longer than nine words", async () => {
    tailDropped = false;
    adultLines = ["You are calm and steady, and every breath you take carries you further into rest.", "Two."];
    const res = await record();
    for (const header of ["X-Line-Starts", "X-Line-Ends"]) {
      const times: number[] = JSON.parse(res.headers.get(header)!);
      expect(times).toHaveLength(3);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(times.every((t) => t >= 0 && t <= 1)).toBe(true);
    }
  });
});
