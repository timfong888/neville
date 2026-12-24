// N445-1 Edit event id is deterministic — same id, same recording, one increment.
// N445-2 Duplicate edit is stored exactly once (idempotency).
// N445-4 Edit-count graph: editCountStats returns a histogram row for each distinct count.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { type Db, editCountStats, ensureProfile, notifyScriptEdit, putManifestation } from "@/lib/server/libraryDb";
import { queueAndReplayEditCount } from "@/lib/library/editCountSync";
import type { Manifestation } from "@/lib/library/model";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NATIVE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const STALE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ATOMIC_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const REPLAY_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";

let db: Db;
let profile: string;

const m = (id: string): Manifestation => ({
  id,
  title: "Test",
  want: "w",
  firstName: "",
  lines: ["line one"],
  voiceId: "v",
  voiceName: "V",
  hasAudio: false,
  createdAt: Date.now() - 1000,
  updatedAt: Date.now(),
});

beforeAll(async () => {
  const pg = new PGlite();
  for (const f of [
    "db/migrations/001_accounts_and_library.sql",
    "db/migrations/005_variation_parent.sql",
    "db/migrations/007_edit_count.sql",
    "db/migrations/008_edit_events.sql",
    "db/migrations/009_manifestation_tone.sql",
    "db/migrations/010_rendition_timing.sql",
  ]) {
    await pg.exec(readFileSync(f, "utf8"));
  }
  db = { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-test', 'T', 't@t.test', true)`);
  profile = await ensureProfile(db, "u-test");
  await putManifestation(db, profile, m(ID), null);
  await putManifestation(db, profile, m(ID2), null);
});

describe("N445-1 Deterministic edit event id", () => {
  it("N445-1: incrementing with edit:id:1 returns 1", async () => {
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`, true);
    expect(count).toBe(1);
  });

  it("N445-1: incrementing with edit:id:2 returns 2", async () => {
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:2`);
    expect(count).toBe(2);
  });
});

describe("N445-2 Duplicate edit is stored exactly once", () => {
  it("N445-2: same event id submitted twice — count rises once", async () => {
    // First submission with N=3
    const first = await notifyScriptEdit(db, profile, ID, `edit:${ID}:3`);
    expect(first).toBe(3);
    // Second submission with the same event id N=3
    const second = await notifyScriptEdit(db, profile, ID, `edit:${ID}:3`, true);
    expect(second).toBe(3); // still 3, not 4
  });

  it("N445-2: submitting lower N after higher N is a no-op", async () => {
    // After 3 edits, replaying N=1 must not decrement
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`, true);
    expect(count).toBe(3);
  });
});

describe("N445 stale and native edit delivery", () => {
  it("replays a committed-but-lost response once, then delivers the next edit", async () => {
    await putManifestation(db, profile, m(REPLAY_ID), null);
    const values = new Map<string, string>();
    const kv = { get: async (k: string) => values.get(k) ?? null, set: async (k: string, v: string) => (values.set(k, v), true), remove: async (k: string) => void values.delete(k) };
    let lost = true;
    const notify = async (id: string, event: string) => {
      const count = await notifyScriptEdit(db, profile, id, event);
      if (typeof count !== "number") throw new Error("unexpected response");
      if (lost) { lost = false; throw new Error("response lost"); }
      return count;
    };
    await queueAndReplayEditCount(REPLAY_ID, 1, kv, notify);
    await queueAndReplayEditCount(REPLAY_ID, 1, kv, notify);
    await queueAndReplayEditCount(REPLAY_ID, 2, kv, notify);
    await expect(notifyScriptEdit(db, profile, REPLAY_ID, `edit:${REPLAY_ID}:2`)).resolves.toBe(2);
  });

  it("rolls back the event when its atomic counter write fails, so a retry counts once", async () => {
    await putManifestation(db, profile, m(ATOMIC_ID), null);
    let fail = true;
    const interrupted: Db = {
      query: async (text, params) => {
        if (fail && text.includes("with current as")) {
          fail = false;
          throw new Error("interrupted write");
        }
        return db.query(text, params);
      },
    };
    const event = `edit:${ATOMIC_ID}:1`;
    await expect(notifyScriptEdit(interrupted, profile, ATOMIC_ID, event)).rejects.toThrow("interrupted write");
    await expect(notifyScriptEdit(db, profile, ATOMIC_ID, event, true)).resolves.toBe(1);
    await expect(notifyScriptEdit(db, profile, ATOMIC_ID, event)).resolves.toBe(1);
  });

  it("returns the same result for an already-recorded occurrence", async () => {
    await putManifestation(db, profile, m(STALE_ID), null);
    await expect(notifyScriptEdit(db, profile, STALE_ID, `edit:${STALE_ID}:1`)).resolves.toBe(1);
    await expect(notifyScriptEdit(db, profile, STALE_ID, `edit:${STALE_ID}:1`)).resolves.toBe(1);
    await expect(notifyScriptEdit(db, profile, STALE_ID, `edit:${STALE_ID}:1`, true)).resolves.toBe(1);
  });

  it("counts device-only events without creating a server library item", async () => {
    await expect(notifyScriptEdit(db, profile, NATIVE_ID, `edit:${NATIVE_ID}:1`, true)).resolves.toBe(1);
    await putManifestation(db, profile, m(NATIVE_ID), undefined);
    await expect(notifyScriptEdit(db, profile, NATIVE_ID, `edit:${NATIVE_ID}:1`, true)).resolves.toBe(1);
    await expect(notifyScriptEdit(db, profile, NATIVE_ID, `edit:${NATIVE_ID}:2`)).resolves.toBe(2);
  });
});

describe("N445-4 Edit-count chart data", () => {
  it("N445-4: editCountStats returns at least one row after an edit has been stored", async () => {
    const stats = await editCountStats(db);
    expect(stats.length).toBeGreaterThan(0);
    // ID has 3 edits; verify that bucket exists
    const bucket3 = stats.find((s) => s.editCount === 3);
    expect(bucket3).toBeDefined();
    expect(bucket3!.recordings).toBeGreaterThanOrEqual(1);
  });

  it("N445-4: ID2 (zero edits) appears in the zero bucket", async () => {
    const stats = await editCountStats(db);
    const bucket0 = stats.find((s) => s.editCount === 0);
    expect(bucket0).toBeDefined();
    expect(bucket0!.recordings).toBeGreaterThanOrEqual(1);
  });
});

describe("N445 reject bad event ids", () => {
  it("N445-P1-2: rejects an event id whose embedded UUID does not match the target recording", async () => {
    // Event id embeds ID2 but targets ID — must be rejected
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID2}:1`);
    expect(count).toBe("invalid");
  });

  it("returns null for an id belonging to another profile", async () => {
    await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-other', 'O', 'o@o.test', true)`);
    const other = await ensureProfile(db, "u-other");
    const count = await notifyScriptEdit(db, other, ID, `edit:${ID}:10`);
    expect(count).toBe("not-found");
  });
});
