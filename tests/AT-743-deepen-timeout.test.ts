// AT-743: Adult Deepen fails when first writer replies too short and next one is too slow.
//
// The failure sequence from the incident:
//   1. cydonia-24b replies with a short script (word_budget) in ~4 s
//   2. hermes-4-405b consumes the entire remaining 32 s budget and times out
//   3. No third model is ever reached; request fails with script_failed
//
// Fix verifies:
//   - Each try gets a clean time slice (remaining budget / remaining models), so a slow
//     model cannot consume the whole window and starve later models.
//   - On word_budget, the same model is retried once with a stronger length instruction
//     before the loop moves on.
//   - The 405B model is ordered last in adultScriptModels (grok before hermes).
//   - script_failed includes per-try model and elapsed ms; no script text is ever logged.

import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/adult/outputGate", () => ({
  classifyScript: () => ({ verdict: "pass" }),
}));

// Mock a small word budget so the test replies don't need to be hundreds of words.
// DURATION_WORD_BUDGET[3] = 40: minWords = floor(40*0.85) = 34, maxWords = ceil(40*1.15) = 46.
vi.mock("@/lib/library/model", () => ({
  DURATION_WORD_BUDGET: { 3: 40, 5: 40, 10: 40 } as Record<number, number>,
  VARIATION_DURATIONS: [3, 5, 10],
  MAX_LINE: 400,
  MAX_LINES: 40,
}));

// Small time budget to keep tests fast.
// scriptTimeoutMs=600, 3 models → ideal slice = 200ms each.
// slow-model sleeps 450ms: > slice-with-fix (~200ms), < full budget (600ms).
const TIMEOUT_MS = 600;
const TRY_TIMEOUT_MS = 580;
const SLOW_DELAY_MS = 450;

const MODEL_FAST_SHORT = "at743/fast-short";
const MODEL_SLOW = "at743/slow-model";
const MODEL_FAST_GOOD = "at743/fast-good";

// A reply too short for the word budget (3 lines, 9 words < minWords=34).
// Three lines are needed so cleanLines does not reject on the line-count gate alone.
const SHORT_REPLY = "You are calm.\nYou are still.\nYou are present.";

// A reply within the word budget (3 lines, ~38 words total after cleanLines appends
// the closing "It is done."). minWords=34, maxWords=46 → 38 is in range.
const GOOD_REPLY = [
  "Take a slow breath and feel yourself settle completely.",
  "You are present in this moment and at ease in every way.",
  "The room around you is still and the air is clear and cool.",
].join("\n");

vi.mock("@/config/limits.json", () => ({
  default: {
    generationEnabled: true,
    spendCeilingUsd: 10,
    perIpPerDay: 6,
    globalPerDay: 150,
    maxWantChars: 280,
    maxScriptChars: 8000,
    scriptMinLines: 2,
    scriptMinWords: 10,
    scriptModels: [MODEL_FAST_SHORT, MODEL_SLOW, MODEL_FAST_GOOD],
    scriptReasoningEffort: "low",
    scriptMaxTokens: 3000,
    scriptTimeoutMs: TIMEOUT_MS,
    scriptTryTimeoutMs: TRY_TIMEOUT_MS,
    adultScriptModels: [MODEL_FAST_SHORT, MODEL_SLOW, MODEL_FAST_GOOD],
    adultTtsFallback: [],
    standardTtsFallback: [],
    vetModels: ["test-vet"],
    nameEveryWords: 50,
    nameMin: 2,
    nameMax: 3,
    minGapWords: 10,
  },
}));

let server: Server;
// When true, all models return SHORT_REPLY (simulates full failure).
let allModelsShort = false;
const requestLog: Array<{ model: string; hasLengthInstruction: boolean }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/models")) {
      return res.end(
        JSON.stringify({
          data: [MODEL_FAST_SHORT, MODEL_SLOW, MODEL_FAST_GOOD].map((id) => ({ id })),
        }),
      );
    }
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString()));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      const body = JSON.parse(raw) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      const userContent = body.messages[1]?.content ?? "";
      let parsed: Record<string, unknown> = {};
      try { parsed = JSON.parse(userContent); } catch {}
      requestLog.push({
        model: body.model,
        hasLengthInstruction: "length_instruction" in parsed,
      });

      if (body.model === MODEL_FAST_SHORT || allModelsShort) {
        res.end(JSON.stringify({ choices: [{ message: { content: SHORT_REPLY } }] }));
        return;
      }
      if (body.model === MODEL_SLOW) {
        // Delay longer than the per-try slice (with fix) but shorter than total budget (without fix).
        setTimeout(() => {
          res.end(JSON.stringify({ choices: [{ message: { content: SHORT_REPLY } }] }));
        }, SLOW_DELAY_MS);
        return;
      }
      if (body.model === MODEL_FAST_GOOD) {
        res.end(JSON.stringify({ choices: [{ message: { content: GOOD_REPLY } }] }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.OPENROUTER_API_KEY = "test-key-at743";
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

async function writeViz(opts?: { allShort?: boolean; want?: string }) {
  allModelsShort = opts?.allShort ?? false;
  requestLog.length = 0;
  vi.resetModules();
  const { writeVisualizationScript } = await import("@/lib/server/writer");
  return writeVisualizationScript({
    key: "test-key-at743",
    // isScript: true so the legacy-wish gate is bypassed; sources are kept ≤ maxWords (46).
    want: opts?.want ?? "You breathe in slowly and feel yourself settle into this moment. The warmth holds you steady and at ease. Your thoughts grow quiet as you sink into this stillness. Each breath carries you deeper into perfect calm. You are present and grounded.",
    isScript: true,
    focus: "I am calm and present",
    name: "Alex",
    durationMinutes: 3,
    variant: 0,
  });
}

describe("AT-743: per-try time slice — third model is reached when second model is slow", () => {
  it("succeeds using the third model after fast-short and slow-model fail", async () => {
    const result = await writeViz();
    // The fix lets the third model run and produce a valid script.
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.script.model).toBe(MODEL_FAST_GOOD);
    }
  });

  it("retries the word_budget model once with length_instruction before moving on", async () => {
    await writeViz();
    // fast-short is tried twice: first without, then with length_instruction.
    const shortTries = requestLog.filter((r) => r.model === MODEL_FAST_SHORT);
    expect(shortTries.length).toBe(2);
    expect(shortTries[0].hasLengthInstruction).toBe(false);
    expect(shortTries[1].hasLengthInstruction).toBe(true);
  });

  it("uses the current script, not a generic template, when every writer response misses budget", async () => {
    // 35 words — within maxWords (46) so the fail-closed truncation guard does not trigger.
    const source = "You wake with calm certainty in your chest. The morning light confirms your peaceful rhythm. Each breath flows naturally and your body relaxes with every exhale. You feel steady and clear in this moment right now.";
    const result = await writeViz({ allShort: true, want: source });

    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.script.source).toBe("fallback");
      expect(result.script.lines.join(" ")).toContain("You wake with calm certainty");
      expect(result.script.lines.join(" ")).not.toContain("Take a slow breath");
    }
  });

  it("fallback result logs per-try info without source text", async () => {
    const infoCalls: string[] = [];
    const warnCalls: string[] = [];
    const infoSpy = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      infoCalls.push(args.map(String).join(" "));
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnCalls.push(args.map(String).join(" "));
    });

    // All models return short replies, so the source-derived fallback is returned.
    const result = await writeViz({ allShort: true });

    infoSpy.mockRestore();
    warnSpy.mockRestore();

    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.script.source).toBe("fallback");

    // No script text, wish text, name, or key in any log line.
    const everything = [...infoCalls, ...warnCalls].join("\n");
    expect(everything).not.toContain("You are calm");
    expect(everything).not.toContain("test-key-at743");
    expect(everything).not.toContain("my journey");
    expect(everything).not.toContain("Alex");

    // viz_script_fallback log includes the tries array.
    const fallbackLine = warnCalls.find((l) => l.includes("[viz_script_fallback]"));
    expect(fallbackLine).toBeDefined();
    const json = fallbackLine!.slice(fallbackLine!.indexOf("{"));
    const parsed = JSON.parse(json) as { tries: unknown };
    expect(Array.isArray(parsed.tries)).toBe(true);
    const triesArr = parsed.tries as Array<{ model: string; ms: number; outcome: string }>;
    expect(triesArr.length).toBeGreaterThan(0);
    expect(triesArr[0]).toMatchObject({ model: expect.any(String), ms: expect.any(Number), outcome: expect.any(String) });
  });

  it("adultScriptModels config has grok before hermes-4-405b", () => {
    // Read the real file, bypassing the module mock.
    const config = JSON.parse(readFileSync("config/limits.json", "utf8")) as { adultScriptModels: string[] };
    const models = config.adultScriptModels;
    const grokIdx = models.findIndex((m) => m.includes("grok"));
    const hermesIdx = models.findIndex((m) => m.includes("hermes-4-405b"));
    expect(grokIdx).toBeGreaterThanOrEqual(0);
    expect(hermesIdx).toBeGreaterThanOrEqual(0);
    expect(grokIdx).toBeLessThan(hermesIdx);
  });
});
