// The saved library in Postgres. Every query is scoped to the caller's
// profile, so one person can never read or change another's rows.
// Takes any client with `query(text, params)`, so tests run on PGlite.
import {
  cleanTitle,
  type Library,
  type Manifestation,
  MAX_LINES,
  MAX_LINE,
  MAX_FOCUS,
  MAX_PLAYLIST_ITEMS,
  MAX_PLAYLIST_NAME,
  VARIATION_DURATIONS,
  type VariationDuration,
  type Playlist,
} from "@/lib/library/model";
import { type ToneId } from "@/lib/delivery";
import { MAX_WANT } from "@/lib/draftStore";

const TONE_IDS: ReadonlySet<string> = new Set(["energetic", "calm", "soft", "sleep"]);

export type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

const ms = (v: unknown) => (v instanceof Date ? v.getTime() : new Date(String(v)).getTime());

export async function ensureProfile(db: Db, userId: string): Promise<string> {
  const { rows } = await db.query(
    `insert into profile (user_id) values ($1)
     on conflict (user_id) do update set user_id = excluded.user_id
     returning id`,
    [userId],
  );
  return String(rows[0].id);
}

export async function loadLibrary(db: Db, profileId: string): Promise<Library> {
  const m = await db.query(
    `select m.id, m.title, m.description, m.first_name, m.created_at, m.updated_at,
            m.parent_id, m.focus, m.duration_minutes, m.edit_count, m.tone,
            r.script, r.voice_id, r.voice_name, r.audio_key, r.line_starts, r.line_ends
       from manifestation m
       left join lateral (
         select * from rendition where manifestation_id = m.id order by created_at desc limit 1
       ) r on true
      where m.profile_id = $1
      order by m.created_at desc`,
    [profileId],
  );
  const p = await db.query(
    `select p.id, p.name, p.created_at, p.updated_at,
            coalesce(array_agg(i.manifestation_id::text order by i.position) filter (where i.manifestation_id is not null), '{}') as items
       from playlist p left join playlist_item i on i.playlist_id = p.id
      where p.profile_id = $1
      group by p.id
      order by p.updated_at desc`,
    [profileId],
  );
  return {
    manifestations: m.rows.map((r) => {
      const dur = Number(r.duration_minutes);
      const durationMinutes: VariationDuration | undefined =
        VARIATION_DURATIONS.includes(dur as VariationDuration) ? (dur as VariationDuration) : undefined;
      return {
        id: String(r.id),
        title: String(r.title),
        want: String(r.description),
        firstName: String(r.first_name ?? ""),
        lines: Array.isArray(r.script) ? (r.script as string[]) : [],
        voiceId: String(r.voice_id ?? ""),
        voiceName: String(r.voice_name ?? ""),
        hasAudio: !!r.audio_key,
        createdAt: ms(r.created_at),
        updatedAt: ms(r.updated_at),
        ...(r.parent_id ? { parentId: String(r.parent_id) } : {}),
        ...(typeof r.focus === "string" && r.focus ? { focus: r.focus } : {}),
        ...(durationMinutes !== undefined ? { durationMinutes } : {}),
        ...(r.edit_count !== null && r.edit_count !== undefined ? { editCount: Number(r.edit_count) } : {}),
        ...(typeof r.tone === "string" && TONE_IDS.has(r.tone) ? { tone: r.tone as ToneId } : {}),
        ...cleanTimingArray(r.line_starts, (Array.isArray(r.script) ? r.script : []).length, "lineStarts"),
        ...cleanTimingArray(r.line_ends, (Array.isArray(r.script) ? r.script : []).length, "lineEnds"),
      };
    }),
    playlists: p.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      itemIds: (r.items as string[]) ?? [],
      createdAt: ms(r.created_at),
      updatedAt: ms(r.updated_at),
    })),
  };
}

/** Rename only a manifestation owned by this profile. */
export async function renameManifestation(db: Db, profileId: string, id: string, title: string): Promise<boolean> {
  const result = await db.query(
    `update manifestation set title = $3 where id = $1 and profile_id = $2 returning id`,
    [id, profileId, title],
  );
  return result.rows.length > 0;
}

/** Validates a manifestation sent by a browser. Returns null when it is not acceptable. */
export function cleanManifestation(raw: unknown, id: string): Manifestation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === "string" ? cleanTitle(r.title) : "";
  const lines = Array.isArray(r.lines)
    ? r.lines.filter((l): l is string => typeof l === "string").map((l) => l.trim().slice(0, MAX_LINE)).filter(Boolean)
    : [];
  // The wish is never cut. The column holds 280; runs of spaces or line breaks are folded only when
  // they would not fit, which is how Create counts it. Longer still is refused, not shortened.
  const typed = typeof r.want === "string" ? r.want : "";
  const want = typed.length > MAX_WANT ? typed.replace(/\s+/g, " ").trim() : typed;
  if (!title || !lines.length || lines.length > MAX_LINES || want.length > MAX_WANT) return null;
  const now = Date.now();
  const t = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= now + 60_000 ? v : now);
  const rawDur = r.durationMinutes;
  const durationMinutes: VariationDuration | undefined =
    VARIATION_DURATIONS.includes(rawDur as VariationDuration) ? (rawDur as VariationDuration) : undefined;
  return {
    id,
    title,
    want,
    firstName: typeof r.firstName === "string" ? r.firstName.slice(0, 40) : "",
    lines,
    voiceId: typeof r.voiceId === "string" ? r.voiceId.slice(0, 80) : "",
    voiceName: typeof r.voiceName === "string" ? r.voiceName.slice(0, 80) : "",
    hasAudio: false,
    createdAt: t(r.createdAt),
    updatedAt: now,
    ...(typeof r.parentId === "string" && isId(r.parentId) ? { parentId: r.parentId } : {}),
    ...(typeof r.focus === "string" && r.focus ? { focus: r.focus.slice(0, MAX_FOCUS) } : {}),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
    ...(typeof r.tone === "string" && TONE_IDS.has(r.tone) ? { tone: r.tone as ToneId } : {}),
    ...cleanTimingArray(r.lineStarts, lines.length, "lineStarts"),
    ...cleanTimingArray(r.lineEnds, lines.length, "lineEnds"),
  };
}

function isFiniteShare(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
}

function cleanTimingArray(raw: unknown, count: number, key: "lineStarts" | "lineEnds"): { lineStarts?: number[] } | { lineEnds?: number[] } {
  if (
    Array.isArray(raw) &&
    raw.length === count &&
    raw.every(isFiniteShare) &&
    raw.every((n: number, i: number) => i === 0 || n >= raw[i - 1])
  ) {
    return { [key]: raw as number[] } as { lineStarts?: number[] } | { lineEnds?: number[] };
  }
  return {};
}

/**
 * Creates or replaces a manifestation and its current script.
 * `audio`: an object stores that recording; null removes it; undefined keeps the current one.
 * Returns the storage keys no longer referenced, for the caller to delete,
 * or null when the id belongs to someone else.
 */
export async function putManifestation(
  db: Db,
  profileId: string,
  m: Manifestation,
  audio: { key: string; mime: string; bytes?: number } | null | undefined,
  offerFree = false,
): Promise<string[] | null> {
  const up = await db.query(
    `insert into manifestation (id, profile_id, title, description, first_name, parent_id, focus, duration_minutes, tone, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, to_timestamp($10 / 1000.0), now())
     on conflict (id) do update
       set title = excluded.title, description = excluded.description,
           first_name = excluded.first_name,
           parent_id = excluded.parent_id,
           focus = excluded.focus,
           duration_minutes = excluded.duration_minutes,
           tone = excluded.tone,
           is_library = false,
           updated_at = now()
       where manifestation.profile_id = excluded.profile_id
     returning id`,
    [m.id, profileId, m.title, m.want, m.firstName, m.parentId ?? null, m.focus ?? null, m.durationMinutes ?? null, m.tone ?? null, m.createdAt],
  );
  if (!up.rows.length) return null;
  // A native-only recording may have accumulated edit events before its
  // manifestation is ever synced. Fold those events into the durable column
  // without lowering an existing server count.
  await db.query(
    `update manifestation set edit_count = greatest(edit_count, (
       select count(*)::int from manifestation_edit_event
        where profile_id = $1 and manifestation_id = $2
     )) where id = $2 and profile_id = $1`,
    [profileId, m.id],
  );
  const old = await db.query(`select id, audio_key, audio_mime, audio_bytes from rendition where manifestation_id = $1`, [m.id]);
  const current = old.rows[0];
  const keep =
    audio === undefined && current?.audio_key
      ? { key: String(current.audio_key), mime: String(current.audio_mime ?? ""), bytes: Number(current.audio_bytes ?? 0) }
      : null;
  const next = audio ?? keep;
  await db.query(`delete from rendition where manifestation_id = $1`, [m.id]);
  await db.query(
    `insert into rendition (manifestation_id, script, voice_id, voice_name, audio_key, audio_mime, audio_bytes, line_starts, line_ends)
     values ($1, $2::jsonb, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`,
    [m.id, JSON.stringify(m.lines), m.voiceId, m.voiceName, next?.key ?? null, next?.mime ?? null, next ? (next.bytes ?? 0) : 0,
     m.lineStarts ? JSON.stringify(m.lineStarts) : null, m.lineEnds ? JSON.stringify(m.lineEnds) : null],
  );
  if (offerFree && next?.key) {
    const creatorIds = process.env.APP_CREATOR_USER_IDS?.split(",").map((id) => id.trim()).filter(Boolean);
    if (creatorIds?.length) {
      await db.query(
        `update manifestation m set is_library = true from profile p
          where m.id = $1 and m.profile_id = $2 and p.id = m.profile_id and p.user_id = any($3::text[])`,
        [m.id, profileId, creatorIds],
      );
    }
  }
  return old.rows.map((r) => r.audio_key).filter((k): k is string => typeof k === "string" && k !== next?.key);
}

/**
 * Idempotently increments the edit count for a manifestation owned by this profile.
 * `editEventId` must begin `edit:{id}:` and identify one occurrence.
 * Returns "invalid" for a malformed/mismatched event, "not-found" when no
 * matching manifestation or queued native event exists, otherwise its count.
 */
export async function notifyScriptEdit(db: Db, profileId: string, id: string, editEventId: string, retry = false): Promise<number | "invalid" | "not-found" | "stale"> {
  const m = /^edit:([0-9a-f-]{36}):(\d+)$/.exec(editEventId);
  if (!m) return "invalid";
  if (m[1] !== id) return "invalid";
  const n = Number.parseInt(m[2], 10);
  if (n < 1 || n > 100_000) return "invalid";
  // A server manifestation owned by someone else must remain invisible. An id
  // with no server row is a valid native-only recording and can be queued.
  const owner = await db.query(`select profile_id from manifestation where id = $1`, [id]);
  if (owner.rows.length && String(owner.rows[0].profile_id) !== profileId) return "not-found";
  // One statement is essential: if its update cannot commit, its event insert
  // cannot commit either, so retrying the same occurrence remains countable.
  const event = await db.query(
    `with current as materialized (
       select edit_count from manifestation where id = $2 and profile_id = $1 for update
     ), inserted as (
       insert into manifestation_edit_event (profile_id, manifestation_id, event_id)
       select $1, $2, $3 where not exists (select 1 from current) or exists (select 1 from current where edit_count < $4)
       on conflict (profile_id, event_id) do nothing
       returning event_id
     )
     update manifestation set edit_count = edit_count + 1
      where id = $2 and profile_id = $1 and exists (select 1 from inserted)
     returning edit_count`,
    [profileId, id, editEventId, n],
  );
  if (event.rows.length) return Number(event.rows[0].edit_count);
  const manifestation = await db.query(`select edit_count from manifestation where id = $1 and profile_id = $2`, [id, profileId]);
  if (manifestation.rows.length) {
    const seen = await db.query(`select 1 from manifestation_edit_event where profile_id = $1 and event_id = $2`, [profileId, editEventId]);
    // A recorded deterministic id is always a successful replay. A distinct
    // stale event cannot pass the count predicate in the atomic statement.
    if (seen.rows.length) return Number(manifestation.rows[0].edit_count);
    return Number(manifestation.rows[0].edit_count);
  }
  const queued = await db.query(
    `select count(*)::int as edit_count from manifestation_edit_event
      where profile_id = $1 and manifestation_id = $2`,
    [profileId, id],
  );
  if (!queued.rows.length) return "not-found";
  return Number(queued.rows[0].edit_count);
}

// Per-account storage limits for recordings. Uploads are client-supplied and
// separate from generation limits, so they need their own ceiling.
export const MAX_ACCOUNT_AUDIO_BYTES = 200 * 1024 * 1024;
export const MAX_ACCOUNT_RECORDINGS = 200;
/** Uploads a user may have in flight at once (reserved but not yet saved). */
export const MAX_PENDING_UPLOADS = 3;
/** Shown to the listener as they are: the limit, its number and what to do. */
export const RECORDINGS_FULL = `Your account has reached its limit of ${MAX_ACCOUNT_RECORDINGS} saved recordings. Delete a recording from your Library, then save again.`;
export const STORAGE_FULL = `Your account has reached its ${MAX_ACCOUNT_AUDIO_BYTES / 1024 / 1024} MB storage limit for recordings. Delete a recording from your Library, then save again.`;
const UPLOADS_FULL = `Too many uploads at once: your account can save ${MAX_PENDING_UPLOADS} recordings at a time. Wait for them to finish, then save again. This can take up to 10 minutes.`;

/** Recordings the profile holds now: count and total bytes. */
export async function audioUsage(db: Db, profileId: string): Promise<{ count: number; bytes: number }> {
  const { rows } = await db.query(
    `select count(*)::int as n, coalesce(sum(r.audio_bytes), 0)::bigint as b
       from rendition r join manifestation m on m.id = r.manifestation_id
      where m.profile_id = $1 and r.audio_key is not null`,
    [profileId],
  );
  return { count: Number(rows[0]?.n ?? 0), bytes: Number(rows[0]?.b ?? 0) };
}

/**
 * Why a new upload of `size` bytes is refused, or null if it fits. Counts what
 * is stored plus uploads still in flight (reserved keys not yet saved).
 * `replacing`: the manifestation whose current recording this upload replaces.
 */
export async function uploadRefusal(db: Db, userId: string, size: number, replacing?: string): Promise<string | null> {
  const p = await db.query(`select id from profile where user_id = $1`, [userId]);
  const used = p.rows[0] ? await audioUsage(db, String(p.rows[0].id)) : { count: 0, bytes: 0 };
  if (p.rows[0] && replacing) {
    // Re-recording replaces the current file, so it does not count against the new one.
    const cur = await db.query(
      `select coalesce(sum(r.audio_bytes), 0)::bigint as b, count(*)::int as n
         from rendition r join manifestation m on m.id = r.manifestation_id
        where m.id = $1 and m.profile_id = $2 and r.audio_key is not null`,
      [replacing, String(p.rows[0].id)],
    );
    used.bytes -= Number(cur.rows[0]?.b ?? 0);
    used.count -= Number(cur.rows[0]?.n ?? 0);
  }
  const pending = await db.query(
    `select count(*)::int as n from blob_tombstone
      where kind = 'upload' and key like $1 and created_at > now() - interval '10 minutes'`,
    [`audio/${userId}/%`],
  );
  const inFlight = Number(pending.rows[0]?.n ?? 0);
  if (inFlight >= MAX_PENDING_UPLOADS) return UPLOADS_FULL;
  if (used.count + inFlight >= MAX_ACCOUNT_RECORDINGS) return RECORDINGS_FULL;
  if (used.bytes + size > MAX_ACCOUNT_AUDIO_BYTES) return STORAGE_FULL;
  return null;
}

/** Deletes one manifestation; returns its storage keys, or null when it belongs to another profile.
 *  Returns [] when the item is already gone (idempotent: a second delete is a no-op, not an error). */
export async function deleteManifestation(db: Db, profileId: string, id: string): Promise<string[] | null> {
  // Lock the row first, so a save cannot add a recording between reading the keys and deleting.
  await db.query(`select id from manifestation where id = $1 and profile_id = $2 for update`, [id, profileId]);
  const keys = await db.query(
    `select r.audio_key from rendition r join manifestation m on m.id = r.manifestation_id
      where m.id = $1 and m.profile_id = $2 and r.audio_key is not null`,
    [id, profileId],
  );
  const del = await db.query(`delete from manifestation where id = $1 and profile_id = $2 returning id`, [id, profileId]);
  if (!del.rows.length) {
    // Distinguish "already deleted" (idempotent → []) from "belongs to another profile" (→ null).
    const taken = await db.query(`select id from manifestation where id = $1`, [id]);
    return taken.rows.length ? null : [];
  }
  return keys.rows.map((r) => String(r.audio_key));
}

export async function getAudio(db: Db, profileId: string, id: string): Promise<{ key: string; mime: string } | null> {
  const { rows } = await db.query(
    `select r.audio_key, r.audio_mime from rendition r join manifestation m on m.id = r.manifestation_id
      where m.id = $1 and m.profile_id = $2 and r.audio_key is not null
      order by r.created_at desc limit 1`,
    [id, profileId],
  );
  return rows[0] ? { key: String(rows[0].audio_key), mime: String(rows[0].audio_mime ?? "audio/mpeg") } : null;
}

/** Creates or replaces a playlist. Items the caller does not own are dropped. False when the id is someone else's. */
export async function putPlaylist(db: Db, profileId: string, p: Playlist): Promise<boolean> {
  const name = cleanTitle(p.name).slice(0, MAX_PLAYLIST_NAME) || "My playlist";
  const up = await db.query(
    `insert into playlist (id, profile_id, name, created_at, updated_at)
     values ($1, $2, $3, to_timestamp($4 / 1000.0), now())
     on conflict (id) do update set name = excluded.name, updated_at = now()
       where playlist.profile_id = excluded.profile_id
     returning id`,
    [p.id, profileId, name, p.createdAt],
  );
  if (!up.rows.length) return false;
  const wanted = [...new Set(p.itemIds.filter(isId))].slice(0, MAX_PLAYLIST_ITEMS);
  const owned = wanted.length
    ? new Set(
        (await db.query(`select id::text from manifestation where profile_id = $1 and id = any($2::uuid[])`, [profileId, wanted])).rows.map(
          (r) => String(r.id),
        ),
      )
    : new Set<string>();
  const ids = wanted.filter((id) => owned.has(id));
  await db.query(`delete from playlist_item where playlist_id = $1`, [p.id]);
  if (ids.length) {
    await db.query(
      `insert into playlist_item (playlist_id, manifestation_id, position)
       select $1, x.id, x.pos from unnest($2::uuid[]) with ordinality as x(id, pos)`,
      [p.id, ids],
    );
  }
  return true;
}

export async function deletePlaylist(db: Db, profileId: string, id: string): Promise<boolean> {
  const { rows } = await db.query(`delete from playlist where id = $1 and profile_id = $2 returning id`, [id, profileId]);
  return rows.length > 0;
}

/** Deletes the user and, by cascade, everything they own. Returns storage keys to delete. */
export async function deleteAccount(db: Db, userId: string): Promise<string[]> {
  // Every save takes this profile row's lock first (ensureProfile upserts it in
  // the same transaction), so holding it here means no save can commit a new
  // recording between reading the keys and deleting the rows.
  await db.query(`select id from profile where user_id = $1 for update`, [userId]);
  const keys = await db.query(
    `select r.audio_key from rendition r
       join manifestation m on m.id = r.manifestation_id
       join profile p on p.id = m.profile_id
      where p.user_id = $1 and r.audio_key is not null
     union
     select to_jsonb(l)->'response_meta'->'body'->>'copyKey' from credit_ledger l
      where l.user_id = $1 and to_jsonb(l)->'response_meta'->'body' ? 'copyKey'`, // to_jsonb: the column may not exist yet (006)
    [userId],
  );
  await db.query(`delete from "user" where id = $1`, [userId]);
  return keys.rows.map((r) => String(r.audio_key));
}

/** Records storage keys to delete, in the caller's transaction. */
export async function addTombstones(db: Db, keys: string[], kind: "upload" | "delete" = "delete"): Promise<void> {
  if (!keys.length) return;
  // A key reserved for an upload that later needs deleting becomes a deletion.
  await db.query(
    `insert into blob_tombstone (key, kind) select unnest($1::text[]), $2
     on conflict (key) do update set kind = 'delete' where excluded.kind = 'delete'`,
    [keys, kind],
  );
}

/**
 * Leftovers old enough to be safe to remove. A fresh tombstone may be a key a
 * save has reserved and is still uploading, so only those older than
 * `minAgeMinutes` are returned.
 */
export async function oldestTombstones(db: Db, limit = 50, minAgeMinutes = 10): Promise<string[]> {
  const { rows } = await db.query(
    `select key from blob_tombstone where created_at <= now() - make_interval(mins => $2) order by created_at limit $1`,
    [limit, minAgeMinutes],
  );
  return rows.map((r) => String(r.key));
}

/** True while `key` is reserved for an upload that no row has adopted yet. */
export async function isPendingUpload(db: Db, key: string): Promise<boolean> {
  const { rows } = await db.query(`select 1 from blob_tombstone where key = $1 and kind = 'upload'`, [key]);
  return rows.length > 0;
}

export async function clearTombstones(db: Db, keys: string[]): Promise<void> {
  if (keys.length) await db.query(`delete from blob_tombstone where key = any($1::text[])`, [keys]);
}

/** Edit-count histogram for the admin chart (N445). */
export async function editCountStats(db: Db): Promise<{ editCount: number; recordings: number }[]> {
  const { rows } = await db.query(
    `select edit_count, count(*)::int as recordings from (
       select m.id, m.edit_count
         from manifestation m
       union all
       select e.manifestation_id, count(*)::int as edit_count
         from manifestation_edit_event e
        where not exists (select 1 from manifestation m where m.id = e.manifestation_id and m.profile_id = e.profile_id)
        group by e.profile_id, e.manifestation_id
     ) counted
     group by edit_count
     order by edit_count`,
    [],
  );
  return rows.map((r) => ({ editCount: Number(r.edit_count), recordings: Number(r.recordings) }));
}
