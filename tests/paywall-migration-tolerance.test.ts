// Regression for fix (c): attemptOutcome detects a missing response_meta column once and uses
// a reduced query throughout the request — both the priorAttempt path and the spendCredit duplicate
// path — so a database without migration 006 never returns 500 or 503.
// The full route-level coverage lives in deepen-replay-db.test.ts ("migration 006 absent" describe).
// This file keeps a focused unit test of the attemptOutcome fallback.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { attemptOutcome, spendCredit } from "@/lib/server/creditsDb";
import type { Db } from "@/lib/server/libraryDb";

let pg: PGlite;
let db: Db;
const tx = <T>(fn: (d: Db) => Promise<T>): Promise<T> =>
  pg.transaction((t) => fn({ query: (q, p) => t.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> }));

beforeEach(async () => {
  pg = new PGlite();
  await runMigrations(
    { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  db = { query: (q, p) => pg.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'Alice', 'alice@x.test', true)`);
  await pg.query(`insert into credit_ledger (user_id, delta, reason, once_key) values ('alice', 10, 'free', 'free')`);
  // Simulate pre-migration state: drop the response_meta column.
  await pg.query(`alter table credit_ledger drop column if exists response_meta`);
});

describe("attemptOutcome without migration 006 (response_meta column absent)", () => {
  it("returns null for a fresh attempt — no row exists yet", async () => {
    const result = await attemptOutcome(db, "alice", "new-attempt");
    expect(result).toBeNull();
  });

  it("returns inflight status for an in-flight spend without throwing", async () => {
    await tx((d) => spendCredit(d, "alice", { cost: 1, route: "/api/deepen", action: "deepen", attemptId: "in-flight" }));
    const result = await attemptOutcome(db, "alice", "in-flight");
    expect(result).not.toBeNull();
    expect(result?.status).toBe("inflight");
    expect(result?.responseMeta).toBeNull(); // column absent → always null
  });
});
