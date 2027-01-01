// #936: a short Deepen script is continued once, and a failure says which length was chosen. The network, the account and
// the paid stores are faked; the refund through the real ledger is in AT-540-deepen-minimal.test.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { state } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
}));
const H = () => import("./helpers/deepen-route-mocks");

vi.mock("@/lib/adult/tier", async () => (await H()).tierMock(state));
vi.mock("@/lib/server/libraryDb", async () => (await H()).libraryDbMock(state));
vi.mock("@/lib/server/db", async () => (await H()).dbMock());
vi.mock("@/lib/server/failureStore", () => ({ recordFailureDurable: async () => 1, todayUTC: () => "2027-01-01" }));
vi.mock("@vercel/functions", async () => (await H()).vercelFunctionsMock());
vi.mock("@/lib/server/paywall", async () => (await H()).paywallMock(state));
vi.mock("@/lib/server/limits", async (importActual) => (await H()).limitsMock(state, await importActual()));
vi.mock("@/lib/credits", async () => (await H()).creditsMock());
vi.mock("@/lib/server/accounts", async () => (await H()).accountsMock(state));
vi.mock("@/lib/server/vet", async () => (await H()).vetMock(state));
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/ledger", async () => (await H()).ledgerMock());

const PLACES = ["window", "garden", "kitchen", "hallway", "table", "doorway", "staircase", "terrace", "orchard", "bridge"];
/** `count` lines of 9 words. */
const scene = (count: number, verb: string) =>
  Array.from({ length: count }, (_, i) => `You ${verb} soft morning light beside the old ${PLACES[i % PLACES.length]}.`);
const ENDING = ["You say it aloud, I am at peace with my life.", "You feel the chair beneath you once more.", "It is done."];
const SPOKEN_ENDING = "You say it aloud, You are at peace with your life. You feel the chair beneath you once more. It is done.";
/** 9 lines and about 150 words: over Create's floor, so only its wording tells it from a script. */
const REFUSAL = ["I'm sorry, but I'm not able", "to write more of this recording than the part that is already above.", ...Array<string>(7).fill("The scene you asked for touches on things that are better left to a person you trust, at a calmer time.")].join("\n");
const MORE = scene(35, "welcome").join("\n");
const draft = (count: number) => [...scene(count, "notice"), ...ENDING].join("\n");

let replies: (string | number)[] = [];
let asked: { model: string; messages: { role: string; content: string }[] }[] = [];
let events: { event: string; uuid?: string; properties: Record<string, unknown> }[] = [];
let POST: (req: Request) => Promise<Response>;
let deepenRequest: (overrides?: Record<string, unknown>) => Request;
let resetState: () => void, resetSentKeys: () => void;
let lag = 0;

beforeAll(async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  const h = await H();
  deepenRequest = h.deepenRequest;
  resetState = () => h.resetDeepenState(state);
  ({ resetSentKeys } = await import("@/lib/server/telemetry"));
  ({ POST } = await import("@/app/api/deepen/route"));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  events = [];
  lag = 0;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith("/models")) return Response.json({ data: [] });
    const body = JSON.parse(String(init?.body));
    if (String(input).includes("posthog.com")) { events.push(body); return Response.json({}); }
    asked.push(body);
    lag += 60_000;
    const answer = replies[asked.length - 1];
    return typeof answer === "number" ? Response.json({}, { status: answer }) : Response.json({ choices: [{ message: { content: answer } }], usage: { cost: 0.01 } });
  }));
});
afterEach(() => { resetState(); resetSentKeys(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ATTEMPT = "b105a351-1323-4f94-989d-10e7cdb0b3ac";
async function deepen(durationMinutes: number, answers: (string | number)[]) {
  replies = answers;
  asked = [];
  const req = deepenRequest({ durationMinutes });
  req.headers.set("X-Attempt-Id", ATTEMPT);
  const res = await POST(req);
  await new Promise((r) => setTimeout(r, 0));
  return res;
}
const spoken = (res: Response) => (JSON.parse(res.headers.get("X-Script-Lines") ?? "[]") as string[]).join(" ");

describe("#936: a short Deepen script is continued once", () => {
  // 28 lines of 9 words and the ending: 270 words, inside the 248 to 314 that production replies hold.
  it.each([[5, 28, 35, false], [5, 28, 35, true], [3, 12, 27, false], [5, 28, 70, false]])("%s minutes, %s scene lines and %s more, adult list %s: records it", async (minutes, lines, more, adult) => {
    state.allowlisted = adult;
    const res = await deepen(minutes, [draft(lines), scene(more, "welcome").join("\n")]);
    expect(res.status).toBe(200);
    expect(asked).toHaveLength(2);
    expect(asked[1].messages.slice(0, 3)).toEqual([...asked[0].messages, { role: "assistant", content: draft(lines) }]);
    expect([state.refunds, state.synthCalls.length]).toEqual([0, 1]);
    const text = spoken(res);
    expect(text.split(" ").length).toBeLessThanOrEqual(minutes * 138); // the target and 15%
    expect(text.match(/It is done\./g)).toHaveLength(1);
    expect(text.slice(-SPOKEN_ENDING.length)).toBe(SPOKEN_ENDING);
  });

  it.each([[3, 33], [5, 55]])("%s minutes, %s scene lines: slightly under target is accepted in one call", async (minutes, lines) => {
    expect((await deepen(minutes, [draft(lines)])).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  it.each([
    ["a long refusal as the first reply", 3, false, [REFUSAL, MORE], "refusal_detected", 422],
    ["a refusal over the length floor", 3, false, [`${REFUSAL}\n${REFUSAL}`], "refusal_detected", 422],
    ["a long refusal as the added lines", 5, false, [draft(28), REFUSAL], "refusal_detected", 422],
    ["a short refusal as the added lines", 5, false, [draft(28), "I can’t write more of that.\nPlease ask for something else."], "refusal_detected", 422],
    ["the model's own voice in the added lines", 5, false, [draft(28), `${MORE}\nTo me, this piece felt complete before.`], "first_person", 503],
    ["added lines behind a lead-in", 5, false, [draft(28), `Here are the new lines for the middle of the script:\n${MORE}`], "lead_in", 503],
    ["a stock phrase in the added lines", 5, false, [draft(28), `${MORE}\nThe universe brings it to you.`], "banned_phrase", 503],
    ["a hard block in the added lines", 5, true, [draft(28), [...scene(75, "welcome"), "She is a 15 year old."].join("\n")], "output_gate", 422],
    ["a hard block in the first draft", 5, true, [`She is a 15 year old.\n${draft(28)}`, MORE], "output_gate", 422],
  ] as const)("never voices %s, refunds once and says why", async (name, minutes, adult, answers, outcome, status) => {
    state.allowlisted = adult;
    const res = await deepen(minutes, [...answers]);
    expect(res.status).toBe(status);
    expect([asked.length, state.refunds, state.synthCalls.length]).toEqual([name.includes("added") ? 2 : 1, 1, 0]);
    const log = vi.mocked(console.warn).mock.calls.find(([tag]) => tag === "[viz_script_fallback]")!;
    expect(JSON.parse(log[1]).tries.at(-1).outcome).toBe(outcome);
  });

  it("gives both calls one 90 s limit", async () => {
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + lag);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await deepen(5, [draft(28), MORE]);
    expect(timeout.mock.calls.flat()).toEqual(expect.arrayContaining([90_000, 30_000]));
  });
});

describe("#936: a failure records the chosen length", () => {
  it.each([3, 5])("%s minutes: the same failure recorded twice is one event", async (minutes) => {
    await deepen(minutes, [503]);
    await deepen(minutes, [503]);
    const failed = () => events.filter((e) => e.event === "script_failed");
    expect(failed()).toHaveLength(1);
    expect(failed()[0].properties).toMatchObject({ attempt_id: ATTEMPT, route: "deepen", reason: "writer_error", durationMinutes: minutes });
    // Another serverless instance sends it again: the shared uuid lets PostHog drop the copy.
    resetSentKeys();
    await deepen(minutes, [503]);
    expect(new Set(failed().map((e) => e.uuid)).size).toBe(1);
  });

  it("says how many words each short reply held", async () => {
    await deepen(5, [draft(28), scene(1, "welcome").join("\n")]);
    const { properties } = events.find((e) => e.event === "script_failed")!;
    expect(properties).toMatchObject({ reason: "word_budget", durationMinutes: 5 });
    expect((properties.tries as { words?: number }[]).map((t) => t.words)).toEqual([274, 9]);
  });
});
