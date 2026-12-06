/**
 * AT-540 route tests for /api/deepen/audio.
 *
 * P0 security fix: the key parameter must not contain path-traversal segments.
 * Without the fix (pre-PR-545), a key like "deepen/uid/../../other/file.wav"
 * would pass the `startsWith("deepen/")` check and reach Vercel Blob with an
 * unvalidated path, allowing one user to read another's private audio.
 *
 * These tests fail on the old code that only called key.startsWith("deepen/").
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/credits", () => ({ paywallEnabled: () => false }));
vi.mock("@vercel/functions", () => ({ waitUntil: (_: unknown) => {} }));

const mockReadAudio = vi.fn();
const mockPurgeAudio = vi.fn().mockResolvedValue(undefined);

vi.mock("@/lib/server/accounts", () => ({
  currentUser: async () => null,
  readAudio: async (key: string) => mockReadAudio(key),
  purgeAudio: async (keys: string[]) => mockPurgeAudio(keys),
}));

async function GET(key: string | null): Promise<Response> {
  vi.resetModules();
  const { GET: handler } = await import("@/app/api/deepen/audio/route");
  const url = key ? `http://localhost/api/deepen/audio?key=${encodeURIComponent(key)}` : "http://localhost/api/deepen/audio";
  return handler(new Request(url));
}

beforeEach(() => {
  mockReadAudio.mockReset();
  mockPurgeAudio.mockReset().mockResolvedValue(undefined);
});

describe("AT-540 audio route: path-traversal protection (P0 fix)", () => {
  it("valid key returns audio (baseline)", async () => {
    mockReadAudio.mockResolvedValue(new ReadableStream());
    const res = await GET("deepen/user-123/attempt-abc.wav");
    expect(res.status).toBe(200);
  });

  it("dot-segment traversal is rejected with 400 (fails on pre-fix code)", async () => {
    // "deepen/uid/../../other/victim.wav" starts with "deepen/" but escapes the prefix.
    const res = await GET("deepen/uid/../../other/victim.wav");
    expect(res.status).toBe(400);
  });

  it("key with dot in ownerId segment is rejected", async () => {
    const res = await GET("deepen/../secrets/admin.wav");
    expect(res.status).toBe(400);
  });

  it("key missing extension is rejected", async () => {
    const res = await GET("deepen/user-123/attempt-abc");
    expect(res.status).toBe(400);
  });

  it("key with unsupported extension is rejected", async () => {
    const res = await GET("deepen/user-123/attempt-abc.mp4");
    expect(res.status).toBe(400);
  });

  it("missing key returns 400", async () => {
    const res = await GET(null);
    expect(res.status).toBe(400);
  });

  it("readAudio returning null returns 404", async () => {
    mockReadAudio.mockResolvedValue(null);
    const res = await GET("deepen/user-123/attempt-abc.mp3");
    expect(res.status).toBe(404);
  });
});
