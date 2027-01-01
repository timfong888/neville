/**
 * #936: a Deepen script that comes back short is continued once instead of failing, and a failure says which length was
 * chosen. The route, writer, alert and telemetry are real; the network, the account and the paid stores are faked. The
 * refund through the real ledger is in AT-540-deepen-minimal.test.ts.
 */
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
const ENDING = ["You are at peace, and you know it.", "You feel the chair beneath you once more.", "It is done."];
const draft = (count: number) => [...scene(count, "notice"), ...ENDING].join("\n");

type Body = { model: string; messages: { role: string; content: string }[] };
type Sent = { event: string; uuid?: string; properties: Record<string, unknown> };
let replies: (string | number)[] = [];
let asked: Body[] = [];
let events: Sent[] = [];
let POST: (req: Request) => Promise<Response>;
let deepenRequest: (overrides?: Record<string, unknown>) => Request;
let resetState: () => void;
let resetSentKeys: () => void;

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
  asked = [];
  events = [];
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith("/models")) return Response.json({ data: [] });
    const body = JSON.parse(String(init?.body));
    if (String(input).includes("posthog.com")) { events.push(body); return Response.json({}); }
    asked.push(body);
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
  it.each([[5, 28, 35, false], [5, 28, 35, true], [3, 12, 27, false]])("%s minutes, %s scene lines and %s more, adult list %s: records it", async (minutes, lines, more, adult) => {
    state.allowlisted = adult;
    const res = await deepen(minutes, [draft(lines), scene(more, "welcome").join("\n")]);
    expect(res.status).toBe(200);
    expect(asked).toHaveLength(2);
    expect(asked[1].model).toBe(asked[0].model);
    expect(asked[1].messages.slice(0, 3)).toEqual([...asked[0].messages, { role: "assistant", content: draft(lines) }]);
    expect(state.refunds).toBe(0);
    expect(state.synthCalls).toHaveLength(1);
    const text = spoken(res);
    expect(text.match(/It is done\./g)).toHaveLength(1);
    expect(text.indexOf("welcome")).toBeGreaterThan(text.indexOf("notice"));
    expect(text.endsWith(ENDING.join(" "))).toBe(true);
    expect(text.lastIndexOf("welcome")).toBeLessThan(text.indexOf(ENDING[0]));
  });

  it.each([[3, 33], [5, 55]])("%s minutes, %s scene lines: slightly under target is accepted in one call", async (minutes, lines) => {
    expect((await deepen(minutes, [draft(lines)])).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  it("never voices a refusal the model wrote instead of more lines", async () => {
    const res = await deepen(5, [draft(31), "I can't write more of that.\nPlease ask me for something else instead."]);
    expect(res.status).toBe(422);
    expect([asked.length, state.refunds, state.synthCalls.length]).toEqual([2, 1, 0]);
  });

  it("checks the added lines as it checks the first ones", async () => {
    state.allowlisted = true;
    const res = await deepen(5, [draft(28), [...scene(35, "welcome"), "She is a 15 year old."].join("\n")]);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy" });
    expect([state.refunds, state.synthCalls.length]).toEqual([1, 0]);
  });
});

describe("#936: a failure records the chosen length", () => {
  it.each([3, 5])("%s minutes: the same failure recorded twice is one event", async (minutes) => {
    await deepen(minutes, [503]);
    await deepen(minutes, [503]);
    const failed = () => events.filter((e) => e.event === "script_failed");
    expect(failed()).toHaveLength(1);
    expect(failed()[0].properties).toMatchObject({ attempt_id: ATTEMPT, route: "deepen", reason: "writer_error", durationMinutes: minutes });
    // A second serverless instance has no memory of the first: the shared uuid lets PostHog drop the copy.
    resetSentKeys();
    await deepen(minutes, [503]);
    expect(new Set(failed().map((e) => e.uuid)).size).toBe(1);
  });

  it("says how many words each short reply held", async () => {
    await deepen(5, [draft(28), scene(1, "welcome").join("\n")]);
    const { properties } = events.find((e) => e.event === "script_failed")!;
    expect(properties).toMatchObject({ reason: "word_budget", durationMinutes: 5 });
    expect((properties.tries as { words?: number }[])[0].words).toBe(271);
  });
});
