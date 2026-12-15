// Shared test-db factory for AT-648 acceptance tests.
// Loads every migration in db/migrations/ in sorted order so tests automatically
// pick up new migrations (e.g. 007_referral.sql) without requiring edits here.
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { Db } from "@/lib/server/libraryDb";

export async function createTestDb(): Promise<Db> {
  const pg = new PGlite();
  const files = readdirSync("db/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const name of files) {
    await pg.exec(readFileSync(`db/migrations/${name}`, "utf8"));
  }
  return { query: (t, p) => pg.query(t, p) as Promise<{ rows: Record<string, unknown>[] }> };
}
