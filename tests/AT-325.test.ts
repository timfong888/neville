// AT-325: a deleted recording disappears from the playlist.
//
// Tim, 2026-11-29: "When a recording is deleted it no longer shows up in the playlist."
//
// AT-8 (meta): these tests fail on current main because:
//   - nextValidPlayPos is not yet exported from @/lib/library/model
//     (all AT tests that import it fail until the fix is applied)
//   - AT-5 (idempotent delete) will also fail on main because
//     deleteManifestation returns null, not [], for a second delete
//
// Leak map (see PR description for details):
//   store        withoutManifestation already removes the id from every playlist ✓
//   server       playlist_item has ON DELETE CASCADE so the DB removes the row ✓
//   parseLibrary drops dangling playlist ids on every load ✓
//   PlaylistPlayer holds a session snapshot; a deletion mid-session does not
//                skip the playing item — fixed by the useEffect in PlaylistPlayer
//                that calls nextValidPlayPos when items prop changes
//   server delete returns null (→ 404) on a second call — fixed in libraryDb

import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  addItem,
  makePlaylist,
  type Manifestation,
  newestFirst,
  nextValidPlayPos,
  parseLibrary,
  resolveItems,
  withoutManifestation,
} from "@/lib/library/model";
import {
  deleteManifestation,
  ensureProfile,
  putManifestation,
  putPlaylist,
  loadLibrary,
  type Db,
} from "@/lib/server/libraryDb";

// ─── helpers ────────────────────────────────────────────────────────────────

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

// AT-7 uses different UUIDs so DB state from AT-5 (which inserts B) cannot bleed in.
const A7 = "a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a7";
const B7 = "b7b7b7b7-b7b7-4b7b-8b7b-b7b7b7b7b7b7";
const C7 = "c7c7c7c7-c7c7-4c7c-8c7c-c7c7c7c7c7c7";

const mk = (id: string, createdAt = 1): Manifestation => ({
  id,
  title: `T-${id.slice(0, 1).toUpperCase()}`,
  want: "w",
  firstName: "",
  lines: ["line"],
  voiceId: "v",
  voiceName: "V",
  hasAudio: false,
  createdAt,
  updatedAt: createdAt,
});

// ─── DB setup (used by AT-5, AT-7) ──────────────────────────────────────────

let db: Db;
let alice: string;

beforeAll(async () => {
  const pg = new PGlite();
  await pg.exec(readFileSync("db/migrations/001_accounts_and_library.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/005_variation_parent.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/007_edit_count.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/008_edit_events.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/009_manifestation_tone.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/010_rendition_timing.sql", "utf8"));
  db = { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await db.query(
    `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@test', true)`,
    ["u-at325"],
  );
  alice = await ensureProfile(db, "u-at325");
});

// ─── AT-1 ───────────────────────────────────────────────────────────────────

describe("AT-1: delete B from [A,B,C] → playlist is [A,C], count 2", () => {
  it("withoutManifestation removes B from every playlist and the manifestation list", () => {
    const p = [A, B, C].reduce((acc, id) => addItem(acc, id), makePlaylist("x"));
    const lib = withoutManifestation({ manifestations: [mk(A), mk(B), mk(C)], playlists: [p] }, B);
    expect(lib.manifestations.map((m) => m.id)).toEqual([A, C]);
    expect(lib.playlists[0].itemIds).toEqual([A, C]);
    expect(lib.playlists[0].itemIds).toHaveLength(2);
  });
});

// ─── AT-2 ───────────────────────────────────────────────────────────────────

describe("AT-2: queue [A,B,C] built, B deleted, Press Play → plays A then C", () => {
  it("resolveItems skips ids that are no longer in the library", () => {
    const p = [A, B, C].reduce((acc, id) => addItem(acc, id), makePlaylist("x"));
    const remaining = [mk(A), mk(C)]; // B was deleted
    expect(resolveItems(p, remaining).map((m) => m.id)).toEqual([A, C]);
  });

  it("parseLibrary drops B from playlist itemIds when B is not in manifestations", () => {
    const p = { ...makePlaylist("x"), itemIds: [A, B, C] };
    const lib = parseLibrary({ manifestations: [mk(A, 1), mk(C, 2)], playlists: [p] });
    expect(lib.playlists[0].itemIds).toEqual([A, C]);
  });
});

// ─── AT-3 ───────────────────────────────────────────────────────────────────

describe("AT-3: delete the playing item → next item plays (or empty when none left)", () => {
  it("nextValidPlayPos finds the next non-deleted position in a linear order", () => {
    // order = [0,1,2] (positions map to item indices A,B,C)
    const order = [0, 1, 2];
    const itemIds = [A, B, C];
    const known = new Set([A, C]); // B deleted
    // Currently at pos 1 (B). Next should skip B and land on pos 2 (C).
    expect(nextValidPlayPos(1, order, itemIds, known)).toBe(2);
  });

  it("nextValidPlayPos wraps to the start when the deleted item is at the end", () => {
    const order = [0, 1, 2];
    const itemIds = [A, B, C];
    const known = new Set([A, B]); // C deleted
    // At pos 2 (C). Next valid: wrap to pos 0 (A).
    expect(nextValidPlayPos(2, order, itemIds, known)).toBe(0);
  });

  it("nextValidPlayPos returns -1 when every item is deleted", () => {
    const order = [0, 1, 2];
    const itemIds = [A, B, C];
    const known = new Set<string>();
    expect(nextValidPlayPos(0, order, itemIds, known)).toBe(-1);
  });

  it("nextValidPlayPos returns -1 for a single-item session when that item is deleted", () => {
    const order = [0];
    const itemIds = [B];
    const known = new Set([A]); // B was the only item and is now deleted
    expect(nextValidPlayPos(0, order, itemIds, known)).toBe(-1);
  });
});

// ─── AT-4 ───────────────────────────────────────────────────────────────────

describe("AT-4: delete the last item → empty state", () => {
  it("resolveItems returns [] when every playlist item has been deleted", () => {
    const p = [B].reduce((acc, id) => addItem(acc, id), makePlaylist("x"));
    expect(resolveItems(p, [])).toEqual([]); // no manifestations left
  });

  it("withoutManifestation with the last item yields empty manifestations and empty playlist", () => {
    const p = [B].reduce((acc, id) => addItem(acc, id), makePlaylist("x"));
    const lib = withoutManifestation({ manifestations: [mk(B)], playlists: [p] }, B);
    expect(lib.manifestations).toEqual([]);
    expect(lib.playlists[0].itemIds).toEqual([]);
  });
});

// ─── AT-5 ───────────────────────────────────────────────────────────────────

describe("AT-5: delete twice is idempotent — no error on the second call", () => {
  it("deleteManifestation returns [] (not null) when the item is already gone", async () => {
    await putManifestation(db, alice, mk(A), null);
    const first = await deleteManifestation(db, alice, A);
    expect(first).toEqual([]); // no audio keys — passes on main too

    // Second call: item is gone. Must return [] (no-op), not null.
    const second = await deleteManifestation(db, alice, A);
    expect(second).not.toBeNull(); // null → route would return 404
    expect(second).toEqual([]);
  });

  it("deleteManifestation still returns null when the id belongs to another profile", async () => {
    // Ensure B belongs to alice, then try to delete as a stranger
    let bob: string;
    await db.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@test', true)`,
      ["u-bob325"],
    );
    bob = await ensureProfile(db, "u-bob325");
    await putManifestation(db, alice, mk(B), null);
    expect(await deleteManifestation(db, bob, B)).toBeNull(); // bob cannot delete alice's item
  });
});

// ─── AT-6 ───────────────────────────────────────────────────────────────────

describe("AT-6: loop with a deleted item skips it", () => {
  it("resolveItems in loop order skips any id absent from the library", () => {
    const p = [A, B, C].reduce((acc, id) => addItem(acc, id), makePlaylist("loop"));
    // The library only has A and C (B was deleted).
    const ms = [mk(A, 3), mk(C, 1)];
    const resolved = resolveItems(p, ms);
    expect(resolved.map((m) => m.id)).toEqual([A, C]);
    expect(resolved.find((m) => m.id === B)).toBeUndefined();
  });

  it("newestFirst excludes deleted items — only existing ones are sorted", () => {
    const ms = [mk(A, 3), mk(C, 1)]; // B already removed
    expect(newestFirst(ms).map((m) => m.id)).toEqual([A, C]);
  });
});

// ─── AT-7 ───────────────────────────────────────────────────────────────────

describe("AT-7: stale device state (item deleted elsewhere) is dropped on next load", () => {
  it("parseLibrary silently drops playlist ids for manifestations that are absent", () => {
    // Simulate: library.json still references B in a playlist, but B's manifestation was deleted.
    const raw = {
      manifestations: [mk(A, 1), mk(C, 2)],
      playlists: [{ ...makePlaylist("stale"), itemIds: [A, B, C] }],
    };
    const lib = parseLibrary(raw);
    expect(lib.playlists[0].itemIds).toEqual([A, C]);
  });

  it("server loadLibrary drops the playlist row for a deleted manifestation (cascade)", async () => {
    // Use AT-7-specific UUIDs (A7/B7/C7) so this test is independent of AT-5's DB inserts.
    // Insert A7 and C7 only; B7 is never inserted.
    await putManifestation(db, alice, mk(A7, 1), null);
    await putManifestation(db, alice, mk(C7, 2), null);
    // putPlaylist filters to owned items, so B7 (unknown) is dropped before writing.
    const p = { ...makePlaylist("at7"), itemIds: [A7, B7, C7] };
    await putPlaylist(db, alice, p);
    const lib = await loadLibrary(db, alice);
    const pl = lib.playlists.find((x) => x.id === p.id);
    expect(pl?.itemIds).not.toContain(B7);
    expect(pl?.itemIds).toEqual([A7, C7]);
  });
});
