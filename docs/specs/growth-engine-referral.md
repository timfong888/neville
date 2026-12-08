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
| 6 | Reward is written only after the purchase clears (RevenueCat event `INITIAL_PURCHASE` with `is_trial_period: false`) |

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

-- One row per earned reward. id is deterministic: referral:<buyer_id>:<code>.
-- The unique constraint on id is the idempotency guard: a duplicate
-- (buyer, code) pair is a no-op at the database level.
create table if not exists referral_ledger (
  id            text primary key
                  check (id ~ '^referral:[^:]+:[A-Za-z0-9_-]{10}$'),
  sharer_id     text not null references "user"("id") on delete cascade,
  buyer_id      text not null references "user"("id") on delete cascade,
  code          text not null,
  created_at    timestamptz not null default now(),
  constraint referral_ledger_buyer_code_unique unique (buyer_id, code)
);
create index if not exists referral_ledger_sharer_idx on referral_ledger(sharer_id, created_at);
```

**Row id format:** `referral:<buyer_id>:<code>` — constructed by the server before the
`INSERT`, making every (buyer, code) pair idempotent at the database level. The unique
constraint on `(buyer_id, code)` is a second guard so the idempotency holds even if two
reward attempts race.

The reward itself is a `+1` row in `credit_ledger` with:
- `reason = 'referral'` (requires migration 007 to add this to the check constraint)
- `source_id = 'referral:<buyer_id>:<code>'` (unique; second idempotency layer)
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
after an `INITIAL_PURCHASE` event clears. No external caller reaches it.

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
| Once per buyer account | `referral_ledger.buyer_id + code` unique constraint; `credit_ledger.source_id` unique constraint |
| No self-referral | `grantReferralReward` checks `buyer_id != sharer_id` before writing |
| Monthly cap per sharer | count rows in `referral_ledger` where `sharer_id = X` and `created_at >= first day of current month`; default cap: 20 |
| Reward after purchase clears | reward is written only inside the RevenueCat webhook handler, on `INITIAL_PURCHASE` with the transaction confirmed |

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
3. `grantReferralReward` is called by the RevenueCat webhook on `INITIAL_PURCHASE`.
4. All acceptance tests in `tests/AT-648-*.test.ts` pass.
5. Privacy: a Postgres query joining `referral_code` to `profile` returns nothing on
   the public page path.

---

## Out of scope (gated review)

- Credits disbursement UI (showing the sharer their earned recordings)
- Referral dashboard / stats
- Tiered rewards
- Web checkout for buyers (Phase 3, N93)
