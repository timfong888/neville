// SAT-811: the adult path keeps the recorded refrain's timing entry.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createCreditsMock, createLimitsMock, createPaywallMock } from "./name-frequency-fixture";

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

vi.mock("@/lib/server/paywall", () => createPaywallMock("adult@test.com"));

vi.mock("@/lib/server/limits", () => createLimitsMock({
  standardTtsFallback: [],
  adultExplicitTtsProvider: "gemini-sulafat",
  adultTtsCandidates: [{ id: "gemini-sulafat", model: "google/gemini-3.8-flash-lite-tts", voice: "Sulafat", atomic: true }],
}));

vi.mock("@/lib/credits", () => createCreditsMock());

let tailDropped = false;
vi.mock("@/lib/server/tts", async (original) => ({
  ...(await original<typeof import("@/lib/server/tts")>()),
  synthesize: async ({ lines }: { lines: string[] }) => {
    const count = lines.length - Number(tailDropped);
    const starts = Array.from({ length: count }, (_, i) => (i * 4) / (count > 3 ? 20 : 10));
    return {
      ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", requests: 1, ids: [], sentChars: 10, speedApplied: false,
      starts,
      lineEnds: [...starts.slice(1), 1],
      ...(tailDropped ? { tailDropped: true } : {}),
    };
  },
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
    headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json" },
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

  it("keeps the refrain timing after a long sentence wraps onto two lines", async () => {
    tailDropped = false;
    adultLines = ["You are calm and steady,", "and every breath takes you into rest.", "Two."];
    const res = await record();
    expect(JSON.parse(res.headers.get("X-Line-Starts")!)).toEqual([0, 0.2, 0.4, 0.6]);
    expect(JSON.parse(res.headers.get("X-Line-Ends")!)).toEqual([0.2, 0.4, 0.6, 1]);
  });
});
