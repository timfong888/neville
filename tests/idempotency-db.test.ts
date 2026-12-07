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

// P1 regression — attemptId idempotency only covers in-flight requests.
// A completed (fulfilled) or failed (refunded) spend on the same route must NOT be replayed;
// the same client-supplied id on a new request must charge again.
// These tests FAIL on a25fdc8 (source_id has no binding) and pass after the full fix.
describe("P1 regression — attemptId cannot skip debit across different routes", () => {
  const MANIFEST = { cost: 1, route: "/api/manifest", action: "manifest" };
  const DEEPEN = { cost: 1, route: "/api/deepen", action: "deepen" };

  it("same attemptId on a different route charges again (not a replay)", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r1.ok).toBe(true);
    expect(r1.balance).toBe(2);
    const r2 = await tx((d) => spendCredit(d, "alice", DEEPEN, "attempt-shared"));
    expect(r2.ok).toBe(true);
    expect(r2.balance).toBe(1);
    expect(await creditBalance(db, "alice")).toBe(1);
  });

  it("in-flight retry with same attemptId on same route replays (idempotency intact)", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r1.ok).toBe(true);
    // No fulfil() called — still in-flight. Retry must replay.
    const retry = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(retry.ok).toBe(true);
    expect(retry.balance).toBe(2); // balance unchanged — replay, not a new charge
  });

  it("in-flight retry returns inProgress:true so the caller returns 409 instead of running paid work again", async () => {
    // Without this fix the retry returns { ok: true } with no inProgress flag and
    // paywall.charge() hands it a Charged object — a second generation runs and its
    // refund() can claw back a credit the first generation legitimately fulfilled.
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r1.inProgress).toBeUndefined(); // fresh spend has no inProgress
    // No fulfil() called — the spend is still in-flight.
    const retry = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(retry.inProgress).toBe(true);
    expect(retry.ok).toBe(true);       // ok:true so the caller knows a spend exists
    expect(retry.spendId).toBe(r1.spendId); // same spend row
    expect(retry.balance).toBe(2);     // balance unchanged
  });

  it("fulfilled spend does not replay — same id on same route charges again after success", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r1.ok).toBe(true);
    // Mark the spend fulfilled (recording delivered successfully)
    await pg.query(`update credit_ledger set fulfilled_at = now() where id = $1`, [BigInt(r1.spendId!)]);
    // Same id on same route — fulfilled spend must NOT replay; charges a new credit
    const r2 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r2.ok).toBe(true);
    expect(r2.balance).toBe(1); // new charge, not replay
    expect(await creditBalance(db, "alice")).toBe(1);
  });

  it("refunded spend does not replay — same id on same route charges again after failure", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r1.ok).toBe(true);
    // Insert a refund row (recording failed)
    await pg.query(
      `insert into credit_ledger (user_id, delta, reason, route, action, source_id) values ($1, 1, 'refund', $2, $3, $4)`,
      ["alice", MANIFEST.route, MANIFEST.action, `refund:${r1.spendId!}`],
    );
    // Same id on same route — refunded spend must NOT replay; charges a new credit
    const r2 = await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    expect(r2.ok).toBe(true);
    expect(r2.balance).toBe(2); // balance after: grant(3) - 1(first) + 1(refund) - 1(retry) = 2
    expect(await creditBalance(db, "alice")).toBe(2);
  });

  it("same attemptId, same route, different user each pay their own charge", async () => {
    await addUser("bob");
    await grant("alice", 2);
    await grant("bob", 2);
    await tx((d) => spendCredit(d, "alice", MANIFEST, "attempt-shared"));
    const bobResult = await tx((d) => spendCredit(d, "bob", MANIFEST, "attempt-shared"));
    expect(bobResult.ok).toBe(true);
    expect(bobResult.balance).toBe(1);
  });
});
