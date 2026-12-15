// AT-648-9: Webhook order — grantReferralReward is called BEFORE grantPurchase.
// This is the REQUIRED order per the spec Done criterion:
//   "grantReferralReward … before grantPurchase in the same transaction."
// No prior purchase row exists when the reward call is made.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/libraryDb";
import {
  ensureReferralCode,
  grantReferralReward,
  getReferralRows,
} from "@/lib/server/referralDb";
import { createTestDb } from "@/tests/helpers/createTestDb";

vi.mock("server-only", () => ({}));

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  for (const id of ["sharer-9", "buyer-9"]) {
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
      [id],
    );
  }
});

describe("AT-648-9: webhook calls grantReferralReward before grantPurchase", () => {
  // Given:  buyer-9 has never purchased before and is attributed to sharer-9's code
  // Given:  no purchase row exists yet (correct required order: reward before purchase)
  // When:   grantReferralReward is called
  // Then:   result is { ok: true } and one row is written to referral_ledger
  //         (grantPurchase runs afterwards in the same DB transaction)

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("grants reward when no purchase row exists yet (reward-before-purchase order)", async () => {
    const code = await ensureReferralCode(db, "sharer-9");
    const currentTransactionId = "txn:first-referral-purchase";

    // No pre-inserted purchase row — this is the correct required order.
    // The webhook must call grantReferralReward BEFORE grantPurchase.
    const result = await grantReferralReward(db, {
      buyerId: "buyer-9",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId,
    });
    expect(result).toEqual({ ok: true });

    const rows = await getReferralRows(db, "buyer-9");
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("referral:buyer-9");
    expect(rows[0].sharerId).toBe("sharer-9");
  });
});
