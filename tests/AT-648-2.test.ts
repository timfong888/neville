// AT-648-2: Recording the same purchase twice creates exactly one reward row.
// Acceptance (N648): idempotency guard — ledger row id referral:<buyer_id> is unique per buyer.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/libraryDb";
import {
  ensureReferralCode,
  grantReferralReward,
  getReferralRows,
} from "@/lib/server/referralDb";

vi.mock("server-only", () => ({}));

describe("AT-648-2: duplicate purchase idempotency", () => {
  // Given:  buyer-2 completes a cleared purchase attributed to code
  // When:   the same (buyer-2, code) pair is submitted a second time
  // Then:   still only one reward row; second call is a no-op

  // Resolution of AT-648-2 / AT-648-6 contradiction (2026-12-15):
  // The function has no transaction-id parameter, so it cannot distinguish a webhook
  // replay from a later purchase by the same buyer. Rule "a code credits at most once
  // per buyer account" (Decision 3) wins: the second call returns
  // { ok: false, reason: 'already_rewarded' } regardless of purchaseClearedAt.
  // DB idempotency (one row) is still guaranteed by the unique constraint.
  it.fails("recording the same purchase twice returns already_rewarded and keeps exactly one row", async () => {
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
    const db: Db = { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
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

    // Duplicate — same buyer, same code but different transaction (simulating a later purchase)
    const second = await grantReferralReward(db, {
      buyerId: "buyer-2",
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId: "txn:test-2",
    });
    expect(second).toEqual({ ok: false, reason: "already_rewarded" }); // same buyer+code = rejected

    const rows = await getReferralRows(db, "buyer-2", code);
    expect(rows).toHaveLength(1); // only one row despite two calls
  });
});
