/**
 * AT-540 route tests for GET /api/deepen/audio: the stream a Deepen recording
 * too long for one response is fetched from while it waits to be saved.
 * https://github.com/timfong888/neville/issues/540
 *
 *   AT-11  the key must be exactly one of the two shapes /api/deepen writes;
 *          dot segments or extra path parts never reach the store.
 *   AT-12  a signed-in caller's file (audio/<userId>/…) goes to that session only:
 *          401 signed out, 404 for another user, 200 for the owner. The checks run
 *          whether or not the paywall is on.
 *   AT-13  a file is served only while blob_tombstone lists it as a pending upload:
 *          once a row has adopted it, or the sweep removed it, 404.
 *   AT-14  a guest key (deepen/<uuid>.…) is a capability: served while pending, no session needed.
 *   AT-15  the download never deletes the file: a dropped connection can be retried.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let session: { id: string } | null = null;
let pending = true;
const readAudio = vi.fn();
const purgeAudio = vi.fn();
const queries: string[] = [];

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => session,
  readAudio: async (key: string) => readAudio(key),
  purgeAudio: async (keys: string[]) => purgeAudio(keys),
}));
vi.mock("@/lib/server/db", () => ({
  getPool: () => ({
    query: async (text: string, params: unknown[]) => {
      queries.push(`${text} :: ${JSON.stringify(params)}`);
      return { rows: pending ? [{ "?column?": 1 }] : [] };
    },
  }),
}));

async function GET(key: string | null): Promise<Response> {
  const { GET: handler } = await import("@/app/api/deepen/audio/route");
  const url = key === null ? "http://localhost/api/deepen/audio" : `http://localhost/api/deepen/audio?key=${encodeURIComponent(key)}`;
  return handler(new Request(url));
}

const OWNER = "u1";
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OWNED = `audio/${OWNER}/${UUID}.wav`;
const GUEST = `deepen/${UUID}.mp3`;

beforeEach(() => {
  session = null;
  pending = true;
  queries.length = 0;
  readAudio.mockReset().mockResolvedValue(
    new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([1, 2, 3]));
        c.close();
      },
    }),
  );
  purgeAudio.mockReset();
});

describe("AT-11: only the two key shapes /api/deepen writes are accepted", () => {
  const bad = [
    ["missing", null],
    ["empty", ""],
    ["traversal inside the owner's prefix", `audio/${OWNER}/../../audio/victim/${UUID}.wav`],
    ["encoded traversal", `audio/${OWNER}/..%2F..%2Faudio/victim/${UUID}.wav`],
    ["a library key with a non-uuid file name", `audio/${OWNER}/anything.wav`],
    ["a guest key with an owner segment", `deepen/${OWNER}/${UUID}.wav`],
    ["a guest key with a dot segment", `deepen/../${UUID}.wav`],
    ["another prefix", `share/${UUID}.wav`],
    ["no extension", `audio/${OWNER}/${UUID}`],
    ["an unsupported extension", `audio/${OWNER}/${UUID}.mp4`],
    ["trailing path", `audio/${OWNER}/${UUID}.wav/extra`],
  ] as const;
  for (const [label, key] of bad) {
    it(`${label}: 400, nothing read`, async () => {
      session = { id: OWNER };
      const res = await GET(key);
      expect(res.status).toBe(400);
      expect(readAudio).not.toHaveBeenCalled();
      expect(queries).toEqual([]);
    });
  }
});

describe("AT-12: a signed-in caller's file goes to that session only", () => {
  it("signed out: 401, nothing read", async () => {
    const res = await GET(OWNED);
    expect(res.status).toBe(401);
    expect(readAudio).not.toHaveBeenCalled();
  });
  it("another user's session: 404, nothing read", async () => {
    session = { id: "u2" };
    const res = await GET(OWNED);
    expect(res.status).toBe(404);
    expect(readAudio).not.toHaveBeenCalled();
  });
  it("the owner: 200 with the audio type from the key", async () => {
    session = { id: OWNER };
    const res = await GET(OWNED);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/wav");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(readAudio).toHaveBeenCalledWith(OWNED);
  });
});

describe("AT-13: served only while the file is a pending upload", () => {
  it("a key no tombstone lists as an upload (adopted or swept): 404, nothing read", async () => {
    session = { id: OWNER };
    pending = false;
    const res = await GET(OWNED);
    expect(res.status).toBe(404);
    expect(readAudio).not.toHaveBeenCalled();
    expect(queries[0]).toMatch(/kind = 'upload'/);
    expect(queries[0]).toContain(OWNED);
  });
  it("a pending key whose file is gone from storage: 404", async () => {
    session = { id: OWNER };
    readAudio.mockResolvedValue(null);
    expect((await GET(OWNED)).status).toBe(404);
  });
});

describe("AT-14: a guest key is served while pending, with no session", () => {
  it("200 for a pending guest key", async () => {
    const res = await GET(GUEST);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(readAudio).toHaveBeenCalledWith(GUEST);
  });
  it("404 once it is no longer pending", async () => {
    pending = false;
    expect((await GET(GUEST)).status).toBe(404);
  });
});

describe("AT-15: a download never deletes the file", () => {
  it("purgeAudio is not called by a successful download", async () => {
    session = { id: OWNER };
    const res = await GET(OWNED);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(3);
    expect(purgeAudio).not.toHaveBeenCalled();
  });
});
