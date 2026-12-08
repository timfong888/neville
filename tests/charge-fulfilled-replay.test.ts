// Route-level tests for the fulfilled-duplicate replay in charge() (lib/server/paywall.ts)
// and the scriptTitle regression for the deepen() client (lib/api/client.ts).
//
// charge() tests:
//   - A fulfilled spend with a stored audio pointer returns 200 JSON
//     {audioUrl, audioKey, mime, lines, voiceId} while the blob tombstone exists.
//   - Once the tombstone is cleared (adoption or sweep), returns 409
//     attempt_fulfilled_no_replay instead of a broken 200.
//
// scriptTitle regression:
//   - On a fulfilled-duplicate replay the route returns JSON (not headers).
//     The client must carry scriptTitle from the JSON body through to result.title.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

vi.mock("server-only", () => ({}));

// pg must be declared before the mocks so the closure captures the reference.
let pg: PGlite;

vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) =>
    pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));

vi.mock("@/lib/server/accounts", () => ({
  accountsEnabled: () => true,
  currentUser: async () => ({ id: "alice", name: "Alice", email: "alice@x.test", emailVerified: true, image: null }),
}));

vi.mock("@/lib/credits", async (orig) => {
  const real = await orig<typeof import("@/lib/credits")>();
  return { ...real, paywallEnabled: () => true, isUnlimited: () => false };
});

// Migration client wraps PGlite in the shape scripts/migrate-core.mjs expects.
const migrationClient = {
  query: async (text: string, params?: unknown[]) => {
    if (params) return pg.query(text, params);
    const r = await pg.exec(text);
    return r[r.length - 1] ?? { rows: [] };
  },
};

beforeEach(async () => {
  pg = new PGlite();
  await runMigrations(migrationClient, path.join(process.cwd(), "db", "migrations"), () => {});
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'Alice', 'alice@x.test', true)`);
  await pg.query(`insert into credit_ledger (user_id, delta, reason) values ('alice', 10, 'free')`);
});

const AUDIO_KEY = "audio/alice/00000000-0000-4000-8000-000000000001.mp3";
const AUDIO_URL = `/api/deepen/audio?key=${encodeURIComponent(AUDIO_KEY)}`;
const RESPONSE_META = {
  audioKey: AUDIO_KEY,
  audioUrl: AUDIO_URL,
  mime: "audio/mpeg",
  lines: ["Line 1.", "Line 2."],
  voiceId: "v-1",
  scriptTitle: "My title",
};

// spendCredit requires an advisory lock → must run inside a transaction.
async function setupFulfilledSpend() {
  const { markFulfilled, spendCredit } = await import("@/lib/server/creditsDb");
  const spend = await pg.transaction((t) =>
    spendCredit(
      { query: (q: string, p?: unknown[]) => t.query(q, p) } as Parameters<typeof spendCredit>[0],
      "alice",
      { cost: 1, route: "/api/deepen", action: "deepen", attemptId: "attempt-replay-test" },
    ),
  );
  if (!spend.ok || !spend.spendId) throw new Error("setup: spend failed");
  const db = { query: (q: string, p?: unknown[]) => pg.query(q, p) } as Parameters<typeof markFulfilled>[0];
  await markFulfilled(db, spend.spendId, RESPONSE_META);
}

describe("charge() — fulfilled duplicate with stored audio pointer", () => {
  it("returns 200 with audioUrl, audioKey, mime, lines, voiceId while tombstone exists", async () => {
    await setupFulfilledSpend();
    await pg.query(`insert into blob_tombstone (key, kind) values ($1, 'upload')`, [AUDIO_KEY]);

    const { charge } = await import("@/lib/server/paywall");
    const who = {
      enabled: true as const,
      user: { id: "alice", name: "Alice", email: "alice@x.test", emailVerified: true, image: null },
    };
    const result = await charge(who, "deepen", { attemptId: "attempt-replay-test" });

    expect("response" in result).toBe(true);
    const res = (result as { response: Response }).response;
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.audioUrl).toBe(AUDIO_URL);
    expect(body.audioKey).toBe(AUDIO_KEY);
    expect(body.mime).toBe("audio/mpeg");
    expect(body.lines).toEqual(["Line 1.", "Line 2."]);
    expect(body.voiceId).toBe("v-1");
  });

  it("returns 409 attempt_fulfilled_no_replay once tombstone is cleared (adoption or sweep)", async () => {
    await setupFulfilledSpend();
    // No tombstone — simulates adoption via clearTombstones or the 10-minute sweep.

    const { charge } = await import("@/lib/server/paywall");
    const who = {
      enabled: true as const,
      user: { id: "alice", name: "Alice", email: "alice@x.test", emailVerified: true, image: null },
    };
    const result = await charge(who, "deepen", { attemptId: "attempt-replay-test" });

    expect("response" in result).toBe(true);
    const res = (result as { response: Response }).response;
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("attempt_fulfilled_no_replay");
  });
});

// Regression test for the P1 at lib/api/client.ts: on a fulfilled-duplicate replay the
// route returns JSON (no X-Title or X-Script-Title headers). Before the fix, deepen()
// returned title: undefined because titleHeader overrode base.title even when undefined.
// After the fix, scriptTitle flows through replayMeta → resolvedTitle → base.title →
// deepen()'s `titleHeader ?? base.title` fallback.
describe("deepen() client — scriptTitle preserved on fulfilled-duplicate replay", () => {
  it("title is populated from scriptTitle in replay JSON (fails without the fix)", async () => {
    const { createApi } = await import("@/lib/api/client");

    const audioBytes = new Uint8Array([1, 2, 3]).buffer;
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(
        // First call: POST /api/deepen returns fulfilled-duplicate replay JSON (no headers).
        new Response(
          JSON.stringify({
            audioUrl: "http://test/api/deepen/audio?key=audio%2Ftest.mp3",
            mime: "audio/mpeg",
            lines: ["Line one.", "Line two."],
            voiceId: "voice-1",
            scriptTitle: "My Visualisation",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        // Second call: GET /api/deepen/audio returns the audio bytes.
        new Response(audioBytes, { status: 200, headers: { "Content-Type": "audio/mpeg" } }),
      );

    const api = createApi({ baseUrl: "http://test", fetch: mockFetch });
    const result = await api.deepen({
      parentId: "p1",
      want: "calm",
      focus: "I am calm",
      name: "Alice",
      voiceId: "voice-1",
      durationMinutes: 5,
    });

    expect(result.title).toBe("My Visualisation");
    expect(result.lines).toEqual(["Line one.", "Line two."]);
    expect(result.voiceId).toBe("voice-1");
  });
});
