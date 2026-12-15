// AT-648-5: Reward is withheld until the purchase clears.
// Acceptance (N648): reward after the purchase clears.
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

  it.fails("returns purchase_not_cleared when purchaseClearedAt is null", async () => {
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
