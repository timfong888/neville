// Referral reward logic (N648). Stub only — implementation is gated on spec review.
// Every function throws until migration 007 and the credits integration are built.
import type { Db } from "@/lib/server/libraryDb";

export const REFERRAL_CODE_RE = /^[A-Za-z0-9_-]{10}$/;
const _parsedCap = Number.parseInt(process.env.REFERRAL_MONTHLY_CAP ?? "20", 10);
export const REFERRAL_MONTHLY_CAP = Number.isFinite(_parsedCap) && _parsedCap >= 0 ? _parsedCap : 20;

export type RewardResult =
  | { ok: true }
  | { ok: false; reason: "self_referral" | "already_rewarded" | "cap_reached" | "purchase_not_cleared" | "invalid_code" };

export interface GrantReferralRewardInput {
  buyerId: string;
  code: string;
  purchaseClearedAt: Date | null;
  /** The credit_ledger source_id of the current purchase (e.g. "txn:<transaction_id>").
   * Required: the first-purchase check is `source_id != currentTransactionId`;
   * SQL NULL would make that predicate UNKNOWN, silently skipping the check. */
  currentTransactionId: string;
}

/** Returns the sharer's existing code, or creates one. */
export async function ensureReferralCode(_db: Db, _userId: string): Promise<string> {
  throw new Error("not implemented: ensureReferralCode requires migration 007");
}

/** Returns the sharer's userId from a code, or null if the code doesn't exist. */
export async function resolveCode(_db: Db, _code: string): Promise<string | null> {
  throw new Error("not implemented: resolveCode requires migration 007");
}

/**
 * Grants +1 reward to the sharer when all abuse checks pass.
 * Idempotency: same currentTransactionId on a repeated call returns { ok: true } (webhook replay).
 * Second purchase: different currentTransactionId for a buyer who already earned a reward
 * returns { ok: false, reason: 'already_rewarded' } (Decision 3: once per buyer account).
 * The unique constraint on referral_ledger.buyer_id enforces this at the DB level.
 */
export async function grantReferralReward(_db: Db, _input: GrantReferralRewardInput): Promise<RewardResult> {
  throw new Error("not implemented: grantReferralReward requires migration 007");
}

/** Returns all reward rows for a buyer (optionally filtered by code) — used in acceptance tests. */
export async function getReferralRows(
  _db: Db,
  _buyerId: string,
  _code?: string,
): Promise<{ id: string; sharerId: string; buyerId: string }[]> {
  throw new Error("not implemented: getReferralRows requires migration 007");
}

/** Returns how many rewards the sharer earned in the current calendar month. */
export async function getMonthlyRewardCount(_db: Db, _sharerId: string): Promise<number> {
  throw new Error("not implemented: getMonthlyRewardCount requires migration 007");
}
