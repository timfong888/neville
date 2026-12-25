import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vet } from "@/lib/server/vet";
import type { POST as ManifestPost } from "@/app/api/manifest/route";
import { adultGate } from "@/lib/adult/gate";
import { classifyScript } from "@/lib/adult/outputGate";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/adult/gate", async (original) => {
  const actual = await original<typeof import("@/lib/adult/gate")>();
  return { adultGate: vi.fn(actual.adultGate) };
});
vi.mock("@/lib/adult/outputGate", async (original) => {
  const actual = await original<typeof import("@/lib/adult/outputGate")>();
  return { classifyScript: vi.fn(actual.classifyScript) };
});
vi.mock("@/lib/server/writer", () => ({ writeScript: vi.fn(), writeAdultScript: vi.fn() }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: vi.fn() }));
vi.mock("@/lib/server/ledger", () => ({ record: vi.fn(), estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => ({ id: "u1", email: email, emailVerified: true }) }));
vi.mock("@/lib/credits", () => ({ isFilterRelaxed: () => false, isUnlimited: () => false, paywallEnabled: () => false }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: {
    maxWantChars: 280, maxScriptChars: 800, adultTtsFallback: [],
    adultExplicitTtsProvider: "dedicated-adult",
    adultTtsCandidates: [{ id: "dedicated-adult", model: "test/adult", voice: "dedicated" }],
    nameEveryWords: 50, nameMin: 5, nameMax: 8, minGapWords: 10,
  },
  generationEnabled: () => true, takeSlot: async () => ({ release }), underCeiling: async () => ({ ok: true }),
}));
vi.mock("@/lib/server/paywall", () => ({
  runPaid: (fn: (state: object) => Promise<Response>) => fn({ deadlineAt: Date.now() + 60000 }),
  whoIsAsking: async () => ({ enabled: false }),
  charge: async () => ({ left: null, refund, fulfil }),
  voiceBudget: (_: unknown, ms: number) => ms,
  timeoutAnswer: () => new Response("timeout", { status: 504 }),
  parseTimeoutBody: async () => ({}), TIMEOUT_MSG: "timeout",
}));
vi.mock("@/lib/server/vet", () => ({ vetScript: (...args: unknown[]) => vet(...args) }));
vi.mock("@/lib/server/tts", () => ({ synthesize: (...args: unknown[]) => synthesize(...args) }));

let email = "standard@test.com";
let modelLines: string[] = [];
const refund = vi.fn(async () => true);
const release = vi.fn(async () => {});
const fulfil = vi.fn(async () => {});
const vet = vi.fn(async (..._args: unknown[]): Promise<Vet> => ({ ok: true, model: "vet", costUsd: 0, explicit: false, modelCalls: [] }));
const synthesize = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, audio: new Uint8Array([1, 2]), mime: "audio/wav", sentChars: 10, speedApplied: false }));
let POST: typeof ManifestPost;

beforeAll(async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("ADULT_TIER_ENABLED", "true");
  vi.stubEnv("ADULT_TIER_EMAILS", "adult@test.com");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines: modelLines, title: "Calm mind" }) } }] }), { status: 200 })));
  // Load after setting the server environment used at module initialization.
  ({ POST } = await import("@/app/api/manifest/route"));
});
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
beforeEach(() => { email = "standard@test.com"; modelLines = []; vi.clearAllMocks(); });

function request(want: string) {
  return new Request("http://localhost/api/manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Neville-Voice-Contract": "fixed-v1" },
    body: JSON.stringify({ want, scriptMode: "exact" }),
  });
}
function script(res: Response): string[] {
  return JSON.parse(Buffer.from(res.headers.get("X-Script")!, "base64").toString("utf8"));
}

describe("manifest exact translation safety", () => {
  it.each([
    ["I am not calm.", ["You are calm."], ["You are not calm."]],
    ["I am calm. I am safe.", ["You are calm."], ["You are calm.", "You are safe."]],
    ["I am calm.", ["You are killing."], ["You are calm."]],
  ])("preserves the wish when the model changes it: %s", async (want, output, expected) => {
    modelLines = output;
    const res = await POST(request(want));
    expect(res.status).toBe(200);
    expect(script(res)).toEqual(expected);
    expect(synthesize).toHaveBeenCalledOnce();
    expect(refund).not.toHaveBeenCalled();
  });

  it.each(["standard@test.com", "adult@test.com"])("vets a faithful model translation for %s", async (address) => {
    email = address;
    modelLines = ["You are calm."];
    const res = await POST(request("I am calm."));
    expect(res.status).toBe(200);
    expect(script(res)).toEqual(["You are calm."]);
    expect(vet).toHaveBeenCalledOnce();
    expect(vet).toHaveBeenCalledWith("test-key", ["You are calm.", "You are calm."], true, undefined);
    expect(synthesize).toHaveBeenCalledOnce();
  });

  it.each(["standard@test.com", "adult@test.com"])("refunds if either output gate refuses for %s", async (address) => {
    email = address;
    modelLines = ["You are calm."];
    vi.mocked(adultGate).mockReturnValueOnce({ allowed: true }).mockReturnValueOnce({ allowed: false, reason: "violence", guidance: "Not allowed." });
    let res = await POST(request("I am calm."));
    expect(res.status).toBe(422);
    expect(vet).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
    expect(refund).toHaveBeenCalledTimes(1);

    vi.mocked(classifyScript).mockReturnValueOnce({ verdict: "refuse", category: "violence" });
    res = await POST(request("I am calm."));
    expect(res.status).toBe(422);
    expect(vet).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
    expect(refund).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(2);
    expect(fulfil).not.toHaveBeenCalled();
  });

  it.each(["standard@test.com", "adult@test.com"])("refunds and never synthesizes when vet rejects or is unavailable for %s", async (address) => {
    email = address;
    modelLines = ["You are calm."];
    for (const verdict of [
      { ok: false as const, reason: "rejected" as const, vetCode: null, lineIndex: null, model: "vet", costUsd: 0, modelCalls: [] },
      { ok: false as const, reason: "unavailable" as const, modelCalls: [] },
    ]) {
      vet.mockResolvedValueOnce(verdict);
      const res = await POST(request("I am calm."));
      expect(res.status).toBe(422);
      expect(refund).toHaveBeenCalled();
      expect(synthesize).not.toHaveBeenCalled();
      expect(fulfil).not.toHaveBeenCalled();
    }
    expect(refund).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(2);
  });
});
