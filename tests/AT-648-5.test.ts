// AT-648-5: Reward is withheld until the purchase clears.
// Acceptance (N648): reward after the purchase clears.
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
  for (const id of ["sharer-5", "buyer-5"]) {
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
      [id],
    );
  }
});

describe("AT-648-5: purchase must clear before reward is granted", () => {
  // Given:  buyer-5 has an event with purchaseClearedAt = null (pending)
  // When:   grantReferralReward is called
  // Then:   result is { ok: false, reason: 'purchase_not_cleared' }; no row

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("returns purchase_not_cleared when purchaseClearedAt is null", async () => {
    const code = await ensureReferralCode(db, "sharer-5");
    const result = await grantReferralReward(db, {
      buyerId: "buyer-5",
      code,
      purchaseClearedAt: null, // purchase has not cleared
      currentTransactionId: "txn:test-1",
    });
    expect(result).toEqual({ ok: false, reason: "purchase_not_cleared" });
    const rows = await getReferralRows(db, "buyer-5", code);
    expect(rows).toHaveLength(0);
  });
});
