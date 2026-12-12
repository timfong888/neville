-- 007: track how many times each manifestation's script has been edited (N445).
-- Default 0: existing rows get zero edits, as expected.
alter table manifestation add column if not exists edit_count integer not null default 0;
