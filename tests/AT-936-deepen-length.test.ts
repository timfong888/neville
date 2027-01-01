// #936: a short Deepen script is continued once, and a refusal is never voiced. The network, the account and the paid stores
// are faked; the refund through the real ledger is in AT-540-deepen-minimal.test.ts.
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
/** Lines that read like a refusal and are part of the scene. The guard on PR 1021 failed a full-length script on each. */
const REFUSAL_LIKE = [
  "You work as an AI engineer now.", "You say it aloud, I am an AI researcher.", "I can't believe we get to do this, she says.",
  "A love like this cannot be created twice.", "Unfortunately for the old doubts, you are calm.",
  "\"I'm sorry, but I can't write that request,\" you used to say.",
];

let replies: (string | number)[] = [];
let asked: { model: string; messages: { role: string; content: string }[] }[] = [];
let POST: (req: Request) => Promise<Response>;
let deepenRequest: (overrides?: Record<string, unknown>) => Request;
let resetState: () => void;
let lag = 0;

beforeAll(async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  const h = await H();
  deepenRequest = h.deepenRequest;
  resetState = () => h.resetDeepenState(state);
  ({ POST } = await import("@/app/api/deepen/route"));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  lag = 0;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith("/models")) return Response.json({ data: [] });
    const body = JSON.parse(String(init?.body));
    asked.push(body);
    lag += 60_000;
    const answer = replies[asked.length - 1];
    return typeof answer === "number" ? Response.json({}, { status: answer }) : Response.json({ choices: [{ message: { content: answer } }], usage: { cost: 0.01 } });
  }));
});
afterEach(() => { resetState(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function deepen(durationMinutes: number, answers: (string | number)[], focus = "I am at peace") {
  replies = answers;
  asked = [];
  return POST(deepenRequest({ durationMinutes, focus }));
}
/** Why each writer call was not used, from the failure log. */
const tries = (): { outcome: string; words?: number }[] =>
  JSON.parse(vi.mocked(console.warn).mock.calls.find(([tag]) => tag === "[viz_script_fallback]")![1]).tries;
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
    ["a full-length script", 3, [...REFUSAL_LIKE, draft(33)], 1],
    ["a full-length script, past its opening", 5, [draft(55).replace("\n", `\n${REFUSAL_LIKE.join("\n")}\n`)], 1],
    ["a short draft and its added lines", 5, [`${REFUSAL_LIKE.join("\n")}\n${draft(20)}`, `${REFUSAL_LIKE.join("\n")}\n${MORE}`], 2],
  ] as const)("records %s with lines that only sound like a refusal", async (_name, minutes, parts, calls) => {
    const res = await deepen(minutes, calls === 1 ? [parts.join("\n")] : [...parts]);
    expect([res.status, asked.length, state.refunds, state.synthCalls.length]).toEqual([200, calls, 0, 1]);
    for (const words of ["AI engineer now", "AI researcher", "she says", "created twice", "old doubts", "used to say"]) expect(spoken(res)).toContain(words);
  });

  it("lets the listener's own belief be spoken in a continued script, whatever it holds", async () => {
    const belief = "I am happy to (finally) love my life";
    expect((await deepen(5, [`${belief}.\n${draft(28)}`, MORE], `${belief}!`)).status).toBe(200);
    expect(asked).toHaveLength(2);
  });

  it("never asks a third time", async () => {
    expect((await deepen(5, [draft(25), scene(1, "welcome").join("\n"), MORE])).status).toBe(422);
    expect([asked.length, state.refunds, state.synthCalls.length]).toEqual([2, 1, 0]);
    expect(tries().map((t) => [t.outcome, t.words])).toEqual([["word_budget", 247], ["word_budget", 9]]);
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
    expect(tries().at(-1)!.outcome).toBe(outcome);
  });

  it("gives both calls one 90 s limit", async () => {
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + lag);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await deepen(5, [draft(28), MORE]);
    expect(timeout.mock.calls.flat()).toEqual(expect.arrayContaining([90_000, 30_000]));
  });
});
