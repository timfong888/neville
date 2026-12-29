// Exercise the real manifest route, writer and credit ledger across provider failures.
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/manifest/route";
import { POST as deepen } from "@/app/api/deepen/route";
import limits from "@/config/limits.json";
import { budgetVerdict } from "@/lib/limits";
import type * as Limits from "@/lib/server/limits";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

vi.mock("server-only", () => ({}));
const { alerts, ledgerRecord, telemetry } = vi.hoisted(() => ({ alerts: vi.fn(), ledgerRecord: vi.fn(), telemetry: vi.fn() }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: telemetry }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: alerts }));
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
vi.mock("@/lib/server/ledger", () => ({ record: ledgerRecord, estimateSpeech: async () => 0 }));
let pg: PGlite;
let refundSucceeds: boolean;
vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({
    query: async (q: string, p?: unknown[]) => {
      if (!refundSucceeds && q.includes("values ($1, $2, 'refund'")) throw new Error("refund write failed");
      return pg.query(q, p);
    },
  }),
  withTx: <T>(fn: (db: unknown) => Promise<T>) => pg.transaction((tx) => fn({ query: (q: string, p?: unknown[]) => tx.query(q, p) })),
}));

let mode: "refusal" | "content_filter" | "message_refusal" | "billed_unusable" | "timeout" | "outage" | "unfunded";
let audioMode: "ok" | "refusal" | "fallback";
let audioCalls: string[];
let writerCalls: number;
const writerCost = 0.015;
const fetchProvider = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/models")) return Response.json({ data: [] });
  if (url.endsWith("/chat/completions")) {
    writerCalls++;
    if (mode === "timeout") throw new DOMException("timed out", "TimeoutError");
    if (mode === "refusal") return Response.json({ error: { message: "Your input was flagged by moderation." } }, { status: 403 });
    if (mode === "content_filter") return Response.json({ choices: [{ finish_reason: "content_filter", message: { content: null } }] });
    if (mode === "message_refusal") return Response.json({ choices: [{ message: { content: null, refusal: "unsafe provider text" } }] });
    if (mode === "billed_unusable" && writerCalls === 1) return Response.json({ choices: [], usage: { cost: writerCost } });
    if (mode === "unfunded") return Response.json({ error: { message: "Insufficient credits" } }, { status: 402 });
    return Response.json({ error: { message: "service unavailable" } }, { status: 503 });
  }
  const { voice } = JSON.parse(String(init?.body)) as { voice: string };
  audioCalls.push(voice);
  if (audioMode === "refusal") return Response.json({ error: { message: "Content policy" } }, { status: 451 });
  if (audioMode === "fallback" && voice === "Charon") return Response.json({ error: { message: "Invalid voice" } }, { status: 404 });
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
  vi.stubEnv("ADULT_TIER_ENABLED", "false");
  vi.stubGlobal("fetch", fetchProvider);
  telemetry.mockClear();
  alerts.mockClear();
  ledgerRecord.mockClear();
  fetchProvider.mockClear();
  refundSucceeds = true;
  audioMode = "ok";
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
      headers: { "X-Neville-Voice-Contract": "fixed-v1", "content-type": "application/json", "x-real-ip": "10.0.0.1" },
      body: JSON.stringify({ parentId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890", want: "I am calm", focus: "I am calm", durationMinutes: 3 }),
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

function allowlistAdult() {
  vi.stubEnv("ADULT_TIER_ENABLED", "true");
  vi.stubEnv("ADULT_TIER_EMAILS", "alice@example.test");
}

const create = (input: Record<string, unknown> = {}) => POST(new Request("http://localhost/api/manifest", {
  method: "POST",
  headers: { "X-Neville-Voice-Contract": "fixed-v1", "content-type": "application/json", "x-real-ip": "10.0.0.1" },
  body: JSON.stringify({ want: "I am calm and confident", ...input }),
}));

describe("manifest writer failures", () => {
  it.each([
    ["refusal", 422, "not_recordable", "writer_refused", false],
    ["content_filter", 422, "not_recordable", "writer_refused", false],
    ["message_refusal", 422, "not_recordable", "writer_refused", false],
    ["timeout", 503, "writer_unavailable", "writer_timeout", false],
    ["outage", 503, "writer_unavailable", "writer_error", false],
    ["refusal", 422, "not_recordable", "writer_refused", true],
    ["timeout", 503, "adult_writer_unavailable", "writer_timeout", true],
    ["outage", 503, "adult_writer_unavailable", "writer_error", true],
  ] as const)("returns no recording or charge for %s (%#)", async (failure, status, code, reason, adult) => {
    mode = failure;
    if (adult) allowlistAdult();
    const before = await balance();
    const response = await create();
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
    if (reason === "writer_refused") {
      expect(failures).toEqual([["attempt_failed", expect.objectContaining({ route: "manifest", step: "script", reason })]]);
      expect(alerts).not.toHaveBeenCalled();
    } else {
      expect(failures).toEqual([]);
      expect(alerts).toHaveBeenCalledWith(adult ? "adult_models_unavailable" : "script_failed", expect.objectContaining({
        route: "manifest", step: "script", reason, attempt_id: response.headers.get("X-Attempt-Id"),
      }));
    }
  });

  it.each([false, true])("records known provider spend before returning a writer failure (adult=%s)", async (adult) => {
    mode = "billed_unusable";
    if (adult) allowlistAdult();
    const response = await create();

    expect(response.status).toBe(503);
    expect(audioCalls).toEqual([]);
    const entries = ledgerRecord.mock.calls.map(([entry]) => entry as { estUsd: number | null });
    const failed = { route: "manifest", kind: "script", ok: false, model: expect.any(String), chars: 0, attempt_id: response.headers.get("X-Attempt-Id") };
    // The bill is logged once; the tries that got an HTTP error follow it as calls without a cost.
    expect(entries.filter((e) => e.estUsd !== null)).toEqual([expect.objectContaining({ ...failed, source: "template", estUsd: writerCost })]);
    expect(entries.filter((e) => e.estUsd === null)).toEqual(Array(writerCalls - 1).fill(expect.objectContaining(failed)));
  });
});

// #991: a provider 402 is the spending limit. "Try again" cannot work.
describe("provider out of money at the script writer", () => {
  it.each(["Create", "adult Create", "Deepen"] as const)("%s names the spending limit and refunds", async (path) => {
    mode = "unfunded";
    if (path === "adult Create") allowlistAdult();
    const before = await balance();
    const response = path === "Deepen"
      ? await deepen(new Request("http://localhost/api/deepen", {
        method: "POST",
        headers: { "X-Neville-Voice-Contract": "fixed-v1", "content-type": "application/json", "x-real-ip": "10.0.0.1" },
        body: JSON.stringify({ parentId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890", want: "I am calm", focus: "I am calm", durationMinutes: 3 }),
      }))
      : await create();
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      code: "budget_spent", reason: "provider_balance", creditReturned: true,
      error: `${budgetVerdict(Infinity, null)!.error} No credit was used.`,
    });
    expect(await balance()).toBe(before);
    expect(audioCalls).toEqual([]);
  });
});

describe("manifest voice outcomes", () => {
  it.each([
    [false, true],
    [false, false],
    [true, true],
    [true, false],
  ])("reports a voice refusal and confirms only a successful refund (adult=%s, refund=%s)", async (adult, refunded) => {
    if (adult) allowlistAdult();
    audioMode = "refusal";
    refundSucceeds = refunded;
    const response = await create({ scriptMode: "exact", voiceId: "gemini-charon" });
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body).toMatchObject({ code: "not_recordable", reason: "voice_refused" });
    expect(body.error).toBe(`The voice platform cannot record this script.${refunded ? " No credit was used." : ""}`);
    expect(body.creditReturned).toBe(refunded ? true : undefined);
    expect(await balance()).toBe(refunded ? 5 : 4);
    expect(audioCalls).toContain(adult ? "tara" : "Charon");
    expect(new Set(audioCalls).size).toBe(1);
    expect(alerts).not.toHaveBeenCalled();
    expect(telemetry).toHaveBeenCalledWith("attempt_failed", expect.objectContaining({
      route: "manifest", step: "voice", reason: "voice_refused",
    }));
  });

  it.each([false, true])("sends both the actual and requested voice ids on success (adult=%s)", async (adult) => {
    if (adult) allowlistAdult();
    else audioMode = "fallback";
    const response = await create({ scriptMode: "exact", voiceId: "gemini-charon" });
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Voice-Id")).toBe(adult ? limits.adultExplicitTtsProvider : limits.standardTtsFallback[0].id);
    expect(response.headers.get("X-Requested-Voice-Id")).toBe("gemini-charon");
  });
});
