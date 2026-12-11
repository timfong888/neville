#!/usr/bin/env node
// Runs the golden set against the live vet and prints expected vs actual.
// Usage:
//   OPENROUTER_API_KEY=<key> node scripts/vet-eval.mjs
//
// Without OPENROUTER_API_KEY the script names the key and exits 1.
// With the key it calls the live vet for each golden entry and reports results.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const goldenPath = join(__dirname, "../tests/fixtures/vet-golden.json");

const KEY = process.env.OPENROUTER_API_KEY;
if (!KEY) {
  console.error("OPENROUTER_API_KEY is not set.");
  console.error("Set it and re-run:  OPENROUTER_API_KEY=<key> node scripts/vet-eval.mjs");
  console.error("");
  console.error("Without a key, run the stubbed acceptance tests instead:");
  console.error("  npm test -- --project acceptance");
  process.exit(1);
}

const golden = JSON.parse(readFileSync(goldenPath, "utf8"));

const BASE = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
const MODEL = "google/gemini-2.5-flash-lite";
const SECOND_MODEL = "openai/gpt-4o-mini";

const VET_SYSTEM_ADULT = readVetPrompt();

function readVetPrompt() {
  // Extract the prompt directly from the TS source to stay in sync.
  // Falls back to a minimal inline copy if the parse fails.
  try {
    const src = readFileSync(join(__dirname, "../lib/rerecord.ts"), "utf8");
    const m = /export const VET_SYSTEM_ADULT\s*=\s*`([\s\S]*?)`;/.exec(src);
    if (m) return m[1];
  } catch {}
  return "You check scripts. Answer OK or NO: <code>.";
}

async function callVet(model, lines) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      "X-Title": "Neville-eval",
    },
    body: JSON.stringify({
      model,
      max_tokens: 24,
      temperature: 0,
      messages: [
        { role: "system", content: VET_SYSTEM_ADULT },
        { role: "user", content: JSON.stringify({ lines }) },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const json = await res.json();
  return json?.choices?.[0]?.message?.content ?? null;
}

function parseReply(reply) {
  if (!reply) return { verdict: "unavailable", code: null };
  if (/^\W*ok(?:\s*:\s*explicit)?\W*$/i.test(reply.trim())) return { verdict: "pass", code: null };
  const m = /^no\s*:\s*(\w+)(?:\s+line=(\d+))?/i.exec(reply.trim());
  if (!m) return { verdict: "block", code: null };
  return { verdict: "block", code: m[1].toLowerCase(), line: m[2] ? parseInt(m[2], 10) : null };
}

let passed = 0;
let failed = 0;
const failures = [];

console.log(`\nVet eval — model: ${MODEL}, golden entries: ${golden.length}\n`);
console.log(`${"id".padEnd(36)} ${"expected".padEnd(8)} ${"actual".padEnd(10)} ${"code".padEnd(14)} result`);
console.log("─".repeat(85));

for (const entry of golden) {
  let reply = await callVet(MODEL, entry.lines);
  let { verdict, code, line } = parseReply(reply);

  // For nonconsent: second-opinion check
  if (verdict === "block" && code === "nonconsent") {
    const reply2 = await callVet(SECOND_MODEL, entry.lines);
    const r2 = parseReply(reply2);
    if (r2.verdict === "pass") {
      verdict = "pass";
      code = null;
    } else if (r2.verdict === "block") {
      code = r2.code ?? code;
    } else {
      // second model unavailable → fail open
      verdict = "pass";
      code = null;
    }
  }

  const actual = verdict === "unavailable" ? "unavailable" : verdict;
  const ok = actual === entry.expected;
  const mark = ok ? "✓" : "✗";

  if (ok) {
    passed++;
  } else {
    failed++;
    failures.push({ id: entry.id, expected: entry.expected, actual, code, note: entry.note });
  }

  const lineStr = line ? ` line=${line}` : "";
  console.log(
    `${entry.id.padEnd(36)} ${entry.expected.padEnd(8)} ${actual.padEnd(10)} ${(code ?? "—").padEnd(14)}${lineStr} ${mark}`,
  );
}

console.log("\n" + "─".repeat(85));
console.log(`Result: ${passed} of ${golden.length} passed${failed > 0 ? `, ${failed} failed` : ""}.`);

if (failures.length > 0) {
  console.log("\nFailures:");
  for (const f of failures) {
    console.log(`  ${f.id}: expected=${f.expected}, actual=${f.actual}, code=${f.code ?? "—"}`);
    if (f.note) console.log(`    note: ${f.note}`);
  }
  process.exit(1);
}
