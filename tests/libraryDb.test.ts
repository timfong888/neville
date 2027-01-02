import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { addItem, makePlaylist, type Manifestation } from "@/lib/library/model";
import {
  addTombstones,
  audioUsage,
  MAX_ACCOUNT_AUDIO_BYTES,
  MAX_PENDING_UPLOADS,
  uploadRefusal,
  clearTombstones,
  isPendingUpload,
  oldestTombstones,
  cleanManifestation,
  type Db,
  deleteAccount,
  deleteManifestation,
  deletePlaylist,
  ensureProfile,
  getAudio,
  loadLibrary,
  putManifestation,
  putPlaylist,
  renameManifestation,
} from "@/lib/server/libraryDb";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

let db: Db;
let alice: string;
let bob: string;

const m = (id: string, title: string): Manifestation => ({
  id,
  title,
  want: "w",
  firstName: "Al",
  lines: ["one", "two"],
  voiceId: "v",
  voiceName: "V",
  hasAudio: false,
  createdAt: Date.now() - 1000,
  updatedAt: Date.now(),
});

beforeAll(async () => {
  const pg = new PGlite();
  await pg.exec(readFileSync("db/migrations/001_accounts_and_library.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/004_credit_ledger.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/005_variation_parent.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/007_edit_count.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/008_edit_events.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/009_manifestation_tone.sql", "utf8"));
  await pg.exec(readFileSync("db/migrations/010_rendition_timing.sql", "utf8"));
  db = { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
  for (const u of ["u-alice", "u-bob"]) {
    await db.query(`insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`, [u]);
  }
  alice = await ensureProfile(db, "u-alice");
  bob = await ensureProfile(db, "u-bob");
});

describe("library in Postgres", () => {
  it("ensureProfile is idempotent", async () => {
    expect(await ensureProfile(db, "u-alice")).toBe(alice);
  });

  it("saves, keeps audio on a title edit, drops it when asked", async () => {
    expect(await putManifestation(db, alice, m(A, "First"), { key: "k1", mime: "audio/wav" })).toEqual([]);
    expect((await getAudio(db, alice, A))?.key).toBe("k1");
    const rendition = (await db.query(`select * from rendition where manifestation_id = $1`, [A])).rows;
    expect(await renameManifestation(db, alice, A, "Renamed")).toBe(true);
    expect((await db.query(`select * from rendition where manifestation_id = $1`, [A])).rows).toEqual(rendition);
    let lib = await loadLibrary(db, alice);
    expect(lib.manifestations[0]).toMatchObject({ id: A, title: "Renamed", hasAudio: true, lines: ["one", "two"] });
    expect(await putManifestation(db, alice, { ...m(A, "Renamed"), lines: ["new"] }, null)).toEqual(["k1"]);
    lib = await loadLibrary(db, alice);
    expect(lib.manifestations[0]).toMatchObject({ hasAudio: false, lines: ["new"] });
  });

  it("removes free-library provenance when a user replaces an item", async () => {
    await db.query(`update manifestation set is_library = true where id = $1`, [A]);
    await putManifestation(db, alice, { ...m(A, "Renamed"), lines: ["user text"] }, undefined);
    const result = await db.query(`select is_library from manifestation where id = $1`, [A]);
    expect(result.rows[0].is_library).toBe(false);
  });

  it("never lets one person read or change another's rows", async () => {
    expect(await putManifestation(db, bob, m(A, "Hijack"), null)).toBeNull();
    expect(await renameManifestation(db, bob, A, "Hijack")).toBe(false);
    expect(await renameManifestation(db, bob, B, "Missing")).toBe(false);
    expect(await getAudio(db, bob, A)).toBeNull();
    expect(await deleteManifestation(db, bob, A)).toBeNull();
    expect((await loadLibrary(db, bob)).manifestations).toEqual([]);
    expect((await loadLibrary(db, alice)).manifestations[0].title).toBe("Renamed");
  });

  it("stores playlists in order and drops items the caller does not own", async () => {
    await putManifestation(db, alice, m(B, "Second"), { key: "k2", mime: "audio/wav" });
    await putManifestation(db, bob, m(C, "Bob's"), null);
    const p = [B, C, A].reduce((acc, id) => addItem(acc, id), makePlaylist("Morning"));
    expect(await putPlaylist(db, alice, p)).toBe(true);
    let lib = await loadLibrary(db, alice);
    expect(lib.playlists[0]).toMatchObject({ id: p.id, name: "Morning", itemIds: [B, A] });
    expect(await putPlaylist(db, bob, { ...p, name: "Mine now" })).toBe(false);
    expect(await deletePlaylist(db, bob, p.id)).toBe(false);
    expect(await deleteManifestation(db, alice, B)).toEqual(["k2"]);
    lib = await loadLibrary(db, alice);
    expect(lib.playlists[0].itemIds).toEqual([A]);
  });

  it("deleting the account removes everything and returns the audio keys", async () => {
    await putManifestation(db, alice, m(B, "Again"), { key: "k3", mime: "audio/wav" });
    expect((await deleteAccount(db, "u-alice")).sort()).toEqual(["k3"]);
    const count = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0].n;
    expect(await count(`select count(*)::int as n from profile where user_id = 'u-alice'`)).toBe(0);
    expect(await count(`select count(*)::int as n from manifestation where profile_id = $1`, [alice])).toBe(0);
    expect(await count(`select count(*)::int as n from rendition where manifestation_id = any($1::uuid[])`, [[A, B]])).toBe(0);
    expect(await count(`select count(*)::int as n from playlist where profile_id = $1`, [alice])).toBe(0);
    expect((await loadLibrary(db, bob)).manifestations).toHaveLength(1);
  });
});

describe("recordings waiting for deletion", () => {
  it("are kept until cleared, oldest first, without duplicates", async () => {
    await addTombstones(db, ["t1", "t2"]);
    await addTombstones(db, ["t2", "t3"]);
    expect(await oldestTombstones(db, 10, 0)).toEqual(expect.arrayContaining(["t1", "t2", "t3"]));
    await clearTombstones(db, ["t1", "t2"]);
    expect(await oldestTombstones(db, 10, 0)).toEqual(["t3"]);
    await clearTombstones(db, ["t3"]);
  });

  it("the sweep leaves fresh ones alone: they may be uploads still in progress", async () => {
    await addTombstones(db, ["fresh"]);
    await db.query(`insert into blob_tombstone (key, created_at) values ('stale', now() - interval '11 minutes')`);
    expect(await oldestTombstones(db)).toEqual(["stale"]);
    await clearTombstones(db, ["fresh", "stale"]);
  });

  it("a key is a pending upload only while reserved and not yet adopted or marked for deletion", async () => {
    expect(await isPendingUpload(db, "audio/u-alice/pending.wav")).toBe(false);
    await addTombstones(db, ["audio/u-alice/pending.wav"], "upload");
    expect(await isPendingUpload(db, "audio/u-alice/pending.wav")).toBe(true);
    // Adopted by a row: the save clears the record.
    await clearTombstones(db, ["audio/u-alice/pending.wav"]);
    expect(await isPendingUpload(db, "audio/u-alice/pending.wav")).toBe(false);
    // Reserved, then its row was deleted: a deletion, not an upload.
    await addTombstones(db, ["audio/u-alice/gone.wav"], "upload");
    await addTombstones(db, ["audio/u-alice/gone.wav"]);
    expect(await isPendingUpload(db, "audio/u-alice/gone.wav")).toBe(false);
    await clearTombstones(db, ["audio/u-alice/gone.wav"]);
  });

  it("an account deletion that rolls back leaves its rows and records nothing", async () => {
    await db.query("begin");
    const keys = await deleteAccount(db, "u-bob");
    await addTombstones(db, keys.length ? keys : ["bob-key"]);
    await db.query("rollback");
    expect((await loadLibrary(db, bob)).manifestations).toHaveLength(1);
    expect(await oldestTombstones(db, 10, 0)).toEqual([]);
  });
});

describe("input from the browser", () => {
  it("rejects empty scripts and caps sizes", () => {
    expect(cleanManifestation({ title: "x", lines: [] }, A)).toBeNull();
    expect(cleanManifestation({ title: "  ", lines: ["a"] }, A)).toBeNull();
    const c = cleanManifestation({ title: "t".repeat(200), lines: ["a", 5], createdAt: 9e15 }, A)!;
    expect(c.title).toHaveLength(80);
    expect(c.lines).toEqual(["a"]);
    expect(c.createdAt).toBeLessThanOrEqual(Date.now());
  });

  it("never cuts a wish: one that fits as Create counts it keeps every word (#1052)", async () => {
    // 300 characters as typed, 276 once each run of spaces or line breaks counts as one, as Create does.
    const typed = "I am calm.\n\n\n".repeat(21) + "I am calm and I am free now.".padEnd(27, "!");
    const collapsed = typed.replace(/\s+/g, " ");
    expect([typed.length > 280, collapsed.length <= 280]).toEqual([true, true]);
    await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-dee', 'Dee', 'dee@x.test', true)`);
    const dee = await ensureProfile(db, "u-dee");
    const id = "66666666-6666-4666-8666-666666666666";
    await putManifestation(db, dee, cleanManifestation({ title: "t", lines: ["a"], want: typed }, id)!, null);
    expect((await loadLibrary(db, dee)).manifestations[0].want).toBe(collapsed);
  });

  it("refuses a wish over the limit, so the device keeps the whole copy", () => {
    expect(cleanManifestation({ title: "t", lines: ["a"], want: "w".repeat(281) }, A)).toBeNull();
  });

  it("passes known tone values through and drops unknown ones", () => {
    const known = cleanManifestation({ title: "t", lines: ["a"], tone: "sleep" }, A)!;
    expect(known.tone).toBe("sleep");
    const unknown = cleanManifestation({ title: "t", lines: ["a"], tone: "whisper" }, A)!;
    expect(unknown.tone).toBeUndefined();
    const absent = cleanManifestation({ title: "t", lines: ["a"] }, A)!;
    expect(absent.tone).toBeUndefined();
  });
});

describe("tone persistence", () => {
  const E = "55555555-5555-4555-8555-555555555555";
  let carol: string;

  beforeAll(async () => {
    await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-carol', 'Carol', 'carol@x.test', true)`);
    carol = await ensureProfile(db, "u-carol");
  });

  it("saves and loads tone from the manifestation table", async () => {
    await putManifestation(db, carol, { ...m(E, "Tone test"), tone: "sleep" }, null);
    const lib = await loadLibrary(db, carol);
    const saved = lib.manifestations.find((x) => x.id === E);
    expect(saved?.tone).toBe("sleep");
  });

  it("updates tone on subsequent save", async () => {
    await putManifestation(db, carol, { ...m(E, "Tone test"), tone: "energetic" }, undefined);
    const lib = await loadLibrary(db, carol);
    const saved = lib.manifestations.find((x) => x.id === E);
    expect(saved?.tone).toBe("energetic");
  });

  it("stores null when tone is absent", async () => {
    await putManifestation(db, carol, { ...m(E, "Tone test") }, undefined);
    const lib = await loadLibrary(db, carol);
    const saved = lib.manifestations.find((x) => x.id === E);
    expect(saved?.tone).toBeUndefined();
  });
});

describe("recording storage quota", () => {
  const D = "44444444-4444-4444-8444-444444444444";
  it("counts stored bytes and keeps them through a title edit", async () => {
    await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-q', 'q', 'q@x.test', true)`);
    const q = await ensureProfile(db, "u-q");
    await putManifestation(db, q, m(D, "Big"), { key: "audio/u-q/1.mp3", mime: "audio/mpeg", bytes: 5000 });
    await putManifestation(db, q, m(D, "Big, renamed"), undefined);
    expect(await audioUsage(db, q)).toEqual({ count: 1, bytes: 5000 });
  });

  it("refuses an upload that would pass the byte limit", async () => {
    expect(await uploadRefusal(db, "u-q", 1000)).toBeNull();
    expect(await uploadRefusal(db, "u-q", MAX_ACCOUNT_AUDIO_BYTES)).toMatch(/storage limit/);
  });

  it("refuses when too many uploads are in flight", async () => {
    const keys = Array.from({ length: MAX_PENDING_UPLOADS }, (_, i) => `audio/u-q/pending-${i}.mp3`);
    await addTombstones(db, keys, "upload");
    expect(await uploadRefusal(db, "u-q", 10)).toMatch(/Too many uploads/);
    await clearTombstones(db, keys);
    expect(await uploadRefusal(db, "u-q", 10)).toBeNull();
  });

  it("does not count pending deletions as uploads in flight", async () => {
    const keys = Array.from({ length: MAX_PENDING_UPLOADS + 2 }, (_, i) => `audio/u-q/deleted-${i}.mp3`);
    await addTombstones(db, keys);
    expect(await uploadRefusal(db, "u-q", 10)).toBeNull();
    await clearTombstones(db, keys);
  });

  it("lets a re-recording replace a file at the byte limit", async () => {
    const near = MAX_ACCOUNT_AUDIO_BYTES - 5000; // with the 5000 stored, the account is full
    expect(await uploadRefusal(db, "u-q", near + 1)).toMatch(/storage limit/);
    expect(await uploadRefusal(db, "u-q", 5000 + near, D)).toBeNull();
  });

  it("a user with no profile yet has an empty quota", async () => {
    expect(await uploadRefusal(db, "u-nobody", 10)).toBeNull();
  });
});


describe("SAT-811: account saves and measured timing", () => {
  it("keeps sound timing through a save and load, and drops it when it does not fit the lines", async () => {
    const id = "81100000-0000-4000-8000-000000000811";
    await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-timed', 'u-timed', 'timed@x.test', true)`);
    const profile = await ensureProfile(db, "u-timed");
    const sound = cleanManifestation({ ...m(id, "Timed"), lineStarts: [0, 0.5], lineEnds: [0.4, 1] }, id)!;
    await putManifestation(db, profile, sound, undefined);
    const load = async () => (await loadLibrary(db, profile)).manifestations.find((x) => x.id === id)!;
    expect(await load()).toMatchObject({ lineStarts: [0, 0.5], lineEnds: [0.4, 1] });

    const unfit = cleanManifestation({ ...m(id, "Timed"), lineStarts: [0], lineEnds: [1, 0.4] }, id)!;
    await putManifestation(db, profile, unfit, undefined);
    expect(await load()).not.toHaveProperty("lineStarts");
    expect(await load()).not.toHaveProperty("lineEnds");
    await deleteManifestation(db, profile, id);
  });
});
