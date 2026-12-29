// #943 (NEV-73): refusals to save or share name the limit, its number and what to do.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ACCOUNT_AUDIO_BYTES, MAX_ACCOUNT_RECORDINGS, MAX_PENDING_UPLOADS, type Db, uploadRefusal } from "@/lib/server/libraryDb";
import { voiceFailure } from "@/lib/server/voiceFailure";

const { state } = vi.hoisted(() => ({ state: { count: 0, bytes: 0, inFlight: 0 } }));
const db = {
  query: async (sql: string) => {
    if (sql.includes("from profile")) return { rows: [{ id: "p" }] };
    if (sql.includes("blob_tombstone")) return { rows: [{ n: state.inFlight }] };
    return { rows: [{ n: state.count, b: state.bytes }] };
  },
} as unknown as Db;
const ORIGIN = "https://neville.test";
const ID = "11111111-1111-4111-8111-111111111111";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/accounts", () => ({
  PRIMARY_ORIGIN: "https://neville.test",
  LEGACY_ORIGINS: [],
  MAX_AUDIO_BYTES: 8 * 1024 * 1024,
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  accountsEnabled: () => true,
  audioType: async () => "audio/wav",
  currentUser: async () => ({ id: "u" }),
  purgeAudio: async () => 0,
  reserveAudioKey: async () => "audio/u/new.wav",
  storeAudio: async (key: string) => ({ key, mime: "audio/wav" }),
}));
vi.mock("@/lib/server/db", () => ({ dbConfigured: () => true, getPool: () => db, withTx: (fn: (d: Db) => unknown) => fn(db) }));
vi.mock("@/lib/server/openrouter", () => ({ apiKey: () => "k", OPENROUTER: "https://model.test" }));
vi.mock("@/lib/server/limits", () => ({ LIMITS: { maxScriptChars: 800 }, generationEnabled: () => true, underCeiling: async () => ({ ok: true, usage: 0 }) }));
vi.mock("@/lib/server/shareDb", () => ({ MAX_LINKS_PER_DAY: 20, reserveShareAttempt: async () => ({ ok: false, reason: "daily_limit" }) }));

beforeEach(() => Object.assign(state, { count: 0, bytes: 0, inFlight: 0 }));

describe("AT-943-3: saving", () => {
  it("the number of saved recordings", async () => {
    state.count = MAX_ACCOUNT_RECORDINGS;
    expect(await uploadRefusal(db, "u", 10)).toMatch(/limit of 200 saved recordings\. Delete a recording/);
  });
  it("the storage size", async () => {
    state.bytes = MAX_ACCOUNT_AUDIO_BYTES;
    expect(await uploadRefusal(db, "u", 10)).toMatch(/200 MB storage limit.*Delete a recording/);
  });
  it("uploads at once, which can take ten minutes to clear", async () => {
    state.inFlight = MAX_PENDING_UPLOADS;
    expect(await uploadRefusal(db, "u", 10)).toMatch(/3 recordings at a time.*up to 10 minutes/);
  });
  it("one recording that is too large", async () => {
    const { PUT } = await import("@/app/api/library/manifestations/[id]/route");
    const form = new FormData();
    form.set("meta", JSON.stringify({ title: "Calm", lines: ["Breathe."], createdAt: 1 }));
    form.set("audio", new Blob([new Uint8Array(8 * 1024 * 1024 + 1)]), "audio");
    const res = await PUT(new Request(`${ORIGIN}/api/library/manifestations/${ID}`, { method: "PUT", headers: { origin: ORIGIN }, body: form }), { params: Promise.resolve({ id: ID }) });
    expect(res.status).toBe(413);
    expect((await res.json()).error).toMatch(/8 MB limit.*shorter/);
  });
});

it("AT-943-3: the daily public-link limit says it was reached and when to try again", async () => {
  const { POST } = await import("@/app/api/share/route");
  const res = await POST(new Request(`${ORIGIN}/api/share`, { method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify({ manifestationId: ID }) }));
  expect(res.status).toBe(429);
  expect((await res.json()).error).toMatch(/limit of 20 tries.*24 hours.*Try again tomorrow/);
});

it("AT-943-3: a voice provider out of money is the spending limit; other failures are unchanged", () => {
  expect(voiceFailure(false, 402)).toMatchObject({ status: 429, code: "budget_spent" });
  expect(voiceFailure(false, 500)).toMatchObject({ status: 502, code: "voice_failed" });
  expect(voiceFailure(true, 402)).toMatchObject({ status: 422, code: "not_recordable" });
});
