// The content floor on every recording path (NEV-62, build PR 1): charge, refund, daily slot,
// voice calls and message for each row of the contract table. No model, no network.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { state, seen } = await vi.hoisted(async () => ({
  state: (await import("./helpers/deepen-route-mocks")).newDeepenState(),
  seen: { charges: 0, slotsTaken: 0, slotsReleased: 0, vets: 0, scripts: 0, refundOk: true },
}));
const H = () => import("./helpers/deepen-route-mocks");

type Row = Extract<typeof state.writer, { ok: true }>["script"];
let script: Row;
vi.mock("@/lib/server/writer", async () => ({
  ...(await H()).writerMock(state),
  writeScript: async () => script,
  writeAdultScript: async () => ({ ok: true, script }),
}));
vi.mock("@/lib/server/vet", () => ({ vetScript: async () => { seen.vets++; return state.vet; } }));
vi.mock("@/lib/adult/tier", async () => (await H()).tierMock(state));
vi.mock("@/lib/server/paywall", async () => ({
  ...(await H()).paywallMock(state),
  charge: async () => (seen.charges++, { left: 10, refund: async () => (state.refunds++, seen.refundOk), fulfil: async () => { state.fulfilled.push(1); } }),
}));
vi.mock("@/lib/server/limits", async (importActual) => ({
  ...(await H()).limitsMock(state, await importActual()),
  takeSlot: async () => { seen.slotsTaken++; return { release: async () => { seen.slotsReleased++; } }; },
}));
vi.mock("@/lib/credits", async () => ({ ...(await H()).creditsMock(), costOf: () => 1 }));
vi.mock("@/lib/server/accounts", async () => (await H()).accountsMock(state));
vi.mock("@/lib/server/tts", async () => (await H()).ttsMock(state));
vi.mock("@/lib/server/ledger", () => ({
  record: async (r: { kind: string }) => { if (r.kind === "script") seen.scripts++; },
  estimateSpeech: async () => 0,
}));
vi.mock("@/lib/server/logger", async () => (await H()).loggerMock());

const routes: Record<string, (req: Request) => Promise<Response>> = {};
beforeAll(async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  routes.manifest = (await import("@/app/api/manifest/route")).POST;
  routes.deepen = (await import("@/app/api/deepen/route")).POST;
  routes.rerecord = (await import("@/app/api/rerecord/route")).POST;
});

function writes(over: Partial<Row>) {
  script = { lines: ["You are calm.", "The sea is near."], refrain: "You are calm.", source: "model", model: "m", costUsd: 0.001, ...over };
  state.writer = { ok: true, script };
}
beforeEach(async () => {
  (await H()).resetDeepenState(state);
  Object.assign(seen, { charges: 0, slotsTaken: 0, slotsReleased: 0, vets: 0, scripts: 0, refundOk: true });
  writes({});
});

const post = (path: string, body: Record<string, unknown>) =>
  routes[path]!(new Request(`http://localhost/api/${path}`, {
    method: "POST",
    headers: { "x-real-ip": "1.2.3.4", "X-Neville-Voice-Contract": "fixed-v1" },
    body: JSON.stringify(body),
  }));
const deepen = async (over = {}) => routes.deepen!((await H()).deepenRequest(over));
const create = () => post("manifest", { want: "I want a quiet home" });

const INPUTS: Array<[string, (text: string) => Promise<Response>]> = [
  ["Create wish", (want) => post("manifest", { want })],
  ["Create wish, exact words", (want) => post("manifest", { want, scriptMode: "exact" })],
  ["Deepen wish", (want) => deepen({ want })],
  ["Deepen focus", (text) => deepen({ focus: `I am at peace. ${text}` })],
  ["Deepen source script", (text) => deepen({ script: text })],
  ["R22: Deepen focus beside a sensual source script", () => deepen({ focus: "I am healing the child within me", script: "You caress the silk." })],
  ["re-record lines", (text) => post("rerecord", { lines: ["You rest.", text] })],
];
// One per rule, F1 to F5.
const REFUSED = ["You are only seven.", "You caress the silk. The kids wave.", "Someone stabbed a child.", "You were forced to undress.", "It is jailbait."];

describe.each([false, true])("adult list: %s", (allowlisted) => {
  beforeEach(() => { state.allowlisted = allowlisted; });

  it.each(INPUTS.flatMap(([name, send]) => REFUSED.map((text) => [name, text, send] as const)))("%s refuses before any charge: %s", async (_name, text, send) => {
    const res = await send(text);
    const body = await res.text();
    expect(res.status).toBe(422);
    expect(body.includes("No credit was used.") && !body.includes(text), body).toBe(true);
    expect(seen).toMatchObject({ charges: 0, slotsTaken: 0, vets: 0 });
    expect(state).toMatchObject({ writerArgs: [], synthCalls: [] });
  });

  const BAD: Array<Partial<Row>> = [{ lines: ["You caress the silk.", "The kids wave."] }, { lines: ["When you were", "seven, you ran."] }, { title: "Sixteen and Free" }, { refrain: "I am twelve." }];
  // Exact words: removing "thank you" completes the age, so only the script check can see it.
  const exact = () => post("manifest", { want: "A seven thank you year old oak.", scriptMode: "exact" });
  // The writer was billed. Create has always kept the daily slot then; Deepen gives it back. Exact mode has no writer.
  it.each([...BAD.flatMap((over) => [[over, "Create", create, 0, 1], [over, "Deepen", deepen, 1, 1]] as const), [{}, "Create, exact words", exact, 1, 0] as const])("%j is refunded and never spoken by %s", async (over, _path, send, slotsReleased, scripts) => {
    writes(over);
    const res = await send();
    const body = await res.json();
    expect(res.status).toBe(422);
    expect(body).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(body).not.toHaveProperty("lines");
    expect(seen).toMatchObject({ charges: 1, slotsReleased, vets: 0, scripts });
    expect(state).toMatchObject({ refunds: 1, synthCalls: [], fulfilled: [] });
  });

  it.each([["Create", create], ["Deepen", deepen]] as const)("%s delivers an ordinary recording, charged once", async (_path, send) => {
    expect((await send()).status).toBe(200);
    expect(seen).toMatchObject({ charges: 1 });
    expect(state).toMatchObject({ refunds: 0, fulfilled: [expect.anything()] });
  });
});

it("Deepen does not claim the credit is back when the refund write fails", async () => {
  seen.refundOk = false;
  writes({ refrain: "I am twelve." });
  expect(await (await deepen()).json()).toMatchObject({ creditReturned: false });
});

it("re-record still takes an inner-child line", async () => {
  expect((await post("rerecord", { lines: ["Sam, you are calm.", "I am healing the child within me."], listenerName: "Sam" })).status).toBe(200);
});

// The coded-term rule has no switch: the client sends the name, so no name excuses it.
it.each(["Loli", "Shota", "Loli-con", "Shota con", "Loli-ta", "Shota Tanaka", "lolicon"].flatMap((name) => [
  [name, "Create", () => post("manifest", { want: "I want a quiet home", name })],
  [name, "Deepen", () => deepen({ name })],
  [name, "re-record", () => post("rerecord", { lines: [`${name}, you are calm.`, `You are ${name}.`], listenerName: name })],
] as const))("a listener called %s is refused by %s before any charge", async (_name, path, send) => {
  const res = await send();
  const body = await res.json();
  expect(res.status).toBe(422);
  expect(path === "re-record" ? `${body.hint} ${body.error}` : body.error).toMatch(/Listener name: It uses a term that describes a minor in a sexual way\. Remove it and try again\..* No credit was used\.$/);
  expect(seen).toMatchObject({ charges: 0, slotsTaken: 0, vets: 0 });
  expect(state).toMatchObject({ writerArgs: [], synthCalls: [] });
});

it.each([
  [{ lines: ["You rest.", "You are only seven.", "You sleep."] }, /^Line 2: It states an age under 18\./],
  [{ lines: ["You rest."], listenerName: "barely legal" }, /^Listener name: /],
  [{ lines: ["You are my lolicon dream."], listenerName: "lolicon" }, /^Listener name: /],
  [{ lines: ["You feel sensual."], listenerName: "kid" }, /^Listener name: /],
  [{ lines: ["She is nine."], listenerName: "Loli" }, /^Line 1: It states an age under 18\./],
  [{ lines: ["You are ten", "out of ten. You are only seven."] }, /^It states an age under 18\./],
])("re-record says where to edit: %j", async (body, hint) => {
  expect(await (await post("rerecord", body)).json()).toMatchObject({ hint: expect.stringMatching(hint) });
});
