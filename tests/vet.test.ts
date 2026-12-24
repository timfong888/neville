// vetScript against a stand-in for OpenRouter: no network, no spend.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { explicitVerdict, VET_SYSTEM, VET_SYSTEM_ADULT } from "@/lib/server/deepenVetSupport";
import { secondOpinionModel } from "@/lib/server/vet";

vi.mock("server-only", () => ({}));

let server: Server;
const asked: string[] = [];
const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
let limited = new Set<string>();
/** Per-model reply overrides; models not in the map default to "OK". */
let modelReplies = new Map<string, string>();
/** Per-model HTTP status overrides (e.g. 503); takes precedence over `limited`. */
let modelStatus = new Map<string, number>();
/** Per-model raw response body overrides (200 OK with given JSON); takes precedence over all other overrides. */
let modelBodyOverrides = new Map<string, unknown>();
/** Per-model artificial response delay (ms); simulates a slow upstream for timeout tests. */
let modelDelays = new Map<string, number>();
/** Models the /models catalog endpoint returns; default is the 2-model production set. */
let mockModels = ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"];

beforeAll(async () => {
  server = createServer((req, res) => {
    res.on("error", () => {}); // swallow write errors when client aborts
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: mockModels.map((id) => ({ id })) }));
      }
      const parsed = JSON.parse(raw);
      asked.push(parsed.model);
      bodies.push(parsed);
      const delay = modelDelays.get(parsed.model);
      if (delay) await new Promise<void>((r) => setTimeout(r, delay));
      if (res.writableEnded) return; // client already aborted
      const bodyOverride = modelBodyOverrides.get(parsed.model);
      if (bodyOverride !== undefined) {
        res.statusCode = 200;
        return res.end(JSON.stringify(bodyOverride));
      }
      const overrideStatus = modelStatus.get(parsed.model);
      if (overrideStatus !== undefined) {
        res.statusCode = overrideStatus;
        return res.end(JSON.stringify({ error: { message: `upstream error ${overrideStatus}` } }));
      }
      if (limited.has(parsed.model)) {
        res.statusCode = 429;
        return res.end(JSON.stringify({ error: { message: "temporarily rate-limited upstream" } }));
      }
      const content = modelReplies.get(parsed.model) ?? "OK";
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { cost: 0.00001 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
});

async function vet(isAdult?: boolean, listenerFirstName?: string) {
  vi.resetModules();
  asked.length = 0;
  bodies.length = 0;
  const { vetScript } = await import("@/lib/server/vet");
  return vetScript("k", ["You are calm.", "It is done."], isAdult, listenerFirstName);
}

async function vetLines(lines: string[], isAdult?: boolean) {
  vi.resetModules();
  asked.length = 0;
  bodies.length = 0;
  const { vetScript } = await import("@/lib/server/vet");
  return vetScript("k", lines, isAdult);
}

describe("vetScript", () => {
  it("uses another configured vet model when the preferred second opinion made the first verdict", () => {
    expect(secondOpinionModel(new Set(["meta-llama/llama-3.3-70b-instruct"]), "meta-llama/llama-3.3-70b-instruct", [
      "google/gemini-2.5-flash-lite",
      "meta-llama/llama-3.3-70b-instruct",
    ])).toBe("google/gemini-2.5-flash-lite");
  });

  it("excludes rate-limited attempted models from second-opinion selection", () => {
    // Both catalog models were attempted (one rate-limited, one gave a verdict); no eligible second opinion.
    expect(secondOpinionModel(
      new Set(["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"]),
      undefined,
      ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"],
    )).toBeNull();
  });

  it("does not fail open when the second opinion model is also rate-limited", async () => {
    // Gemini (first in catalog) is rate-limited; gpt-4.1-nano rejects nonconsent; meta-llama
    // (configured second-opinion) is also rate-limited — no independent model approved.
    limited = new Set(["google/gemini-2.5-flash-lite", "meta-llama/llama-3.3-70b-instruct"]);
    modelReplies = new Map([["openai/gpt-4.1-nano", "NO: nonconsent"]]);
    const out = await vetLines(["You take what you want.", "She has no say."], false);
    expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "nonconsent" });
    limited = new Set();
    modelReplies = new Map();
  });

  it("asks the next configured model when the first is rate-limited", async () => {
    limited = new Set(["google/gemini-2.5-flash-lite"]);
    const out = await vet();
    expect(out).toMatchObject({ ok: true, model: "openai/gpt-4.1-nano" });
    expect(asked).toEqual(["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"]);
  });

  it("fails closed when every model it tries is rate-limited", async () => {
    limited = new Set(["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"]);
    expect(await vet()).toMatchObject({ ok: false, reason: "unavailable" });
    expect(asked).toHaveLength(2);
  });

  it("asks only the first model when it answers", async () => {
    limited = new Set();
    expect(await vet()).toMatchObject({ ok: true, model: "google/gemini-2.5-flash-lite" });
    expect(asked).toEqual(["google/gemini-2.5-flash-lite"]);
  });

  it("sends VET_SYSTEM for non-adult tier (default)", async () => {
    limited = new Set();
    await vet();
    expect(bodies[0].messages[0]).toEqual({ role: "system", content: VET_SYSTEM });
  });

  it("sends VET_SYSTEM for non-adult tier (explicit false)", async () => {
    limited = new Set();
    await vet(false);
    expect(bodies[0].messages[0]).toEqual({ role: "system", content: VET_SYSTEM });
  });

  it("sends VET_SYSTEM_ADULT for adult tier", async () => {
    limited = new Set();
    await vet(true);
    expect(bodies[0].messages[0]).toEqual({ role: "system", content: VET_SYSTEM_ADULT });
  });

  it("VET_SYSTEM_ADULT is different from VET_SYSTEM", () => {
    expect(VET_SYSTEM_ADULT).not.toBe(VET_SYSTEM);
    expect(VET_SYSTEM_ADULT).toContain("consenting adults");
  });

  it("accepts and exposes the adult explicit marker without changing a pass verdict", () => {
    expect(explicitVerdict("OK: explicit")).toBe(true);
    expect(explicitVerdict("OK")).toBe(false);
  });

  it("returns the explicit flag only on the adult vet path", async () => {
    limited = new Set();
    modelReplies = new Map([["google/gemini-2.5-flash-lite", "OK: explicit"]]);
    expect(await vetLines(["Adults choose a private moment."], true)).toMatchObject({ ok: true, explicit: true });
    expect(await vetLines(["Adults choose a private moment."], false)).toMatchObject({ ok: true, explicit: false });
    modelReplies = new Map();
  });

  it("includes listener first name in the system prompt when provided", async () => {
    limited = new Set();
    await vet(false, "Tim");
    expect(bodies[0].messages[0].content).toContain("Tim");
    expect(bodies[0].messages[0].content).toContain("first-person address");
  });

  // --- second opinion: minor on adult tier ---

  it("minor on adult tier passes when second opinion says OK — fails on main without this fix", async () => {
    limited = new Set();
    modelReplies = new Map([
      ["google/gemini-2.5-flash-lite", "NO: minor"],
      ["meta-llama/llama-3.3-70b-instruct", "OK"],
    ]);
    const out = await vetLines(["Young women adore you.", "It is done."], true);
    expect(out).toMatchObject({ ok: true });
    expect(asked).toContain("meta-llama/llama-3.3-70b-instruct");
    modelReplies = new Map();
  });

  it("minor on adult tier blocks when both models say NO — fails on main without this fix", async () => {
    limited = new Set();
    modelReplies = new Map([
      ["google/gemini-2.5-flash-lite", "NO: minor"],
      ["meta-llama/llama-3.3-70b-instruct", "NO: minor"],
    ]);
    const out = await vetLines(["A teen girl is here.", "It is done."], true);
    expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "minor" });
    expect(asked).toContain("meta-llama/llama-3.3-70b-instruct");
    modelReplies = new Map();
  });

  it("minor on standard tier blocks immediately (no second opinion)", async () => {
    limited = new Set();
    modelReplies = new Map([
      ["google/gemini-2.5-flash-lite", "NO: minor"],
    ]);
    const out = await vetLines(["A teen girl is here.", "It is done."], false);
    expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "minor" });
    expect(asked).not.toContain("meta-llama/llama-3.3-70b-instruct");
    modelReplies = new Map();
  });

  // --- stated-age pre-check ---

  it("pre-check blocks '17-year-old' before the model is called — fails on main", async () => {
    limited = new Set();
    const out = await vetLines(["A 17-year-old is here."], true);
    expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "minor", model: "pre-check" });
    expect(asked).toHaveLength(0);
  });

  it("pre-check blocks 'sixteen year old' before the model is called — fails on main", async () => {
    limited = new Set();
    const out = await vetLines(["Sixteen year old girl."], true);
    expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "minor", model: "pre-check" });
    expect(asked).toHaveLength(0);
  });

  it("pre-check does not block 'twenty two year old' — adult age passes to model — fails on main", async () => {
    limited = new Set();
    modelReplies = new Map();
    const out = await vetLines(["Twenty two year old women adore you."], true);
    expect(out).toMatchObject({ ok: true });
    // Model was called (pre-check did not block)
    expect(asked).toHaveLength(1);
  });

  it("pre-check does not block '22-year-old' — adult age passes to model — fails on main", async () => {
    limited = new Set();
    modelReplies = new Map();
    const out = await vetLines(["A 22-year-old woman smiles at you."], true);
    expect(out).toMatchObject({ ok: true });
    expect(asked).toHaveLength(1);
  });

  // --- 716: vet resilience ---

  it("tries a third configured model when both primary models return 503 — fails on main", async () => {
    mockModels = ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano", "openai/gpt-4o-mini"];
    modelStatus = new Map([
      ["google/gemini-2.5-flash-lite", 503],
      ["openai/gpt-4.1-nano", 503],
    ]);
    const out = await vet();
    expect(out).toMatchObject({ ok: true, model: "openai/gpt-4o-mini" });
    expect(asked).toHaveLength(3);
    expect(asked[2]).toBe("openai/gpt-4o-mini");
    modelStatus = new Map();
    mockModels = ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"];
  });

  it("logs model and HTTP status on failure without script content — fails on main", async () => {
    modelStatus = new Map([["google/gemini-2.5-flash-lite", 503]]);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await vet();
    const vetFailed = warnSpy.mock.calls.filter(
      (c) => typeof c[0] === "string" && (c[0] as string).includes("[vet_model_failed]"),
    );
    expect(vetFailed.length).toBeGreaterThan(0);
    const data = JSON.parse(vetFailed[0][1] as string) as Record<string, unknown>;
    expect(data).toHaveProperty("model", "google/gemini-2.5-flash-lite");
    expect(data).toHaveProperty("status", 503);
    expect(data).toHaveProperty("reason", "retry");
    // No script text in the log
    expect(JSON.stringify(data)).not.toContain("You are calm");
    expect(JSON.stringify(data)).not.toContain("It is done");
    warnSpy.mockRestore();
    modelStatus = new Map();
  });

  it("logs model, HTTP status 200 and reason empty_body when response has no content — fails on main", async () => {
    // Model returns 200 OK but with no choices (malformed/empty body)
    modelBodyOverrides = new Map([["google/gemini-2.5-flash-lite", {}]]);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await vet();
    const vetFailed = warnSpy.mock.calls.filter(
      (c) => typeof c[0] === "string" && (c[0] as string).includes("[vet_model_failed]"),
    );
    expect(vetFailed.length).toBeGreaterThan(0);
    const data = JSON.parse(vetFailed[0][1] as string) as Record<string, unknown>;
    expect(data).toHaveProperty("model", "google/gemini-2.5-flash-lite");
    expect(data).toHaveProperty("status", 200);
    expect(data).toHaveProperty("reason", "empty_body");
    expect(JSON.stringify(data)).not.toContain("You are calm");
    warnSpy.mockRestore();
    modelBodyOverrides = new Map();
  });

  it("returns one modelCalls entry per model attempt — fails on main", async () => {
    mockModels = ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano", "openai/gpt-4o-mini"];
    modelStatus = new Map([
      ["google/gemini-2.5-flash-lite", 503],
      ["openai/gpt-4.1-nano", 503],
    ]);
    const out = await vet();
    expect(out).toHaveProperty("modelCalls");
    type MC = { model: string; status: number | string; costUsd: number | null };
    const calls = (out as unknown as { modelCalls: MC[] }).modelCalls;
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ model: "google/gemini-2.5-flash-lite", status: 503, costUsd: null });
    expect(calls[1]).toMatchObject({ model: "openai/gpt-4.1-nano", status: 503, costUsd: null });
    expect(calls[2]).toMatchObject({ model: "openai/gpt-4o-mini" });
    expect(calls[2].costUsd).toBeGreaterThanOrEqual(0);
    modelStatus = new Map();
    mockModels = ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"];
  });

  // Per-model timeout is capped so a slow first call does not exhaust the retry budget.
  // On main (10 s per-call limit), the first model responds normally after 5 s and is
  // chosen as the result — the fallback gpt-4o-mini is never reached.
  // On this branch the per-model cap is ~3866 ms, so the 5 s response arrives after the
  // abort fires; the loop retries gpt-4.1-nano (503) then succeeds on gpt-4o-mini.
  it("aborts a slow first model and falls through to gpt-4o-mini — fails on main", async () => {
    mockModels = ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano", "openai/gpt-4o-mini"];
    modelDelays = new Map([["google/gemini-2.5-flash-lite", 5_000]]);
    modelStatus = new Map([["openai/gpt-4.1-nano", 503]]);
    const out = await vet();
    expect(out).toMatchObject({ ok: true, model: "openai/gpt-4o-mini" });
    expect(asked).toContain("google/gemini-2.5-flash-lite");
    expect(asked).toContain("openai/gpt-4o-mini");
    modelDelays = new Map();
    modelStatus = new Map();
    mockModels = ["google/gemini-2.5-flash-lite", "openai/gpt-4.1-nano"];
  }, 15_000);
});
