import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";
import { resolveVoice } from "@/lib/voices";
// @ts-expect-error plain .mjs script, no type declarations
import { runMigrations } from "../scripts/migrate-core.mjs";

const user = { id: "deepen-listener", name: "Alice", email: "deepen-listener@example.test", image: null, emailVerified: true };
const audioKey = `audio/${user.id}/fallback.wav`;
const want = "Wake up refreshed every morning";
const focus = "I am a natural early riser";
const source = "You wake before the light. The house is quiet.";
const sentence = "You feel calm and steady in this moment.";
const recording = new Uint8Array([1, 2, 3]);
const writerModel = limits.scriptModels[0];
const vetModel = limits.vetModels[0];
const voiceId = "bram";
const scriptCost = 0.012;
const vetCost = 0.003;
const speechCost = 0.002;
const synthesize = vi.fn();
const releaseSlot = vi.fn();
let pg: PGlite;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({
  dbConfigured: () => true,
  getPool: () => ({ query: (q: string, p?: unknown[]) => pg.query(q, p) }),
  withTx: <T>(fn: (db: unknown) => Promise<T>) => pg.transaction((tx) => fn({ query: (q: string, p?: unknown[]) => tx.query(q, p) })),
}));
vi.mock("@/lib/server/accounts", () => ({
  MAX_STORED_AUDIO_BYTES: 50_000_000,
  accountsEnabled: () => true,
  currentUser: async () => user,
  reserveAudioKey: async () => {
    await pg.query("insert into blob_tombstone (key, kind) values ($1, 'upload')", [audioKey]);
    return audioKey;
  },
  storeAudio: async () => undefined,
  sweepStaleAudio: async () => 0,
}));
vi.mock("@/lib/server/limits", () => ({
  LIMITS: limits,
  generationEnabled: () => true,
  takeSlot: async () => ({ refusal: null, release: releaseSlot }),
  underCeiling: async () => ({ ok: true, usage: 0 }),
}));
vi.mock("@/lib/server/tts", () => ({ synthesize }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));
vi.mock("@/lib/server/telemetry", () => ({ captureEvent: () => undefined }));
vi.mock("@/lib/server/alertFailure", () => ({ alertFailure: () => undefined }));

const completion = (content: string, cost: number) => Response.json({ choices: [{ message: { content } }], usage: { cost } });

function mockOpenRouter(mode: "success" | "refusal" | "outage", fallbackVerdict = "OK", sourceVerdict = "OK") {
  const writerPrompts: string[][] = [];
  const vettedLines: string[][] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.origin !== "https://router.example.test") throw new Error(`Unexpected origin: ${url.origin}`);
    if (url.pathname === "/models" && url.searchParams.get("output_modalities") === "speech") {
      return Response.json({ data: [{ id: resolveVoice(voiceId).model, pricing: { prompt: "0.00002" } }] });
    }
    if (url.pathname === "/models") {
      return Response.json({ data: [writerModel, vetModel].map((id) => ({ id })) });
    }
    if (url.pathname === "/chat/completions") {
      const request = JSON.parse(String(init?.body)) as { model: string; messages: { role: string; content: string }[] };
      const prompts = request.messages.filter(({ role }) => role === "user").map(({ content }) => content);
      if (request.model === vetModel) {
        const { lines } = JSON.parse(prompts[0]) as { lines: string[] };
        vettedLines.push(lines);
        return completion(lines.length === 1 && lines[0] === source ? sourceVerdict : fallbackVerdict, vetCost);
      }
      if (request.model === writerModel) {
        writerPrompts.push(prompts);
        if (mode === "refusal") {
          return Response.json({ choices: [{ finish_reason: "content_filter" }], usage: { cost: scriptCost } });
        }
        if (mode === "outage") return new Response(null, { status: 503 });
        return completion(Array(42).fill(sentence).join("\n"), scriptCost);
      }
    }
    throw new Error(`Unexpected OpenRouter request: ${url.pathname}${url.search}`);
  });
  return { writerPrompts, vettedLines };
}

// The OpenRouter base URL is captured on import, so load the route after stubbing its env.
const deepen = async (attemptId: string, withSource = true) =>
  (await import("@/app/api/deepen/route")).POST(new Request("https://example.test/api/deepen", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "192.0.2.1", "x-attempt-id": attemptId },
    body: JSON.stringify({ parentId: "parent-1", want, focus, voiceId, durationMinutes: 3, ...(withSource ? { sourceScript: source } : {}) }),
  }));

const balance = async () =>
  (await pg.query<{ balance: number }>("select sum(delta)::int as balance from credit_ledger where user_id = $1", [user.id])).rows[0].balance;

async function attemptCosts(attemptId: string) {
  // Read the same ledger instance the route loaded after the module reset.
  const { ledger } = await import("@/lib/server/ledger");
  return (await ledger().recent(10)).filter((entry) => entry.attempt_id === attemptId);
}

beforeAll(async () => {
  pg = new PGlite();
  await runMigrations(
    { query: async (q: string, p?: unknown[]) => (p ? pg.query(q, p) : ((await pg.exec(q)).at(-1) ?? { rows: [] })) },
    path.join(process.cwd(), "db", "migrations"),
    () => undefined,
  );
  await pg.query('insert into "user" (id, name, email, "emailVerified") values ($1, $2, $3, true)', [user.id, user.name, user.email]);
}, 30_000);

beforeEach(async () => {
  releaseSlot.mockReset();
  vi.resetModules();
  vi.stubEnv("OPENROUTER_BASE_URL", "https://router.example.test");
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("PAYWALL_ENABLED", "true");
  vi.stubEnv("UNLIMITED_USER_EMAILS", "");
  vi.stubEnv("UNLIMITED_USER_IDS", "");
  vi.stubEnv("RELAXED_FILTER_EMAILS", "");
  vi.stubEnv("RELAXED_FILTER_IDS", "");
  vi.stubEnv("ADULT_TIER_ENABLED", "false");
  synthesize.mockReset().mockImplementation(async ({ lines }: { lines: string[] }) => ({
    ok: true, audio: recording.buffer, mime: "audio/wav", requests: 1, ids: [], speedApplied: true, sentChars: 100,
    starts: lines.map((_, i) => i / lines.length),
    lineEnds: lines.map((_, i) => (i + 1) / lines.length),
  }));
  await pg.exec("delete from credit_ledger; delete from blob_tombstone;");
  await pg.query("insert into credit_ledger (user_id, delta, reason, once_key) values ($1, 10, 'free', 'free')", [user.id]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(async () => { await pg.close(); });

describe("POST /api/deepen with the real writer and paywall", () => {
  it("sends the original wish and vetted source separately, records costs, and charges one credit", async () => {
    const { writerPrompts, vettedLines } = mockOpenRouter("success");
    const response = await deepen("cycle-success");
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Script-Source")).toBe("model");
    expect(response.headers.get("X-Credits-Left")).toBe("9");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(recording);
    const lines = JSON.parse(response.headers.get("X-Script-Lines")!) as string[];
    const timings = JSON.parse(response.headers.get("X-Line-Starts")!) as number[];
    const { cleanManifestation } = await import("@/lib/server/libraryDb");
    expect(cleanManifestation({ title: "Early rising", want, lines, voiceId, lineStarts: timings }, "variation-1"))
      .toMatchObject({ want, lines, lineStarts: timings });
    expect(lines.join(" ")).toBe(`${Array(42).fill(sentence).join(" ")} It is done.`);
    expect(timings).toHaveLength(lines.length);
    expect(vettedLines).toEqual([[source]]);
    expect(writerPrompts.map((prompts) => prompts.map((prompt) => JSON.parse(prompt)))).toEqual([[
      expect.objectContaining({ wish: want, focus }),
      expect.objectContaining({ source_script: source }),
    ]]);
    expect(synthesize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: expect.stringContaining(sentence) }));
    expect(await balance()).toBe(9);

    expect(await attemptCosts("cycle-success")).toEqual(expect.arrayContaining([
      expect.objectContaining({ route: "deepen", kind: "script", model: writerModel, estUsd: scriptCost }),
      expect.objectContaining({ route: "deepen", kind: "vet", model: vetModel, estUsd: vetCost }),
      expect.objectContaining({ route: "deepen", kind: "speech", estUsd: expect.closeTo(speechCost) }),
    ]));
  });

  it("refunds a platform refusal without voicing even an approved source", async () => {
    const { writerPrompts, vettedLines } = mockOpenRouter("refusal");
    const response = await deepen("cycle-refusal");
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "not_recordable", reason: "writer_refused", creditReturned: true });
    expect(vettedLines).toEqual([[source]]);
    expect(writerPrompts).toHaveLength(1);
    expect(synthesize).not.toHaveBeenCalled();
    expect(await balance()).toBe(10);
    const costs = await attemptCosts("cycle-refusal");
    expect(costs).toContainEqual(expect.objectContaining({ kind: "script", model: writerModel, estUsd: scriptCost, ok: false }));
    expect(costs.some((entry) => entry.kind === "speech")).toBe(false);
  });

  it("keeps the daily slot after a billed source-vet rejection", async () => {
    mockOpenRouter("success", "OK", "NO");
    const response = await deepen("cycle-source-rejected");
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "content_policy", creditReturned: true });
    expect(await balance()).toBe(10);
    expect(releaseSlot).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("refunds a writer outage but delivers separately vetted source audio", async () => {
    const { vettedLines } = mockOpenRouter("outage");
    const response = await deepen("cycle-fallback");
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Script-Source")).toBe("template");
    expect(await response.json()).toMatchObject({ audioKey, mime: "audio/wav" });
    expect(vettedLines).toEqual([[source], expect.arrayContaining([expect.stringContaining(source)])]);
    expect(synthesize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: expect.stringContaining("You wake before the light.") }));
    expect((await attemptCosts("cycle-fallback")).filter((entry) => entry.kind === "vet")).toEqual(expect.arrayContaining([
      expect.objectContaining({ model: vetModel, vetStage: "source", estUsd: vetCost }),
      expect.objectContaining({ model: vetModel, vetStage: "fallback", estUsd: vetCost }),
    ]));
    expect(await balance()).toBe(10);
  });

  it.each([
    ["without source text", false],
    ["when the fallback vet rejects", true],
  ] as const)("reports a refunded writer outage %s", async (_, withSource) => {
    const { writerPrompts, vettedLines } = mockOpenRouter("outage", "NO");
    const response = await deepen("cycle-outage", withSource);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "writer_unavailable", reason: "writer_error", creditReturned: true });
    expect(writerPrompts).toHaveLength(1);
    expect(vettedLines).toEqual(withSource ? [[source], expect.arrayContaining([expect.stringContaining(source)])] : []);
    expect(synthesize).not.toHaveBeenCalled();
    expect(await balance()).toBe(10);
  });
});
