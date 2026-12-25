// A retry of a finished Deepen attempt gets the same answer back, never a second charge (#616, #617).
// The route runs against the real paywall, ledger and tombstone code on PGlite; only the outside
// world (OpenRouter, the voice, Blob storage, the daily caps) is stubbed.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";
import { MAX_AUDIO_BYTES } from "@/lib/delivery";

vi.mock("server-only", () => ({}));

let pg: PGlite;
let user: { id: string; name: string; email: string; image: null; emailVerified: boolean } | null;
let voiceOk = true;
let audioBytes = MAX_AUDIO_BYTES + 1;
const takeSlot = vi.fn();
const writeScript = vi.fn();
const alice = { id: "alice", name: "Alice", email: "alice@x.test", image: null, emailVerified: true };
const bob = { ...alice, id: "bob", name: "Bob", email: "bob@x.test" };
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";

vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) => pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));
vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  accountsEnabled: () => true,
  currentUser: async () => user,
  // As the real one: the key is reserved as a pending upload until a library row adopts it.
  reserveAudioKey: async (userId: string) => {
    const key = `audio/${userId}/${UUID}.wav`;
    await pg.query(`insert into blob_tombstone (key, kind) values ($1, 'upload') on conflict do nothing`, [key]);
    return key;
  },
  reserveGuestAudioKey: async () => `deepen/${UUID}.wav`,
  storeAudio: async () => undefined,
  sweepStaleAudio: async () => 0,
}));
let unlimitedUser = false;
vi.mock("@/lib/credits", async (orig) => ({ ...(await orig<typeof import("@/lib/credits")>()), paywallEnabled: () => true, isUnlimited: () => unlimitedUser, isFilterRelaxed: () => false }));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: { maxWantChars: 280 },
  generationEnabled: () => true,
  takeSlot: (ip: string) => takeSlot(ip),
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k", OPENROUTER: "https://x" }));
vi.mock("@/lib/server/writer", () => ({ writeVisualizationScript: (o: unknown) => writeScript(o) }));
vi.mock("@/lib/server/vet", () => ({
  vetScript: async () => ({ ok: true, model: "vet", costUsd: 0, explicit: false, modelCalls: [] }),
}));
vi.mock("@/lib/server/tts", () => ({
  synthesize: async () =>
    voiceOk
      ? { ok: true, audio: new ArrayBuffer(audioBytes), mime: "audio/wav", requests: 1, ids: [], speedApplied: true, sentChars: 100 }
      : { ok: false, status: 502, message: "voice down" },
}));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/logger", () => ({ forAttempt: () => ({ info: () => undefined, warn: () => undefined }) }));

const deepen = async (attemptId: string, focus = "I am a natural early riser", durationMinutes = 3, name = "Al", variant = 0, hasSource = false) =>
  (await import("@/app/api/deepen/route")).POST(
    new Request("https://getneville.vercel.app/api/deepen", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4", "x-attempt-id": attemptId },
      body: JSON.stringify({ parentId: "parent-1", want: "wake up refreshed", focus, name, voiceId: "bram", durationMinutes, variant, ...(hasSource ? { sourceScript: "You wake up refreshed." } : {}) }),
    }),
  );
const balance = async (id: string) =>
  Number((await pg.query<{ b: number }>(`select coalesce(sum(delta),0)::int as b from credit_ledger where user_id = $1`, [id])).rows[0].b);
const adopt = (key: string) => pg.query(`delete from blob_tombstone where key = $1`, [key]);

beforeEach(async () => {
  vi.resetModules();
  pg = new PGlite();
  await runMigrations(
    { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  for (const id of ["alice", "bob"]) {
    await pg.query(`insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`, [id]);
    await pg.query(`insert into credit_ledger (user_id, delta, reason, once_key) values ($1, 10, 'free', 'free')`, [id]);
  }
  user = { ...alice };
  voiceOk = true;
  audioBytes = MAX_AUDIO_BYTES + 1;
  unlimitedUser = false;
  takeSlot.mockReset().mockResolvedValue({ refusal: null, release: async () => undefined });
  writeScript.mockReset().mockResolvedValue({
    ok: true,
    script: { lines: ["You wake before the light.", "The house is quiet."], refrain: "I am a natural early riser", title: "Early light", source: "model", model: "m", costUsd: 0 },
  });
});

describe("POST /api/deepen: a retry of a finished attempt gets the same answer back", () => {
  it("sends the stored recording again with its headers, before any guard counts the request, and charges once", async () => {
    const first = await deepen("a-1");
    expect(first.status).toBe(200);
    const sent = await first.json();
    expect(sent).toMatchObject({ audioKey: `audio/alice/${UUID}.wav`, mime: "audio/wav" });
    expect(await balance("alice")).toBe(9);

    // Same inputs retried: returns the original recording, nothing generated again.
    const again = await deepen("a-1");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(sent);
    for (const h of ["X-Script-Lines", "X-Script-Title", "X-Voice-Id", "X-Variation-Focus", "X-Variation-Duration", "Content-Type"]) {
      expect(again.headers.get(h)).toBe(first.headers.get(h));
    }
    expect(again.headers.get("X-Variation-Focus")).toBe("I am a natural early riser");
    expect(again.headers.get("X-Attempt-Id")).toBe("a-1");
    expect(writeScript).toHaveBeenCalledTimes(1); // nothing generated again
    expect(takeSlot).toHaveBeenCalledTimes(1); // the retry was answered before the daily caps
    expect(await balance("alice")).toBe(9); // one debit
  });

  it("returns 409 attempt_fulfilled_no_replay when the retry arrives with different inputs (fix d)", async () => {
    expect((await deepen("a-6")).status).toBe(200);
    const changed = await deepen("a-6", "I am calm", 5); // different focus and duration
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "attempt_fulfilled_no_replay" });
    const { rows } = await pg.query(`select response_meta from credit_ledger where user_id = 'alice' and once_key = 'attempt:a-6'`);
    expect((rows[0] as { response_meta: unknown } | undefined)?.response_meta).not.toBeNull();
    const original = await deepen("a-6");
    expect(original.status).toBe(200);
    expect(writeScript).toHaveBeenCalledTimes(1); // nothing generated again
    expect(takeSlot).toHaveBeenCalledTimes(1); // replay was answered before the daily cap
    expect(await balance("alice")).toBe(9); // one debit
  });

  it("answers 409 attempt_fulfilled_no_replay once the file was adopted or swept, still without a charge", async () => {
    expect((await deepen("a-2")).status).toBe(200);
    await adopt(`audio/alice/${UUID}.wav`);
    const again = await deepen("a-2");
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "attempt_fulfilled_no_replay", balance: 9 });
    expect(writeScript).toHaveBeenCalledTimes(1);
    expect(takeSlot).toHaveBeenCalledTimes(1);
  });

  it("answers 409 attempt_refunded when the first try failed, so the client starts a fresh attempt", async () => {
    voiceOk = false;
    expect((await deepen("a-3")).status).toBe(502);
    expect(await balance("alice")).toBe(10); // given back
    voiceOk = true;
    const again = await deepen("a-3");
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "attempt_refunded", balance: 10 });
    expect(writeScript).toHaveBeenCalledTimes(1);
    expect(takeSlot).toHaveBeenCalledTimes(1);
  });

  it("answers 409 attempt_already_used while the first try is still running", async () => {
    await pg.query(`insert into credit_ledger (user_id, delta, reason, route, action, once_key) values ('alice', -1, 'spend', '/api/deepen', 'deepen', 'attempt:a-4')`);
    const again = await deepen("a-4");
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "attempt_already_used" });
    expect(writeScript).not.toHaveBeenCalled();
    expect(takeSlot).not.toHaveBeenCalled();
  });

  it("is per account: another account using the same id gets its own recording, not this one", async () => {
    expect((await deepen("a-5")).status).toBe(200);
    user = { ...bob };
    const theirs = await deepen("a-5");
    expect(theirs.status).toBe(200);
    expect((await theirs.json()).audioKey).toBe(`audio/bob/${UUID}.wav`);
    expect(writeScript).toHaveBeenCalledTimes(2);
    expect(await balance("bob")).toBe(9);
  });

  it("nulls response_meta after the tombstone is gone so personal data does not persist on the ledger (fix f)", async () => {
    expect((await deepen("a-7")).status).toBe(200);
    await adopt(`audio/alice/${UUID}.wav`); // simulate library saving the file
    const again = await deepen("a-7");
    expect(again.status).toBe(409); // key gone: no replay
    // clearResponseMeta was awaited inside priorAttempt, so the column is already nulled.
    const row = await pg.query<{ response_meta: unknown }>(
      `select response_meta from credit_ledger where user_id = 'alice' and once_key = 'attempt:a-7'`,
    );
    expect(row.rows[0]?.response_meta).toBeNull();
  });
});

describe("refunded source fallback replay", () => {
  it.each([false, true])("replays small fallback audio without a charge (unlimited=%s)", async (unlimited) => {
    unlimitedUser = unlimited;
    audioBytes = 100;
    writeScript.mockResolvedValue({ ok: false, reason: "no_model" });
    const first = await deepen("fallback-1", undefined, 3, "Al", 0, true);
    expect(first.status).toBe(200);
    expect(first.headers.get("X-Script-Source")).toBe("template");
    const body = await first.json();
    expect(body.audioKey).toBe(`audio/alice/${UUID}.wav`);
    expect(await balance("alice")).toBe(10);
    const again = await deepen("fallback-1", undefined, 3, "Al", 0, true);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(body);
    expect(writeScript).toHaveBeenCalledTimes(1);
    expect(await balance("alice")).toBe(10);
    const row = await pg.query<{ fulfilled_at: unknown }>(
      `select fulfilled_at from credit_ledger where user_id = 'alice' and once_key = 'attempt:fallback-1'`,
    );
    expect(row.rows[0].fulfilled_at).toBeNull();
    const changed = await deepen("fallback-1", "I am calm", 3, "Al", 0, true);
    expect(changed.status).toBe(409);
    expect((await deepen("fallback-1", undefined, 3, "Al", 0, true)).status).toBe(200);
  });

  it("clears the refunded replay when its audio is adopted", async () => {
    writeScript.mockResolvedValue({ ok: false, reason: "no_model" });
    expect((await deepen("fallback-2", undefined, 3, "Al", 0, true)).status).toBe(200);
    await adopt(`audio/alice/${UUID}.wav`);
    const again = await deepen("fallback-2", undefined, 3, "Al", 0, true);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "attempt_refunded" });
    const row = await pg.query<{ response_meta: unknown }>(
      `select response_meta from credit_ledger where user_id = 'alice' and once_key = 'attempt:fallback-2'`,
    );
    expect(row.rows[0].response_meta).toBeNull();
  });
});

describe("unlimited users get the replay guarantee too (fix e)", () => {
  it("a tester who retries a finished attempt gets the same answer, nothing generated again", async () => {
    unlimitedUser = true;
    const first = await deepen("u-1");
    expect(first.status).toBe(200);
    const sent = await first.json();
    const again = await deepen("u-1");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(sent);
    expect(writeScript).toHaveBeenCalledTimes(1); // nothing generated on retry
  });

  it("a tester retry with different inputs returns 409", async () => {
    unlimitedUser = true;
    expect((await deepen("u-2")).status).toBe(200);
    const changed = await deepen("u-2", "I am calm", 5);
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "attempt_fulfilled_no_replay" });
    expect(writeScript).toHaveBeenCalledTimes(1);
  });
});

describe("input fingerprint covers name and variant (fix d – complete)", () => {
  it("returns 409 when name changes but focus and duration stay the same", async () => {
    expect((await deepen("n-1")).status).toBe(200);
    const changed = await deepen("n-1", "I am a natural early riser", 3, "Bob"); // different name
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "attempt_fulfilled_no_replay" });
    expect(writeScript).toHaveBeenCalledTimes(1);
    expect(await balance("alice")).toBe(9);
  });

  it("returns 409 when variant changes but all other inputs stay the same", async () => {
    expect((await deepen("n-2")).status).toBe(200);
    const changed = await deepen("n-2", "I am a natural early riser", 3, "Al", 7); // different variant
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "attempt_fulfilled_no_replay" });
    expect(writeScript).toHaveBeenCalledTimes(1);
    expect(await balance("alice")).toBe(9);
  });
});

describe("when migration 006 (response_meta column) is absent (fix c – complete path)", () => {
  it("a fresh attempt returns 200 and its retry returns 409, never 503", async () => {
    // Drop the column before any request to simulate a pre-migration deployment.
    await pg.query(`alter table credit_ledger drop column if exists response_meta`);

    // Fresh attempt: generation runs, route returns 200.
    const first = await deepen("m-1");
    expect(first.status).toBe(200);
    expect(await balance("alice")).toBe(9);
    expect(writeScript).toHaveBeenCalledTimes(1);

    // Retry: priorAttempt finds the fulfilled row (via reduced query), returns 409 — not 503.
    // This covers both the priorAttempt path and the spendCredit duplicate path.
    const again = await deepen("m-1");
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "attempt_fulfilled_no_replay" });
    expect(writeScript).toHaveBeenCalledTimes(1); // nothing generated again
    expect(takeSlot).toHaveBeenCalledTimes(1);    // replay intercepted before the daily cap
  });
});
