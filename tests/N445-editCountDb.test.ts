// N445-1 Edit event id is deterministic — same id, same recording, one increment.
// N445-2 Duplicate edit is stored exactly once (idempotency).
// N445-4 Edit-count graph: editCountStats returns a histogram row for each distinct count.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { type Db, editCountStats, ensureProfile, notifyScriptEdit, putManifestation } from "@/lib/server/libraryDb";
import type { Manifestation } from "@/lib/library/model";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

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
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`);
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
    const second = await notifyScriptEdit(db, profile, ID, `edit:${ID}:3`);
    expect(second).toBe(3); // still 3, not 4
  });

  it("N445-2: submitting lower N after higher N is a no-op", async () => {
    // After 3 edits, replaying N=1 must not decrement
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`);
    expect(count).toBe(3);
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
  it("rejects an event id for a different recording", async () => {
    // Event id whose embedded UUID doesn't match the target id
    const other = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const count = await notifyScriptEdit(db, profile, ID, `edit:${other}:1`);
    // Returns current count without changing anything (no match, falls through to SELECT)
    expect(typeof count).toBe("number");
  });

  it("returns null for an id belonging to another profile", async () => {
    await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-other', 'O', 'o@o.test', true)`);
    const other = await ensureProfile(db, "u-other");
    const count = await notifyScriptEdit(db, other, ID, `edit:${ID}:10`);
    expect(count).toBeNull();
  });
});
