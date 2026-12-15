// Regression guard for the AT-648-2 / AT-648-6 contradiction fix (2026-12-15).
//
// AT-648-2 previously expected { ok: true } on a duplicate (buyerId, code) call.
// AT-648-6 expects { ok: false, reason: 'already_rewarded' } for the same input shape.
// Resolution: AT-648-6 wins — "a code credits at most once per buyer account" (Decision 3).
// AT-648-2 was corrected to expect already_rewarded; this file guards that choice.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RewardResult } from "@/lib/server/referralDb";

describe("N648 referral contract: duplicate-call returns already_rewarded", () => {
  it("already_rewarded is a member of RewardResult (compile-time guard)", () => {
    // If this reason is removed from the type, TypeScript compilation fails here.
    const r: RewardResult = { ok: false, reason: "already_rewarded" };
    expect(r).toEqual({ ok: false, reason: "already_rewarded" });
  });

  it("AT-648-2 spec text documents already_rewarded, not ok:true, on duplicate call", () => {
    // Fails if AT-648-2 is reverted to expect { ok: true } for the second call.
    const src = readFileSync("tests/AT-648-2.test.ts", "utf8");
    expect(src).toContain("already_rewarded");
    expect(src).not.toMatch(/expect\(second\)\.toEqual\(\{\s*ok:\s*true/);
  });

  it("grantReferralReward stub docstring documents already_rewarded on duplicate", () => {
    // Fails if the stub reverts to saying 'returns { ok: true }' for duplicates.
    const src = readFileSync("lib/server/referralDb.ts", "utf8");
    expect(src).toContain("already_rewarded");
    expect(src).not.toMatch(/duplicate.*ok.*true/);
  });

  it("AT-648-1 row ID assertion uses format referral:<buyer_id>, not referral:<buyer>:<code>", () => {
    // Regression guard for the row-id format fix.
    // Spec migration 007 uses id = 'referral:<buyer_id>' (one row per buyer).
    // AT-648-1 must assert that format, not the old 'referral:<buyer>:<code>' format.
    const src = readFileSync("tests/AT-648-1.test.ts", "utf8");
    expect(src).not.toMatch(/referral:buyer-1:\$\{code\}/);
    expect(src).toContain('"referral:buyer-1"');
  });

  it("spec documents that grantReferralReward must be called before grantPurchase", () => {
    const src = readFileSync("docs/specs/growth-engine-referral.md", "utf8");
    expect(src).toMatch(/grantReferralReward.*before.*grantPurchase|before.*grantPurchase.*grantReferralReward/is);
  });

  it("GrantReferralRewardInput has currentTransactionId as required (not optional) field", () => {
    // Without currentTransactionId, SQL `source_id != NULL` is UNKNOWN for every row,
    // silently skipping the first-purchase check. Must be required (no `?`).
    const src = readFileSync("lib/server/referralDb.ts", "utf8");
    expect(src).toContain("currentTransactionId");
    // If optional (currentTransactionId?: string), this assertion fails.
    expect(src).not.toMatch(/currentTransactionId\?:/);
  });

  it("AT-648-9 exists and tests the webhook-order scenario", () => {
    // Regression guard: the first-referral-purchase webhook-order test must stay in the suite.
    const src = readFileSync("tests/AT-648-9.test.ts", "utf8");
    expect(src).toContain("currentTransactionId");
    expect(src).toContain("txn:first-referral-purchase");
  });
});
