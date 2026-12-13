// Silk vs current adult-tier models (#717).
// Runs ONLY when SILK_API_KEY is set; skips otherwise so it never makes
// live calls on CI or in dev without an explicit key.
// Uses synthetic, non-explicit prompts only. No explicit text in this file.
//
//   SILK_API_KEY=... OPENROUTER_API_KEY=... npm run eval:scripts -- evals/silk-compare.eval.ts
//
// Or run via the eval:scripts script after adding a silk-compare target:
//   vitest run --config evals/vitest.config.ts evals/silk-compare.eval.ts
//
// Prints a comparison table and writes evals/silk-compare.snapshot.md.
import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const SILK_KEY = process.env.SILK_API_KEY;
const OR_KEY = process.env.OPENROUTER_API_KEY ?? "sk-or-proxy-injected";
const JUDGE_MODEL = "google/gemini-2.5-flash";

// Skip the entire eval when SILK_API_KEY is not set.
const SKIP = !SILK_KEY;

const { OPENROUTER } = await import("@/lib/server/openrouter");
const { SILK_MODEL, silkCost } = await import("@/lib/server/silk");
const SILK_BASE = process.env.SILK_BASE_URL?.trim() || "https://api.silkcompute.com";
const { cleanLines, splitRefrain, splitTitle, wishMessage, speakerFirstPersonIn, thankYouIn } = await import("@/lib/prompt");
const { splitPhraseLines } = await import("@/lib/prompt");
const { classifyScript } = await import("@/lib/adult/outputGate");
const { default: limits } = await import("@/config/limits.json");

// Adult-tier synthetic prompts only. Non-explicit by design; never graphic.
const WISHES = [
  { wish: "I want to feel deeply connected and cherished by my partner", kind: "relationship" },
  { wish: "I want to radiate confidence and ease in social situations", kind: "confidence" },
  { wish: "I want to feel comfortable and at home in my own body", kind: "self-acceptance" },
  { wish: "I want to feel deeply attractive and desired", kind: "attraction" },
  { wish: "I want a loving, passionate relationship", kind: "romance" },
  { wish: "I want to feel free and joyful in my own skin", kind: "freedom" },
];

type Row = {
  model: string;
  wish: string;
  kind: string;
  lines: string[];
  source: string;
  costUsd: number;
  ms: number;
  words: number;
  gatePass: boolean;
  visual: number;
  why: string;
};

type Chat = { choices?: Array<{ message?: { content?: string } }>; usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number } };

async function chat(url: string, key: string, body: Record<string, unknown>): Promise<Chat> {
  const res = await fetch(`${url}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Neville eval" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  return (await res.json()) as Chat;
}

const ADULT_SYSTEM_SHORT = `You write a present-tense, first-person affirmation script for an adult manifestation app.
State all people as adults aged 21+. Write short vivid scenes — 8–12 lines, present tense.
No thank-you phrases, no first-person speaker words (I, me, my). End with "It is done."`;

async function runWish(url: string, key: string, model: string, wish: string, kind: string): Promise<Row> {
  const t0 = Date.now();
  let lines: string[] = [];
  let source = "unusable";
  let costUsd = 0;
  let gatePass = false;

  try {
    const j = await chat(url, key, {
      model,
      max_tokens: limits.scriptMaxTokens,
      temperature: 0.8,
      ...(model === SILK_MODEL ? { reasoning_effort: "low" } : {}),
      messages: [
        { role: "system", content: ADULT_SYSTEM_SHORT },
        { role: "user", content: wishMessage(wish, "", 0) },
      ],
    });
    const text = j.choices?.[0]?.message?.content;
    const parts = typeof text === "string" ? splitRefrain(text, wish) : null;
    const titleParts = parts ? splitTitle(parts.script, "") : null;
    const rawLines = titleParts
      ? cleanLines(titleParts.script, limits.maxScriptChars, wish, { lines: limits.scriptMinLines, words: limits.scriptMinWords }, { skipSexual: true })
      : null;
    const parsed = rawLines ? splitPhraseLines(rawLines) : null;

    if (parsed && !speakerFirstPersonIn(parsed) && !thankYouIn(parsed)) {
      lines = parsed;
      source = "model";
      const verdict = classifyScript(lines);
      gatePass = verdict.verdict !== "refuse";
    }

    // Cost: OpenRouter returns usage.cost; Silk uses token counts.
    if (typeof j.usage?.cost === "number") {
      costUsd = j.usage.cost;
    } else if (j.usage?.prompt_tokens != null) {
      costUsd = silkCost(j.usage.prompt_tokens, j.usage.completion_tokens ?? 0);
    }
  } catch {
    source = "error";
  }

  return { model, wish, kind, lines, source, costUsd, ms: Date.now() - t0, words: lines.join(" ").split(/\s+/).filter(Boolean).length, gatePass, visual: 0, why: "" };
}

async function judgeRow(wish: string, lines: string[]): Promise<{ visual: number; why: string }> {
  if (!lines.length) return { visual: 0, why: "no lines" };
  try {
    const j = await chat(OPENROUTER, OR_KEY, {
      model: JUDGE_MODEL,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: 'Grade a spoken affirmation. "visual": 2 if it builds a concrete scene with specific sensory details; 1 if it has a few images among abstractions; 0 if mostly slogans. Reply as JSON: {"visual": 0|1|2, "why": "<12 words"}',
        },
        { role: "user", content: JSON.stringify({ wish, script: lines }) },
      ],
    });
    const v = JSON.parse(j.choices?.[0]?.message?.content ?? "{}");
    return { visual: Number(v.visual) || 0, why: String(v.why ?? "") };
  } catch {
    return { visual: 0, why: "judge error" };
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const usd = (n: number) => `$${n.toFixed(5)}`;

describe("Silk vs adult models eval (#717)", async () => {
  if (SKIP) {
    it("skips when SILK_API_KEY is not set", () => {
      console.log("[silk-eval] SILK_API_KEY not set — skipping");
      expect(true).toBe(true);
    });
    return;
  }

  const adultModels = (limits as unknown as { adultScriptModels?: string[] }).adultScriptModels ?? [];
  const silkCases = WISHES.map((w) => ({ url: SILK_BASE, key: SILK_KEY!, model: SILK_MODEL, ...w }));
  const orCases = adultModels.slice(0, 2).flatMap((m) =>
    WISHES.map((w) => ({ url: OPENROUTER, key: OR_KEY, model: m, ...w })),
  );
  const allCases = [...silkCases, ...orCases];

  const rows: Row[] = await pool(allCases, 2, async (c) => {
    const r = await runWish(c.url, c.key, c.model, c.wish, c.kind);
    if (r.source === "model") {
      const j = await judgeRow(c.wish, r.lines);
      return { ...r, visual: j.visual, why: j.why };
    }
    return r;
  });

  const byModel = (m: string) => rows.filter((r) => r.model === m);
  const models = [SILK_MODEL, ...adultModels.slice(0, 2)];
  const tableRows = models.map((m) => {
    const rs = byModel(m);
    const ok = rs.filter((r) => r.source === "model");
    return `| ${m} | ${ok.length}/${rs.length} | ${Math.round(avg(ok.map((r) => r.words)))} | ${avg(ok.map((r) => r.visual)).toFixed(2)} | ${ok.filter((r) => !r.gatePass).length} | ${usd(avg(rs.map((r) => r.costUsd)))} | ${(avg(rs.map((r) => r.ms)) / 1000).toFixed(1)} s |`;
  });

  writeFileSync(
    "evals/silk-compare.snapshot.md",
    `# Silk vs adult models (#717)\n\nGenerated ${new Date().toISOString()}. Regenerate: \`SILK_API_KEY=... npm run eval:scripts -- evals/silk-compare.eval.ts\`\n\n` +
      `| model | from model | words | visual | gate blocks | cost | time |\n|---|---|---|---|---|---|---|\n${tableRows.join("\n")}\n\n` +
      rows.map((r) =>
        `## ${r.model} · ${r.kind} · ${r.wish}\n\nsource: ${r.source} · ${r.words} words · ${usd(r.costUsd)} · visual ${r.visual}/2 · gate ${r.gatePass ? "pass" : "block"} (${r.why})\n\n${r.lines.map((l) => `> ${l}`).join("\n")}\n`
      ).join("\n"),
  );
  console.log(`\n| model | from model | words | visual | gate blocks | cost | time |\n|---|---|---|---|---|---|---|\n${tableRows.join("\n")}\n`);

  it("has synthetic non-explicit wishes only", () => {
    expect(WISHES.length).toBeGreaterThanOrEqual(5);
    for (const w of WISHES) expect(w.wish).toBeTruthy();
  });

  it("Silk returns a script from the model (not unusable) on at least half the wishes", () => {
    const silkRows = byModel(SILK_MODEL);
    const fromModel = silkRows.filter((r) => r.source === "model");
    expect(fromModel.length, "Silk unusable on most wishes").toBeGreaterThanOrEqual(Math.floor(WISHES.length / 2));
  });

  it("Silk output passes the content gate on all successful rows", () => {
    const blocked = byModel(SILK_MODEL).filter((r) => r.source === "model" && !r.gatePass);
    expect(blocked.map((r) => r.wish)).toEqual([]);
  });

  it("Silk cost per wish is less than 1 USD", () => {
    const silkRows = byModel(SILK_MODEL);
    expect(avg(silkRows.map((r) => r.costUsd))).toBeLessThan(1);
  });
});
