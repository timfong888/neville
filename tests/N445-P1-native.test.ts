// N445-P1 native: device-only recordings are not silently uploaded to the server.
// Native calls notifyScriptEdit directly (no putManifestation). Items already on the
// server get counted; device-only items receive a 404 (swallowed in the client).
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { type Db, ensureProfile, notifyScriptEdit, putManifestation } from "@/lib/server/libraryDb";
import type { Manifestation } from "@/lib/library/model";

const ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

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
  ]) {
    await pg.exec(readFileSync(f, "utf8"));
  }
  db = { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await db.query(`insert into "user" (id, name, email, "emailVerified") values ('u-native', 'N', 'n@n.test', true)`);
  profile = await ensureProfile(db, "u-native");
});

describe("N445-P1 native: device-only recording edit count", () => {
  it("N445-P1-native: notifyScriptEdit returns null for a device-only item — no row on server", async () => {
    // Native calls notifyScriptEdit directly (no putManifestation). No row exists, returns null.
    // The client swallows the 404; the device-only item is never uploaded to the server.
    const result = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`);
    expect(result).toBeNull();
  });

  it("N445-P1-native: an item already on the server gets its edit counted", async () => {
    // If the item was previously synced (e.g. via web), edits reach the server count normally.
    await putManifestation(db, profile, m(), undefined);
    const result = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`);
    expect(result).toBe(1);
  });

  it("N445-P1-native: a second edit on a server-synced item increments correctly", async () => {
    const result = await notifyScriptEdit(db, profile, ID, `edit:${ID}:2`);
    expect(result).toBe(2);
  });
});
