// N445-P1 server: a client cannot inflate the edit count by sending a high event number.
// The server clamps each request to increment by at most 1.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { type Db, ensureProfile, notifyScriptEdit, putManifestation } from "@/lib/server/libraryDb";
import type { Manifestation } from "@/lib/library/model";

const ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const STALE_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

let db: Db;
let profile: string;

const m = (): Manifestation => ({
  id: ID,
  title: "T",
  want: "w",
  firstName: "",
  lines: ["L"],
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
  ]) {
    await pg.exec(readFileSync(f, "utf8"));
  }
  db = { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-clamp', 'C', 'c@c.test', true)`);
  profile = await ensureProfile(db, "u-clamp");
  await putManifestation(db, profile, m(), null);
  await putManifestation(db, profile, { ...m(), id: STALE_ID }, null);
});

describe("N445-P1 server: clamp edit count to stored + 1", () => {
  it("N445-P1-server: sending N=50000 from count 0 increments to 1, not 50000", async () => {
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:50000`);
    expect(count).toBe(1);
  });

  it("N445-P1-server: sending N=100 from count 1 increments to 2, not 100", async () => {
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:100`);
    expect(count).toBe(2);
  });

  it("N445-P1-server: sending the same edit twice counts once", async () => {
    // Reset: count is 2 from above. Send N=3 twice.
    const first = await notifyScriptEdit(db, profile, ID, `edit:${ID}:3`);
    expect(first).toBe(3);
    const second = await notifyScriptEdit(db, profile, ID, `edit:${ID}:3`);
    expect(second).toBe(3); // idempotent — still 3, not 4
  });

  it("N445-P1-server: normal increment by 1 still works", async () => {
    // Count is 3. Send N=4.
    const count = await notifyScriptEdit(db, profile, ID, `edit:${ID}:4`);
    expect(count).toBe(4);
  });

  it("N445-P1-server: a stale, previously unseen event is counted once", async () => {
    await expect(notifyScriptEdit(db, profile, STALE_ID, `edit:${STALE_ID}:50`)).resolves.toBe(1);
    await expect(notifyScriptEdit(db, profile, STALE_ID, `edit:${STALE_ID}:1`)).resolves.toBe(2);
    await expect(notifyScriptEdit(db, profile, STALE_ID, `edit:${STALE_ID}:1`)).resolves.toBe(2);
  });
});
