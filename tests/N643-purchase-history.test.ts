// N643: Purchase history — a signed-in user sees what they bought and when.
// Acceptance:
//   1. Two purchases show two rows.
//   2. The same ledger id is shown once (deduplication by id).
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { grantPurchase, purchaseHistory } from "@/lib/server/creditsDb";
import type { Db } from "@/lib/server/libraryDb";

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

async function addUser(id: string) {
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`, [id]);
}

beforeEach(async () => {
  pg = new PGlite();
  await runMigrations(client, path.join(process.cwd(), "db", "migrations"), quiet);
  db = { query: (q, p) => pg.query(q, p) as Promise<{ rows: Record<string, unknown>[] }> };
  await addUser("alice");
});

describe("N643: purchaseHistory", () => {
  it("returns an empty array before any purchases", async () => {
    const rows = await purchaseHistory(db, "alice");
    expect(rows).toEqual([]);
  });

  it("two purchases show two rows", async () => {
    await tx((d) => grantPurchase(d, { userId: "alice", productId: "first_recording", eventId: "evt-1" }));
    await tx((d) => grantPurchase(d, { userId: "alice", productId: "pack5", eventId: "evt-2" }));
    const rows = await purchaseHistory(db, "alice");
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.product)).toEqual(expect.arrayContaining(["first_recording", "pack5"]));
    rows.forEach((r) => {
      expect(r.id).toBeTruthy();
      expect(r.date).toMatch(/^\d{4}-/);
    });
  });

  it("the same ledger id appears once — duplicate event does not add a second row", async () => {
    await tx((d) => grantPurchase(d, { userId: "alice", productId: "pack5", eventId: "evt-dup" }));
    await tx((d) => grantPurchase(d, { userId: "alice", productId: "pack5", eventId: "evt-dup" }));
    const rows = await purchaseHistory(db, "alice");
    expect(rows).toHaveLength(1);
    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(1);
  });

  it("free and spend rows are excluded", async () => {
    await pg.query(`insert into credit_ledger (user_id, delta, reason) values ('alice', 1, 'free')`);
    await pg.query(`insert into credit_ledger (user_id, delta, reason) values ('alice', 1, 'free')`);
    const rows = await purchaseHistory(db, "alice");
    expect(rows).toHaveLength(0);
  });

  it("rows include product, date and id fields", async () => {
    await tx((d) => grantPurchase(d, { userId: "alice", productId: "first_recording", eventId: "evt-fields" }));
    const [row] = await purchaseHistory(db, "alice");
    expect(row).toHaveProperty("id");
    expect(row).toHaveProperty("product", "first_recording");
    expect(row).toHaveProperty("date");
    expect(typeof row.date).toBe("string");
  });
});
