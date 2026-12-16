// Regression guard for the referral spec contract (N648, 2026-12-15).
//
// Key invariants:
// - AT-648-2 tests webhook replay (same currentTransactionId → ok:true, idempotent).
// - AT-648-6 tests second purchase same buyer (different currentTransactionId → already_rewarded).
// - Both tests are it.skip placeholders; changed to it in the implementation PR.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RewardResult } from "@/lib/server/referralDb";

describe("N648 referral contract", () => {
  it("already_rewarded is a member of RewardResult (compile-time guard)", () => {
    const r: RewardResult = { ok: false, reason: "already_rewarded" };
    expect(r).toEqual({ ok: false, reason: "already_rewarded" });
  });

  it("AT-648-2 tests webhook replay: same currentTransactionId on both calls", () => {
    // Idempotency: a webhook replay sends the same transaction ID twice.
    // Fails if AT-648-2 uses different transaction IDs (would test second purchase, not replay).
    const src = readFileSync("tests/AT-648-2.test.ts", "utf8");
    // Both calls must use txn:test-1 (same transaction = replay)
    const matches = [...src.matchAll(/currentTransactionId:\s*["']txn:test-1["']/g)];
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });

  it("AT-648-2 expects ok:true on the second (replay) call", () => {
    // A webhook replay of the same transaction must return { ok: true } (idempotent).
    const src = readFileSync("tests/AT-648-2.test.ts", "utf8");
    expect(src).toMatch(/expect\(second\)\.toEqual\(\{\s*ok:\s*true/);
  });

  it("AT-648-6 tests second purchase: different currentTransactionId on second call", () => {
    // A buyer's second purchase has a different transaction ID → already_rewarded.
    const src = readFileSync("tests/AT-648-6.test.ts", "utf8");
    expect(src).toContain('"txn:test-1"');
    expect(src).toContain('"txn:test-2"');
  });

  it("AT-648-6 expects already_rewarded on second call", () => {
    const src = readFileSync("tests/AT-648-6.test.ts", "utf8");
    expect(src).toMatch(/expect\(second\)\.toEqual\(\{\s*ok:\s*false.*already_rewarded/s);
  });

  it("grantReferralReward docstring documents replay and second-purchase semantics", () => {
    const src = readFileSync("lib/server/referralDb.ts", "utf8");
    expect(src).toContain("already_rewarded");
    expect(src).toContain("currentTransactionId");
    expect(src).toMatch(/Idempotency.*same currentTransactionId.*ok.*true/is);
  });

  it("AT-648-1 row ID assertion uses format referral:<buyer_id>, not referral:<buyer>:<code>", () => {
    const src = readFileSync("tests/AT-648-1.test.ts", "utf8");
    expect(src).not.toMatch(/referral:buyer-1:\$\{code\}/);
    expect(src).toContain('"referral:buyer-1"');
  });

  it("spec documents that grantReferralReward must be called before grantPurchase", () => {
    const src = readFileSync("docs/specs/growth-engine-referral.md", "utf8");
    expect(src).toMatch(/grantReferralReward.*before.*grantPurchase|before.*grantPurchase.*grantReferralReward/is);
  });

  it("GrantReferralRewardInput has currentTransactionId as required (not optional) field", () => {
    const src = readFileSync("lib/server/referralDb.ts", "utf8");
    expect(src).toContain("currentTransactionId");
    expect(src).not.toMatch(/currentTransactionId\?:/);
  });

  it("AT-648-9 tests reward-before-purchase (required order per Done criterion)", () => {
    // Guard: AT-648-9 must NOT pre-insert a purchase row before calling grantReferralReward.
    // The spec requires grantReferralReward to be called before grantPurchase.
    const src = readFileSync("tests/AT-648-9.test.ts", "utf8");
    expect(src).toContain("reward-before-purchase");
    expect(src).toContain("currentTransactionId");
    // Must NOT set up a purchase row before the reward call
    expect(src).not.toMatch(/insert into credit_ledger.*values.*purchase.*\n.*grantReferralReward/s);
  });

  it("AT-648-8 exists and tests prior-purchase blocks referral reward", () => {
    const src = readFileSync("tests/AT-648-8.test.ts", "utf8");
    expect(src).toContain("txn:prior-purchase-no-code");
    expect(src).toContain("already_rewarded");
  });

  it("spec documents webhook replay idempotency rule", () => {
    const src = readFileSync("docs/specs/growth-engine-referral.md", "utf8");
    expect(src).toMatch(/Webhook replay idempotency/);
  });
});
