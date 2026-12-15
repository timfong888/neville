-- 006: store response metadata on fulfilled spends so a retry can get the stored result back
-- instead of a 409 attempt_already_used (neville #616, #617 option B).
-- Nullable: only set when the spend is fulfilled with storable audio (Deepen large audio).
alter table credit_ledger add column if not exists response_meta jsonb;
