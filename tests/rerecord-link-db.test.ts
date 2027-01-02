// NEV-102 slice 7: a long re-record is stored, and the answer is a link to it, only for a request with the header.
// Real routes, real voice stitching and a real ledger (PGlite). https://github.com/timfong888/neville/issues/1062
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CREDITS } from "@/lib/credits";
import { MAX_AUDIO_BYTES } from "@/lib/delivery";
import { RECORDING_LINK_HEADERS } from "@/lib/rerecord";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

const LIMIT = 4_000_000;
const MP3 = { lines: ["It is done."] }; // one line: the voice below gives exactly `pieceBytes` of MP3
const PCM = { lines: ["You are home.", "It is done."], voiceId: "orpheus-leah" }; // stitched with pauses

let pg: PGlite;
let user: { id: string; name: string; email: string; image: null; emailVerified: boolean } | null;
let pieceBytes = 0;
let storeDown = false;
let readDown = false;
const blobs = new Map<string, Blob>();
const voice = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (d: unknown) => Promise<T>) => pg.transaction((t) => fn({ query: (q: string, p?: unknown[]) => t.query(q, p) })),
}));
vi.mock("@vercel/blob", () => ({
  put: async (key: string, file: Blob) => {
    if (storeDown) throw new Error("blob down");
    blobs.set(key, file);
  },
  get: async (key: string) => {
    if (readDown) throw new Error("blob down");
    return blobs.has(key) ? { statusCode: 200, stream: blobs.get(key)!.stream() } : null;
  },
  del: async (keys: string[]) => keys.forEach((k) => blobs.delete(k)),
  BlobNotFoundError: class extends Error {},
}));
vi.mock("@/lib/server/accounts", async (original) => ({
  ...(await original<typeof import("@/lib/server/accounts")>()),
  accountsEnabled: () => true,
  currentUser: async () => user,
}));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k", OPENROUTER: "https://voice.test" }));
vi.mock("@/lib/server/limits", async (original) => ({
  ...(await original<typeof import("@/lib/server/limits")>()),
  generationEnabled: () => true,
  takeSlot: async () => ({ refusal: null, release: async () => undefined }),
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));
vi.mock("@/lib/server/tts", async (original) => {
  const real = await original<typeof import("@/lib/server/tts")>();
  return {
    ...real,
    synthesize: async (o: Parameters<typeof real.synthesize>[0]) =>
      o.lines!.length > 1 ? real.synthesize(o) : { ok: true, audio: await (await voice()).arrayBuffer(), mime: "audio/mpeg", requests: 1, sentChars: 1, ids: [], speedApplied: false },
  };
});
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));

const person = (id: string) => ({ id, name: id, email: `${id}@x.test`, image: null, emailVerified: true as const });
const post = async (attemptId: string, body: object, link = true) =>
  (await import("@/app/api/rerecord/route")).POST(new Request("https://getneville.vercel.app/api/rerecord", {
    method: "POST",
    headers: { "content-type": "application/json", "x-attempt-id": attemptId, ...(link ? RECORDING_LINK_HEADERS : {}) },
    body: JSON.stringify(body),
  }));
const fetchLink = async (audioUrl: string) =>
  (await import("@/app/api/rerecord/audio/route")).GET(new Request(new URL(audioUrl, "https://getneville.vercel.app")));
const size = async (res: Response) => (await res.arrayBuffer()).byteLength;
const isLink = (res: Response) => res.headers.get("Content-Type") === "application/json";
const ledger = async (id = "alice") =>
  (await pg.query(`select reason, delta from credit_ledger where user_id = $1 and reason in ('spend', 'refund', 'tester') order by id`, [id])).rows;
const spentOnce = [{ reason: "spend", delta: -1 }];
const sweepAfter = async (minutes: number) => {
  await pg.query(`update blob_tombstone set created_at = now() - make_interval(mins => $1)`, [minutes]);
  await (await import("@/lib/server/accounts")).sweepStaleAudio();
};

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("PAYWALL_ENABLED", "true");
  for (const v of ["UNLIMITED_USER_EMAILS", "UNLIMITED_USER_IDS", "ADULT_TIER_EMAILS"]) vi.stubEnv(v, "");
  pg = new PGlite();
  await runMigrations(
    { query: async (t: string, p?: unknown[]) => (p ? pg.query(t, p) : ((await pg.exec(t)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  for (const id of ["alice", "bob"]) {
    await pg.query(`insert into "user" (id, name, email, "emailVerified") values ($1, $1, $1 || '@x.test', true)`, [id]);
    await pg.query(`insert into credit_ledger (user_id, delta, reason, source_id) values ($1, 5, 'purchase', 'seed-' || $1)`, [id]);
  }
  user = person("alice");
  storeDown = readDown = false;
  blobs.clear();
  pieceBytes = LIMIT + 1;
  voice.mockReset().mockImplementation(async () =>
    new Response(new Uint8Array(pieceBytes), { headers: { "Content-Type": "audio/pcm;rate=24000" } }));
  vi.stubGlobal("fetch", voice);
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await pg.close();
});

describe("NEV-102 (7): a long re-record comes back as a link", () => {
  it("without the header it is never a link, and the pauses shorten to fit; with it, a link and the full pauses", async () => {
    expect(MAX_AUDIO_BYTES).toBe(LIMIT);
    pieceBytes = 1_000;
    const pause = (await size(await post("p-0", PCM))) - 44 - 2 * pieceBytes;
    expect(pause).toBeGreaterThan(10_000);
    pieceBytes = (LIMIT - 44 - 10_000) / 2; // room for 10,000 bytes of pause only

    const today = await post("p-1", PCM, false);
    expect(today.headers.get("Content-Type")).toBe("audio/wav");
    expect(await size(today)).toBeLessThanOrEqual(LIMIT);
    expect([...blobs.keys()].filter((k) => k.startsWith("rerecord/"))).toEqual([]);

    const res = await post("p-2", PCM);
    expect(res.status).toBe(200);
    expect(isLink(res)).toBe(true);
    expect(JSON.parse(res.headers.get("X-Line-Starts")!)).toHaveLength(2);
    expect(res.headers.get("X-Voice-Id")).toBe("orpheus-leah");
    const { audioUrl, mime } = await res.json();
    expect(mime).toBe("audio/wav");
    const audio = await fetchLink(audioUrl);
    expect(audio.headers.get("Content-Type")).toBe("audio/wav");
    expect(await size(audio)).toBe(44 + 2 * pieceBytes + pause);
  });

  it.each([[LIMIT - 1, false], [LIMIT, false], [LIMIT + 1, true]])("%i bytes with the header: link=%s", async (bytes, link) => {
    pieceBytes = bytes;
    const res = await post("b-1", MP3);
    expect(isLink(res)).toBe(link);
    if (!link) expect(await size(res)).toBe(bytes);
    expect([...blobs.keys()]).toEqual([expect.stringMatching(link ? /^rerecord\/alice\/[0-9a-f-]{36}\.mp3$/ : /^deepen\//)]);
    expect(await ledger()).toEqual(spentOnce);
  });

  it("the link is the account's only", async () => {
    const { audioUrl } = await (await post("o-1", MP3)).json();
    user = person("bob");
    expect((await fetchLink(audioUrl)).status).toBe(404);
    user = null;
    expect((await fetchLink(audioUrl)).status).toBe(401);
    user = person("alice");
    const mine = await fetchLink(audioUrl);
    expect(mine.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(mine.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await size(mine)).toBe(LIMIT + 1);
  });

  it.each(["", "deepen/UUID.mp3", "audio/alice/UUID.mp3", "rerecord/UUID.mp3", "rerecord/alice/../bob/UUID.mp3", "rerecord/alice/UUID.mp3/x"])(
    "refuses the key %j", async (key) => {
      const full = key.replace("UUID", crypto.randomUUID());
      expect((await fetchLink(`/api/rerecord/audio?key=${encodeURIComponent(full)}`)).status).toBe(400);
    });

  it.each(["paying", "tester"])("a %s listener's retry gets the same link, with no second charge or voice call", async (who) => {
    if (who === "tester") vi.stubEnv("UNLIMITED_USER_EMAILS", "alice@x.test");
    const first = await post("r-1", MP3);
    const sent = await first.json();
    const again = await post("r-1", MP3);
    expect(again.status).toBe(200);
    expect(isLink(again)).toBe(true);
    expect(await again.json()).toEqual(sent);
    expect(again.headers.get("X-Voice-Id")).toBe(first.headers.get("X-Voice-Id"));
    expect(voice).toHaveBeenCalledTimes(1);
    expect(await ledger()).toEqual(who === "tester" ? [{ reason: "tester", delta: 0 }] : spentOnce);
  });

  it("a retry without the header gets the audio itself, never the link, and a later one with it still gets the link", async () => {
    const sent = await (await post("r-2", MP3)).json();
    const plain = await post("r-2", MP3, false);
    expect(plain.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(await size(plain)).toBe(LIMIT + 1);
    readDown = true;
    expect((await post("r-2", MP3, false)).status).toBe(503);
    readDown = false;
    expect(await (await post("r-2", MP3)).json()).toEqual(sent);
    expect(voice).toHaveBeenCalledTimes(1);
    expect(await ledger()).toEqual(spentOnce);
  });

  it("a storage failure gives the credit back", async () => {
    storeDown = true;
    const res = await post("s-1", MP3);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "voice_failed", creditReturned: true, creditsBalance: String(5 + CREDITS.freeCredits) });
    expect(await ledger()).toEqual([...spentOnce, { reason: "refund", delta: 1 }]);
    storeDown = false;
    expect(await (await post("s-1", MP3)).json()).toMatchObject({ code: "attempt_refunded" });
    expect(voice).toHaveBeenCalledTimes(1);
  });

  it("four long ones within 10 minutes all work, and none blocks a library upload", async () => {
    for (const id of ["f-1", "f-2", "f-3", "f-4"]) {
      const res = await post(id, MP3);
      expect(isLink(res)).toBe(true);
      expect((await fetchLink((await res.json()).audioUrl)).status).toBe(200);
    }
    const { uploadRefusal } = await import("@/lib/server/libraryDb");
    expect(await uploadRefusal({ query: (q: string, p?: unknown[]) => pg.query(q, p) } as never, "alice", 1)).toBeNull();
  });

  it("the sweep removes the link, the file and the stored answer after 10 minutes; a retry is then 409 and free", async () => {
    const { audioUrl } = await (await post("w-1", MP3)).json();
    await sweepAfter(9);
    expect((await fetchLink(audioUrl)).status).toBe(200);
    await sweepAfter(11);
    expect(blobs.size).toBe(0);
    expect((await pg.query(`select 1 from credit_ledger where response_meta is not null`)).rows).toEqual([]);
    expect((await fetchLink(audioUrl)).status).toBe(404);
    const again = await post("w-1", MP3);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "attempt_fulfilled_no_replay" });
    expect(await ledger()).toEqual(spentOnce);
  });

  it("deleting the account hands over the stored file for removal", async () => {
    await post("d-1", MP3);
    const { deleteAccount } = await import("@/lib/server/libraryDb");
    expect(await deleteAccount({ query: (q: string, p?: unknown[]) => pg.query(q, p) } as never, "alice")).toEqual([...blobs.keys()]);
  });

  it("with the paywall off, nobody signed in gets no link: there is no account to check", async () => {
    vi.stubEnv("PAYWALL_ENABLED", "false");
    user = null;
    pieceBytes = (LIMIT - 44 - 10_000) / 2;
    const res = await post("g-1", PCM);
    expect(res.headers.get("Content-Type")).toBe("audio/wav");
    expect(await size(res)).toBeLessThanOrEqual(LIMIT);
  });
});
