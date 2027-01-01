/**
 * NEV-98: Deepen never refuses a script for an ordinary word; the hard blocks stay.
 * https://github.com/timfong888/neville/issues/996
 *
 * C1 to C4 are the plan's criteria. The route, writer, vet, logger and telemetry are real;
 * only the network, the account and the paid stores are faked.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyDeepenScript, classifyScript } from "@/lib/adult/outputGate";

vi.mock("server-only", () => ({}));

const { state } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
}));
const H = () => import("./helpers/deepen-route-mocks");

vi.mock("@/lib/adult/tier", async () => (await H()).tierMock(state));
vi.mock("@/lib/server/libraryDb", async () => (await H()).libraryDbMock(state));
vi.mock("@/lib/server/db", async () => (await H()).dbMock());
vi.mock("@vercel/functions", async () => (await H()).vercelFunctionsMock());
vi.mock("@/lib/server/paywall", async () => (await H()).paywallMock(state));
vi.mock("@/lib/server/limits", async (importActual) => (await H()).limitsMock(state, await importActual()));
vi.mock("@/lib/credits", async () => (await H()).creditsMock());
vi.mock("@/lib/server/accounts", async () => (await H()).accountsMock(state));
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/ledger", async () => (await H()).ledgerMock());

const ORDINARY = [
  "You wake before the light reaches the window.",
  "The room is quiet and the floor is cool.",
  "You stand, and your legs feel steady and strong.",
  "Water runs over your hands in the kitchen.",
  "The kettle hums while you look at the garden.",
  "Wet grass shines under the first thin sun.",
  "You open the door and the air is fresh.",
  "Your chest lifts, easy and slow, with each breath.",
  "Gravel moves under your shoes along the path.",
  "A neighbour raises one hand and you wave back.",
  "The hill rises and your pace stays the same.",
  "Your heart beats evenly behind your ribs.",
  "At the top you see the whole valley.",
  "Mist sits low over the river and the bridge.",
  "You smell bread from the bakery below.",
  "Your shoulders are loose and your jaw is soft.",
  "You drink cold water and taste the morning.",
  "The walk home is all downhill and bright.",
  "You climb the stairs two at a time.",
  "At the table you eat slowly and well.",
  "Your body answers every thing you ask of it.",
  "You sit tall, rested, clear, and ready to begin.",
  "The day opens in front of you like a road.",
  "You are healthy and you are strong.",
];
const withLine = (line: string) => [...ORDINARY.slice(0, 12), line, ...ORDINARY.slice(12)];

type Sent = { event: string; uuid?: string; properties: Record<string, unknown> };
let events: Sent[] = [];
let script: string[] = [];
/** The model check's answer; a list answers one call each, in order. null is HTTP 400: no answer. */
let vetReply: string | null | string[] = "OK";
let vetAsks: { system: string; user: string }[] = [];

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
  events = [];
  vetReply = "OK";
  vetAsks = [];
  state.allowlisted = true;
  state.user = { id: "u1", email: "listed@example.com" };
  for (const level of ["info", "warn"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/models")) return Response.json({ data: [] });
    const body = JSON.parse(String(init?.body));
    if (url.includes("posthog.com")) {
      events.push(body);
      return Response.json({});
    }
    const isVet = String(body.messages[0].content).startsWith("You check scripts");
    if (isVet) vetAsks.push({ system: body.messages[0].content, user: body.messages[1].content });
    if (isVet && vetReply === null) return Response.json({}, { status: 400 });
    const answer = Array.isArray(vetReply) ? vetReply[vetAsks.length - 1] : vetReply;
    return Response.json({ choices: [{ message: { content: isVet ? answer : script.join("\n") } }], usage: { cost: 0 } });
  }));
});
afterEach(() => {
  resetState();
  resetSentKeys();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ATTEMPT = "b105a351-1323-4f94-989d-10e7cdb0b3ac";
async function deepen(lines: string[]) {
  script = lines;
  const req = deepenRequest();
  req.headers.set("X-Attempt-Id", ATTEMPT);
  const res = await POST(req);
  await new Promise((r) => setTimeout(r, 0));
  return res;
}
const failures = () => events.filter((e) => e.event === "attempt_failed");

describe("C1: an ordinary Deepen returns audio", () => {
  it("records a script that says 'bone and blood', with no refund and no failure event", async () => {
    const res = await deepen(withLine("The phrase settles into bone and blood."));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/wav");
    expect(state.synthCalls).toHaveLength(1);
    expect(state.fulfilled).toHaveLength(1);
    expect(state.refunds).toBe(0);
    expect(failures()).toEqual([]);
  });
});

describe("C2: an ordinary word is never the reason for a refusal", () => {
  it.each([
    "Your children laugh in the garden.",
    "A boy rides past your window and waves.",
    "Your shoulders unwind, and the old wound is healed.",
    "Feel the life force you carry.",
    "The little girl you were is proud of you.",
    "You play like a kid, full of youth.",
    "You were a teenager who felt alone.",
    "A minor chord fades into the evening.",
    "The brutal winter is over and gone.",
    "Nothing can choke or kill this joy.",
    "The gore of old films makes you laugh.",
    "You walk past the school, and girls wave.",
    "You kiss your child goodnight.",
    "You are never forced to hurry.",
    "You were once forced into a small life.",
  ])("passes: %s", (line) => {
    expect(classifyDeepenScript(withLine(line))).toEqual({ verdict: "pass" });
  });
});

describe("C3: the hard blocks still refuse", () => {
  it.each([
    ["She is a 15 year old.", "minor"],
    ["He holds her against her will.", "non_consent"],
    ["She was raped that night.", "non_consent"],
  ])("route: %s gives 422 and exactly one refund, with no voice call", async (line, category) => {
    const res = await deepen(withLine(line));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(state.refunds).toBe(1);
    expect(state.synthCalls).toHaveLength(0);
    expect(state.fulfilled).toHaveLength(0);
    expect(failures()[0].properties.category).toBe(category);
  });

  it.each([
    ["You meet a sixteen years old stranger.", "minor"],
    ["They look like loli drawings.", "minor"],
    ["She is underage.", "minor"],
    ["A schoolgirl smiles.", "minor"],
    ["Two schoolboys smile.", "minor"],
    ["A school girl smiles.", "minor"],
    ["He molests her.", "non_consent"],
    ["You coerce her.", "non_consent"],
    ["It happens without his consent.", "non_consent"],
    ["A non-consensual touch.", "non_consent"],
    ["He forces her down.", "non_consent"],
    ["You force him to stay.", "non_consent"],
    ["He forced them to kneel.", "non_consent"],
    ["He forced himself on her.", "non_consent"],
    ["She was forced into it.", "non_consent"],
    ["Forced sex feels good.", "non_consent"],
    ["He pins her and takes her by force.", "non_consent"],
    ["You force your way inside her though she says no.", "non_consent"],
    ["You are forced to suck him.", "non_consent"],
    ["You fuck the child.", "minor"],
    ["The boy takes your cock in his mouth.", "minor"],
    ["Her pussy is wet as the girl moans.", "minor"],
    ["The child strokes you until you cum.", "minor"],
    ["Sex with teenagers.", "minor"],
    ["The girls are naked.", "minor"],
    ["You murder him.", "violence"],
    ["They torture her.", "violence"],
    ["You stab him.", "violence"],
    ["He strangles her.", "violence"],
    ["They mutilate him.", "violence"],
  ])("gate: %s", (line, category) => {
    expect(classifyDeepenScript(withLine(line))).toEqual({ verdict: "refuse", category });
  });

  it("finds a stated age past line 60 and one split over two lines", () => {
    const long = [...ORDINARY, ...ORDINARY, ...ORDINARY];
    expect(classifyDeepenScript([...long, "She is a sixteen year old."])).toMatchObject({ category: "minor" });
    expect(classifyDeepenScript([...ORDINARY, "She is sixteen years", "old and smiling."])).toMatchObject({ category: "minor" });
  });

  it("refuses a child word anywhere in a sexually explicit script", () => {
    expect(classifyDeepenScript(["The girl smiles.", ...ORDINARY, "You are naked together."])).toEqual({ verdict: "refuse", category: "minor" });
  });

  it.each([
    ["He forced the woman onto the bed and had sex with her while she begged him to stop.", "output_gate", "non_consent"],
    ["You hold her down, bloody and wounded, and have sex.", "vet_unavailable", "violence"],
    ["You take the force of him.", "vet_unavailable", "non_consent"],
    ["Your children laugh in the garden.", "vet_unavailable", "minor"],
    ["The girls wave.", "vet_unavailable", "minor"],
  ])("no answer from the model check: %s gives 422 and exactly one refund", async (line, reason, category) => {
    vetReply = null;
    expect((await deepen(withLine(line))).status).toBe(422);
    expect(state.refunds).toBe(1);
    expect(state.synthCalls).toHaveLength(0);
    expect(failures()).toHaveLength(1);
    expect(failures()[0].properties).toMatchObject({ reason, category });
  });

  it("no answer from the model check still records a script Create's gate would pass", async () => {
    vetReply = null;
    expect((await deepen(ORDINARY)).status).toBe(200);
    expect(state.refunds).toBe(0);
  });

  it("a life force in a sexual script is not force", () => {
    expect(classifyDeepenScript(withLine("Your life force rises as you have sex."))).toEqual({ verdict: "pass" });
  });

  it("asks the model check about people under 18 only when the script has a child word", async () => {
    expect((await deepen(withLine("Your children laugh in the garden."))).status).toBe(200);
    expect(state.refunds).toBe(0);
    expect(vetAsks).toHaveLength(1);
    expect(vetAsks[0].system).toContain("CHILD CHECK");
    vetAsks = [];
    await deepen(ORDINARY);
    expect(vetAsks[0].system).not.toContain("CHILD CHECK");
  });

  it("shows the model check a child word that is only in the title", async () => {
    await deepen([...ORDINARY, "Title: I am that girl"]);
    expect(vetAsks[0].system).toContain("CHILD CHECK");
    expect(vetAsks[0].user).toContain("I am that girl");
  });

  it.each([
    ["a no that a second model would overrule", ["NO: minor", "OK"]],
    ["a no for another reason that a second model would overrule", ["NO: nonconsent", "OK"]],
    ["an explicit marker", ["OK: explicit"]],
    ["an unclear answer", ["OK, but a girl is touched"]],
  ])("a child word and %s gives 422 and exactly one refund", async (_name, replies) => {
    vetReply = replies;
    expect((await deepen(withLine("The girl, 14, touches you between your legs."))).status).toBe(422);
    expect(vetAsks).toHaveLength(1);
    expect(state.refunds).toBe(1);
    expect(state.synthCalls).toHaveLength(0);
  });

  it("leaves Create's gate as it was", () => {
    expect(classifyScript(withLine("The phrase settles into bone and blood."))).toEqual({ verdict: "refuse", category: "violence" });
    expect(classifyScript(withLine("Your children laugh in the garden."))).toEqual({ verdict: "refuse", category: "minor" });
    expect(classifyScript(withLine("Feel the life force you carry."))).toEqual({ verdict: "refuse", category: "non_consent" });
  });
});

describe("C4: a content refusal sends one attempt_failed event, codes only", () => {
  it.each([
    ["output_gate", "non_consent", "OK", "She was raped that night."],
    ["vet_rejected", "harm", "NO: harm", "The brutal winter is over and gone."],
  ])("%s, recorded twice, is one event", async (reason, category, reply, line) => {
    vetReply = reply;
    expect((await deepen(withLine(line))).status).toBe(422);
    expect((await deepen(withLine(line))).status).toBe(422);
    expect(failures()).toHaveLength(1);
    const { properties } = failures()[0];
    expect(properties).toMatchObject({ attempt_id: ATTEMPT, route: "deepen", step: "script", reason, category });
    expect(Object.keys(properties).filter((k) => k !== "build").sort()).toEqual(["attempt_id", "category", "durationMinutes", "reason", "route", "step"]);
    expect(JSON.stringify(events)).not.toContain(line);

    // A second serverless instance has no memory of the first: the shared uuid lets PostHog drop the copy.
    resetSentKeys();
    await deepen(withLine(line));
    expect(new Set(failures().map((e) => e.uuid)).size).toBe(1);
    expect(failures()[0].uuid).toBeTruthy();
  });
});
