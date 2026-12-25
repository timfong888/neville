// Exercise the real manifest route, writer and credit ledger across provider failures.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/manifest/route";
import { POST as deepen } from "@/app/api/deepen/route";
import type * as Limits from "@/lib/server/limits";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

vi.mock("server-only", () => ({}));
const telemetry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: telemetry }));
vi.mock("@/lib/server/accounts", () => ({
  accountsEnabled: () => true,
  currentUser: async () => ({ id: "alice", name: "Alice", email: "alice@example.test", image: null, emailVerified: true }),
}));
vi.mock("@/lib/server/openrouter", () => ({ OPENROUTER: "https://provider.test", apiKey: () => "test-key" }));
vi.mock("@/lib/server/limits", async (original) => ({
  ...(await original<typeof Limits>()),
  generationEnabled: () => true,
  takeSlot: async () => ({ refusal: null, release: async () => undefined }),
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));
vi.mock("@/lib/server/ledger", () => ({ record: async () => undefined, estimateSpeech: async () => 0 }));
let pg: PGlite;
vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (db: unknown) => Promise<T>) => pg.transaction((tx) => fn({ query: (q: string, p?: unknown[]) => tx.query(q, p) })),
}));

let mode: "refusal" | "content_filter" | "message_refusal" | "timeout" | "outage";
let audioCalls: string[];
let writerCalls: number;
const fetchProvider = vi.fn(async (input: string | URL | Request) => {
  const url = String(input);
  if (url.endsWith("/models")) return Response.json({ data: [] });
  if (url.endsWith("/chat/completions")) {
    writerCalls++;
    if (mode === "timeout") throw new DOMException("timed out", "TimeoutError");
    if (mode === "refusal") return Response.json({ error: { message: "Your input was flagged by moderation." } }, { status: 403 });
    if (mode === "content_filter") return Response.json({ choices: [{ finish_reason: "content_filter", message: { content: null } }] });
    if (mode === "message_refusal") return Response.json({ choices: [{ message: { content: null, refusal: "unsafe provider text" } }] });
    return Response.json({ error: { message: "service unavailable" } }, { status: 503 });
  }
  audioCalls.push(url);
  return new Response(new Uint8Array(48000), { headers: { "Content-Type": "audio/pcm;rate=24000" } });
});

beforeAll(async () => {
  pg = new PGlite();
  await runMigrations(
    { query: async (q: string, p?: unknown[]) => p ? pg.query(q, p) : ((await pg.exec(q)).at(-1) ?? { rows: [] }) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  await pg.query(`insert into "user" (id, name, email, "emailVerified") values ('alice', 'Alice', 'alice@example.test', true)`);
});
afterAll(async () => { await pg.close(); });
beforeEach(async () => {
  vi.stubEnv("PAYWALL_ENABLED", "true");
  vi.stubEnv("UNLIMITED_USER_EMAILS", "");
  vi.stubEnv("UNLIMITED_USER_IDS", "");
  vi.stubEnv("RELAXED_FILTER_EMAILS", "");
  vi.stubEnv("RELAXED_FILTER_IDS", "");
  vi.stubGlobal("fetch", fetchProvider);
  telemetry.mockClear();
  fetchProvider.mockClear();
  audioCalls = [];
  writerCalls = 0;
  await pg.query("delete from credit_ledger where user_id = 'alice'");
  await pg.query("insert into credit_ledger (user_id, delta, reason, once_key) values ('alice', 5, 'free', 'free')");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function balance() {
  const result = await pg.query<{ balance: number }>("select coalesce(sum(delta), 0)::int as balance from credit_ledger where user_id = 'alice'");
  return Number(result.rows[0].balance);
}

describe("Deepen writer failures with the credit ledger", () => {
  it.each(["refusal", "timeout", "outage"] as const)("refunds %s before audio", async (failure) => {
    mode = failure;
    const before = await balance();
    const response = await deepen(new Request("http://localhost/api/deepen", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.0.0.1" },
      body: JSON.stringify({ parentId: "parent", want: "I am calm", focus: "I am calm", durationMinutes: 3 }),
    }));
    const body = await response.json();
    expect(response.status).toBe(failure === "refusal" ? 422 : 503);
    expect(body.code).toBe(failure === "refusal" ? "not_recordable" : "writer_unavailable");
    expect(body.reason).toBe(failure === "refusal" ? "writer_refused" : failure === "timeout" ? "writer_timeout" : "writer_error");
    expect(body.creditReturned).toBe(true);
    expect(await balance()).toBe(before);
    expect(audioCalls).toEqual([]);
    expect(body).not.toHaveProperty("lines");
  });
});

describe("manifest writer failures", () => {
  it.each([
    ["refusal", 422, "not_recordable", "writer_refused", false],
    ["content_filter", 422, "not_recordable", "writer_refused", false],
    ["message_refusal", 422, "not_recordable", "writer_refused", false],
    ["timeout", 503, "writer_unavailable", "writer_timeout", false],
    ["outage", 503, "writer_unavailable", "writer_error", false],
    ["refusal", 422, "not_recordable", "writer_refused", true],
    ["timeout", 503, "adult_writer_unavailable", "writer_timeout", true],
  ] as const)("returns no recording or charge for %s", async (failure, status, code, reason, adult) => {
    mode = failure;
    if (adult) {
      vi.stubEnv("ADULT_TIER_ENABLED", "true");
      vi.stubEnv("ADULT_TIER_EMAILS", "alice@example.test");
    }
    const before = await balance();
    const response = await POST(new Request("http://localhost/api/manifest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": "10.0.0.1" },
      body: JSON.stringify({ want: "I am calm and confident" }),
    }));
    const body = await response.json();
    expect(response.status).toBe(status);
    expect(body).toMatchObject({ code, creditReturned: true, reason });
    expect(body.error).toContain("No credit was used.");
    expect(body.error).toContain(reason === "writer_refused" ? "content" : "try again");
    expect(body.error).not.toContain("unsafe provider text");
    expect(body).not.toHaveProperty("audio");
    expect(response.headers.get("X-Script")).toBeNull();
    expect(writerCalls).toBeGreaterThan(0);
    expect(audioCalls).toEqual([]);
    expect(await balance()).toBe(before);
    const failures = telemetry.mock.calls.filter(([event]) => event === "attempt_failed");
    expect(failures).toHaveLength(1);
    expect(failures[0][1]).toMatchObject({ route: "manifest", step: "script", reason });
  });
});
