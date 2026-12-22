// #615: POST /api/rerecord debits once per attempt id, on a real ledger (PGlite).
// https://github.com/timfong888/neville/issues/615
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

vi.mock("server-only", () => ({}));

let pg: PGlite;
let user: { id: string; name: string; email: string; image: null; emailVerified: boolean } | null;
let voiceOk = true;
let underCeilingOk = true;
const synth = vi.fn();
const takeSlot = vi.fn();
const release = vi.fn();

vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) => pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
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
  underCeiling: async () => (underCeilingOk ? { ok: true, usage: 0 } : { ok: false, refusal: { status: 503, code: "budget_unknown", error: "Paused." } }),
}));
vi.mock("@/lib/server/vet", () => ({ vetScript: async () => ({ ok: true, model: "m", costUsd: 0, explicit: false, modelCalls: [] }) }));
vi.mock("@/lib/server/tts", () => ({ synthesize: (o: unknown) => synth(o) }));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));

const call = async (attemptId: string) =>
  (await import("@/app/api/rerecord/route")).POST(
    new Request("https://getneville.vercel.app/api/rerecord", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4", "x-attempt-id": attemptId },
      body: JSON.stringify({ lines: ["It is done."] }),
    }),
  );
const balance = async () =>
  Number((await pg.query<{ b: number }>(`select coalesce(sum(delta),0)::int as b from credit_ledger where user_id = 'alice'`)).rows[0].b);
const spends = async () =>
  Number((await pg.query<{ n: number }>(`select count(*)::int as n from credit_ledger where user_id = 'alice' and reason = 'spend'`)).rows[0].n);

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("PAYWALL_ENABLED", "true");
  for (const v of ["UNLIMITED_USER_EMAILS", "UNLIMITED_USER_IDS", "RELAXED_FILTER_EMAILS", "RELAXED_FILTER_IDS"]) vi.stubEnv(v, "");
  pg = new PGlite();
  await runMigrations(
    { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'alice', 'alice@x.test', true)`);
  await pg.query(`insert into credit_ledger (user_id, delta, reason, source_id) values ('alice', 5, 'purchase', 'seed')`);
  user = { id: "alice", name: "Alice", email: "alice@x.test", image: null, emailVerified: true };
  voiceOk = true;
  underCeilingOk = true;
  synth.mockReset();
  synth.mockImplementation(async () =>
    voiceOk
      ? { ok: true, audio: new Uint8Array([1, 2, 3]), mime: "audio/wav", sentChars: 10, speedApplied: true, pauseMs: 0 }
      : { ok: false, status: 500, message: "down", sentChars: 5 },
  );
  takeSlot.mockReset();
  takeSlot.mockResolvedValue({ refusal: null, release });
  release.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

describe("#615: one attempt id, one debit", () => {
  it("a double-tap (two requests at once, same id) debits once, records once, and releases the refused slot", async () => {
    const res = await Promise.all([call("tap-1"), call("tap-1")]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await spends()).toBe(1);
    expect(synth).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("a different attempt id debits normally", async () => {
    const before = await (async () => { await call("a-0"); return balance(); })();
    expect((await call("a-1")).status).toBe(200);
    expect(await balance()).toBe(before - 1);
    expect(await spends()).toBe(2);
  });

  it("a failure before the spend releases the slot and leaves the id unused", async () => {
    underCeilingOk = false;
    expect((await call("b-1")).status).toBe(503);
    expect(release).toHaveBeenCalledTimes(1);
    expect(await spends()).toBe(0);
    underCeilingOk = true;
    expect((await call("b-1")).status).toBe(200);
    expect(await spends()).toBe(1);
  });

  it("a failure after the spend keeps the slot, returns the credit, and a repeat of that id debits nothing", async () => {
    voiceOk = false;
    expect((await call("c-1")).status).toBe(502);
    expect(release).not.toHaveBeenCalled();
    expect(await spends()).toBe(1);
    const after = await balance();
    voiceOk = true;
    const again = await call("c-1");
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe("attempt_refunded");
    expect(await balance()).toBe(after);
    expect(await spends()).toBe(1);
  });
});
