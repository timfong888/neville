// Idempotency tests for the payments path.
// Task 5: a purchase webhook event delivered twice grants credits once;
//          a Generate/Deepen retry with the same attempt id charges once.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { creditBalance, grantPurchase, spendCredit } from "@/lib/server/creditsDb";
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
async function grant(userId: string, credits: number) {
  await pg.query(`insert into credit_ledger (user_id, delta, reason) values ($1, $2, 'free')`, [userId, credits]);
}

beforeEach(async () => {
  pg = new PGlite();
  await runMigrations(client, path.join(process.cwd(), "db", "migrations"), quiet);
  db = { query: (q, p) => pg.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await addUser("alice");
});

describe("webhook idempotency — grantPurchase", () => {
  it("same eventId delivered twice: grants credits once", async () => {
    const r1 = await tx((d) => grantPurchase(d, { userId: "alice", productId: "pack5", eventId: "evt-abc" }));
    expect(r1).toBe("granted");
    expect(await creditBalance(db, "alice")).toBe(5);

    const r2 = await tx((d) => grantPurchase(d, { userId: "alice", productId: "pack5", eventId: "evt-abc" }));
    expect(r2).toBe("duplicate");
    expect(await creditBalance(db, "alice")).toBe(5); // unchanged
  });

  it("different eventIds each grant credits", async () => {
    await tx((d) => grantPurchase(d, { userId: "alice", productId: "pack5", eventId: "evt-1" }));
    await tx((d) => grantPurchase(d, { userId: "alice", productId: "pack5", eventId: "evt-2" }));
    expect(await creditBalance(db, "alice")).toBe(10);
  });
});

describe("Generate idempotency — spendCredit with attemptId", () => {
  it("same attemptId retried twice: charges once", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", M, "attempt-xyz"));
    expect(r1.ok).toBe(true);
    expect(r1.balance).toBe(2);

    // retry with same attempt id
    const r2 = await tx((d) => spendCredit(d, "alice", M, "attempt-xyz"));
    expect(r2.ok).toBe(true);
    expect(r2.balance).toBe(2); // balance unchanged on retry
  });

  it("different attemptIds each charge", async () => {
    await grant("alice", 3);
    await tx((d) => spendCredit(d, "alice", M, "attempt-a"));
    await tx((d) => spendCredit(d, "alice", M, "attempt-b"));
    expect(await creditBalance(db, "alice")).toBe(1);
  });

  it("without attemptId behaves as before — each call charges independently", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", M));
    const r2 = await tx((d) => spendCredit(d, "alice", M));
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(await creditBalance(db, "alice")).toBe(1);
  });
});

// P1 regression — same client attemptId must NOT skip the debit on a different route/action.
// These tests FAIL on a25fdc8 (source_id = "spend:{attemptId}" with no route binding)
// and PASS after the fix (source_id = "spend:{userId}:{route}:{action}:{attemptId}").
describe("P1 regression — attemptId cannot skip debit across different routes", () => {
  const MANIFEST = { cost: 1, route: "/api/manifest", action: "manifest" };
  const DEEPEN = { cost: 1, route: "/api/deepen", action: "deepen" };

  it("same attemptId on a different route charges again (not a replay)", async () => {
    await grant("alice", 3);
    // First call: manifest
    const r1 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r1.ok).toBe(true);
    expect(r1.balance).toBe(2);
    // Second call: deepen — same attemptId but a different route/action
    // This must charge again, not replay the manifest result
    const r2 = await tx((d) => spendCredit(d, "alice", DEEPEN, "attempt-shared"));
    expect(r2.ok).toBe(true);
    expect(r2.balance).toBe(1); // must be 1, not 2 (would be 2 if the debit was skipped)
    expect(await creditBalance(db, "alice")).toBe(1);
  });

  it("manifest retry with same attemptId still replays (true idempotency unbroken)", async () => {
    await grant("alice", 3);
    await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    const retry = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(retry.ok).toBe(true);
    expect(retry.balance).toBe(2); // balance unchanged — retry, not a new charge
  });

  it("same attemptId, same route, different user each pay their own charge", async () => {
    await addUser("bob");
    await grant("alice", 2);
    await grant("bob", 2);
    await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    // Bob uses the same attempt id on the same route — must charge Bob independently
    const bobResult = await tx((d) => spendCredit(d, "bob", MANIFEST, "attempt-shared"));
    expect(bobResult.ok).toBe(true);
    expect(bobResult.balance).toBe(1); // Bob charged, not replayed from Alice's row
  });
});
