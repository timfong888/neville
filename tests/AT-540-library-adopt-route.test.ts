/**
 * AT-540: PUT /api/library/manifestations/[id] adopts a recording /api/deepen
 * already stored for the caller, named by `audioKey`, instead of receiving the
 * bytes again. A 3-minute Deepen recording is about 8.6 MB of WAV; the request
 * body cap is 4.5 MB, so without this path a signed-in web user could never
 * keep one. https://github.com/timfong888/neville/issues/540
 *
 *   AT-16  the key must be exactly a reserveAudioKey() key under the caller's own user id.
 *   AT-17  only a key still pending as an upload is adopted; one already adopted or swept is 410.
 *   AT-18  the row points at the stored file: no upload, the tombstone is cleared,
 *          the size counted against the account comes from storage.
 *   AT-19  the same storage ceilings as an upload apply, before anything is written.
 *   AT-20  `audio` and `audioKey` together are refused.
 *   AT-21  when the save does not go through, the file is left for a retry, not deleted.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const USER = "u1";
const ID = "11111111-1111-4111-8111-111111111111";
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const KEY = `audio/${USER}/${UUID}.wav`;
const ORIGIN = "https://getneville.vercel.app";

let pending = true;
let bytes: number | null = 8_600_000;
let refusal: string | null = null;
let putResult: string[] | null = [];
let usage = { count: 1, bytes: 8_600_000 };
const calls: Record<string, unknown[][]> = {};
const note = (name: string, impl?: (...a: unknown[]) => unknown) => (...a: unknown[]) => {
  (calls[name] ??= []).push(a);
  return impl ? impl(...a) : undefined;
};

vi.mock("@/lib/server/accounts", () => ({
  PRIMARY_ORIGIN: ORIGIN,
  LEGACY_ORIGINS: [],
  MAX_AUDIO_BYTES: 8 * 1024 * 1024,
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  audioType: note("audioType", async () => "audio/wav"),
  currentUser: async () => ({ id: USER }),
  purgeAudio: note("purgeAudio", async () => 0),
  reserveAudioKey: note("reserveAudioKey", async () => "audio/u1/new.wav"),
  storeAudio: note("storeAudio", async (key: unknown) => ({ key, mime: "audio/wav" })),
  storedAudioBytes: note("storedAudioBytes", async () => bytes),
  withTx: async (fn: (db: unknown) => unknown) => fn({}),
}));
vi.mock("@/lib/server/db", () => ({ getPool: () => ({}) }));
vi.mock("@/lib/server/libraryRoute", () => ({
  asOwner: async (_req: Request, fn: (db: unknown, profileId: string) => Promise<Response>) => fn({}, "profile-1"),
}));
vi.mock("@/lib/server/libraryDb", () => ({
  MAX_ACCOUNT_AUDIO_BYTES: 200 * 1024 * 1024,
  MAX_ACCOUNT_RECORDINGS: 200,
  RECORDINGS_FULL: "Recordings full.",
  STORAGE_FULL: "Storage full.",
  isId: () => true,
  isPendingUpload: note("isPendingUpload", async () => pending),
  uploadRefusal: note("uploadRefusal", async () => refusal),
  cleanManifestation: (raw: unknown, id: string) => ({ ...(raw as object), id, hasAudio: false }),
  putManifestation: note("putManifestation", async () => putResult),
  audioUsage: async () => usage,
  clearTombstones: note("clearTombstones", async () => undefined),
  addTombstones: note("addTombstones", async () => undefined),
  deleteManifestation: async () => [],
}));

function put(fields: Record<string, string | Blob>) {
  const form = new FormData();
  form.set("meta", JSON.stringify({ title: "I am rested", lines: ["You wake with the light."], createdAt: Date.now() }));
  for (const [k, v] of Object.entries(fields)) {
    if (v instanceof Blob) form.set(k, v, "audio");
    else form.set(k, v);
  }
  return new Request(`${ORIGIN}/api/library/manifestations/${ID}`, { method: "PUT", headers: { origin: ORIGIN }, body: form });
}

async function PUT(req: Request): Promise<Response> {
  const { PUT: handler } = await import("@/app/api/library/manifestations/[id]/route");
  return handler(req, { params: Promise.resolve({ id: ID }) });
}

beforeEach(() => {
  pending = true;
  bytes = 8_600_000;
  refusal = null;
  putResult = [];
  usage = { count: 1, bytes: 8_600_000 };
  for (const k of Object.keys(calls)) delete calls[k];
});

describe("AT-16: only the caller's own reserveAudioKey() keys are adoptable", () => {
  const bad = [
    ["another user's key", `audio/u2/${UUID}.wav`],
    ["a guest key", `deepen/${UUID}.wav`],
    ["a traversal", `audio/${USER}/../u2/${UUID}.wav`],
    ["a non-uuid file name", `audio/${USER}/pick-me.wav`],
    ["an unsupported extension", `audio/${USER}/${UUID}.ogg`],
    ["an empty key", ""],
  ] as const;
  for (const [label, key] of bad) {
    it(`${label}: 400 before any lookup`, async () => {
      const res = await PUT(put({ audioKey: key }));
      expect(res.status).toBe(400);
      expect(calls.isPendingUpload).toBeUndefined();
      expect(calls.putManifestation).toBeUndefined();
    });
  }
});

describe("AT-17: a key is adopted only while it is a pending upload", () => {
  it("adopted earlier or swept: 410, nothing written", async () => {
    pending = false;
    const res = await PUT(put({ audioKey: KEY }));
    expect(res.status).toBe(410);
    expect(calls.isPendingUpload?.[0]?.[1]).toBe(KEY);
    expect(calls.putManifestation).toBeUndefined();
  });
  it("pending but the file is gone from storage: 410", async () => {
    bytes = null;
    expect((await PUT(put({ audioKey: KEY }))).status).toBe(410);
    expect(calls.putManifestation).toBeUndefined();
  });
});

describe("AT-18: the row adopts the stored file", () => {
  it("200: no upload, the row points at the key with its stored size, the tombstone is cleared", async () => {
    const res = await PUT(put({ audioKey: KEY }));
    expect(res.status).toBe(200);
    expect(calls.storeAudio).toBeUndefined();
    expect(calls.reserveAudioKey).toBeUndefined();
    const audio = calls.putManifestation?.[0]?.[3];
    expect(audio).toEqual({ key: KEY, mime: "audio/wav", bytes: 8_600_000 });
    expect(calls.clearTombstones?.[0]?.[1]).toEqual([KEY]);
    expect(calls.purgeAudio?.[0]?.[0]).toEqual([]);
  });
  it("an mp3 key is adopted with its type", async () => {
    const key = `audio/${USER}/${UUID}.mp3`;
    const res = await PUT(put({ audioKey: key }));
    expect(res.status).toBe(200);
    expect(calls.putManifestation?.[0]?.[3]).toEqual({ key, mime: "audio/mpeg", bytes: 8_600_000 });
  });
});

describe("AT-19: the storage ceilings apply before anything is written", () => {
  it("the account's quota refusal is returned as 413", async () => {
    refusal = "Your account has reached its storage limit for recordings.";
    const res = await PUT(put({ audioKey: KEY }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: refusal });
    expect(calls.uploadRefusal?.[0]?.slice(1)).toEqual([USER, 8_600_000, ID]);
    expect(calls.putManifestation).toBeUndefined();
  });
  it("a file over the stored-audio ceiling is refused", async () => {
    bytes = 50_000_001;
    expect((await PUT(put({ audioKey: KEY }))).status).toBe(413);
    expect(calls.putManifestation).toBeUndefined();
  });
});

describe("AT-20: audio and audioKey together are refused", () => {
  it("400", async () => {
    const res = await PUT(put({ audioKey: KEY, audio: new Blob([new Uint8Array(16)]) }));
    expect(res.status).toBe(400);
    expect(calls.isPendingUpload).toBeUndefined();
    expect(calls.audioType).toBeUndefined();
  });
});

describe("AT-21: a save that does not go through leaves the file for a retry", () => {
  it("the id belongs to someone else: 404 and the stored file is not purged", async () => {
    putResult = null;
    const res = await PUT(put({ audioKey: KEY }));
    expect(res.status).toBe(404);
    expect(calls.purgeAudio?.[0]?.[0] ?? []).toEqual([]);
  });
  it("the account is over quota under the lock: 413 and the stored file is not purged", async () => {
    usage = { count: 201, bytes: 0 };
    const res = await PUT(put({ audioKey: KEY }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Recordings full." });
    expect(calls.purgeAudio).toBeUndefined();
  });
});
