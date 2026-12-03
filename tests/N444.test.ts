// Acceptance tests for N444: pricing — $2.99 first recording (starter, 1 credit),
// $9.99 packs of 5 (pack5, 5 credits). Tim confirmed Q1 on 2026-12-03.
// Q2 (does the first recording count as one of the five?) is still open; N444-7 is omitted
// until Tim answers it.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

vi.mock("server-only", () => ({}));

let pg: PGlite;
let user: { id: string; name: string; email: string; image: null; emailVerified: boolean } | null;
const synth = vi.fn();
const takeSlot = vi.fn();
const release = vi.fn();

vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) =>
    pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));
vi.mock("@/lib/server/accounts", () => ({
  accountsEnabled: () => true,
  currentUser: async () => user,
}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k", OPENROUTER: "https://x" }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxWantChars: 280 },
  generationEnabled: () => true,
  takeSlot: (ip: string) => takeSlot(ip),
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));
vi.mock("@/lib/server/writer", () => ({
  writeScript: async () => ({ lines: ["I am at peace."], refrain: "r", source: "model", model: "m" }),
}));
vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "m", costUsd: 0 }) }));
vi.mock("@/lib/server/tts", () => ({ synthesize: (o: unknown) => synth(o) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));

const SECRET = "Bearer test-secret";
const alice = { id: "alice", name: "Alice", email: "alice@x.test", image: null as null, emailVerified: true };

const hook = (event: Record<string, unknown>) =>
  new Request("https://getneville.vercel.app/api/revenuecat/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: SECRET },
    body: JSON.stringify({ api_version: "1.0", event }),
  });

const callHook = async (req: Request) => (await import("@/app/api/revenuecat/webhook/route")).POST(req);

const callManifest = async () =>
  (await import("@/app/api/manifest/route")).POST(
    new Request("https://getneville.vercel.app/api/manifest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4" },
      body: JSON.stringify({ want: "I am calm", name: "Al" }),
    }),
  );

const balance = async (id: string) =>
  Number(
    (await pg.query<{ b: number }>(`select coalesce(sum(delta),0)::int as b from credit_ledger where user_id = $1`, [id])).rows[0].b,
  );

const ledgerRows = async (id: string) =>
  (await pg.query<{ delta: number; product_id: string | null }>(`select delta, product_id from credit_ledger where user_id = $1 order by id`, [id])).rows;

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("REVENUECAT_WEBHOOK_AUTH", SECRET);
  vi.stubEnv("PAYWALL_ENABLED", "true");
  vi.stubEnv("REVENUECAT_ACCEPT_SANDBOX", "true");
  vi.stubEnv("UNLIMITED_USER_EMAILS", "");
  vi.stubEnv("UNLIMITED_USER_IDS", "");
  pg = new PGlite();
  await runMigrations(
    { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'Alice', 'alice@x.test', true)`);
  user = { ...alice };
  synth.mockReset();
  synth.mockResolvedValue({ ok: true, audio: new Uint8Array([1, 2, 3]), mime: "audio/wav", sentChars: 10, speedApplied: true, pauseMs: 0 });
  takeSlot.mockReset();
  takeSlot.mockResolvedValue({ refusal: null, release });
  release.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

// N444-1
describe("N444-1: paywall enforcement", () => {
  it("returns 402 when PAYWALL_ENABLED=true and the user has zero credits", async () => {
    // The free credit is given on first manifest call; exhaust it first.
    await callManifest(); // spends the free credit
    const res = await callManifest();
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: "no_credits" });
    expect(synth).toHaveBeenCalledTimes(1); // only the first call reached synthesis
  });
});

// N444-2
describe("N444-2: starter NON_RENEWING_PURCHASE grants exactly 1 credit", () => {
  it("adds delta=1 with product_id='starter' for a NON_RENEWING_PURCHASE event", async () => {
    const res = await callHook(
      hook({ id: "evt-s1", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "starter", environment: "PRODUCTION" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "granted" });
    const rows = await ledgerRows("alice");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ delta: 1, product_id: "starter" });
  });
});

// N444-3
describe("N444-3: starter is non-consumable (idempotency)", () => {
  it("adds zero rows when the same starter event is re-sent", async () => {
    await callHook(hook({ id: "evt-s1", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "starter", environment: "PRODUCTION" }));
    await callHook(hook({ id: "evt-s1", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "starter", environment: "PRODUCTION" }));
    expect(await balance("alice")).toBe(1); // still exactly 1
    const rows = await ledgerRows("alice");
    expect(rows).toHaveLength(1); // second event is a no-op
  });

  it("adds zero rows when a second starter event arrives with a different id (once-per-account guard)", async () => {
    await callHook(hook({ id: "evt-s1", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "starter", environment: "PRODUCTION" }));
    const res = await callHook(hook({ id: "evt-s2", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "starter", environment: "PRODUCTION" }));
    expect(await res.json()).toMatchObject({ status: "already_owned" });
    expect(await balance("alice")).toBe(1);
  });
});

// N444-4
describe("N444-4: starter credit is consumed on successful generation", () => {
  it("balance drops to 0 after one manifest call when the user holds exactly 1 starter credit", async () => {
    await callHook(hook({ id: "evt-s1", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "starter", environment: "PRODUCTION" }));
    // The free credit is also given on first manifest call. Exhaust it so only the purchased credit is left.
    await callManifest(); // spends the free credit
    expect(await balance("alice")).toBe(1); // starter credit still intact
    const res = await callManifest(); // spends the starter credit
    expect(res.status).toBe(200);
    expect(await balance("alice")).toBe(0);
    const blocked = await callManifest();
    expect(blocked.status).toBe(402);
  });
});

// N444-5
describe("N444-5: pack5 NON_RENEWING_PURCHASE grants exactly 5 credits", () => {
  it("adds delta=5 with product_id='pack5'", async () => {
    const res = await callHook(
      hook({ id: "evt-p1", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "pack5", environment: "PRODUCTION" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "granted" });
    const rows = await ledgerRows("alice");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ delta: 5, product_id: "pack5" });
  });
});

// N444-6
describe("N444-6: pack5 is consumable and repeatable", () => {
  it("grants a second pack5 with a new source_id, adding another 5 credits", async () => {
    await callHook(hook({ id: "evt-p1", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "pack5", environment: "PRODUCTION" }));
    const res = await callHook(hook({ id: "evt-p2", type: "NON_RENEWING_PURCHASE", app_user_id: "alice", product_id: "pack5", environment: "PRODUCTION" }));
    expect(await res.json()).toMatchObject({ ok: true, status: "granted" });
    expect(await balance("alice")).toBe(10); // 5 + 5
  });
});
