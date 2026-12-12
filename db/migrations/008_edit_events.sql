-- 008: durable, idempotent script-edit events.
-- A native recording can be edited before it has a server manifestation row, so
-- this intentionally does not reference manifestation.  profile ownership and
-- the deterministic event id are enough to count it safely.
create table if not exists manifestation_edit_event (
  profile_id       uuid not null references profile(id) on delete cascade,
  manifestation_id uuid not null,
  event_id         text not null,
  created_at       timestamptz not null default now(),
  primary key (profile_id, event_id)
);
create index if not exists manifestation_edit_event_manifestation_idx
  on manifestation_edit_event(profile_id, manifestation_id);
