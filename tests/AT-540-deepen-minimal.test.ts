// Deepen minimal fix, issue #540 (also #726, #903). The panel, route, writer and credit ledger are real; the provider
// and the voice are stubbed. C2 (the wait screen) is in e2e/tests/acceptance-902-deepening-layout.spec.ts.
import path from "node:path";
import React from "react";
import { PGlite } from "@electric-sql/pglite";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { POST } from "@/app/api/deepen/route";
import { DeepenPanel } from "@/app/components/DeepenPanel";
import { cleanManifestation } from "@/lib/server/libraryDb";
import type { Manifestation } from "@/lib/library/model";
import type { LibraryStore } from "@/lib/library/store";

// @ts-expect-error global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ adult: false, voiceOk: true }));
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
vi.mock("@/lib/adult/tier", () => ({ isAdultTierUser: () => state.adult }));
vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "vet", costUsd: 0, explicit: false }) }));
vi.mock("@/lib/server/openrouter", () => ({ OPENROUTER: "https://provider.test", apiKey: () => "k" }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/tts", () => ({
  synthesize: async ({ lines }: { lines: string[] }) => state.voiceOk
    ? { ok: true, audio: new ArrayBuffer(8), mime: "audio/wav", sentChars: 1, starts: lines.map((_, i) => i / lines.length), lineEnds: lines.map((_, i) => (i + 1) / lines.length) }
    : { ok: false, status: 502, message: "voice down" },
}));

const PARENT_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const WISH = "a small house by the sea";
// Everyday narration that adultGate, tuned for a short wish, refuses line by line.
const LINES = [
  "You hear your children laughing in the garden.", "A boy rides past your window and waves.",
  "Nothing is forced, you move easily.", "Your shoulders unwind, and the old wound is healed.",
];
const SCRIPT = LINES.join(" ");
const M: Manifestation = {
  id: PARENT_ID, title: "I am home", want: WISH, firstName: "Al", lines: LINES, voiceId: "gemini-algieba", voiceName: "Algieba",
  hasAudio: true, createdAt: 1, updatedAt: 1,
};
/** `count` nine-word lines; a 3-minute Deepen aims for 360 words. */
const reply = (count: number) => Array<string>(count).fill("You see dawn light softly falling across the floor.").join("\n");

let writerCalls: string[], provider: () => Response;
const said = (content: string) => () => Response.json({ choices: [{ message: { content } }], usage: { cost: 0.01 } });
const down = () => new Response("{}", { status: 503 });
const post = (attemptId: string, input: { want?: string; script?: string; durationMinutes?: number } = {}) => POST(new Request("https://x.test/api/deepen", {
  method: "POST", headers: { "x-attempt-id": attemptId }, body: JSON.stringify({ parentId: PARENT_ID, want: WISH, script: SCRIPT, focus: "I am home", name: "Al", voiceId: "gemini-algieba", durationMinutes: 3, ...input }),
}));
const ledger = async () => (await pg.query<{ reason: string; delta: number }>(`select reason, delta from credit_ledger where reason <> 'free' order by id`)).rows;

beforeAll(async () => {
  pg = new PGlite();
  const db = { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) };
  await runMigrations(db, path.join(process.cwd(), "db", "migrations"), () => undefined);
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'Alice', 'alice@x.test', true)`);
});
beforeEach(async () => {
  Object.assign(state, { adult: false, voiceOk: true });
  writerCalls = [];
  provider = said(reply(40));
  await pg.exec(`delete from credit_ledger; insert into credit_ledger (user_id, delta, reason, once_key) values ('alice', 10, 'free', 'free')`);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/deepen") return POST(new Request(`https://x.test${url}`, init));
    if (url.endsWith("/models")) return Response.json({ data: [] });
    writerCalls.push(String(init?.body));
    return provider();
  });
});
afterEach(() => vi.unstubAllGlobals());

async function deepenFromPanel() {
  const save = vi.fn(async (_m: Manifestation) => undefined);
  let root!: ReactTestRenderer;
  const press = (label: string) => act(async () => { root.root.findAll((n) => n.type === "button" && n.children.join("") === label)[0].props.onClick(); });
  act(() => { root = create(React.createElement(DeepenPanel, { m: M, store: { kind: "account", saveManifestation: save } as unknown as LibraryStore })); });
  await press("Deepen this recording");
  await press("Create");
  await vi.waitFor(async () => { await act(async () => undefined); expect(JSON.stringify(root.toJSON())).not.toContain("Creating…"); }, 5000);
  return { save, text: JSON.stringify(root.toJSON()) };
}

describe("AT-540 minimal Deepen", () => {
  it.each([false, true])("C1: the writer receives the ordinary current script, not the wish, and no wish gate refuses it (adult list: %s)", async (adult) => {
    state.adult = adult;
    provider = said(reply(60));
    const { save } = await deepenFromPanel();
    expect(writerCalls[0]).toContain(SCRIPT);
    expect(writerCalls[0]).not.toContain(WISH);
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ want: WISH, parentId: PARENT_ID }), expect.anything());
  });

  it.each([
    ["a reply over half the target, on the adult list", true, said(reply(21)), 200],
    ["a reply over the target", false, said(reply(60)), 200],
    ["a refusal written as prose", true, said("I can't write that.\nPlease ask for something else."), 422],
    ["an outage", true, () => new Response("{}", { status: 503 }), 503],
  ] as const)("C3: one writer call for %s", async (_name, adult, answer, status) => {
    state.adult = adult;
    provider = answer;
    expect((await post("c3")).status).toBe(status);
    expect(writerCalls).toHaveLength(1);
  });

  it("C4: a writer failure offers a retry, returns no recording and costs nothing", async () => {
    provider = () => new Response("{}", { status: 503 });
    const { save, text } = await deepenFromPanel();
    expect(text).toContain("Try again");
    expect(text).toContain("No credit was used.");
    expect(save).not.toHaveBeenCalled();
    expect(await ledger()).toEqual([{ reason: "spend", delta: -1 }, { reason: "refund", delta: 1 }]);
  });

  it.each([
    ["the first call fails", [down], 503, 1],
    ["the continuation fails", [said(reply(25)), down], 503, 2],
    ["the continuation times out", [said(reply(25)), () => { throw new DOMException("late", "TimeoutError"); }], 503, 2],
    ["the provider refuses the continuation", [said(reply(25)), () => Response.json({ choices: [{ finish_reason: "content_filter" }] })], 422, 2],
    ["the continuation is too short as well", [said(reply(25)), said(reply(3))], 422, 2],
  ] as const)("#936: when %s, a 5-minute Deepen is refunded once, also when it is sent again", async (_name, answers, status, calls) => {
    provider = () => answers[writerCalls.length - 1]();
    expect((await post("r936", { durationMinutes: 5 })).status).toBe(status);
    expect((await post("r936", { durationMinutes: 5 })).status).toBe(409);
    expect(writerCalls).toHaveLength(calls);
    expect(await ledger()).toEqual([{ reason: "spend", delta: -1 }, { reason: "refund", delta: 1 }]);
  });

  it.each([
    ["an explicit word", "You stand naked in the warm rain."],
    ["a sensual word beside a child", "You feel a caress of wind.\nThe children laugh."],
    ["a sensual word beside a daughter", "Your daughter watches you make love."],
    ["a sensual word beside grandkids", "Your grandkids watch you make love."],
  ])("#1025: %s on a standard account is refunded once, also when it is sent again", async (_name, lines) => {
    provider = said(`${reply(45)}\n${lines}`);
    expect((await post("r1025")).status).toBe(503);
    expect((await post("r1025")).status).toBe(409);
    expect(writerCalls).toHaveLength(1);
    expect(await ledger()).toEqual([{ reason: "spend", delta: -1 }, { reason: "refund", delta: 1 }]);
  });

  it("C5: a charged attempt whose voice fails is refunded once, also when it is sent again", async () => {
    state.voiceOk = false;
    expect((await post("c5")).status).toBe(502);
    expect((await post("c5")).status).toBe(409);
    expect(await ledger()).toEqual([{ reason: "spend", delta: -1 }, { reason: "refund", delta: 1 }]);
  });

  it.each([{ script: "Your friend is sixteen years old." }, { want: "a boy rides past" }])("C7: %o is still refused, unwritten and free", async (input) => {
    expect((await post("c7", input)).status).toBe(422);
    expect(writerCalls).toHaveLength(0);
    expect((await ledger()).reduce((sum, r) => sum + r.delta, 0)).toBe(0);
  });

  it("C6: a long script comes back in lines the account library accepts, with every word and its timing", async () => {
    provider = said(reply(45));
    const res = await post("c6");
    const [lines, starts, ends] = ["X-Script-Lines", "X-Line-Starts", "X-Line-Ends"].map((h) => JSON.parse(res.headers.get(h) ?? "[]"));
    expect(cleanManifestation({ ...M, lines }, "v1")?.lines).toEqual(lines);
    expect(lines.join(" ")).toBe(`${reply(45).replaceAll("\n", " ")} It is done.`);
    expect([starts.length, ends.length]).toEqual([lines.length, lines.length]);
    expect([starts[0], starts[1], ends[0], ends.at(-1)]).toEqual([0, 2 / 46, 2 / 46, 1]);
  });
});
