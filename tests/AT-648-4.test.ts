// AT-648-4: Monthly cap per sharer is enforced.
// Acceptance (N648): a monthly cap per sharer; reward after the purchase clears.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/libraryDb";
import {
  REFERRAL_MONTHLY_CAP,
  ensureReferralCode,
  grantReferralReward,
  getMonthlyRewardCount,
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
  // sharer-4 plus enough buyers to hit the cap
  for (let i = 0; i <= REFERRAL_MONTHLY_CAP + 1; i++) {
    const id = i === 0 ? "sharer-4" : `buyer-4-${i}`;
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
      [id],
    );
  }
});

describe("AT-648-4: monthly cap per sharer", () => {
  // Given:  sharer-4 has earned REFERRAL_MONTHLY_CAP rewards this calendar month
  // When:   one more buyer purchases with their code
  // Then:   result is { ok: false, reason: 'cap_reached' }; no new row written

  it.fails("refuses once the monthly cap is reached", async () => {
    const code = await ensureReferralCode(db, "sharer-4");

    // Fill up to the cap
    for (let i = 1; i <= REFERRAL_MONTHLY_CAP; i++) {
      const r = await grantReferralReward(db, {
        buyerId: `buyer-4-${i}`,
        code,
        purchaseClearedAt: new Date(),
        currentTransactionId: `txn:test-${i}`,
      });
      expect(r).toEqual({ ok: true });
    }

    expect(await getMonthlyRewardCount(db, "sharer-4")).toBe(REFERRAL_MONTHLY_CAP);

    // One past the cap
    const over = await grantReferralReward(db, {
      buyerId: `buyer-4-${REFERRAL_MONTHLY_CAP + 1}`,
      code,
      purchaseClearedAt: new Date(),
      currentTransactionId: `txn:test-${REFERRAL_MONTHLY_CAP + 1}`,
    });
    expect(over).toEqual({ ok: false, reason: "cap_reached" });
  });
});
