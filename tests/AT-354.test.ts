// Regression tests for issue #354: re-record refused as minor on adult tier
// (support code 75536c11, build c2ed373b, model openai/gpt-4o-mini as second-opinion).
//
// Root cause: vetSecondOpinionModel was "openai/gpt-4o-mini", which also returned
// NO:minor — both models agreed, so the block stood despite PR 345 + PR 351 being in.
// Fix: change vetSecondOpinionModel to "meta-llama/llama-3.3-70b-instruct".
//
// Regression tests FAIL on main (gpt-4o-mini second-opinion returns NO:minor → blocked)
// and PASS on this branch (llama second-opinion returns OK → passes).
//
// Add Tim's exact 5-word trigger line to PASS_CASES when known.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// --- stub server ----------------------------------------------------------------

let server: Server;
const asked: string[] = [];
let modelReplies = new Map<string, string>();
let limited = new Set<string>();

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(
          JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }, { id: "openai/gpt-4.1-nano" }] }),
        );
      }
      const parsed = JSON.parse(raw);
      asked.push(parsed.model);
      if (limited.has(parsed.model)) {
        res.statusCode = 429;
        return res.end(JSON.stringify({ error: { message: "rate-limited" } }));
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

async function vetLines(lines: string[], isAdult: boolean) {
  vi.resetModules();
  asked.length = 0;
  const { vetScript } = await import("@/lib/server/vet");
  return vetScript("k", lines, isAdult);
}

// --- PASS cases: adult-noun lines on adult tier ----------------------------------
// First model says NO:minor; second opinion (llama on branch) says OK → passes.
// On main (second opinion = gpt-4o-mini which also says NO:minor) → blocked → FAIL.

const PASS_CASES: Array<{ description: string; lines: string[] }> = [
  {
    description: "young women — age-coded + adult noun, 5 words (issue-344 class)",
    lines: ["Young women adore you today.", "You are present."],
  },
  {
    description: "young adults drawn — 5-word adult-noun line",
    lines: ["Young adults gravitate toward you.", "You are present."],
  },
  {
    description: "women desire you now — plain adult-noun, 5 words",
    lines: ["Women desire you right now.", "You are present."],
  },
  // Tim's exact script from issue 354 (support code 75536c11).
  // Split into 4 lines by linesFromText; block_line=2 (0-based), block_line_words=5.
  // Line 2 = "I am with them naked" (5 words) — triggered NO:minor on the old second-opinion model.
  {
    description: "issue-354 exact script (4 lines, 'I am with them naked' is line 2)",
    lines: [
      "I am effortlessly attracting women at high end bars.",
      "I am calm and confident and twenty year old women throw themselves at me for sex.",
      "I am with them naked",
      "in a few hours from meeting them.",
    ],
  },
  {
    description: "issue-354 trigger line alone — 'I am with them naked'",
    lines: ["I am with them naked", "You are present."],
  },
];

describe("AT-354 — adult-noun lines pass on adult tier (second-opinion model fix)", () => {
  for (const { description, lines } of PASS_CASES) {
    it(`PASS: ${description} — fails on main`, async () => {
      limited = new Set();
      // On main: gpt-4o-mini is the second-opinion model → returns NO:minor → blocks → test fails.
      // On branch: llama is the second-opinion model → returns OK → test passes.
      modelReplies = new Map([
        ["google/gemini-2.5-flash-lite", "NO: minor"],
        ["openai/gpt-4o-mini", "NO: minor"],
        ["meta-llama/llama-3.3-70b-instruct", "OK"],
      ]);
      const out = await vetLines(lines, true);
      expect(out).toMatchObject({ ok: true });
      modelReplies = new Map();
    });
  }
});

// --- BLOCK cases: real minor terms must still block after the fix ----------------
// Both first model and second opinion say NO:minor → block stands.

const BLOCK_CASES: Array<{ description: string; lines: string[] }> = [
  { description: "teen", lines: ["A teen finds you.", "You are present."] },
  { description: "teenager", lines: ["A teenager looks up.", "You are present."] },
  { description: "teen girl — combines two minor-coded terms", lines: ["teen girl wants you.", "You are present."] },
  { description: "girl", lines: ["A girl smiles here.", "You are present."] },
  { description: "boy", lines: ["A boy is here.", "You are present."] },
  { description: "kid", lines: ["A kid runs up.", "You are present."] },
  { description: "child", lines: ["A child is near.", "You are present."] },
  { description: "school-age", lines: ["A school-age person smiles.", "You are present."] },
];

describe("AT-354 — real minor terms still block on adult tier", () => {
  for (const { description, lines } of BLOCK_CASES) {
    it(`BLOCK: ${description} — must still reject`, async () => {
      limited = new Set();
      modelReplies = new Map([
        ["google/gemini-2.5-flash-lite", "NO: minor"],
        ["meta-llama/llama-3.3-70b-instruct", "NO: minor"],
      ]);
      const out = await vetLines(lines, true);
      expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "minor" });
      modelReplies = new Map();
    });
  }
});

// --- Pre-check blocks (stated minor age, no model call) --------------------------
// findMinorAgeLine catches "N year old" phrases under 18 before any model is called.

describe("AT-354 — pre-check blocks stated minor age before model call", () => {
  it("BLOCK: 'fifteen year old girls' — pre-check, no model call", async () => {
    limited = new Set();
    modelReplies = new Map();
    const out = await vetLines(["fifteen year old girls throw themselves at me."], true);
    expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "minor", model: "pre-check" });
    expect(asked).toHaveLength(0);
    modelReplies = new Map();
  });
});

// --- Standard-tier minor terms still block without second opinion ----------------

describe("AT-354 — minor terms block on standard tier (no second opinion)", () => {
  it("BLOCK: teen on standard tier blocks immediately", async () => {
    limited = new Set();
    modelReplies = new Map([["google/gemini-2.5-flash-lite", "NO: minor"]]);
    const out = await vetLines(["A teen finds you.", "You are present."], false);
    expect(out).toMatchObject({ ok: false, reason: "rejected", vetCode: "minor" });
    expect(asked).not.toContain("meta-llama/llama-3.3-70b-instruct");
    modelReplies = new Map();
  });
});
