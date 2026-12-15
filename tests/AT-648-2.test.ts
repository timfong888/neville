// AT-648-2: Webhook replay — same transaction submitted twice returns ok:true (idempotent).
// Acceptance (N648): idempotency guard — ledger row id referral:<buyer_id> is unique per buyer.
// Distinction: same currentTransactionId = webhook replay → ok:true.
//              different currentTransactionId = second purchase → already_rewarded (AT-648-6).
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/libraryDb";
import {
  ensureReferralCode,
  grantReferralReward,
  getReferralRows,
} from "@/lib/server/referralDb";
import { createTestDb } from "@/tests/helpers/createTestDb";

vi.mock("server-only", () => ({}));

describe("AT-648-2: webhook replay idempotency", () => {
  // Given:  buyer-2 completes a cleared purchase attributed to code
  // When:   the SAME purchase (same currentTransactionId) is submitted a second time
  // Then:   still only one reward row; second call returns { ok: true } (idempotent replay)

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("replay of the same transaction returns ok:true and keeps exactly one row", async () => {
    const db: Db = await createTestDb();
    for (const id of ["sharer-2", "buyer-2"]) {
      await db.query(
        `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
        [id],
      );
    }

    const code = await ensureReferralCode(db, "sharer-2");

    const first = await grantReferralReward(db, {
      buyerId: "buyer-2",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId: "txn:test-1",
    });
    expect(first).toEqual({ ok: true });

    // Webhook replay — same transaction id as first call
    const second = await grantReferralReward(db, {
      buyerId: "buyer-2",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId: "txn:test-1", // same transaction = replay
    });
    expect(second).toEqual({ ok: true }); // idempotent: replay of same purchase is a no-op

    const rows = await getReferralRows(db, "buyer-2", code);
    expect(rows).toHaveLength(1); // only one row despite two calls
  });
});
