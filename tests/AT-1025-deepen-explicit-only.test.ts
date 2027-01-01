// #1025: a standard Deepen is failed by the EXPLICIT words, and by the SENSUAL ones too when the script names a child.
// The log names the word. Create keeps both lists.
// The network, the account and the paid stores are faked; the refund through the real ledger is in AT-540-deepen-minimal.test.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_REFRAIN } from "@/lib/prompt";
import type * as Writer from "@/lib/server/writer";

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
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/ledger", async () => (await H()).ledgerMock());

const SENSUAL_LINES = [
  "The blanket is warm across her thighs.", "You smile as the light turned on in the hall.",
  "You feel a caress of wind on your face.",
];
const PLACES = ["window", "garden", "kitchen", "hallway", "table", "doorway", "staircase", "terrace", "orchard", "bridge"];
/** `count` lines of 9 words. */
const scene = (count: number, verb = "notice") =>
  Array.from({ length: count }, (_, i) => `You ${verb} soft morning light beside the old ${PLACES[i % PLACES.length]}.`);

let replies: string[] = [];
let calls = 0;
const WANT = "wake up refreshed every morning";
let want = WANT;
let POST: (req: Request) => Promise<Response>;
let writeScript: typeof Writer.writeScript;
let deepenRequest: (overrides?: Record<string, unknown>) => Request;
let resetState: () => void;

beforeAll(async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  const h = await H();
  deepenRequest = h.deepenRequest;
  resetState = () => h.resetDeepenState(state);
  ({ POST } = await import("@/app/api/deepen/route"));
  ({ writeScript } = await import("@/lib/server/writer"));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  calls = 0;
  want = WANT;
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    if (String(input).endsWith("/models")) return Response.json({ data: [] });
    const content = replies[Math.min(calls++, replies.length - 1)];
    return Response.json({ choices: [{ message: { content } }], usage: { cost: 0.01 } });
  }));
});
afterEach(() => { resetState(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function deepen(durationMinutes: number, ...answers: string[]) {
  replies = answers;
  return POST(deepenRequest({ durationMinutes, want }));
}
const allLogs = () => JSON.stringify((["log", "info", "warn", "error"] as const).flatMap((level) => vi.mocked(console[level]).mock.calls));
const logged = (level: "info" | "warn", tag: string) =>
  JSON.parse(vi.mocked(console[level]).mock.calls.find(([t]) => t === tag)![1]);

const CHILD = "The children laugh by the quartzlamp.";

describe("#1025: a standard Deepen that names a child keeps the SENSUAL words", () => {
  it.each<[string, number, string[][], string]>([
    ["caress and children", 3, [[...scene(33), "You feel a caress of wind.", CHILD]], "caress"],
    ["an ending on the list word", 3, [[...scene(33), "You feel caressquartzlamp near.", CHILD]], "caress"],
    ["a two-word entry", 3, [[...scene(33), "The light turned on.", CHILD]], "turned on"],
    ["thighs and kids, accepted as failing closed", 3, [[...scene(33), "Your thighs feel strong.", "Your kids cheer by the quartzlamp."]], "thighs"],
    ["a schoolgirl", 3, [[...scene(33), "You feel a caress of wind.", "A schoolgirl walks by the quartzlamp."]], "caress"],
    ["a daughter", 3, [[...scene(33), "Your daughter watches you make love."]], "make love"],
    ["a son", 3, [[...scene(33), "Your son sees your sensual smile."]], "sensual"],
    ["a baby", 3, [[...scene(33), "The baby sleeps as you feel seductive."]], "seduc"],
    ...["newborn", "niece", "nephew", "student", "little one", "toddler", "grandchild", "grandson", "granddaughter", "kid", "kids", "daughters", "babies", "grandchildren", "little  ones",
      "grandkids", "grandbaby", "stepson", "stepdaughter", "stepchild", "stepkids", "step-son", "godson", "schoolchild", "schoolchildren", "schoolkids"]
      .map((child): [string, number, string[][], string] => [`"${child}"`, 3, [[...scene(33), "You feel a caress of wind.", `Here is your ${child}.`]], "caress"]),
    ["a stated age", 3, [[...scene(33), "You feel a caress of wind.", "She is a 15 year old by the quartzlamp."]], "caress"],
    ["the child in the draft and the word in the added lines", 5, [[CHILD, ...scene(28)], ["You feel a caress of wind.", ...scene(35, "welcome")]], "caress"],
    ["the word in the draft and the child in the added lines", 5, [["You feel a caress of wind.", ...scene(28)], [CHILD, ...scene(35, "welcome")]], "caress"],
  ])("%s: fails, refunds once and logs only the list word", async (_name, minutes, answers, word) => {
    const res = await deepen(minutes, ...answers.map((lines) => lines.join("\n")));
    expect([res.status, calls, state.refunds, state.synthCalls.length]).toEqual([503, answers.length, 1, 0]);
    expect(logged("info", "[viz_script_unusable]")).toMatchObject({ unusable_reason: "sexual", matched_word: word });
    expect(logged("warn", "[viz_script_fallback]").tries.at(-1)).toMatchObject({ outcome: "sexual", matched_word: word });
    expect(allLogs()).not.toMatch(/quartzlamp|soft morning light/i);
  });

  it("fails also when the wish asks for intimacy with an adult", async () => {
    want = "a romantic evening with my wife";
    expect((await deepen(3, [...scene(33), "You feel a caress of wind.", CHILD].join("\n"))).status).toBe(503);
    expect(state.refunds).toBe(1);
  });

  it.each([
    ["her thighs alone", "The blanket is warm across her thighs."], ["strong thighs alone", "Her thighs feel strong."],
    ["children alone", CHILD], ["a daughter alone", "Your daughter laughs."], ["a word that only holds a child word", "You feel a caress of wind this season."],
    ["a word that only ends like kids", "You feel a caress of wind as the sled skids."],
  ])("records %s", async (_name, line) => {
    expect((await deepen(3, [...scene(33), line].join("\n"))).status).toBe(200);
    expect([state.refunds, state.synthCalls.length]).toEqual([0, 1]);
  });

  it.each([
    ["the script names the child", CHILD, "You feel the caress of calm."],
    ["the refrain names the child", "You feel a caress of wind.", "You are calm with your children."],
    ["the script names a daughter", "Your daughter laughs.", "You feel the caress of calm."],
    ["the refrain names a son", "You feel a caress of wind.", "You are calm with your son."],
  ])("speaks the default refrain when %s", async (_name, line, refrain) => {
    const res = await deepen(3, `${[...scene(33), line].join("\n")}\nRefrain: ${refrain}`);
    expect([res.status, JSON.parse(res.headers.get("X-Script-Refrain")!)]).toEqual([200, DEFAULT_REFRAIN]);
  });
});

describe("#1025: a standard Deepen that names no child is checked against the EXPLICIT words only", () => {
  it.each([
    ["in a full-length script", 3, [[...scene(33), ...SENSUAL_LINES].join("\n")]],
    ["in a short draft and its added lines", 5, [[...SENSUAL_LINES, ...scene(25)].join("\n"), [...SENSUAL_LINES, ...scene(32, "welcome")].join("\n")]],
  ] as const)("records ordinary scene words %s", async (_name, minutes, answers) => {
    const res = await deepen(minutes, ...answers);
    expect([res.status, calls, state.refunds, state.synthCalls.length]).toEqual([200, answers.length, 0, 1]);
    const spoken = (JSON.parse(res.headers.get("X-Script-Lines") ?? "[]") as string[]).join(" ");
    for (const line of SENSUAL_LINES) expect(spoken).toContain(line);
  });

  it("keeps the listener's refrain when it holds such a word", async () => {
    const res = await deepen(3, `${scene(33).join("\n")}\nRefrain: You feel the caress of calm.`);
    expect(JSON.parse(res.headers.get("X-Script-Refrain")!)).toBe("You feel the caress of calm.");
  });

  it.each([
    ["You stand Naked by the quartzlamp.", "naked"],
    ["You stand _naked_ by the quartzlamp.", "naked"],
    ["You are bare chested by the quartzlamp.", "bare-chested"],
    ["You read sexualquartzlamp on the wall.", "sexual"],
  ])("%s fails, refunds once and logs only the list word", async (line, word) => {
    const res = await deepen(3, [...scene(33), line].join("\n"));
    expect([res.status, calls, state.refunds, state.synthCalls.length]).toEqual([503, 1, 1, 0]);
    expect(logged("info", "[viz_script_unusable]")).toMatchObject({ unusable_reason: "sexual", matched_word: word });
    expect(logged("warn", "[viz_script_fallback]").tries.at(-1)).toMatchObject({ outcome: "sexual", matched_word: word });
    expect(allLogs()).not.toMatch(/quartzlamp|soft morning light/i);
  });

  it("names no word when another check failed the script", async () => {
    await deepen(3, [...scene(33), "The universe brings it to you."].join("\n"));
    expect(logged("info", "[viz_script_unusable]")).not.toHaveProperty("matched_word");
  });
});

describe("#1025: Create keeps both lists", () => {
  const create = (line?: string) => {
    replies = [[...scene(12), ...(line ? [line] : [])].join("\n")];
    return writeScript({ key: "test-key", want: WANT, name: "", variant: 0 });
  };
  it("accepts the same scene without the word", async () => {
    expect((await create()).source).toBe("model");
  });
  it.each([...SENSUAL_LINES, "You stand naked by the lamp."])("rejects %s", async (line) => {
    expect((await create(line)).source).not.toBe("model");
  });
});
