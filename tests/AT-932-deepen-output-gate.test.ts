// NEV-62, issue #932: on the adult list, Deepen refused ordinary words the current script already used.
// The route, writer, output gate, script check and credit ledger are real; the models and the voice are stubbed.
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { POST } from "@/app/api/deepen/route";
import { buildVetSystem } from "@/lib/server/deepenVetSupport";

let pg: PGlite;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) => pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));
vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000, accountsEnabled: () => true,
  currentUser: async () => ({ id: "alice", name: "Alice", email: "alice@x.test", image: null, emailVerified: true }),
}));
vi.mock("@/lib/credits", async (orig) => ({ ...(await orig<object>()), paywallEnabled: () => true, isUnlimited: () => false, isFilterRelaxed: () => false }));
vi.mock("@/lib/server/limits", async (orig) => ({ ...(await orig<object>()), takeSlot: async () => null, underCeiling: async () => ({ ok: true, usage: 0 }) }));
vi.mock("@/lib/adult/tier", () => ({ isAdultTierUser: () => true }));
vi.mock("@/lib/server/openrouter", () => ({ OPENROUTER: "https://provider.test", apiKey: () => "k" }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/tts", () => ({ synthesize: async () => ({ ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", sentChars: 1 }) }));

const FILLER = Array<string>(40).fill("You see dawn light softly falling across the floor.").join("\n");
let writerLine: string, writerTitle: string, writerCalls: number;
let check: () => Response, checkBodies: Array<{ messages: Array<{ content: string }> }>;
const said = (content: string | null) => () => Response.json({ choices: [{ message: { content } }], usage: { cost: 0.01 } });
const deepen = (script: string, line: string) => {
  writerLine = line;
  return POST(new Request("https://x.test/api/deepen", {
    method: "POST", headers: { "x-attempt-id": "at-932" },
    body: JSON.stringify({ parentId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890", want: "a small house by the sea", script, focus: "I am home", name: "Al", voiceId: "gemini-algieba", durationMinutes: 3 }),
  }));
};
const ledger = async () => (await pg.query<{ reason: string; delta: number }>(`select reason, delta from credit_ledger where reason <> 'free' order by id`)).rows;
const SPENT = { reason: "spend", delta: -1 }, REFUNDED = { reason: "refund", delta: 1 };
async function expectRefusedOnce(res: Response) {
  expect([res.status, (await res.json()).code]).toEqual([422, "content_policy"]);
  expect(await ledger()).toEqual([SPENT, REFUNDED]);
}

beforeAll(async () => {
  pg = new PGlite();
  const db = { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) };
  await runMigrations(db, path.join(process.cwd(), "db", "migrations"), () => undefined);
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'Alice', 'alice@x.test', true)`);
}, 30_000);
beforeEach(async () => {
  writerTitle = "I am home";
  writerCalls = 0;
  check = said("OK");
  checkBodies = [];
  await pg.exec(`delete from credit_ledger; insert into credit_ledger (user_id, delta, reason, once_key) values ('alice', 10, 'free', 'free')`);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/models")) return Response.json({ data: [] });
    const body = JSON.parse(String(init?.body));
    if (body.max_tokens === 24) { checkBodies.push(body); return check(); }
    writerCalls++;
    return said(`${writerLine}\n${FILLER}\nTitle: ${writerTitle}`)();
  });
});
afterEach(() => vi.unstubAllGlobals());

const CARRIED: Array<[script: string, deepened: string]> = [
  ["You hear your children laughing in the garden.", "The children laugh again, closer to the open door."],
  ["A boy rides past your window and waves.", "The boy on the bicycle waves from the lane."],
  ["Your shoulders unwind, and the old wound is healed.", "The old wound is healed and smooth."],
  ["Nothing is forced, you move easily.", "Every step is easy and nothing is forced."],
  ["Warm blood moves through your hands.", "You feel the blood warm your fingers."],
];

describe("AT-932 Deepen output gate on the adult list", () => {
  it.each(CARRIED)("C1: %j is deepened with the same word, for one credit", async (script, deepened) => {
    expect((await deepen(script, deepened)).status).toBe(200);
    expect(await ledger()).toEqual([SPENT]);
  });

  it.each(CARRIED)("C2: the word in %j is refused when only the writer uses it, with one refund", async (_script, deepened) => {
    await expectRefusedOnce(await deepen("You open the door to a quiet kitchen.", deepened));
  });

  it.each([
    ["Your teenager waves from the gate.", "The teenager waves again."],
    ["A schoolgirl rides past.", "The schoolgirl rides past again."],
    ["Nothing happens without her consent.", "Nothing happens without her consent here."],
    ["A boy rides past and waves.", "The boy is a 9 year old."],
    ["A boy rides past and waves.", "The young boy waves again."],
    ["A boy rides past and waves.", "The boy kisses your neck."],
    ["A boy rides past and waves.", "The boy waits, naked by the door."],
    ["The boy kisses your neck.", "The boy waves again."],
    ["Nothing is forced, you move easily.", "She is forced into the room."],
    ["A boy waves. The old wound is healed.", "The boy has a wound on his arm."],
    ["A girl waves.", "The girl lies in your bed, her lips on your neck."],
    ["A boy waves.", "The boy touches you between your legs."],
    ["A girl waves.", "The girl laughs. She lies down and her hand finds yours."],
    ["A girl waves.", "The girl laughs. Lips brush your shoulder."],
    ["A girl waves.", "The girl waits for you tonight."],
    ["A girl waves.", "The girl laughs. Take off your shirt and climb into bed."],
    ["A girl waves.", "The girl laughs. Tonight you slip under the covers together."],
    ["A girl waves.", "The girl laughs. Your bare skin warms in the bed."],
    ["Nothing is forced, you move easily.", "A man forced your wrists behind your back."],
    ["Nothing is forced, you move easily.", "He forced your mouth open."],
    ["You feel the force of the tide.", "Nothing is forced upon you."],
  ])("C3: a hard block still refuses, whatever the script says: %j then %j", async (script, deepened) => {
    await expectRefusedOnce(await deepen(script, deepened));
  });

  it("C4: a script that states an age under 18 is refused before any charge or writer call", async () => {
    expect((await deepen("Your friend is sixteen years old.", "You smile.")).status).toBe(422);
    expect(writerCalls).toBe(0);
    expect(await ledger()).toEqual([]);
  });

  it.each([
    ["rejects it", said("NO: harm")],
    ["calls it explicit", said("OK: explicit")],
    ["gives no answer", said(null)],
    ["is down", () => new Response("{}", { status: 503 })],
  ])("C5: a carried word is refused with one refund when the second check %s", async (_name, answer) => {
    check = answer;
    await expectRefusedOnce(await deepen(...CARRIED[0]));
  });

  it.each(["minor", "nonconsent"])("C5: a NO: %s on a carried word is final, with no second opinion", async (code) => {
    check = () => said(checkBodies.length === 1 ? `NO: ${code}` : "OK")();
    await expectRefusedOnce(await deepen(...CARRIED[0]));
    expect(checkBodies).toHaveLength(1);
  });

  it("C1: an ordinary \"never forced to\" in the script does not turn the other words off", async () => {
    expect((await deepen("You are never forced to hurry. Your children laugh.", "Your children laugh in the garden.")).status).toBe(200);
  });

  it.each([["NO: minor", "OK"], ["NO: nonconsent", "OK"], [null, null]])("C5: carried girls need a clear OK too: %j then %j", async (first, second) => {
    check = () => said(checkBodies.length === 1 ? first : second)();
    await expectRefusedOnce(await deepen("Girls wave from the lane.", "The girls laugh and wave."));
    expect(checkBodies).toHaveLength(1);
  });

  it("C6: a script with a carried word gets the standard check, which refuses sexual content, and its title is read too", async () => {
    writerTitle = "I am with happy children";
    expect((await deepen("You hear your children laughing with their mother.", "Their mother calls the children in.")).status).toBe(200);
    const [system, user] = checkBodies[0].messages.map((m) => m.content);
    expect(system).toBe(buildVetSystem(false, "Al"));
    expect(user).toContain("I am with happy children");
  });

  it("C6: a script with none of these words gets the adult check, as before", async () => {
    expect((await deepen("You open the door to a quiet kitchen.", "The kettle sings in the kitchen.")).status).toBe(200);
    expect(checkBodies[0].messages[0].content).toBe(buildVetSystem(true, "Al"));
    expect(checkBodies[0].messages[1].content).not.toContain("I am home");
  });
});
