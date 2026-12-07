// AT-577-2: 1-credit user taps Generate; count drops to 0 once even if retried.
// Acceptance: same attempt id retried → charged once.
//
// The fix adds attemptId parameter to spendCredit. Without the fix, spendCredit
// has no idempotency by attempt id — this test file would fail on the second spendCredit call.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, it, expect } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { creditBalance, ensureFreeCredit, spendCredit } from "@/lib/server/creditsDb";
import type { Db } from "@/lib/server/libraryDb";

let pg: PGlite;
let db: Db;
const tx = <T>(fn: (d: Db) => Promise<T>): Promise<T> =>
  pg.transaction((t) => fn({ query: (q, p) => t.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> }));

const client = {
  query: async (text: string, params?: unknown[]) => {
    if (params) return pg.query(text, params);
    const r = await pg.exec(text);
    return r[r.length - 1] ?? { rows: [] };
  },
};
const quiet = () => undefined;
const M = { cost: 1, route: "/api/manifest", action: "manifest" };

async function addUser(id: string) {
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`, [id]);
}

beforeEach(async () => {
  pg = new PGlite();
  await runMigrations(client, path.join(process.cwd(), "db", "migrations"), quiet);
  db = { query: (q, p) => pg.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await addUser("alice");
  await tx((d) => ensureFreeCredit(d, "alice", 1));
});

describe("AT-577-2: 1-credit Generate charges once even on retry", () => {
  it("AT-1: first call with 1 credit succeeds and balance drops to 0", async () => {
    const r = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-abc" }));
    expect(r.ok).toBe(true);
    expect(r.balance).toBe(0);
  });

  it("AT-2: same attempt id retried → signals duplicate, balance stays 0 (not -1)", async () => {
    await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-abc" }));
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-abc" }));
    expect(r2.duplicate).toBe(true); // duplicate signal — not a new charge
    expect(r2.balance).toBe(0);
    expect(await creditBalance(db, "alice")).toBe(0); // only 1 charge in ledger
  });

  it("AT-3: a different attempt id uses the remaining balance — none left means refused", async () => {
    await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-abc" }));
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-def" }));
    expect(r2.ok).toBe(false); // balance was 0, refused
    expect(r2.balance).toBe(0);
  });
});
