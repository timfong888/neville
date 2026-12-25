/**
 * Manifest and Rerecord, with the real synthesize() over a stubbed fetch:
 * a generated script that states a minor's age is never spoken, and a content
 * refusal stops the voice chain even where fallback is allowed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  adult: false,
  lines: ["You are calm."],
  release: 0,
  refunds: 0,
}));

vi.mock("@/lib/server/writer", () => {
  const script = () => ({ lines: state.lines, refrain: "Calm.", source: "model", model: "m", costUsd: 0.01 });
  return { writeAdultScript: async () => ({ ok: true, script: script() }), writeScript: async () => script() };
});
vi.mock("@/lib/server/limits", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/limits")>()),
  generationEnabled: () => true,
  takeSlot: async () => ({ refusal: null, release: async () => { state.release++; } }),
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));
vi.mock("@/lib/server/paywall", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/paywall")>()),
  runPaid: (fn: (s: object) => Promise<Response>) => fn({}),
  whoIsAsking: async () => ({}),
  charge: async () => ({ left: "1", refund: async () => { state.refunds++; return true; }, fulfil: async () => undefined }),
}));
vi.mock(import("@/lib/credits"), async (original) => ({
  ...(await original()),
  isFilterRelaxed: () => false, isUnlimited: () => false, paywallEnabled: () => false,
}));
vi.mock("@/lib/adult/tier", () => ({ isAdultTierUser: () => state.adult }));
vi.mock("@/lib/server/openrouter", () => ({ OPENROUTER: "http://voice.test", apiKey: () => "k" }));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => ({ id: "u1", email: "a@x.test" }) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));

type Answer = number | "timeout" | "ok";
/** The answer for each model asked, by the order models are first seen; the last one repeats. */
let answers: Answer[] = ["ok"];
let models: string[] = [];
const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
  const { model } = JSON.parse(String(init?.body)) as { model: string };
  if (!models.includes(model)) models.push(model);
  const a = answers[Math.min(models.indexOf(model), answers.length - 1)]!;
  if (a === "timeout") throw new DOMException("timed out", "TimeoutError");
  if (a !== "ok") {
    const message = a === 403 ? "Your input was flagged by moderation." : "boom";
    return new Response(JSON.stringify({ error: { message } }), { status: a });
  }
  return new Response(new Uint8Array(48_000), { headers: { "Content-Type": "audio/pcm;rate=24000" } });
});

const post = (path: string, body: object) =>
  new Request(`http://localhost/api/${path}`, { method: "POST", headers: { "X-Neville-Voice-Contract": "fixed-v1", "Content-Type": "application/json" }, body: JSON.stringify(body) });
const manifest = async () => (await import("@/app/api/manifest/route")).POST(post("manifest", { want: "I am calm" }));
const rerecord = async () =>
  (await import("@/app/api/rerecord/route")).POST(post("rerecord", {
    lines: ["You are calm."],
    originalLines: ["You are rested."],
    voiceId: "heygen-bram",
  }));

beforeEach(() => {
  Object.assign(state, { adult: false, lines: ["You are calm."], release: 0, refunds: 0 });
  answers = ["ok"];
  models = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe.each([["standard", false], ["adult", true]])("manifest %s writer output", (_tier, adult) => {
  it.each([
    "She is a sixteen year old.",
    "She is sixteen years old.",
    "A group of 15-year-olds.",
  ])("is refused before any voice call: %s", async (line) => {
    state.adult = adult;
    state.lines = ["You are calm.", line];
    const res = await manifest();
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("content_policy");
    expect(body.lines).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.refunds).toBe(1);
    expect(state.release).toBe(0);
  });

  it("is spoken when it states only adult ages", async () => {
    state.adult = adult;
    state.lines = ["You are twenty two years old.", "You are calm."];
    expect((await manifest()).status).toBe(200);
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe.each([["manifest", manifest], ["rerecord", rerecord]])("%s voice failures", (route, call) => {
  it.each<[string, Answer]>([["429", 429], ["500", 500], ["a timeout", "timeout"]])(
    "falls back to the next voice after %s",
    async (_label, failure) => {
      answers = [failure, "ok"];
      expect((await call()).status).toBe(200);
      expect(models).toHaveLength(2);
    },
    15_000,
  );

  it("asks the user to try again when every voice is rate limited", async () => {
    answers = [429];
    const res = await call();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.code).toBe("voice_failed");
    expect(`${body.error} ${body.hint ?? ""}`).toMatch(/try again/i);
  });

  it("does not try another voice after a content refusal", async () => {
    answers = [403, "ok"];
    const res = await call();
    expect(models).toHaveLength(1);
    expect((await res.json()).code).toBe("not_recordable");
  });
});

describe.each([["standard", false], ["adult", true]])("manifest %s refused script", (_tier, adult) => {
  it("sends no script text back after a content refusal", async () => {
    state.adult = adult;
    state.lines = ["Zebra line one.", "Zebra line two."];
    answers = [403];
    const res = await manifest();
    expect(res.status).toBe(422);
    const raw = await res.text();
    expect(JSON.parse(raw).code).toBe("not_recordable");
    expect(raw).not.toContain("Zebra");
  });

  it("withholds the script when the voice only failed", async () => {
    state.adult = adult;
    answers = [500];
    expect(await (await manifest()).json()).not.toHaveProperty("lines");
  }, 15_000);
});

describe("manifest adult voice failures", () => {
  it.each<[number, number, string]>([[429, 502, "voice_failed"], [503, 502, "voice_failed"], [403, 422, "not_recordable"]])(
    "a %i answers %i %s",
    async (failure, status, code) => {
      state.adult = true;
      answers = [failure];
      const res = await manifest();
      expect(res.status).toBe(status);
      expect((await res.json()).code).toBe(code);
    },
    15_000,
  );
});
