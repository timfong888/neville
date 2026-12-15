// Referral reward logic (N648). Requires migration 007.
import { randomBytes } from "node:crypto";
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

function generateCode(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
  return Array.from(randomBytes(10), (b) => chars[b & 63]).join("");
}

/** Returns the sharer's existing code, or creates one. */
export async function ensureReferralCode(db: Db, userId: string): Promise<string> {
  const existing = await db.query(`SELECT code FROM referral_code WHERE user_id = $1`, [userId]);
  if (existing.rows.length > 0) return existing.rows[0].code as string;
  const code = generateCode();
  await db.query(`INSERT INTO referral_code (code, user_id) VALUES ($1, $2)`, [code, userId]);
  return code;
}

/** Returns the sharer's userId from a code, or null if the code doesn't exist. */
export async function resolveCode(db: Db, code: string): Promise<string | null> {
  const result = await db.query(`SELECT user_id FROM referral_code WHERE code = $1`, [code]);
  return result.rows.length > 0 ? (result.rows[0].user_id as string) : null;
}

/**
 * Grants +1 reward to the sharer when all abuse checks pass.
 * Idempotency: same currentTransactionId on a repeated call returns { ok: true } (webhook replay).
 * Second purchase: different currentTransactionId for a buyer who already earned a reward
 * returns { ok: false, reason: 'already_rewarded' } (Decision 3: once per buyer account).
 * The unique constraint on referral_ledger.buyer_id enforces this at the DB level.
 */
export async function grantReferralReward(db: Db, input: GrantReferralRewardInput): Promise<RewardResult> {
  const { buyerId, code, purchaseClearedAt, currentTransactionId } = input;

  // 1. Purchase must be cleared
  if (purchaseClearedAt === null) {
    return { ok: false, reason: "purchase_not_cleared" };
  }

  // 2. Resolve code to sharer; FOR UPDATE serializes concurrent transactions per sharer so the
  //    cap CTE below sees a consistent count (two concurrent reads can both pass cap-1 otherwise).
  const codeRows = await db.query(`SELECT user_id FROM referral_code WHERE code = $1 FOR UPDATE`, [code]);
  if (codeRows.rows.length === 0) {
    return { ok: false, reason: "invalid_code" };
  }
  const sharerId = codeRows.rows[0].user_id as string;

  // 3. No self-referral
  if (buyerId === sharerId) {
    return { ok: false, reason: "self_referral" };
  }

  // 4. Check referral_ledger for existing reward for this buyer (idempotency / already_rewarded)
  const existingReward = await db.query(
    `SELECT source_transaction_id FROM referral_ledger WHERE buyer_id = $1`,
    [buyerId],
  );
  if (existingReward.rows.length > 0) {
    const existingTxn = existingReward.rows[0].source_transaction_id as string;
    if (existingTxn === currentTransactionId) {
      return { ok: true }; // webhook replay — same transaction
    }
    return { ok: false, reason: "already_rewarded" }; // second purchase by same buyer
  }

  // 5. First-purchase-only check: no prior purchase rows in credit_ledger (excluding current txn)
  const priorPurchases = await db.query(
    `SELECT 1 FROM credit_ledger
     WHERE user_id = $1 AND reason = 'purchase' AND source_id != $2
     LIMIT 1`,
    [buyerId, currentTransactionId],
  );
  if (priorPurchases.rows.length > 0) {
    return { ok: false, reason: "already_rewarded" };
  }

  // 6+7. Atomic cap check + insert in one SQL statement to prevent concurrent overshoots.
  // The CTE counts this sharer's rewards this month; the INSERT only runs if count < cap.
  const ledgerId = `referral:${buyerId}`;
  const insertResult = await db.query(
    `WITH cap_check AS (
       SELECT count(*) AS cnt
       FROM referral_ledger
       WHERE sharer_id = $2 AND created_at >= date_trunc('month', now())
     )
     INSERT INTO referral_ledger (id, sharer_id, buyer_id, code, source_transaction_id)
     SELECT $1, $2, $3, $4, $5
     FROM cap_check
     WHERE cap_check.cnt < $6
     RETURNING id`,
    [ledgerId, sharerId, buyerId, code, currentTransactionId, REFERRAL_MONTHLY_CAP],
  );
  if (insertResult.rows.length === 0) {
    return { ok: false, reason: "cap_reached" };
  }

  // 8. Write +1 credit to sharer in credit_ledger
  await db.query(
    `INSERT INTO credit_ledger (user_id, delta, reason, source_id)
     VALUES ($1, 1, 'referral', $2)
     ON CONFLICT (source_id) DO NOTHING`,
    [sharerId, ledgerId],
  );

  return { ok: true };
}

/** Returns all reward rows for a buyer (optionally filtered by code) — used in acceptance tests. */
export async function getReferralRows(
  db: Db,
  buyerId: string,
  _code?: string,
): Promise<{ id: string; sharerId: string; buyerId: string }[]> {
  const result = await db.query(
    `SELECT id, sharer_id, buyer_id FROM referral_ledger WHERE buyer_id = $1`,
    [buyerId],
  );
  return result.rows.map((r) => ({
    id: r.id as string,
    sharerId: r.sharer_id as string,
    buyerId: r.buyer_id as string,
  }));
}

/** Returns how many rewards the sharer earned in the current calendar month. */
export async function getMonthlyRewardCount(db: Db, sharerId: string): Promise<number> {
  const result = await db.query(
    `SELECT count(*) AS cnt FROM referral_ledger
     WHERE sharer_id = $1 AND created_at >= date_trunc('month', now())`,
    [sharerId],
  );
  return Number(result.rows[0].cnt);
}
