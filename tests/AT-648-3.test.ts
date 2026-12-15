// AT-648-3: Self-referral is blocked.
// Acceptance (N648): a code credits at most once per buyer account; no self-referral.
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
  await db.query(
    `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`,
    ["sharer-3"],
  );
});

describe("AT-648-3: self-referral is blocked", () => {
  // Given:  sharer-3 owns a referral code
  // When:   sharer-3 tries to earn a reward by purchasing through their own code
  // Then:   result is { ok: false, reason: 'self_referral' }; no row written

  it.fails("returns self_referral when buyer is the code owner", async () => {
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
