// #1025 (1/2): a standard Deepen that the sexual word list fails logs which list word it was, never script text.
// The network, the account and the paid stores are faked.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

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

const PLACES = ["window", "garden", "kitchen", "hallway", "table", "doorway", "staircase", "terrace", "orchard", "bridge"];
/** `count` lines of 9 words. */
const scene = (count: number, verb = "notice") =>
  Array.from({ length: count }, (_, i) => `You ${verb} soft morning light beside the old ${PLACES[i % PLACES.length]}.`);
const LEVELS = ["log", "info", "warn", "error"] as const;

let replies: string[][] = [];
let calls = 0;
let POST: (req: Request) => Promise<Response>;
let deepenRequest: (overrides?: Record<string, unknown>) => Request;
let resetState: () => void;

beforeAll(async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  const h = await H();
  deepenRequest = h.deepenRequest;
  resetState = () => h.resetDeepenState(state);
  ({ POST } = await import("@/app/api/deepen/route"));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  calls = 0;
  for (const level of LEVELS) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    if (String(input).endsWith("/models")) return Response.json({ data: [] });
    return Response.json({ choices: [{ message: { content: replies[calls++].join("\n") } }], usage: { cost: 0.01 } });
  }));
});
afterEach(() => { resetState(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const logged = (level: "info" | "warn", tag: string) =>
  JSON.parse(vi.mocked(console[level]).mock.calls.find(([t]) => t === tag)![1]);

async function deepen(durationMinutes: number, answers: string[][]) {
  replies = answers;
  const res = await POST(deepenRequest({ durationMinutes, want: "wake up refreshed beside the wishlantern" }));
  const unusable = logged("info", "[viz_script_unusable]");
  const last = logged("warn", "[viz_script_fallback]").tries.at(-1);
  const all = JSON.stringify(LEVELS.flatMap((level) => vi.mocked(console[level]).mock.calls));
  expect(all).not.toMatch(/quartzlamp|soft morning light|wishlantern/i);
  expect([res.status, calls, state.refunds, state.synthCalls.length]).toEqual([503, answers.length, 1, 0]);
  return { unusable, last };
}

it.each<[string, string, string]>([
  ["a SENSUAL word", "Her Thighs feel strong by the quartzlamp.", "thighs"],
  ["a two-word SENSUAL entry", "The quartzlamp turned on.", "turned on"],
  ["an open-ended SENSUAL entry", "You feel caressquartzlamp near.", "caress"],
  ["an EXPLICIT word", "You stand naked by the quartzlamp.", "naked"],
  ["an open-ended EXPLICIT entry", "You feel sexualquartzlamp near.", "sexual"],
  ["a spaced EXPLICIT entry", "You stand bare chested by the quartzlamp.", "bare-chested"],
])("%s: logs the fixed list word and refunds once", async (_name, line, word) => {
  const { unusable, last } = await deepen(3, [[...scene(33), line]]);
  expect(unusable).toMatchObject({ unusable_reason: "sexual", matched_word: word });
  expect(last).toMatchObject({ outcome: "sexual", matched_word: word });
});

it("logs the word found in the lines added to a short script", async () => {
  const { last } = await deepen(5, [scene(28), ["You feel a caress of wind.", ...scene(35, "welcome")]]);
  expect(last).toMatchObject({ outcome: "sexual", matched_word: "caress" });
});

it("names a word that markdown hides from the logged reason, and leaves that reason as it was", async () => {
  const { unusable } = await deepen(3, [[...scene(33), "You stand _naked_ by the quartzlamp."]]);
  expect(unusable).toMatchObject({ unusable_reason: "line_count", matched_word: "naked" });
});

it("logs no word when another check fails the script", async () => {
  const { unusable, last } = await deepen(3, [[...scene(33), "You feel momentum by the quartzlamp."]]);
  expect(unusable).toMatchObject({ unusable_reason: "banned_phrase" });
  expect(unusable).not.toHaveProperty("matched_word");
  expect(last).not.toHaveProperty("matched_word");
});
