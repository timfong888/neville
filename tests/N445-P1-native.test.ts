// N445-P1 native: notifyScriptEdit returns null for a device-only recording that has no server row.
// The fix in native/app/(tabs)/library/[id].tsx calls putManifestation first (upsert) so the row
// exists before the edit counter is incremented.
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
  it("N445-P1-native: notifyScriptEdit returns null when no row exists — the unfix path", async () => {
    // Before the fix, native called notifyScriptEdit without first calling putManifestation.
    // The row does not exist → returns null → the route would have returned 404 (swallowed).
    const result = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`);
    expect(result).toBeNull();
  });

  it("N445-P1-native: putManifestation then notifyScriptEdit records the edit — the fix path", async () => {
    // The fix: native now calls putManifestation (upsert) before notifyScriptEdit.
    // The row is created, then the edit counter is incremented successfully.
    await putManifestation(db, profile, m(), undefined);
    const result = await notifyScriptEdit(db, profile, ID, `edit:${ID}:1`);
    expect(result).toBe(1);
  });

  it("N445-P1-native: a second edit on the same recording also reaches the server", async () => {
    // Row already exists from the previous test; second edit increments to 2.
    const result = await notifyScriptEdit(db, profile, ID, `edit:${ID}:2`);
    expect(result).toBe(2);
  });
});
