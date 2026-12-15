// AT-648-6: A buyer who already earned a reward with this code gets no second reward.
// Acceptance (N648): a code credits at most once per buyer account.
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
  for (const id of ["sharer-6", "buyer-6"]) {
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
      [id],
    );
  }
});

describe("AT-648-6: once per buyer account", () => {
  // Given:  buyer-6 already earned a reward with sharer-6's code on first purchase
  // When:   buyer-6 makes a second purchase (new transaction, same code)
  // Then:   result is { ok: false, reason: 'already_rewarded' }; still only one row

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("does not reward twice for the same buyer even on a different purchase", async () => {
    const code = await ensureReferralCode(db, "sharer-6");

    const first = await grantReferralReward(db, {
      buyerId: "buyer-6",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId: "txn:test-1",
    });
    expect(first).toEqual({ ok: true });

    // Second purchase — different transaction, same buyer
    const second = await grantReferralReward(db, {
      buyerId: "buyer-6",
      code,
      purchaseClearedAt: new Date(Date.now() + 86_400_000), // next day
      currentTransactionId: "txn:test-2",
    });
    expect(second).toEqual({ ok: false, reason: "already_rewarded" });

    const rows = await getReferralRows(db, "buyer-6", code);
    expect(rows).toHaveLength(1);
  });
});
