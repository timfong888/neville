// AT-648-9: Webhook order — first purchase written to credit_ledger before grantReferralReward
// is called. The reward must still be granted (currentTransactionId excludes the current row).
// Without the fix, this scenario always rejected with already_rewarded.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/libraryDb";
import {
  ensureReferralCode,
  grantReferralReward,
  getReferralRows,
} from "@/lib/server/referralDb";

vi.mock("server-only", () => ({}));

let db: Db;

beforeAll(async () => {
  const pg = new PGlite();
  for (const name of [
    "001_accounts_and_library.sql",
    "002_share_links.sql",
    "003_apple_revocation_pending.sql",
    "004_credit_ledger.sql",
    "005_variation_parent.sql",
    "006_attempt_response_meta.sql",
  ]) {
    await pg.exec(readFileSync(`db/migrations/${name}`, "utf8"));
  }
  db = { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
  for (const id of ["sharer-9", "buyer-9"]) {
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
      [id],
    );
  }
});

describe("AT-648-9: webhook order — purchase written before reward call", () => {
  // Given:  buyer-9 has never purchased before and is attributed to sharer-9's code
  // Given:  the webhook writes the first purchase to credit_ledger first
  //         (this is the existing webhook's order: grantPurchase runs before grantReferralReward)
  // When:   grantReferralReward is called with currentTransactionId matching the written row
  // Then:   result is { ok: true } and one row is written to referral_ledger
  //         (the current purchase row is excluded from the prior-purchase check)

  it.fails("grants reward when the only purchase row is the current transaction", async () => {
    const code = await ensureReferralCode(db, "sharer-9");

    // Simulate the webhook writing the purchase BEFORE calling grantReferralReward.
    const currentTransactionId = "txn:first-referral-purchase";
    await db.query(
      `insert into credit_ledger (user_id, delta, reason, source_id)
       values ($1, 5, 'purchase', $2)`,
      ["buyer-9", currentTransactionId],
    );

    // Webhook then calls grantReferralReward with the same transaction id.
    const result = await grantReferralReward(db, {
      buyerId: "buyer-9",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId,
    });

    // Without the fix, this would be { ok: false, reason: 'already_rewarded' }
    // because the check would find the row just written above.
    expect(result).toEqual({ ok: true });

    const rows = await getReferralRows(db, "buyer-9");
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("referral:buyer-9");
    expect(rows[0].sharerId).toBe("sharer-9");
  });
});
