// Idempotency tests for the payments path.
// Task 5: a purchase webhook event delivered twice grants credits once;
//          a Generate/Deepen retry with the same attempt id charges once.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { creditBalance, grantPurchase, markFulfilled, refundCredit, spendCredit } from "@/lib/server/creditsDb";
import { isPendingUpload, type Db } from "@/lib/server/libraryDb";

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
  it("same attemptId retried twice: charges once, second returns duplicate:true", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-xyz" }));
    expect(r1.ok).toBe(true);
    expect(r1.balance).toBe(2);

    // retry with same attempt id — dedup guard fires
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-xyz" }));
    expect(r2.ok).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.balance).toBe(2); // balance unchanged on retry
  });

  it("different attemptIds each charge", async () => {
    await grant("alice", 3);
    await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-a" }));
    await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-b" }));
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

// once_key dedup — same attemptId on same user always returns duplicate:true after first use.
// The client clears the ID after any error (refund), so a new Deepen mints a fresh ID.
describe("once_key dedup — attemptId cannot be replayed by the same user", () => {
  const MANIFEST = { cost: 1, route: "/api/manifest", action: "manifest" };
  const DEEPEN = { cost: 1, route: "/api/deepen", action: "deepen" };

  it("same attemptId on a different route is a duplicate (once_key is per-user, not per-route)", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...MANIFEST, attemptId: "attempt-shared" }));
    expect(r1.ok).toBe(true);
    // Different route, same user and attemptId — the once_key 'attempt:...' still exists
    const r2 = await tx((d) => spendCredit(d, "alice", { ...DEEPEN, attemptId: "attempt-shared" }));
    expect(r2.ok).toBe(false);
    expect(r2.duplicate).toBe(true);
  });

  it("retry with same attemptId on same route returns duplicate:true (dedup fires)", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...MANIFEST, attemptId: "attempt-shared" }));
    expect(r1.ok).toBe(true);
    expect(r1.duplicate).toBeUndefined(); // fresh spend has no duplicate
    const retry = await tx((d) => spendCredit(d, "alice", { ...MANIFEST, attemptId: "attempt-shared" }));
    expect(retry.ok).toBe(false);
    expect(retry.duplicate).toBe(true);
    expect(retry.balance).toBe(2); // balance unchanged — only one charge
  });

  it("same attemptId, same route, different user each pay their own charge", async () => {
    await addUser("bob");
    await grant("alice", 2);
    await grant("bob", 2);
    await tx((d) => spendCredit(d, "alice", { ...MANIFEST, attemptId: "attempt-shared" }));
    const bobResult = await tx((d) => spendCredit(d, "bob", { ...MANIFEST, attemptId: "attempt-shared" }));
    expect(bobResult.ok).toBe(true);
    expect(bobResult.balance).toBe(1);
  });
});

// Option B (#616, #617): retry after a completed attempt returns stored result, never debits again.
describe("duplicate after completed attempt — returns result, no second debit", () => {
  it("fulfilled attempt on retry: no second debit, duplicateStatus=fulfilled, responseMeta returned", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-xyz" }));
    expect(r1.ok).toBe(true);
    expect(r1.balance).toBe(2);
    // Fulfil the spend with stored response metadata (Deepen large-audio pattern)
    await markFulfilled(db, r1.spendId!, { audioKey: "audio/abc.mp3", audioUrl: "/api/deepen/audio?key=audio%2Fabc.mp3", mime: "audio/mpeg" });
    // Retry with the same attempt id — must NOT debit again
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-xyz" }));
    expect(r2.ok).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.duplicateStatus).toBe("fulfilled");
    expect(r2.balance).toBe(2); // balance unchanged — only one debit
    // Stored result is returned so the caller can replay the response
    expect(r2.responseMeta).toMatchObject({ audioKey: "audio/abc.mp3", mime: "audio/mpeg" });
  });

  it("fulfilled attempt on retry: no responseMeta when fulfil called without it", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-noop" }));
    expect(r1.ok).toBe(true);
    // Fulfil without metadata (manifest inline-audio pattern)
    await markFulfilled(db, r1.spendId!);
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-noop" }));
    expect(r2.ok).toBe(false);
    expect(r2.duplicateStatus).toBe("fulfilled");
    expect(r2.responseMeta).toBeNull();
    expect(r2.balance).toBe(2);
  });

  it("refunded attempt on retry: no second debit, duplicateStatus=refunded", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-fail" }));
    expect(r1.ok).toBe(true);
    expect(r1.balance).toBe(2);
    // Refund the spend (recording failed)
    await refundCredit(db, "alice", M, r1.spendId!);
    expect(await creditBalance(db, "alice")).toBe(3); // credit restored
    // Retry with same id — once_key blocks a new spend; credit is NOT taken again
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-fail" }));
    expect(r2.ok).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.duplicateStatus).toBe("refunded");
    expect(r2.balance).toBe(3); // balance still restored, not debited again
  });

  it("refunded attempt: a fresh attempt with a NEW id charges normally", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-old" }));
    await refundCredit(db, "alice", M, r1.spendId!);
    // Client mints a new attempt id after a failure — charges normally
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-new" }));
    expect(r2.ok).toBe(true);
    expect(r2.balance).toBe(2); // 3 - 1(old) + 1(refund) - 1(new) = 2
  });

  it("in-flight attempt on retry: duplicateStatus=inflight, ok:false, no second debit", async () => {
    await grant("alice", 3);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-flight" }));
    expect(r1.ok).toBe(true);
    // No fulfil/refund — still in-flight
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-flight" }));
    expect(r2.ok).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.duplicateStatus).toBe("inflight");
    expect(r2.balance).toBe(2);
  });
});

// P1 fix (#622): the fulfilled-duplicate pointer (audioKey) is only valid while the
// blob_tombstone 'upload' row exists. After adoption or the 10-minute sweep the key
// is gone; paywall.ts checks isPendingUpload() before returning 200.
describe("audio pointer availability — isPendingUpload after adoption and expiry", () => {
  const AUDIO_KEY = "audio/alice-test/00000000-0000-4000-8000-000000000001.mp3";

  async function insertTombstone(key: string) {
    await pg.query(`insert into blob_tombstone (key, kind) values ($1, 'upload') on conflict do nothing`, [key]);
  }
  async function clearTombstone(key: string) {
    await pg.query(`delete from blob_tombstone where key = $1`, [key]);
  }

  it("isPendingUpload true while tombstone exists (replay pointer is valid)", async () => {
    await insertTombstone(AUDIO_KEY);
    expect(await isPendingUpload(db, AUDIO_KEY)).toBe(true);
  });

  it("isPendingUpload false after adoption clears the tombstone (replay must return 409)", async () => {
    await insertTombstone(AUDIO_KEY);
    await clearTombstone(AUDIO_KEY); // simulates library adoption or sweep
    expect(await isPendingUpload(db, AUDIO_KEY)).toBe(false);
  });

  it("isPendingUpload false when key was never stored (replay must return 409)", async () => {
    expect(await isPendingUpload(db, "audio/alice-test/nonexistent.mp3")).toBe(false);
  });

  it("markFulfilled stores audioKey in responseMeta; spendCredit returns it on duplicate", async () => {
    await grant("alice", 2);
    const r1 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-replay" }));
    expect(r1.ok).toBe(true);
    await markFulfilled(db, r1.spendId!, { audioKey: AUDIO_KEY, audioUrl: `/api/deepen/audio?key=${encodeURIComponent(AUDIO_KEY)}`, mime: "audio/mpeg" });
    // Before adoption: pointer is live
    await insertTombstone(AUDIO_KEY);
    const r2 = await tx((d) => spendCredit(d, "alice", { ...M, attemptId: "attempt-replay" }));
    expect(r2.duplicateStatus).toBe("fulfilled");
    expect(r2.responseMeta?.audioKey).toBe(AUDIO_KEY);
    expect(await isPendingUpload(db, String(r2.responseMeta!.audioKey))).toBe(true);
    // After adoption: pointer is gone
    await clearTombstone(AUDIO_KEY);
    expect(await isPendingUpload(db, String(r2.responseMeta!.audioKey))).toBe(false);
  });
});
