-- 007: referral codes and reward ledger (N648).
-- Additive only. Roll back with db/rollback/007_referral.down.sql.

-- One stable personal code per sharer. Code is a 10-char URL-safe string.
-- A sharer can regenerate it; old codes are replaced and old links stop earning,
-- but previously earned rewards are kept.
create table if not exists referral_code (
  code          text primary key check (code ~ '^[A-Za-z0-9_-]{10}$'),
  user_id       text not null references "user"("id") on delete cascade,
  created_at    timestamptz not null default now(),
  constraint referral_code_user_unique unique (user_id)
);
create index if not exists referral_code_user_idx on referral_code(user_id);

-- One row per earned reward. id = 'referral:<buyer_id>' — one row per buyer (Decision 1).
-- source_transaction_id records the currentTransactionId that triggered the reward;
-- a repeated call with the same source_transaction_id is a webhook replay and returns ok:true.
create table if not exists referral_ledger (
  id                    text primary key,
  sharer_id             text not null references "user"("id") on delete cascade,
  buyer_id              text not null references "user"("id") on delete cascade,
  code                  text not null,
  source_transaction_id text not null,
  created_at            timestamptz not null default now(),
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
alter table credit_ledger drop constraint if exists credit_ledger_reason_check;
alter table credit_ledger add constraint credit_ledger_reason_check
  check (reason in ('free', 'purchase', 'spend', 'refund', 'tester', 'referral'));
alter table credit_ledger drop constraint if exists credit_ledger_delta_matches_reason;
alter table credit_ledger add constraint credit_ledger_delta_matches_reason check (
  (reason in ('free', 'purchase', 'refund', 'referral') and delta >= 0)
  or (reason = 'spend' and delta < 0)
  or (reason = 'tester' and delta = 0)
);
