-- 005: Variation support — parent link, focus text and duration choice.
-- Nullable on all three columns; no backfill; existing rows stay null.
-- Deleting the parent sets parent_id to null (variation becomes standalone).
alter table manifestation
  add column if not exists parent_id uuid references manifestation(id) on delete set null;

alter table manifestation
  add column if not exists focus text check (focus is null or length(focus) <= 120);

alter table manifestation
  add column if not exists duration_minutes int check (duration_minutes is null or duration_minutes in (3, 5, 10));

create index if not exists manifestation_parent_idx on manifestation(parent_id) where parent_id is not null;
