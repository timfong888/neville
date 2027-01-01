// #936: every failure event the Deepen route sends says which length the listener chose. The network, the account and the
// paid stores are faked; the route, the writer and the telemetry client are real.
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

const ATTEMPT = "b105a351-1323-4f94-989d-10e7cdb0b3ac";
/** 450 words: over the floor and under the cap of a 5-minute Deepen. */
const SCRIPT = Array<string>(50).fill("You see dawn light softly falling across the floor.").join("\n");
const down = () => Response.json({}, { status: 503 });
const refused = () => Response.json({ choices: [{ finish_reason: "content_filter" }] });
const written = () => Response.json({ choices: [{ message: { content: SCRIPT } }], usage: { cost: 0.01 } });

let writer: () => Response;
let events: { event: string; uuid?: string; properties: Record<string, unknown> }[] = [];
let POST: (req: Request) => Promise<Response>;
let deepenRequest: (overrides?: Record<string, unknown>) => Request;
let resetState: () => void, resetSentKeys: () => void;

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
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith("/models")) return Response.json({ data: [] });
    if (!String(input).includes("posthog.com")) return writer();
    events.push(JSON.parse(String(init?.body)));
    return Response.json({});
  }));
});
afterEach(() => { resetState(); resetSentKeys(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function deepen(durationMinutes: number) {
  const req = deepenRequest({ durationMinutes });
  req.headers.set("X-Attempt-Id", ATTEMPT);
  await POST(req);
  await new Promise((r) => setTimeout(r, 0));
}
const sent = (event: string) => events.filter((e) => e.event === event);

describe("#936: a Deepen failure records the chosen length", () => {
  it.each([3, 5])("%s minutes: the same failure recorded twice is one event", async (durationMinutes) => {
    writer = down;
    await deepen(durationMinutes);
    await deepen(durationMinutes);
    expect(sent("script_failed")).toHaveLength(1);
    expect(sent("script_failed")[0].properties).toMatchObject({ attempt_id: ATTEMPT, route: "deepen", reason: "writer_error", durationMinutes });
    // Another serverless instance sends it again: the shared uuid lets PostHog drop the copy.
    resetSentKeys();
    await deepen(durationMinutes);
    expect(new Set(sent("script_failed").map((e) => e.uuid)).size).toBe(1);
  });

  it.each([
    ["the platform refuses the script", refused, undefined, "attempt_failed", "script"],
    ["the platform refuses the voice", written, true, "attempt_failed", "voice"],
    ["the voice is down", written, false, "voice_failed", undefined],
  ] as const)("when %s", async (_name, answer, voiceRefused, event, step) => {
    writer = answer;
    if (voiceRefused !== undefined) state.speech = { ok: false, status: 502, message: "voice down", refused: voiceRefused };
    await deepen(5);
    expect(sent(event)).toHaveLength(1);
    expect(sent(event)[0].properties).toMatchObject({ route: "deepen", durationMinutes: 5, ...(step ? { step } : {}) });
  });
});
