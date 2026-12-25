// The free-catalog flow uses the real save route, share route, SQL and share control.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Manifestation } from "@/lib/library/model";
import { PUT } from "@/app/api/library/manifestations/[id]/route";
import { GET, POST } from "@/app/api/share/route";
import SharePanel from "@/app/components/SharePanel";
import { getShare } from "@/lib/server/shareDb";

const { creator, listener } = vi.hoisted(() => ({ creator: crypto.randomUUID(), listener: crypto.randomUUID() }));
const origin = "https://catalog.test";
const pg = new PGlite();
const withTx = <T,>(fn: (db: Transaction) => Promise<T>) => pg.transaction(fn);
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ dbConfigured: () => true, getPool: () => pg, withTx: (fn: (db: Transaction) => Promise<unknown>) => withTx(fn) }));
vi.mock("@/lib/server/accounts", () => ({
  PRIMARY_ORIGIN: "https://catalog.test", LEGACY_ORIGINS: [],
  accountsEnabled: () => true,
  currentUser: async (req: Request) => ({ id: req.headers.get("x-test-user") }),
  withTx: (fn: (db: Transaction) => Promise<unknown>) => withTx(fn),
  MAX_AUDIO_BYTES: 1024, MAX_STORED_AUDIO_BYTES: 1024,
  audioType: async () => "audio/wav",
  reserveAudioKey: async (id: string) => `audio/${id}/${randomUUID()}.wav`,
  storeAudio: async (key: string) => ({ key, mime: "audio/wav" }),
  purgeAudio: async () => undefined,
}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "test", OPENROUTER: "https://moderation.test" }));
vi.mock("@/lib/server/limits", () => ({ LIMITS: { maxScriptChars: 800 }, generationEnabled: () => true, underCeiling: async () => ({ ok: true }) }));
vi.mock("@/lib/server/writer", () => ({ vetModels: async () => ["test/check"] }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined }));

beforeAll(async () => {
  for (const migration of ["001_accounts_and_library", "002_share_links", "005_variation_parent", "007_edit_count", "008_edit_events", "009_manifestation_tone", "010_rendition_timing"]) {
    await pg.exec(readFileSync(`db/migrations/${migration}.sql`, "utf8"));
  }
  for (const id of [creator, listener]) {
    await pg.query(`insert into "user" (id, name, email, "emailVerified") values ($1, 'Test', $1 || '@test.invalid', true)`, [id]);
  }
}, 30_000);
afterAll(async () => { await pg.close(); });
beforeEach(() => {
  vi.stubEnv("APP_CREATOR_USER_IDS", ` ${creator} `);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function item(): Manifestation {
  const now = Date.now();
  return { id: randomUUID(), title: "Rest", want: "I am rested", lines: ["You feel rested."], firstName: "", voiceId: "v", voiceName: "Voice", hasAudio: true, createdAt: now, updatedAt: now };
}

async function save(m: Manifestation, user: string, { offerFree, audio }: { offerFree: boolean; audio: boolean }) {
  const form = new FormData();
  form.set("meta", JSON.stringify({ ...m, is_library: true })); // A raw metadata field never grants eligibility.
  if (offerFree) form.set("offerFree", "1");
  if (audio) form.set("audio", new Blob(["fixture"], { type: "audio/wav" }), "recording.wav");
  const res = await PUT(new Request(`${origin}/api/library/manifestations/${m.id}`, {
    method: "PUT", headers: { origin, "x-test-user": user }, body: form,
  }), { params: Promise.resolve({ id: m.id }) });
  expect(res.status).toBe(200);
}

const links = (m: Manifestation, user: string) => GET(new Request(`${origin}/api/share?manifestation=${m.id}`, { headers: { "x-test-user": user } }));
const share = (m: Manifestation, user: string) => POST(new Request(`${origin}/api/share`, {
  method: "POST", headers: { origin, "x-test-user": user, "content-type": "application/json" }, body: JSON.stringify({ manifestationId: m.id }),
}));

it("offers a link only for a recorded free AppCreator save and hides it for user-made items", async () => {
  const free = item(), personal = item(), privateCreatorItem = item(), scriptOnly = item();
  await save(free, creator, { offerFree: true, audio: true });
  await save(personal, listener, { offerFree: true, audio: true });
  await save(privateCreatorItem, creator, { offerFree: false, audio: true });
  await save(scriptOnly, creator, { offerFree: true, audio: false });

  const check = vi.fn(() => Response.json({ choices: [{ message: { content: "OK" } }] }));
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === `/api/share?manifestation=${personal.id}`) return links(personal, listener);
    if (url === `/api/share?manifestation=${free.id}`) return links(free, creator);
    return check();
  });
  for (const [m, visible] of [[personal, false], [free, true]] as const) {
    let panel!: ReactTestRenderer;
    await act(async () => { panel = create(createElement(SharePanel, { m, fromDevice: false })); });
    try {
      const buttons = panel.root.findAllByType("button").map((button) => button.children.join(""));
      expect(buttons.includes("Share publicly")).toBe(visible);
    } finally {
      await act(async () => { panel.unmount(); });
    }
  }

  for (const [m, user] of [[personal, listener], [privateCreatorItem, creator], [scriptOnly, creator]] as const) {
    const res = await share(m, user);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "not_library", error: expect.stringContaining("Only free library content") });
  }
  expect(check).not.toHaveBeenCalled();
  const response = await share(free, creator);
  expect(response.status).toBe(200);
  const { id } = await response.json();
  expect(await getShare(pg, id)).toMatchObject({ title: free.title, lines: free.lines });
  expect(check).toHaveBeenCalledOnce();
});

it("clears eligibility on an ordinary replacement and does not opt in without configuration", async () => {
  const free = item();
  await save(free, creator, { offerFree: true, audio: true });
  expect(await (await links(free, creator)).json()).toMatchObject({ eligible: true });
  await save({ ...free, lines: ["Private replacement."] }, creator, { offerFree: false, audio: true });
  expect(await (await links(free, creator)).json()).toMatchObject({ eligible: false });
  vi.stubEnv("APP_CREATOR_USER_IDS", undefined);
  await save(free, creator, { offerFree: true, audio: true });
  expect(await (await links(free, creator)).json()).toMatchObject({ eligible: false });
});
