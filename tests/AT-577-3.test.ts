// AT-577-3: Profile shows plan, recordings left, recordings made, button opens upgrade sheet.
// Tests the CreditsResponse shape and the countMade() helper.
//
// Without the fix: CreditsResponse has no madeCount field and countMade() does not exist.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, it, expect } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { countMade, ensureFreeCredit, spendCredit } from "@/lib/server/creditsDb";
import type { Db } from "@/lib/server/libraryDb";
import type { CreditsResponse } from "@/lib/api/client";

let pg: PGlite;
let db: Db;
const tx = <T>(fn: (d: Db) => Promise<T>): Promise<T> =>
  pg.transaction((t) => fn({ query: (q, p) => t.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> }));

const client = {
  query: async (text: string, params?: unknown[]) => {
    if (params) return pg.query(text, params);
    const r = await pg.exec(text);
    return r[r.length - 1] ?? { rows: [] };
  },
};
const quiet = () => undefined;
const M = { cost: 1, route: "/api/manifest", action: "manifest" };

async function addUser(id: string) {
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`, [id]);
}

beforeEach(async () => {
  pg = new PGlite();
  await runMigrations(client, path.join(process.cwd(), "db", "migrations"), quiet);
  db = { query: (q, p) => pg.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await addUser("alice");
  await tx((d) => ensureFreeCredit(d, "alice", 3));
});

describe("AT-577-3: Profile data — plan, recordings left, recordings made", () => {
  it("AT-1: CreditsResponse type includes madeCount", () => {
    const r: CreditsResponse = {
      balance: 2,
      unlimited: false,
      paywallEnabled: true,
      signInRequired: false,
      packs: [],
      madeCount: 1,
    };
    expect(r.madeCount).toBe(1);
  });

  it("AT-2: countMade returns 0 before any recording", async () => {
    expect(await countMade(db, "alice")).toBe(0);
  });

  it("AT-3: countMade increments with each recording made", async () => {
    await tx((d) => spendCredit(d, "alice", M));
    expect(await countMade(db, "alice")).toBe(1);
    await tx((d) => spendCredit(d, "alice", M));
    expect(await countMade(db, "alice")).toBe(2);
  });

  it("AT-4: countMade is per-user", async () => {
    await addUser("bob");
    await tx((d) => ensureFreeCredit(d, "bob", 3));
    await tx((d) => spendCredit(d, "alice", M));
    await tx((d) => spendCredit(d, "alice", M));
    await tx((d) => spendCredit(d, "bob", M));
    expect(await countMade(db, "alice")).toBe(2);
    expect(await countMade(db, "bob")).toBe(1);
  });
});
