// The credits ledger in Postgres (#168). Balance is the sum of credit_ledger.delta.
// Takes any client with `query(text, params)`, so tests run on PGlite.
//
// grantPurchase and spendCredit take a per-account advisory lock, so call them inside one
// transaction (withTx): the lock is held to its end. Under READ COMMITTED a second statement
// sees the first transaction's rows only after the lock is released, which is what makes two
// spends at balance 1 safe.
import { CREDITS, productOf } from "@/lib/credits";
import type { Db } from "@/lib/server/libraryDb";

const lock = (db: Db, userId: string) => db.query(`select pg_advisory_xact_lock(hashtextextended($1, 811027168))`, [userId]);

export async function creditBalance(db: Db, userId: string): Promise<number> {
  const { rows } = await db.query(`select coalesce(sum(delta), 0)::int as balance from credit_ledger where user_id = $1`, [userId]);
  return Number(rows[0].balance);
}

/** The free allowance, once per account (the unique once_key makes a second call a no-op). Returns true when it was just given. */
export async function ensureFreeCredit(db: Db, userId: string, amount: number): Promise<boolean> {
  if (!(amount > 0)) return false;
  const { rows } = await db.query(
    `insert into credit_ledger (user_id, delta, reason, once_key) values ($1, $2, 'free', 'free')
     on conflict (user_id, once_key) do nothing returning id`,
    [userId, amount],
  );
  return rows.length > 0;
}

/** What a spend, refund or tester row paid for. */
export type Charge = { cost: number; route: string; action: string; attemptId?: string };

/** How a spend ended: delivered, given back, or still running. */
export type DuplicateStatus = "inflight" | "fulfilled" | "refunded";

/** What a retried attempt id finds in the ledger: how the first try ended, the reply it stored, and the balance now. */
export type AttemptOutcome = { status: DuplicateStatus; responseMeta: Record<string, unknown> | null; balance: number; spendId: string };

// Cached once per process (or per module load in tests) to choose the right query below.
let _responseMetaReady: boolean | null = null;

async function responseMetaReady(db: Db): Promise<boolean> {
  if (_responseMetaReady !== null) return _responseMetaReady;
  const { rows } = await db.query(
    `select 1 from pg_attribute
      where attrelid = 'credit_ledger'::regclass and attname = 'response_meta'
        and attnum > 0 and not attisdropped limit 1`,
  );
  _responseMetaReady = rows.length > 0;
  return _responseMetaReady;
}

/**
 * The prior spend for (userId, attemptId), or null when the id is new. One read, no lock.
 * A refund outranks a fulfil when both markers exist: a fulfil that raced the deadline's refund delivered nothing the
 * account still paid for, and reconciliation never refunds twice, so the ledger is consistent read this way.
 * Tolerates a database without migration 006 (response_meta column): checks for the column once and uses the
 * appropriate query throughout. All callers — priorAttempt and spendCredit — share this fallback automatically.
 */
export async function attemptOutcome(db: Db, userId: string, attemptId: string): Promise<AttemptOutcome | null> {
  const metaReady = await responseMetaReady(db);
  const params = [userId, `attempt:${attemptId}`];
  const tail = `from credit_ledger s where s.user_id = $1 and s.once_key = $2`;
  const cols = `s.id::text as spend_id, s.fulfilled_at,
                exists(select 1 from credit_ledger r where r.source_id = 'refund:' || s.id::text) as refunded,
                (select coalesce(sum(delta), 0)::int from credit_ledger where user_id = $1) as balance`;
  const { rows } = await db.query(
    metaReady
      ? `select ${cols}, s.response_meta ${tail}`
      : `select ${cols}, null::jsonb as response_meta ${tail}`,
    params,
  );
  const p = rows[0];
  if (!p) return null;
  const status: DuplicateStatus = p.refunded ? "refunded" : p.fulfilled_at ? "fulfilled" : "inflight";
  return { status, responseMeta: (p.response_meta ?? null) as Record<string, unknown> | null, balance: Number(p.balance), spendId: String(p.spend_id) };
}

/** Takes `cost` credits if the balance allows it, labelled with the route and action. Run inside a transaction.
 * When `c.attemptId` is set, a second call with the same (userId, attemptId) is a no-op: `duplicate` is true and
 * `duplicateStatus` / `responseMeta` say how the first try ended (see attemptOutcome). */
export async function spendCredit(
  db: Db,
  userId: string,
  c: Charge,
): Promise<{ ok: boolean; balance: number; spendId?: string; duplicate?: true; duplicateStatus?: DuplicateStatus; responseMeta?: Record<string, unknown> | null }> {
  await lock(db, userId);
  const onceKey = c.attemptId ? `attempt:${c.attemptId}` : null;
  const { rows } = await db.query(
    `insert into credit_ledger (user_id, delta, reason, route, action, once_key)
     select $1::text, -($2::int), 'spend', $3::text, $4::text, $5::text
      where (select coalesce(sum(delta), 0) from credit_ledger where user_id = $1::text) >= $2::int
     on conflict (user_id, once_key) do nothing
     returning id`,
    [userId, c.cost, c.route, c.action, onceKey],
  );
  if (rows.length > 0) {
    return { ok: true, balance: await creditBalance(db, userId), spendId: String(rows[0].id) };
  }
  const prior = c.attemptId ? await attemptOutcome(db, userId, c.attemptId) : null;
  if (prior) return { ok: false, balance: prior.balance, duplicate: true, duplicateStatus: prior.status, responseMeta: prior.responseMeta };
  return { ok: false, balance: await creditBalance(db, userId) };
}

/**
 * Gives back the credits of a recording that failed. Keyed to the spend row (source_id "refund:<spendId>"), so
 * retrying after a database error, or calling it twice, returns the credits exactly once.
 */
export async function refundCredit(db: Db, userId: string, c: Charge, spendId: string): Promise<void> {
  await db.query(
    `insert into credit_ledger (user_id, delta, reason, route, action, source_id) values ($1, $2, 'refund', $3, $4, $5)
     on conflict (source_id) do nothing`,
    [userId, c.cost, c.route, c.action, `refund:${spendId}`],
  );
}

/** A recording by an unlimited tester: no change to the balance, but a row, so the cost stays countable.
 * Returns the new row's id so charge() can later call markFulfilled for replay tracking; null on a duplicate attempt. */
export async function logTesterSpend(db: Db, userId: string, c: Charge): Promise<string | null> {
  const onceKey = c.attemptId ? `attempt:${c.attemptId}` : null;
  const { rows } = await db.query(
    `insert into credit_ledger (user_id, delta, reason, route, action, once_key) values ($1, 0, 'tester', $2, $3, $4)
     on conflict (user_id, once_key) do nothing returning id`,
    [userId, c.route, c.action, onceKey],
  );
  return rows.length > 0 ? String(rows[0].id) : null;
}

/** Frees the attempt id of a tester's failed recording. The row stays, so its cost stays countable. */
export async function releaseAttempt(db: Db, rowId: string): Promise<void> {
  await db.query(`update credit_ledger set once_key = null where id = $1::bigint and reason = 'tester' and fulfilled_at is null`, [rowId]);
}

/** Clears stored response metadata from a ledger row after the replay window has closed. */
export async function clearResponseMeta(db: Db, spendId: string): Promise<void> {
  await db.query(`update credit_ledger set response_meta = null where id = $1::bigint`, [spendId]);
}

/** Clears the stored answers whose replay copies (NEV-99, NEV-101) are gone: a Deepen's holds the listener's script, and they can no longer be sent. */
export async function clearCopyMeta(db: Db, keys: string[]): Promise<void> {
  const copies = keys.filter((k) => k.startsWith("deepen/") || k.startsWith("rerecord/"));
  if (!copies.length || !(await responseMetaReady(db))) return;
  await db.query(`update credit_ledger set response_meta = null where response_meta->'body'->>'copyKey' = any($1::text[])`, [copies]);
}

/** Marks a spend as delivered: the recording was made and sent, so reconciliation never refunds it.
 * `responseMeta`, when given, is kept on the row so a retry of the same attempt can be answered with it (attemptOutcome).
 * Split into two queries so the manifest route never references the response_meta column,
 * making it safe to deploy before migration 006 is applied. */
export async function markFulfilled(db: Db, spendId: string, responseMeta?: Record<string, unknown>): Promise<void> {
  // Never on a row that was already refunded: that recording was not delivered.
  const guard = `where id = $1::bigint and not exists (select 1 from credit_ledger r where r.source_id = 'refund:' || $1::text)`;
  await db.query(`update credit_ledger set fulfilled_at = now() ${guard}`, [spendId]);
  if (responseMeta) {
    await db.query(`update credit_ledger set response_meta = $2::jsonb ${guard}`, [spendId, JSON.stringify(responseMeta)]);
  }
}

/**
 * Refunds spends the function never finished: older than `olderThanSeconds` (use more than the routes' maxDuration),
 * not marked fulfilled, and with no refund yet. The refund is keyed to the spend, so running this twice, or racing a
 * late in-request refund, returns each credit once. Returns how many it refunded. With `userId` it heals one account only (the paid
 * routes and GET /api/credits call it that way); without it, every account (not scheduled anywhere yet: for a later job or by hand).
 */
export async function reconcileUnfulfilledSpends(
  db: Db,
  o: { olderThanSeconds?: number; limit?: number; userId?: string } = {},
): Promise<number> {
  const { rows } = await db.query(
    `insert into credit_ledger (user_id, delta, reason, route, action, source_id)
     select s.user_id, -s.delta, 'refund', s.route, s.action, 'refund:' || s.id::text
       from credit_ledger s
      where s.reason = 'spend' and s.fulfilled_at is null
        and s.created_at < now() - ($1::int * interval '1 second')
        and ($3::text is null or s.user_id = $3::text)
        and not exists (select 1 from credit_ledger r where r.source_id = 'refund:' || s.id::text)
      order by s.id
      limit $2::int
     on conflict (source_id) do nothing
     returning id`,
    [o.olderThanSeconds ?? 120, o.limit ?? 500, o.userId ?? null],
  );
  return rows.length;
}

/** How many recordings this account has made: spend rows that were never refunded. */
export async function countMade(db: Db, userId: string): Promise<number> {
  const { rows } = await db.query(
    `select count(*)::int as n
     from credit_ledger l
     where l.user_id = $1
       and l.reason = 'spend'
       and not exists (
         select 1 from credit_ledger r
         where r.source_id = 'refund:' || l.id::text
       )`,
    [userId],
  );
  return Number(rows[0].n);
}

/** True when the account has at least one real purchase row with delta > 0.
 *  Covers all paid packs (first_recording, pack5, any future products).
 *  Excludes sandbox-capped and already-owned zero-delta rows. Read-only. */
export async function hasPurchased(db: Db, userId: string): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from credit_ledger where user_id = $1 and reason = 'purchase' and delta > 0 limit 1`,
    [userId],
  );
  return rows.length > 0;
}

/** True once a real (production) first_recording was bought. A sandbox purchase, from a TestFlight test, does not count. */
export async function hasFirstRecording(db: Db, userId: string): Promise<boolean> {
  const { rows } = await db.query(`select 1 from credit_ledger where user_id = $1 and once_key = 'first_recording' limit 1`, [userId]);
  return rows.length > 0;
}

export type GrantResult = "granted" | "duplicate" | "already_owned" | "unknown_product" | "sandbox_capped";

/**
 * Adds a purchased pack's credits. The RevenueCat event id is the idempotency key: a repeated event adds nothing.
 * A starter pack bought a second time (a new event) adds nothing either, but is recorded with delta 0 so it can be refunded by hand.
 * Run inside a transaction.
 */
export async function grantPurchase(
  db: Db,
  p: { userId: string; productId: string; eventId: string; environment?: string | null },
): Promise<GrantResult> {
  const product = productOf(p.productId);
  if (!product) return "unknown_product";
  await lock(db, p.userId);
  if ((await db.query(`select 1 from credit_ledger where source_id = $1`, [p.eventId])).rows.length) return "duplicate";
  // Once-per-account packs are owned per environment: a sandbox purchase (a TestFlight test) must never make the real one grant nothing.
  const onceKey = product.oncePerAccount ? (p.environment === "SANDBOX" ? `${p.productId}:sandbox` : p.productId) : null;
  const owned = onceKey !== null && (await db.query(`select 1 from credit_ledger where user_id = $1 and once_key = $2`, [p.userId, onceKey])).rows.length > 0;
  // Sandbox purchases are free, so what an account can hold from them is capped; production grants never are.
  let capped = false;
  if (!owned && p.environment === "SANDBOX") {
    const held = Number(
      (await db.query(`select coalesce(sum(delta), 0)::int as n from credit_ledger where user_id = $1 and reason = 'purchase' and environment = 'SANDBOX'`, [p.userId])).rows[0].n,
    );
    capped = held + product.credits > CREDITS.sandboxGrantCap;
  }
  const { rows } = await db.query(
    `insert into credit_ledger (user_id, delta, reason, product_id, source_id, once_key, environment)
     values ($1, $2, 'purchase', $3, $4, $5, $6)
     on conflict do nothing returning id`,
    [p.userId, owned || capped ? 0 : product.credits, p.productId, p.eventId, owned || capped ? null : onceKey, p.environment ?? null],
  );
  if (!rows.length) return "duplicate";
  return capped ? "sandbox_capped" : owned ? "already_owned" : "granted";
}

export type PurchaseRow = { id: string; product: string; date: string };

/** Paid purchase rows for an account: reason = 'purchase', delta > 0, newest first. */
export async function purchaseHistory(db: Db, userId: string): Promise<PurchaseRow[]> {
  const { rows } = await db.query(
    `select id::text as id, product_id, created_at from credit_ledger
      where user_id = $1 and reason = 'purchase' and delta > 0
      order by created_at desc`,
    [userId],
  );
  return rows.map((r) => ({ id: String(r.id), product: String(r.product_id), date: (r.created_at as Date).toISOString() }));
}

/** The first of these ids that is an account, in order, or null. Maps a RevenueCat app user id (and its aliases) to our account id. */
export async function firstExistingUser(db: Db, ids: string[]): Promise<string | null> {
  const clean = ids.filter((i) => typeof i === "string" && i.length > 0 && i.length <= 200);
  if (!clean.length) return null;
  const { rows } = await db.query(`select id from "user" where id = any($1::text[])`, [clean]);
  const found = new Set(rows.map((r) => String(r.id)));
  return clean.find((i) => found.has(i)) ?? null;
}
