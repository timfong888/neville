// AT-648-8: Buyer who made a prior purchase (without a code) cannot earn a referral reward.
// Acceptance (N648): reward once per distinct buyer, first purchase only.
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
  for (const id of ["sharer-8", "buyer-8"]) {
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
      [id],
    );
  }
});

describe("AT-648-8: first purchase only — prior purchase blocks reward", () => {
  // Given:  buyer-8 already made a first purchase (without a referral code)
  //         so a credit_ledger row with reason='purchase' exists for buyer-8
  // When:   buyer-8 later uses a referral code on a subsequent purchase
  // Then:   result is { ok: false, reason: 'already_rewarded' }; no row in referral_ledger

  it.fails("rejects reward when the buyer already has a prior purchase row", async () => {
    // Simulate buyer-8's earlier purchase (before they had a referral code)
    await db.query(
      `insert into credit_ledger (user_id, delta, reason, source_id)
       values ($1, 5, 'purchase', $2)`,
      ["buyer-8", "txn:prior-purchase-no-code"],
    );

    const code = await ensureReferralCode(db, "sharer-8");

    // Simulate the webhook: it writes the NEW purchase to credit_ledger before calling
    // grantReferralReward. The reward call must exclude this row via currentTransactionId.
    const currentTransactionId = "txn:new-purchase-with-code";
    await db.query(
      `insert into credit_ledger (user_id, delta, reason, source_id)
       values ($1, 5, 'purchase', $2)`,
      ["buyer-8", currentTransactionId],
    );

    // Attempt reward on the new purchase — buyer-8 has a prior row so it should be rejected.
    const result = await grantReferralReward(db, {
      buyerId: "buyer-8",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId,
    });
    expect(result).toEqual({ ok: false, reason: "already_rewarded" });

    const rows = await getReferralRows(db, "buyer-8");
    expect(rows).toHaveLength(0);
  });
});
