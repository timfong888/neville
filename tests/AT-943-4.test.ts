// #943 (NEV-73): each paid call is logged with its model, units, cost and recording length
// against the attempt id, so what one recording cost can be read later. Runs the real
// re-record route against a stand-in for OpenRouter; no real key, no network.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/accounts", () => ({ currentUser: async () => null }));

type Sent = { event: string; uuid?: string; properties: Record<string, unknown> };
let sent: Sent[] = [];
let failVoice = "";
let generation = 0;
let billed = 0;
let brokenModel = "";
let extraLine = "";
/** The step whose first call gets an HTTP 500. */
let httpError = "";
let server: Server;

const SCRIPT = [
  "Take a slow breath in, and let it go.", "Warm light rests on your shoulders now.", "Your hands are loose and warm.", "You are whole and complete.", "You are calm and confident.",
  "You are strong and capable.", "You are loved and worthy.", "You are here and present.",
  "You are open and willing.", "You are clear and at ease.", "You are more than enough.",
  "You are free and at peace.", "You are exactly where you need to be.", "It is done.",
].join("\n");

/** Stands in for the script, name and title models. The name reply is unusable, so the pass asks twice. */
function textReply(raw: string): string | null {
  if (brokenModel && (JSON.parse(raw) as { model: string }).model === brokenModel) return null;
  const [content, cost] = raw.includes("You place a listener's first name") ? ['{"lines":[]}', 0.0002]
    : raw.includes("Generate a title") ? ["I AM CALM AND CONFIDENT", 0.0003] : [`${SCRIPT}\n${extraLine}`, 0.004];
  billed += cost as number;
  return JSON.stringify({ choices: [{ message: { content } }], usage: { cost } });
}
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const path = req.url ?? "";
      if (path.startsWith("/key")) return res.end(JSON.stringify({ data: { usage: 0, limit_remaining: null } }));
      if (path.startsWith("/models")) {
        return res.end(JSON.stringify({ data: [{ id: "heygen/heygen-voice-1-turbo", pricing: { prompt: "0.000004", completion: "0" } }] }));
      }
      if (path.startsWith("/chat/completions")) {
        const step = raw.includes("You place a listener's first name") ? "name" : raw.includes("Generate a title") ? "title" : "script";
        if (httpError === step) {
          httpError = "";
          res.statusCode = 500;
          return res.end("{}");
        }
        const text = textReply(raw);
        return text ? res.end(text) : res.destroy(); // the connection drops with no answer
      }
      res.setHeader("X-Generation-Id", `gen-tts-${++generation}`);
      if ((JSON.parse(raw) as { voice?: string }).voice === failVoice) {
        res.statusCode = 400;
        return res.end("{}");
      }
      res.setHeader("Content-Type", "audio/pcm;rate=24000");
      return res.end(Buffer.alloc(48_000)); // one second of 16-bit mono at 24 kHz
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  vi.stubEnv("OPENROUTER_BASE_URL", `http://127.0.0.1:${addr.port}`);
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  const real = fetch;
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).startsWith("https://us.i.posthog.com")) return real(url, init);
    sent.push(JSON.parse(String(init?.body)) as Sent);
    return new Response("{}");
  });
  ({ POST } = await import("@/app/api/rerecord/route"));
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  sent = [];
  failVoice = "";
  generation = 0;
  billed = 0;
  brokenModel = "";
  extraLine = "";
  httpError = "";
});

const ATTEMPT = "3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e5f";
let ip = 0;
const rerecord = (attempt: string, voiceId: string) =>
  POST(new Request("http://localhost/api/rerecord", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Attempt-Id": attempt, "x-real-ip": `10.9.0.${++ip}` },
    body: JSON.stringify({ lines: ["Take a slow breath.", "You are calm."], voiceId, hadRecording: false }),
  }));
const paid = async () => {
  await new Promise((r) => setTimeout(r, 20));
  return sent.filter((e) => e.event === "paid_call");
};

describe("AT-943-4: what a recording cost can be read later", () => {
  it("logs the model, characters, dollars, seconds and OpenRouter's own ids for the recording", async () => {
    expect((await rerecord(ATTEMPT, "heygen-nadine")).status).toBe(200);
    const calls = await paid();
    expect(calls).toHaveLength(1);
    const p = calls[0].properties;
    expect(p).toMatchObject({ attempt_id: ATTEMPT, route: "rerecord", step: "speech", model: "heygen/heygen-voice-1-turbo", voice: "heygen-nadine", chars: 32, ok: true });
    expect(p.estUsd).toBeCloseTo(32 * 0.000004, 10);
    expect(p.audioSec).toBeGreaterThanOrEqual(2);
    expect(String(p.generation_ids).split(",").sort()).toEqual(["gen-tts-1", "gen-tts-2"]);
    expect(JSON.stringify(calls)).not.toMatch(/slow breath|You are calm/);
  });

  it("logs a failed first voice and the fallback as two calls of one attempt", async () => {
    failVoice = "nadine";
    const attempt = "3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e60";
    expect((await rerecord(attempt, "heygen-nadine")).status).toBe(200);
    const calls = await paid();
    expect(calls.map((c) => [c.properties.attempt_id, c.properties.ok])).toEqual([[attempt, false], [attempt, true]]);
    expect(calls[0].uuid).not.toBe(calls[1].uuid);
    const ids = calls.flatMap((c) => String(c.properties.generation_ids).split(","));
    expect(new Set(ids).size).toBe(generation); // every billed request is counted, and once
  });

  it("counts a client retry of the same attempt again, because it is billed again", async () => {
    const attempt = "3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e61";
    await rerecord(attempt, "heygen-nadine");
    await rerecord(attempt, "heygen-nadine");
    const calls = await paid();
    expect(new Set(calls.map((c) => c.uuid)).size).toBe(2);
  });

  const write = async (kind: "writeScript" | "writeAdultScript", attemptId: string) => {
    const writer = await import("@/lib/server/writer");
    const { runWithTelemetryIdentity } = await import("@/lib/server/telemetryIdentity");
    const { runWithPaidCalls } = await import("@/lib/server/paidCalls");
    const result = await runWithTelemetryIdentity("u", () => runWithPaidCalls<unknown>(() => writer[kind]({ key: "k", want: "I want to be calm", name: "Sam", variant: 0, attemptId })));
    const calls = (await paid()).map((c) => c.properties);
    expect(calls.every((c) => c.attempt_id === attemptId && c.route === "manifest")).toBe(true);
    return { result, calls, logged: calls.reduce((sum, c) => sum + Number(c.estUsd), 0) };
  };

  it("logs both name passes and the title, and adds each cost once", async () => {
    const { result, calls, logged } = await write("writeScript", "3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e63");
    expect(calls.map((c) => [c.step, c.try, c.estUsd])).toEqual([["name", 1, 0.0002], ["name", 2, 0.0002], ["title", undefined, 0.0003]]);
    // The route logs the script's own cost; together they are the whole bill.
    expect(logged + (result as { costUsd: number }).costUsd).toBeCloseTo(billed, 10);
  });

  it("logs the adult writer's title", async () => {
    const { result, calls, logged } = await write("writeAdultScript", "3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e64");
    expect(calls.map((c) => c.step)).toEqual(["title"]);
    expect(logged + (result as { script: { costUsd: number } }).script.costUsd).toBeCloseTo(billed, 10);
  });

  it("keeps the cost of an adult script that the content check refused", async () => {
    extraLine = "You kiss a naked child.";
    const { result } = await write("writeAdultScript", "3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e67");
    expect(result).toMatchObject({ ok: false, reason: "output_gate", costUsd: 0.004 });
  });

  it.each(["writeScript", "writeAdultScript"] as const)("%s counts a try that never answered as a call without a cost", async (kind) => {
    const limits = (await import("@/config/limits.json")).default;
    brokenModel = (kind === "writeScript" ? limits.scriptModels : limits.adultScriptModels)[0];
    const { calls } = await write(kind, `3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e${kind === "writeScript" ? 65 : 66}`);
    expect(calls[0]).toMatchObject({ step: "script", model: brokenModel, ok: false, try: 1, estUsd: null });
  });

  it.each([
    ["writeScript", "script", 1], ["writeScript", "name", 1], ["writeScript", "title", undefined],
    ["writeAdultScript", "script", 1], ["writeAdultScript", "title", undefined],
  ] as const)("%s counts a %s call that got an HTTP error", async (kind, step, tryNo) => {
    httpError = step;
    const { calls } = await write(kind, crypto.randomUUID());
    expect(calls.filter((c) => c.estUsd === null).map((c) => [c.step, c.try, c.ok])).toEqual([[step, tryNo, false]]);
  });

  it("stores the same call once, however often it is recorded", async () => {
    const { record } = await import("@/lib/server/ledger");
    const { runWithTelemetryIdentity } = await import("@/lib/server/telemetryIdentity");
    const { runWithPaidCalls } = await import("@/lib/server/paidCalls");
    const entry = { route: "manifest", kind: "script", model: "w", chars: 9, estUsd: 0.004, attempt_id: "3f0c1a52-7b1e-4c55-9d2f-0a1b2c3d4e62" } as const;
    await runWithTelemetryIdentity("u", () => runWithPaidCalls(async () => { await record(entry); await record(entry); }));
    expect(await paid()).toHaveLength(1);
  });
});
