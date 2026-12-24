-- 010: Read-along line timing for account library recordings.
-- Nullable; no backfill; existing rows continue to use character-count estimates.
alter table rendition add column if not exists line_starts jsonb;
alter table rendition add column if not exists line_ends   jsonb;
