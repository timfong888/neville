/**
 * AT-317b: Name placement pass — model-based name frequency (35–50 %, natural positions).
 * https://github.com/timfong888/neville/issues/317 (comment 2026-11-29)
 *
 * AT-7 (meta): run `npm test` on the unpatched branch first — AT-1 through AT-6 all
 * fail on current main before this PR is applied, because applyNamePass does not exist.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── Shared fixture ────────────────────────────────────────────────────────────

const TEN_LINES = [
  "You are calm and confident.",
  "Your voice is clear and steady.",
  "You feel a quiet strength within you.",
  "Your words flow with ease.",
  "You connect easily with others.",
  "You notice a gentle warmth in your chest.",
  "You are grateful for this inner peace.",
  "You speak with clarity and purpose.",
  "You are at ease in every conversation.",
  "You carry this calm wherever you go.",
];

// A reply the stub model gives: 4 of 10 lines contain "Tim" (40%), no consecutive,
// name in line 0 (first two lines). Verbatim invariant held.
const GOOD_REPLY: string[] = [
  "You are calm and confident, Tim.",  // 7 w, name at end, line 0 ✓
  "Your voice is clear and steady.",   // 6 w, no name
  "You feel a quiet strength within you.",
  "Tim, your words flow with ease.",   // 6 w, name at start, non-consecutive ✓
  "You connect easily with others.",
  "You notice a gentle warmth in your chest.",
  "You are grateful, Tim, for this inner peace.", // 8 w, name in middle ✓
  "You speak with clarity and purpose.",
  "You are at ease in every conversation.",
  "You carry this calm wherever you go, Tim.", // 9 w, name at end ✓
];

// A reply that breaks the verbatim invariant (extra word "dear" inserted).
const BAD_VERBATIM_REPLY: string[] = [
  "You are calm and dear confident, Tim.",
  ...TEN_LINES.slice(1),
];

// A reply that breaks the word-count invariant (11 words on one line).
const BAD_WORDCOUNT_REPLY: string[] = [
  "You are calm and confident and very relaxed right now, Tim.", // 11 words
  ...TEN_LINES.slice(1),
];

// ── Stub HTTP server ──────────────────────────────────────────────────────────

type StubMode = "good" | "bad_verbatim" | "bad_wordcount" | "bad_then_good" | "always_bad";

let server: Server;
let stubMode: StubMode = "good";
let callCount = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      callCount++;
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/models")) {
        return res.end(JSON.stringify({ data: [{ id: "google/gemini-2.5-flash-lite" }] }));
      }
      let reply: string[];
      if (stubMode === "good") {
        reply = GOOD_REPLY;
      } else if (stubMode === "bad_verbatim") {
        reply = BAD_VERBATIM_REPLY;
      } else if (stubMode === "bad_wordcount") {
        reply = BAD_WORDCOUNT_REPLY;
      } else if (stubMode === "bad_then_good") {
        reply = callCount === 1 ? BAD_VERBATIM_REPLY : GOOD_REPLY;
      } else {
        reply = BAD_VERBATIM_REPLY;
      }
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines: reply }) } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.OPENROUTER_API_KEY = "sk-test-317b";
});

afterAll(() => {
  server.close();
  delete process.env.OPENROUTER_BASE_URL;
  delete process.env.OPENROUTER_API_KEY;
});

async function getNamePass() {
  vi.resetModules();
  return import("@/lib/server/namePlacement");
}

// ── AT-1 ─────────────────────────────────────────────────────────────────────
describe("AT-1: 35–50 % of lines have the name, no consecutive, first-two-lines rule", () => {
  it("model reply with 40% name usage meets the 35–50% window", async () => {
    stubMode = "good";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines } = await applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");
    const withName = lines.filter((l: string) => /\bTim\b/i.test(l)).length;
    const ratio = withName / lines.length;
    expect(ratio).toBeGreaterThanOrEqual(0.35);
    expect(ratio).toBeLessThanOrEqual(0.50);
  });

  it("no two consecutive lines both contain the name", async () => {
    stubMode = "good";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines } = await applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");
    for (let i = 0; i < lines.length - 1; i++) {
      const a = /\bTim\b/i.test(lines[i]);
      const b = /\bTim\b/i.test(lines[i + 1]);
      expect(a && b, `lines ${i} and ${i + 1} both contain name`).toBe(false);
    }
  });

  it("name appears at least once in the first two lines", async () => {
    stubMode = "good";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines } = await applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");
    const firstTwo = lines.slice(0, 2).some((l: string) => /\bTim\b/i.test(l));
    expect(firstTwo).toBe(true);
  });
});

// ── AT-2 ─────────────────────────────────────────────────────────────────────
describe("AT-2: removing the name and its commas gives back the original words in order", () => {
  it("verbatimInvariant passes for a valid name-at-end insertion", async () => {
    const { verbatimInvariant } = await getNamePass();
    expect(verbatimInvariant("You are calm and confident.", "You are calm and confident, Tim.", "Tim")).toBe(true);
  });

  it("verbatimInvariant passes for name-at-start insertion", async () => {
    const { verbatimInvariant } = await getNamePass();
    expect(verbatimInvariant("Your words flow with ease.", "Tim, your words flow with ease.", "Tim")).toBe(true);
  });

  it("verbatimInvariant passes for name-in-middle insertion", async () => {
    const { verbatimInvariant } = await getNamePass();
    expect(verbatimInvariant("You are grateful for this inner peace.", "You are grateful, Tim, for this inner peace.", "Tim")).toBe(true);
  });

  it("verbatimInvariant fails when an extra word is added", async () => {
    const { verbatimInvariant } = await getNamePass();
    expect(verbatimInvariant("You are calm.", "You are calm and dear, Tim.", "Tim")).toBe(false);
  });

  it("verbatimInvariant fails when a word is removed", async () => {
    const { verbatimInvariant } = await getNamePass();
    expect(verbatimInvariant("You are calm and confident.", "You are confident, Tim.", "Tim")).toBe(false);
  });

  it("applyNamePass with good stub passes verbatim invariant on every line", async () => {
    stubMode = "good";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines } = await applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");
    const { verbatimInvariant } = await getNamePass();
    for (let i = 0; i < TEN_LINES.length; i++) {
      expect(verbatimInvariant(TEN_LINES[i], lines[i], "Tim"),
        `line ${i} failed verbatim check`).toBe(true);
    }
  });
});

// ── AT-3 ─────────────────────────────────────────────────────────────────────
describe("AT-3: line count unchanged, each line at most 9 words", () => {
  it("line count is preserved after the pass", async () => {
    stubMode = "good";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines } = await applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");
    expect(lines.length).toBe(TEN_LINES.length);
  });

  it("every line is at most 9 words", async () => {
    stubMode = "good";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines } = await applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");
    for (const line of lines) {
      const wc = line.trim().split(/\s+/).filter(Boolean).length;
      expect(wc, `"${line}" exceeds 9 words`).toBeLessThanOrEqual(9);
    }
  });

  it("validatePlacement rejects when line count changes", async () => {
    const { validatePlacement } = await getNamePass();
    expect(validatePlacement(TEN_LINES, TEN_LINES.slice(0, 9), "Tim")).toBe(false);
  });

  it("validatePlacement rejects when a line exceeds 9 words", async () => {
    const { validatePlacement } = await getNamePass();
    const tooLong = [...TEN_LINES];
    tooLong[0] = "You are calm and confident and very relaxed right now, Tim."; // 11 words
    expect(validatePlacement(TEN_LINES, tooLong, "Tim")).toBe(false);
  });
});

// ── AT-4 ─────────────────────────────────────────────────────────────────────
describe("AT-4: with no name set the pass is skipped", () => {
  it("applyNamePass with empty name returns original lines unchanged", async () => {
    const { applyNamePass } = await getNamePass();
    const { lines, retries, fallbackUsed } = await applyNamePass("sk-test", TEN_LINES, "", "google/gemini-2.5-flash-lite");
    expect(lines).toEqual(TEN_LINES);
    expect(retries).toBe(0);
    expect(fallbackUsed).toBe(false);
  });

  it("applyNamePass with no lines returns empty array unchanged", async () => {
    const { applyNamePass } = await getNamePass();
    const { lines } = await applyNamePass("sk-test", [], "Tim", "google/gemini-2.5-flash-lite");
    expect(lines).toEqual([]);
  });
});

// ── AT-5 ─────────────────────────────────────────────────────────────────────
describe("AT-5: same input and same stub reply give the same output", () => {
  it("two calls with identical input and stub produce identical output", async () => {
    stubMode = "good";
    callCount = 0;
    const mod = await getNamePass();
    const r1 = await mod.applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");

    callCount = 0;
    const mod2 = await getNamePass();
    const r2 = await mod2.applyNamePass("sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite");

    expect(r1.lines).toEqual(r2.lines);
    expect(r1.fallbackUsed).toBe(r2.fallbackUsed);
  });
});

// ── AT-6 ─────────────────────────────────────────────────────────────────────
describe("AT-6: retry once on bad reply, then deterministic fallback", () => {
  it("repositions names already repeated on every line without changing other words", async () => {
    const { deterministicNameFallback, verbatimInvariant } = await getNamePass();
    const original = TEN_LINES.map((line) => `Tim, ${line}`);
    const result = deterministicNameFallback(original, "Tim");
    const named = result.filter((line) => /\bTim\b/i.test(line));
    expect(named.length).toBeGreaterThanOrEqual(3);
    expect(named.length).toBeLessThanOrEqual(original.length / 2);
    for (let i = 0; i < result.length; i++) {
      expect(verbatimInvariant(original[i], result[i], "Tim")).toBe(true);
      expect(result[i].trim().split(/\s+/).length).toBeLessThanOrEqual(9);
      expect((result[i].match(/\bTim\b/gi) ?? []).length).toBeLessThanOrEqual(1);
      if (i > 0) expect(/\bTim\b/i.test(result[i]) && /\bTim\b/i.test(result[i - 1])).toBe(false);
    }
    expect(named.some((line) => /^Tim,/i.test(line))).toBe(true);
    expect(named.some((line) => /,\s*Tim[.!?]$/i.test(line))).toBe(true);
    expect(named.some((line) => /,\s*Tim,\s/i.test(line))).toBe(true);
  });

  it("bad-verbatim reply triggers one retry then fallback; fallbackUsed=true", async () => {
    stubMode = "always_bad";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines, retries, fallbackUsed } = await applyNamePass(
      "sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite"
    );
    expect(retries).toBeGreaterThanOrEqual(1);
    expect(fallbackUsed).toBe(true);
    // Deterministic fallback: name on max-non-adjacent eligible indices.
    // TEN_LINES are all ≤8 words, so greedy selects even indices [0,2,4,6,8].
    expect(/\bTim\b/i.test(lines[0])).toBe(true);  // index 0 selected, has name
    expect(/\bTim\b/i.test(lines[1])).toBe(false); // index 1 not selected, no name
  });

  it("bad-first good-second reply succeeds without fallback", async () => {
    stubMode = "bad_then_good";
    callCount = 0;
    const { applyNamePass } = await getNamePass();
    const { lines, fallbackUsed } = await applyNamePass(
      "sk-test", TEN_LINES, "Tim", "google/gemini-2.5-flash-lite"
    );
    expect(fallbackUsed).toBe(false);
    // Should have come from the good reply
    expect(lines[0]).toBe(GOOD_REPLY[0]);
  });

  it("deterministicNameFallback places name on max-non-adjacent eligible indices", async () => {
    const { deterministicNameFallback } = await getNamePass();
    const result = deterministicNameFallback(TEN_LINES, "Tim");
    // TEN_LINES all ≤8 words → greedy selects even indices [0,2,4,6,8].
    expect(/\bTim\b/i.test(result[0])).toBe(true);  // index 0 — selected
    expect(/\bTim\b/i.test(result[1])).toBe(false); // index 1 — not selected
    expect(/\bTim\b/i.test(result[2])).toBe(true);  // index 2 — selected
    expect(/\bTim\b/i.test(result[3])).toBe(false); // index 3 — not selected
  });

  it("deterministicNameFallback skips lines that would exceed 9 words", async () => {
    const { deterministicNameFallback } = await getNamePass();
    const lines = [
      "You are calm.",                    // 3w, index 0 — eligible, greedy-selected
      "You feel strong confident steady.", // 5w, index 1 — eligible but adjacent to 0, skipped
      "You are well.",                    // 3w, index 2 — eligible, greedy-selected
      "You are calm and confident and very relaxed now.", // 9w, index 3 — not eligible
    ];
    const result = deterministicNameFallback(lines, "Tim");
    expect(/\bTim\b/i.test(result[0])).toBe(true);  // index 0 selected, has name
    expect(/\bTim\b/i.test(result[1])).toBe(false); // index 1 not selected
    expect(/\bTim\b/i.test(result[3])).toBe(false); // 9w → not eligible, skipped
  });
});
