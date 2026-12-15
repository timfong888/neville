// AT-648-3: Self-referral is blocked.
// Acceptance (N648): a code credits at most once per buyer account; no self-referral.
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
  await db.query(
    `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
    ["sharer-3"],
  );
});

describe("AT-648-3: self-referral is blocked", () => {
  // Given:  sharer-3 owns a referral code
  // When:   sharer-3 tries to earn a reward by purchasing through their own code
  // Then:   result is { ok: false, reason: 'self_referral' }; no row written

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("returns self_referral when buyer is the code owner", async () => {
    const code = await ensureReferralCode(db, "sharer-3");
    const result = await grantReferralReward(db, {
      buyerId: "sharer-3", // same as the sharer
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId: "txn:test-1",
    });
    expect(result).toEqual({ ok: false, reason: "self_referral" });
    const rows = await getReferralRows(db, "sharer-3", code);
    expect(rows).toHaveLength(0);
  });
});
