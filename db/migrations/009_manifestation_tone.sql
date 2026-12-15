-- 009: Tone choice for Deepen variations.
-- Nullable; no backfill; existing rows stay null.
-- Only the four delivery tones are accepted; unknown values are stored as null.
alter table manifestation
  add column if not exists tone text check (tone is null or tone in ('energetic', 'calm', 'soft', 'sleep'));
