// #1025: a standard Deepen is failed by the EXPLICIT words only, and the log names the word. Create keeps both lists.
// The network, the account and the paid stores are faked; the refund through the real ledger is in AT-540-deepen-minimal.test.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
  return POST(deepenRequest({ durationMinutes }));
}
const logged = (level: "info" | "warn", tag: string) =>
  JSON.parse(vi.mocked(console[level]).mock.calls.find(([t]) => t === tag)![1]);

describe("#1025: a standard Deepen is checked against the EXPLICIT words only", () => {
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
    const everything = JSON.stringify((["log", "info", "warn", "error"] as const).flatMap((level) => vi.mocked(console[level]).mock.calls));
    expect(everything).not.toMatch(/quartzlamp|soft morning light/i);
  });

  it("names no word when another check failed the script", async () => {
    await deepen(3, [...scene(33), "The universe brings it to you."].join("\n"));
    expect(logged("info", "[viz_script_unusable]")).not.toHaveProperty("matched_word");
  });
});

describe("#1025: Create keeps both lists", () => {
  const create = (line?: string) => {
    replies = [[...scene(12), ...(line ? [line] : [])].join("\n")];
    return writeScript({ key: "test-key", want: "wake up refreshed every morning", name: "", variant: 0 });
  };
  it("accepts the same scene without the word", async () => {
    expect((await create()).source).toBe("model");
  });
  it.each([...SENSUAL_LINES, "You stand naked by the lamp."])("rejects %s", async (line) => {
    expect((await create(line)).source).not.toBe("model");
  });
});
