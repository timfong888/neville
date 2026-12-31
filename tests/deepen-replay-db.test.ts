// A retry of a finished Deepen attempt gets the same answer back, never a second charge (#616, #617).
// The route runs against the real paywall, ledger and tombstone code on PGlite; only the outside
// world (OpenRouter, the voice, Blob storage, the daily caps) is stubbed.
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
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
const speak = vi.fn();
const blobs = new Map<string, Blob>();
let storeDown: false | "error" | "hang" = false;
let readDown: false | "error" | "missing" = false;
const alice = { id: "alice", name: "Alice", email: "alice@x.test", image: null, emailVerified: true };
const bob = { ...alice, id: "bob", name: "Bob", email: "bob@x.test" };
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";

vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) => pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));
const delBlob = vi.fn();
vi.mock("@vercel/blob", () => ({ del: (keys: string[]) => delBlob(keys) }));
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
  reserveGuestAudioKey: async () => {
    const key = `deepen/${randomUUID()}.wav`;
    await pg.query(`insert into blob_tombstone (key, kind) values ($1, 'upload')`, [key]);
    return key;
  },
  storeAudio: async (key: string, file: Blob) => {
    if (storeDown === "hang") return new Promise(() => undefined);
    if (storeDown) throw new Error("blob down");
    blobs.set(key, file);
  },
  readAudio: async (key: string) => {
    if (readDown === "missing") return null;
    if (readDown) throw new Error("blob down");
    return blobs.get(key)?.stream() ?? null;
  },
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
vi.mock("@/lib/server/tts", () => ({
  synthesize: async () =>
    (speak(), voiceOk)
      ? { ok: true, audio: new Uint8Array(audioBytes).fill(7).buffer, mime: "audio/wav", requests: 1, ids: [], speedApplied: true, sentChars: 100 }
      : { ok: false, status: 502, message: "voice down" },
}));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));
vi.mock("@/lib/server/logger", () => ({ forAttempt: () => ({ info: () => undefined, warn: () => undefined }) }));

const PARENT_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const deepen = async (attemptId: string, focus = "I am a natural early riser", durationMinutes = 3, name = "Al", variant = 0, parentId = PARENT_ID) =>
  (await import("@/app/api/deepen/route")).POST(
    new Request("https://getneville.vercel.app/api/deepen", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4", "x-attempt-id": attemptId },
      body: JSON.stringify({ parentId, want: "wake up refreshed", focus, name, voiceId: "bram", durationMinutes, variant }),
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
  storeDown = false;
  readDown = false;
  blobs.clear();
  speak.mockReset();
  delBlob.mockReset();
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

  it.each([["inline", 8], ["stored", MAX_AUDIO_BYTES + 1]])("delivers %s audio once charged when the script, title and focus are not ASCII", async (_kind, bytes) => {
    audioBytes = bytes;
    const text = "It\u2019s home \u2014 \u0141ukasz smiles.";
    writeScript.mockResolvedValue({
      ok: true,
      script: { lines: [text, "The house is quiet."], refrain: "It is done.", title: text, source: "model", model: "m", costUsd: 0 },
    });
    const res = await deepen("a-7", `I am sure ${text}`);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.headers.get("X-Script-Lines")!)).toEqual([text, "The house is quiet."]);
    // Clients use the focus they sent when these are absent.
    expect([res.headers.get("X-Script-Title"), res.headers.get("X-Variation-Focus")]).toEqual([null, null]);
    const { rows } = await pg.query(`select reason, delta from credit_ledger where user_id = 'alice' and reason <> 'free'`);
    expect(rows).toEqual([{ reason: "spend", delta: -1 }]);
  });

  it.each([["inline", 8], ["stored", MAX_AUDIO_BYTES + 1]])("NEV-74 C1, C2: delivers %s audio once charged, with the refrain intact, when the refrain is not ASCII", async (_kind, bytes) => {
    audioBytes = bytes;
    const refrain = "It\u2019s home \u2014 \u0141ukasz smiles";
    writeScript.mockResolvedValue({ ok: true, script: { lines: ["The house is quiet."], refrain, source: "model", model: "m", costUsd: 0 } });
    const res = await deepen("a-74");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.headers.get("X-Script-Refrain")!)).toBe(refrain);
    const { rows } = await pg.query(`select reason, delta from credit_ledger where user_id = 'alice' and reason <> 'free'`);
    expect(rows).toEqual([{ reason: "spend", delta: -1 }]);
  });

  it("NEV-74 C3: a retry of a stored recording with a non-ASCII refrain gets it again", async () => {
    const refrain = "It\u2019s home \u2014 \u0141ukasz smiles";
    writeScript.mockResolvedValue({ ok: true, script: { lines: ["The house is quiet."], refrain, source: "model", model: "m", costUsd: 0 } });
    const sent = await (await deepen("a-75")).json();
    const again = await deepen("a-75");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(sent);
    expect(JSON.parse(again.headers.get("X-Script-Refrain")!)).toBe(refrain);
    expect(writeScript).toHaveBeenCalledTimes(1);
  });

  it.each([["inline", 8], ["stored", MAX_AUDIO_BYTES + 1]])("NEV-74 C4: a crash while building the %s answer leaves the spend unmarked, so reconciliation can still refund it", async (_kind, bytes) => {
    audioBytes = bytes;
    // `source` is sent as a raw header, so this value makes building the answer throw.
    writeScript.mockResolvedValue({ ok: true, script: { lines: ["The house is quiet."], refrain: "It is done.", source: "mod\u2014el", model: "m", costUsd: 0 } });
    await expect(deepen("a-76")).rejects.toThrow();
    const { rows } = await pg.query(`select fulfilled_at from credit_ledger where user_id = 'alice' and reason = 'spend'`);
    expect(rows).toEqual([{ fulfilled_at: null }]);
    expect(await balance("alice")).toBe(10);
  });

  it.each(["parent-\u0141", "parent-1", ""])("NEV-74 C5: refuses parentId %j before the daily cap and the charge", async (parentId) => {
    const res = await deepen("a-77", undefined, 3, "Al", 0, parentId);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "bad_request" });
    expect(takeSlot).not.toHaveBeenCalled();
    expect(writeScript).not.toHaveBeenCalled();
    const { rows } = await pg.query(`select 1 from credit_ledger where user_id = 'alice' and reason <> 'free'`);
    expect(rows).toEqual([]);
  });

  it("returns 409 attempt_fulfilled_no_replay when the retry arrives with different inputs (fix d)", async () => {
    expect((await deepen("a-6")).status).toBe(200);
    const changed = await deepen("a-6", "I am calm", 5); // different focus and duration
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "attempt_fulfilled_no_replay" });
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

describe("NEV-99: Try again returns a paid recording small enough to be sent inline", () => {
  const ledger = async (id = "alice") =>
    (await pg.query(`select reason, delta from credit_ledger where user_id = $1 and reason <> 'free' order by id`, [id])).rows;
  const spentOnce = [{ reason: "spend", delta: -1 }];
  const bytesOf = async (res: Response) => Buffer.from(await res.arrayBuffer());

  it.each([["paying", 8], ["paying", MAX_AUDIO_BYTES], ["tester", 8]])("sends a %s listener the same %i bytes and headers again, with no second charge or voice call", async (who, size) => {
    audioBytes = size;
    unlimitedUser = who === "tester";
    const first = await deepen("s-1");
    const sent = await bytesOf(first);
    const before = await ledger();
    for (let i = 0; i < 2; i++) {
      const again = await deepen("s-1");
      expect(again.status).toBe(200);
      expect((await bytesOf(again)).equals(sent)).toBe(true);
      const headers = (r: Response) => Object.fromEntries([...r.headers].filter(([k]) => k !== "x-credits-left"));
      expect(headers(again)).toEqual(headers(first));
    }
    expect(sent.byteLength).toBe(size);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(writeScript).toHaveBeenCalledTimes(1);
    expect(takeSlot).toHaveBeenCalledTimes(who === "tester" ? 0 : 1);
    expect(await ledger()).toEqual(before);
    if (who === "paying") expect(before).toEqual(spentOnce);
  });

  it("never sends it to another account, or to nobody signed in", async () => {
    audioBytes = 8;
    await deepen("s-2");
    user = null;
    expect((await deepen("s-2")).status).toBe(401);
    user = { ...bob };
    audioBytes = 16;
    expect((await bytesOf(await deepen("s-2"))).byteLength).toBe(16); // Bob's own recording, on Bob's credit
    expect(speak).toHaveBeenCalledTimes(2);
    expect([await ledger(), await ledger("bob")]).toEqual([spentOnce, spentOnce]);
  });

  it("answers 409 without a charge once the copy was swept, and when the inputs changed", async () => {
    audioBytes = 8;
    await deepen("s-3");
    await pg.query(`delete from blob_tombstone`);
    await deepen("s-4");
    for (const again of [await deepen("s-3"), await deepen("s-4", "I am calm")]) {
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ code: "attempt_fulfilled_no_replay", balance: 8 });
    }
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it("still delivers, charged once and not refunded, when the copy cannot be stored", async () => {
    audioBytes = 8;
    storeDown = "error";
    expect((await bytesOf(await deepen("s-5"))).byteLength).toBe(8);
    expect((await deepen("s-5")).status).toBe(409);
    expect(await ledger()).toEqual(spentOnce);
  });

  it("still delivers when the store hangs", async () => {
    audioBytes = 8;
    storeDown = "hang";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let res: Response | undefined;
      const done = deepen("s-6").then((r) => { res = r; });
      while (!res) {
        await new Promise((r) => setImmediate(r));
        if (speak.mock.calls.length) await vi.advanceTimersByTimeAsync(1_000);
      }
      await done;
      expect(res.status).toBe(200);
      expect(await ledger()).toEqual(spentOnce);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["error", "missing"] as const)("answers 503 while the copy cannot be read (%s), then sends it on the next try", async (how) => {
    audioBytes = 8;
    await deepen("s-7");
    readDown = how;
    const down = await deepen("s-7");
    expect(down.status).toBe(503);
    expect(await down.json()).toMatchObject({ code: "replay_unavailable" });
    readDown = false;
    expect((await bytesOf(await deepen("s-7"))).byteLength).toBe(8);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(await ledger()).toEqual(spentOnce);
  });

  it("refunds a failed voice call once, and a retry neither refunds again nor sends anything", async () => {
    audioBytes = 8;
    voiceOk = false;
    await deepen("s-8");
    expect((await deepen("s-8")).status).toBe(409);
    expect(await ledger()).toEqual([...spentOnce, { reason: "refund", delta: 1 }]);
    expect(blobs.size).toBe(0);
  });

  it("the sweep clears the script text with the copy, and keeps both when the store cannot delete", async () => {
    audioBytes = 8;
    await deepen("s-10");
    const { sweepStaleAudio } = await vi.importActual<typeof import("@/lib/server/accounts")>("@/lib/server/accounts");
    const meta = async () => (await pg.query<{ response_meta: unknown }>(`select response_meta from credit_ledger where once_key = 'attempt:s-10'`)).rows[0].response_meta;
    expect(await sweepStaleAudio()).toBe(0); // too fresh to sweep
    expect(JSON.stringify(await meta())).toContain("You wake before the light.");
    await pg.query(`update blob_tombstone set created_at = now() - interval '11 minutes'`);
    delBlob.mockRejectedValueOnce(new Error("blob down"));
    await sweepStaleAudio();
    expect((await deepen("s-10")).status).toBe(200);
    await sweepStaleAudio();
    expect(await meta()).toBeNull();
    expect((await pg.query(`select 1 from blob_tombstone`)).rows).toEqual([]);
    expect((await deepen("s-10")).status).toBe(409);
    expect(await ledger()).toEqual(spentOnce);
  });

  it("deleting the account hands over its copies for removal, and only its own", async () => {
    audioBytes = 8;
    await deepen("s-11");
    const mine = [...blobs.keys()];
    user = { ...bob };
    await deepen("s-11");
    const { deleteAccount } = await import("@/lib/server/libraryDb");
    expect(await deleteAccount({ query: (q: string, p?: unknown[]) => pg.query(q, p) } as never, "alice")).toEqual(mine);
  });

  it("the sweep and account deletion still work before migration 006", async () => {
    await pg.query(`alter table credit_ledger drop column response_meta`);
    await pg.query(`insert into blob_tombstone (key, kind, created_at) values ('deepen/x.wav', 'upload', now() - interval '1 hour')`);
    const { sweepStaleAudio } = await vi.importActual<typeof import("@/lib/server/accounts")>("@/lib/server/accounts");
    await sweepStaleAudio();
    expect((await pg.query(`select 1 from blob_tombstone`)).rows).toEqual([]);
    const { deleteAccount } = await import("@/lib/server/libraryDb");
    expect(await deleteAccount({ query: (q: string, p?: unknown[]) => pg.query(q, p) } as never, "alice")).toEqual([]);
  });

  it("keeps the copy out of the account's pending uploads, so it cannot block saving the recording", async () => {
    audioBytes = 8;
    await deepen("s-9");
    const { rows } = await pg.query<{ key: string }>(`select key from blob_tombstone`);
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toMatch(/^deepen\//);
  });
});
