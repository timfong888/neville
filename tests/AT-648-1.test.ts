// AT-648-1: First buyer with a valid code earns one reward for the sharer.
// Acceptance (N648): reward once per distinct buyer, first purchase only.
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
  for (const id of ["sharer-1", "buyer-1"]) {
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
      [id],
    );
  }
});

describe("AT-648-1: first buyer with a valid code", () => {
  // Given: sharer has a referral code and buyer-1 has never purchased before
  // When:  buyer-1 completes a cleared purchase attributed to that code
  // Then:  one reward row is written; sharer has +1 pending reward

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("creates a referral code for the sharer", async () => {
    const code = await ensureReferralCode(db, "sharer-1");
    expect(code).toMatch(/^[A-Za-z0-9_-]{10}$/);
  });

  // NOTE: change it.skip → it in the implementation PR (migration 007).
  it.skip("writes one reward row for a first cleared purchase", async () => {
    const code = await ensureReferralCode(db, "sharer-1");
    const result = await grantReferralReward(db, {
      buyerId: "buyer-1",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId: "txn:test-1",
    });
    expect(result).toEqual({ ok: true });
    const rows = await getReferralRows(db, "buyer-1", code);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("referral:buyer-1"); // format is referral:<buyer_id> per migration 007
    expect(rows[0].sharerId).toBe("sharer-1");
  });
});
