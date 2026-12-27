/**
 * Deepen minimal fix, issue #540 (also #726, #903): the panel, the route, the writer and the credit
 * ledger run for real. Only the provider, the voice and Blob storage are stubbed.
 * C2 (the wait screen) is in e2e/tests/acceptance-902-deepening-layout.spec.ts.
 */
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
import type * as Credits from "@/lib/credits";
import type * as Limits from "@/lib/server/limits";

// @ts-expect-error global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ adult: false, voiceOk: true }));
let pg: PGlite;
vi.mock("server-only", () => ({}));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));
vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) => pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));
vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  accountsEnabled: () => true,
  currentUser: async () => ({ id: "alice", name: "Alice", email: "alice@x.test", image: null, emailVerified: true }),
}));
vi.mock("@/lib/credits", async (orig) => ({ ...(await orig<typeof Credits>()), paywallEnabled: () => true, isUnlimited: () => false, isFilterRelaxed: () => false }));
vi.mock("@/lib/server/limits", async (orig) => ({ ...(await orig<typeof Limits>()), takeSlot: async () => null, underCeiling: async () => ({ ok: true, usage: 0 }) }));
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

const WISH = "a small house by the sea";
const LINES = [
  "You turn the brass key in the blue door.", "The hallway smells of cedar and fresh bread.", "Your boots rest beside the wicker basket.",
  "You carry warm tea to the garden bench.", "Bees drift over the rosemary by the wall.", "Your shoulders soften in the late sun.",
  "A neighbour waves from the orchard gate.", "You breathe in, and this home is yours.",
];
const SCRIPT = LINES.join(" ");
const M: Manifestation = {
  id: "m1", title: "I am home", want: WISH, firstName: "Al", lines: LINES, voiceId: "gemini-algieba", voiceName: "Algieba",
  hasAudio: true, createdAt: 1, updatedAt: 1,
};
/** `count` nine-word lines; a 3-minute Deepen aims for 360 words. */
const reply = (count: number) => Array<string>(count).fill("You see dawn light softly falling across the floor.").join("\n");

let writerCalls: string[];
let provider: () => Response;
const said = (content: string) => () => Response.json({ choices: [{ message: { content } }], usage: { cost: 0.01 } });
const post = (attemptId: string) => POST(new Request("https://x.test/api/deepen", {
  method: "POST", headers: { "content-type": "application/json", "x-attempt-id": attemptId },
  body: JSON.stringify({ parentId: "m1", want: SCRIPT, focus: "I am home", name: "Al", voiceId: "gemini-algieba", durationMinutes: 3 }),
}));
const ledger = async () => (await pg.query<{ reason: string; delta: number }>(`select reason, delta from credit_ledger where reason <> 'free' order by id`)).rows;

beforeAll(async () => {
  pg = new PGlite();
  await runMigrations(
    { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"), () => undefined,
  );
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'Alice', 'alice@x.test', true)`);
});
beforeEach(async () => {
  Object.assign(state, { adult: false, voiceOk: true });
  writerCalls = [];
  provider = said(reply(40));
  await pg.query(`delete from credit_ledger`);
  await pg.query(`insert into credit_ledger (user_id, delta, reason, once_key) values ('alice', 10, 'free', 'free')`);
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
  it("C1: the writer receives the recording's current script, not the original wish", async () => {
    provider = said(reply(60));
    const { save } = await deepenFromPanel();
    expect(writerCalls[0]).toContain(SCRIPT);
    expect(writerCalls[0]).not.toContain(WISH);
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ want: WISH, parentId: "m1" }), expect.anything());
  });

  it.each([
    ["a good reply", false, said(reply(40)), 200],
    ["a good reply on the adult list", true, said(reply(40)), 200],
    ["a reply under the target but over half of it", true, said(reply(21)), 200],
    ["a reply over the target", false, said(reply(60)), 200],
    ["a reply under half the target", true, said(reply(12)), 422],
    ["an outage", true, () => new Response("{}", { status: 503 }), 503],
  ] as const)("C3: one writer call for %s", async (_name, adult, answer, status) => {
    state.adult = adult;
    provider = answer;
    const res = await post("c3");
    expect(res.status).toBe(status);
    expect(writerCalls).toHaveLength(1);
  });

  it("C4: a writer failure offers a retry, returns no recording and costs nothing", async () => {
    provider = () => new Response("{}", { status: 503 });
    const { save, text } = await deepenFromPanel();
    expect(writerCalls).toHaveLength(1);
    expect(text).toContain("Try again");
    expect(text).toContain("No credit was used.");
    expect(save).not.toHaveBeenCalled();
    expect(await ledger()).toEqual([{ reason: "spend", delta: -1 }, { reason: "refund", delta: 1 }]);
  });

  it("C5: a charged attempt whose voice fails is refunded once, also when it is sent again", async () => {
    state.voiceOk = false;
    expect((await post("c5")).status).toBe(502);
    expect((await post("c5")).status).toBe(409);
    expect(await ledger()).toEqual([{ reason: "spend", delta: -1 }, { reason: "refund", delta: 1 }]);
  });

  it("C6: a long script comes back in lines the account library accepts, with every word and its timing", async () => {
    provider = said(reply(45));
    const res = await post("c6");
    const lines = JSON.parse(res.headers.get("X-Script-Lines") ?? "[]") as string[];
    expect(cleanManifestation({ ...M, lines }, "v1")?.lines).toEqual(lines);
    expect(lines.join(" ")).toBe(`${reply(45).replaceAll("\n", " ")} It is done.`);
    const starts = JSON.parse(res.headers.get("X-Line-Starts") ?? "[]") as number[];
    const ends = JSON.parse(res.headers.get("X-Line-Ends") ?? "[]") as number[];
    expect([starts.length, ends.length]).toEqual([lines.length, lines.length]);
    expect([starts[0], starts[1], ends[0], ends.at(-1)]).toEqual([0, 2 / 46, 2 / 46, 1]);
  });
});
