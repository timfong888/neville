# Growth engine: referral spec (N648)

Status: spec, 2026-12-08. Implementation gated on Tim's review of this document.
Prior ticket: [N555](https://github.com/timfong888/neville/issues/555) (public library research).

---

## Decisions (taken 2026-12-08, reversible)

| # | Decision |
|---|---|
| 1 | Reward once per distinct buyer, first purchase only |
| 2 | Public set is a web page per recording, no sign-in; a "Get yours" link carries the code |
| 3 | A code credits at most once per buyer account |
| 4 | No self-referral |
| 5 | Monthly cap per sharer (default: 20 rewards / calendar month) |
| 6 | Reward is written only after the purchase clears (RevenueCat event `NON_RENEWING_PURCHASE` or `INITIAL_PURCHASE`, with `period_type ≠ 'TRIAL'`) |

---

## Data model

### Migration 007: `referral_code` and `referral_ledger`

```sql
-- 007: referral codes and reward ledger (N648).
-- Additive only. Roll back with db/rollback/007_referral.down.sql.

-- One stable personal code per sharer. Code is a 10-char URL-safe string
-- (nanoid). A sharer can regenerate it; old codes are replaced and old links
-- stop earning, but previously earned rewards are kept.
create table if not exists referral_code (
  code          text primary key check (code ~ '^[A-Za-z0-9_-]{10}$'),
  user_id       text not null references "user"("id") on delete cascade,
  created_at    timestamptz not null default now(),
  constraint referral_code_user_unique unique (user_id)
);
create index if not exists referral_code_user_idx on referral_code(user_id);

-- One row per earned reward. id is deterministic: referral:<buyer_id>.
-- A buyer can earn at most one reward across all codes (Decision 1: first purchase only).
-- The PK on id enforces this at the DB level.
create table if not exists referral_ledger (
  id            text primary key,
  sharer_id     text not null references "user"("id") on delete cascade,
  buyer_id      text not null references "user"("id") on delete cascade,
  code          text not null,
  created_at    timestamptz not null default now(),
  constraint referral_ledger_buyer_unique unique (buyer_id)
);
create index if not exists referral_ledger_sharer_idx on referral_ledger(sharer_id, created_at);

-- Attribution: persist the referral code from the landing URL to the buyer account.
-- Written once at account creation; a later code is ignored.
create table if not exists referral_attribution (
  user_id     text primary key references "user"("id") on delete cascade,
  code        text not null check (code ~ '^[A-Za-z0-9_-]{10}$'),
  captured_at timestamptz not null default now()
);

-- Extend credit_ledger.reason to include 'referral'.
-- Drop and recreate both constraints that name the allowed reasons.
alter table credit_ledger drop constraint if exists credit_ledger_reason_check;
alter table credit_ledger add constraint credit_ledger_reason_check
  check (reason in ('free', 'purchase', 'spend', 'refund', 'tester', 'referral'));
alter table credit_ledger drop constraint credit_ledger_delta_matches_reason;
alter table credit_ledger add constraint credit_ledger_delta_matches_reason check (
  (reason in ('free', 'purchase', 'refund', 'referral') and delta >= 0)
  or (reason = 'spend' and delta < 0)
  or (reason = 'tester' and delta = 0)
);
```

**Row id format:** `referral:<buyer_id>` — one row per buyer, enforcing Decision 1 (first
purchase only) at the database level. The `unique(buyer_id)` constraint is a second guard.

**First-purchase-only check:** `grantReferralReward` accepts a **required**
`currentTransactionId: string` (the `credit_ledger.source_id` of the current purchase,
e.g. `'txn:ABC123'`). It queries `credit_ledger` for rows with `user_id = buyerId`,
`reason = 'purchase'`, and `source_id != currentTransactionId`. The field is required
(not optional) because SQL `source_id != NULL` evaluates to UNKNOWN — not FALSE — so an
absent value would silently bypass the check and allow repeat rewards. Excluding the
current transaction makes the check order-independent: it works whether the webhook calls
`grantReferralReward` before or after `grantPurchase`.
If any prior row is found, the reward is rejected with `already_rewarded`.

**Transaction order (required):** within the same database transaction as the webhook,
`grantReferralReward` MUST be called **before** `grantPurchase`. Because `grantPurchase`
writes the `reason = 'purchase'` row, calling it first would cause `grantReferralReward`
to see that row and reject every first-purchase referral as `already_rewarded`. Correct
order: check/write referral reward, then write purchase credit; both roll back together on
any error.

The reward itself is a `+1` row in `credit_ledger` with:
- `reason = 'referral'` (migration 007 extends the check constraint to allow this)
- `source_id = 'referral:<buyer_id>'` (unique; second idempotency layer)
- `delta = 1`

---

## Endpoints

### `GET /api/referral/code`

Returns the signed-in user's current referral code, creating one if none exists.

**Auth:** required.

**Response 200:**
```json
{ "code": "aB3dE6fG9h" }
```

**Response 401:** not signed in.

---

### `POST /api/referral/code/regenerate`

Replaces the caller's referral code with a fresh one. Old code stops earning.

**Auth:** required.

**Response 200:**
```json
{ "code": "xY2zA5bC8d" }
```

---

### `POST /api/referral/reward` (called internally by the RevenueCat webhook)

This endpoint is **not public**. The RevenueCat webhook handler at
`POST /api/revenuecat/webhook` calls `grantReferralReward(db, { ... })` directly
after a cleared purchase event (`NON_RENEWING_PURCHASE` or `INITIAL_PURCHASE` with
`period_type ≠ 'TRIAL'`, `environment = 'PRODUCTION'`). No external caller reaches it.

The webhook reads `referral_attribution` by buyer `user_id` to retrieve the code. If no
attribution row exists, the reward path is skipped silently.

---

## Attribution store

A buyer who clicks a referral link before having an account must have their code persisted
so the RevenueCat webhook can retrieve it at purchase time.

**Write path:**
1. `/?ref=CODE` stores `ref=CODE` in a 30-day `HttpOnly` cookie named `referral_ref`.
2. At account creation (or first sign-in), the cookie value is read server-side and
   written to `referral_attribution(user_id, code, captured_at)` — once per user; a
   second attribution for the same user is silently ignored.
3. The RevenueCat webhook reads `referral_attribution` by buyer `user_id`, then passes
   the code to `grantReferralReward`. If no attribution row exists, the reward is skipped.

**Expiry:** the attribution row is kept indefinitely. The cookie expires after 30 days;
a user who returns after 30 days without a code in the URL is not attributed.

---

## Web page

Each public teaching lives at `/t/[slug]`. When a referral code is present in the
URL, the page carries it forward on the "Get yours" link.

**URL form:** `/t/[slug]?ref=CODE`

**Page rules:**
1. The `ref` query parameter is accepted only if it matches `^[A-Za-z0-9_-]{10}$`. Any
   other value is silently dropped (never reflected back, no error).
2. The "Get yours" link reads:  
   `https://getneville.com/?ref=CODE`  
   with UTM params `utm_source=referral&utm_campaign=growth`.
3. The page is `robots: index: true` (same as `/t/[slug]` without a code).
4. The page contains only public teaching content (title, theme, the shared audio player).
   It never shows any user's name, account id, or private manifestation data.

**Privacy invariant:** a referral code is a 10-character opaque token. It carries no
information about the sharer's identity, name, email, or private recordings. No page
or API response ever joins the code to the sharer's profile data for public consumption.

---

## Abuse limits

| Rule | Implementation |
|---|---|
| First purchase only | `grantReferralReward` checks `credit_ledger` for `reason='purchase'` rows where `source_id != currentTransactionId`; rejects with `already_rewarded` if any prior row found (AT-648-8). As defense-in-depth, the webhook also calls `grantReferralReward` before `grantPurchase` so the current row is not yet written (AT-648-9). |
| Webhook replay idempotency | Same `currentTransactionId` on a repeated call returns `{ ok: true }` without writing a second row (AT-648-2). Different `currentTransactionId` for a buyer who already earned a reward returns `{ ok: false, reason: 'already_rewarded' }` (AT-648-6). |
| Once per buyer (all codes) | `referral_ledger.buyer_id` unique constraint; `credit_ledger.source_id` unique constraint |
| No self-referral | `grantReferralReward` checks `buyer_id != sharer_id` before writing |
| Monthly cap per sharer | count rows in `referral_ledger` where `sharer_id = X` and `created_at >= first day of current month`; default cap: 20; use `select … for update` on the sharer's `referral_code` row to prevent concurrent overshoots |
| Production only | the webhook handler skips the reward call when `environment != 'PRODUCTION'`; sandbox purchases earn no rewards |
| Reward after purchase clears | reward is written only inside the RevenueCat webhook handler, on `NON_RENEWING_PURCHASE` or `INITIAL_PURCHASE` with `period_type ≠ 'TRIAL'` |

The monthly cap default (`REFERRAL_MONTHLY_CAP`, default `20`) is read from the
environment. Setting it to `0` disables rewards entirely (kill switch).

---

## Privacy: no private manifestation data is ever public

The public library (`/t/[slug]`) contains only content from the `teaching` table
(public Neville teachings). It never surfaces:

- A `profile` row or its fields
- A `manifestation` row or its `title`, `want`, `lines`, or `firstName`
- Any `rendition`, `share_link`, or `playlist` belonging to a user

The referral code on the URL (`?ref=CODE`) maps only to a code token; the page and
API never resolve it to a user's name or account for display purposes.

---

## Done when

1. Migration 007 applies cleanly alongside 001–006.
2. `GET /api/referral/code` returns a code for a signed-in user.
3. `grantReferralReward` is called by the RevenueCat webhook on `NON_RENEWING_PURCHASE` and `INITIAL_PURCHASE` (with `period_type ≠ 'TRIAL'`, `environment = 'PRODUCTION'`), **before** `grantPurchase` in the same transaction.
4. All acceptance tests in `tests/AT-648-*.test.ts` pass. (The implementation PR must
   change `it.skip` → `it` in all AT-648-* test files; `it.skip` is used here as a
   temporary placeholder so the spec PR's CI gate is green while the stubs throw.)
5. Privacy: a Postgres query joining `referral_code` to `profile` returns nothing on
   the public page path.

---

## Out of scope (gated review)

- Credits disbursement UI (showing the sharer their earned recordings)
- Referral dashboard / stats
- Tiered rewards
- Web checkout for buyers (Phase 3, N93)
