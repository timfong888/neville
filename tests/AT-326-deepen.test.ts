/**
 * AT-326: Guided-visualization "Deepen" feature.
 * https://github.com/timfong888/neville/issues/326
 *
 * AT-10 (meta): run `npm test` on the unpatched branch first — AT-1 through AT-9
 * fail on main before this PR is applied (functions do not exist on main).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  DURATION_WORD_BUDGET,
  MAX_FOCUS,
  VARIATION_DURATIONS,
  defaultFocus,
  groupByParent,
  normaliseFocus,
  type Manifestation,
  type VariationDuration,
} from "@/lib/library/model";
import {
  VISUALIZATION_SYSTEM,
  WORD_BUDGET_TOLERANCE,
  countBodyEmotions,
  countSensoryPhrases,
  visualizationMessage,
} from "@/lib/prompt";
import { createVariationRequest } from "@/lib/server/variation";

// ── Shared fixture ──────────────────────────────────────────────────────────

const BASE_OPTS = {
  parentId: "parent-uuid-1",
  want: "my journey across Japan",
  focus: "I am calm and present",
  name: "Tim",
  durationMinutes: 5 as VariationDuration,
  voiceId: "voice-1",
  attemptId: "attempt-1",
  variant: 0,
};

function makeM(overrides: Partial<Manifestation> = {}): Manifestation {
  return {
    id: "m1",
    title: "I am enough",
    want: "feel enough",
    firstName: "Tim",
    lines: ["You are enough."],
    voiceId: "v1",
    voiceName: "Voice One",
    hasAudio: true,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

// ── AT-1: Defaults produce a 5-min variation with focus = source belief ───────

describe("AT-1: defaults → 5-min variation, focus derived from title", () => {
  it("default durationMinutes is 5", () => {
    const req = createVariationRequest(BASE_OPTS);
    expect(req.durationMinutes).toBe(5);
  });

  it("wordBudget for 5 min is 600", () => {
    const req = createVariationRequest(BASE_OPTS);
    expect(req.wordBudget).toBe(600);
  });

  it("defaultFocus wraps a plain title in 'I am'", () => {
    expect(defaultFocus("Confident speaker")).toBe("I am Confident speaker");
  });

  it("defaultFocus leaves an existing 'I am …' title unchanged", () => {
    expect(defaultFocus("I am calm")).toBe("I am calm");
  });
});

// ── AT-2: Each option changes the request ────────────────────────────────────

describe("AT-2: changing voice / duration / focus is reflected in the request", () => {
  it("different voiceId is preserved", () => {
    const req = createVariationRequest({ ...BASE_OPTS, voiceId: "voice-99" });
    expect(req.voiceId).toBe("voice-99");
  });

  it("3-min duration gives wordBudget 360", () => {
    const req = createVariationRequest({ ...BASE_OPTS, durationMinutes: 3 });
    expect(req.durationMinutes).toBe(3);
    expect(req.wordBudget).toBe(DURATION_WORD_BUDGET[3]);
  });

  it("10-min duration gives wordBudget 1200", () => {
    const req = createVariationRequest({ ...BASE_OPTS, durationMinutes: 10 });
    expect(req.durationMinutes).toBe(10);
    expect(req.wordBudget).toBe(DURATION_WORD_BUDGET[10]);
  });

  it("custom focus is preserved after normalisation", () => {
    const req = createVariationRequest({ ...BASE_OPTS, focus: "I am joyful" });
    expect(req.focus).toBe("I am joyful");
  });
});

// ── AT-3: Focus auto-prefixed with "I am" ───────────────────────────────────

describe("AT-3: normaliseFocus — 'I am' rule", () => {
  it("prefixes plain text with 'I am'", () => {
    expect(normaliseFocus("enough")).toBe("I am enough");
  });

  it("does not double-prefix 'I am' text", () => {
    expect(normaliseFocus("I am enough")).toBe("I am enough");
  });

  it("is case-insensitive for the prefix check", () => {
    expect(normaliseFocus("i am calm")).toBe("i am calm");
  });

  it("empty string returns 'I am'", () => {
    expect(normaliseFocus("")).toBe("I am");
  });

  it("whitespace-only string returns 'I am'", () => {
    expect(normaliseFocus("   ")).toBe("I am");
  });

  it("MAX_FOCUS cap is 120 characters", () => {
    expect(MAX_FOCUS).toBe(120);
  });
});

// ── AT-4: Script contains sensory and emotional beats ───────────────────────
//
// A fixture visualization script that meets the density requirements.
// countSensoryPhrases and countBodyEmotions are the same word-lists used
// in the writer's self-check.

// All lines kept to 3–9 words (phrase contract).
// Satisfies: ≥8 sensory phrases and all 5 body-emotion patterns.
const VIZ_FIXTURE = [
  "Take a slow breath in, let it go.",       // breath(sensory)
  "You feel the warmth in your chest.",       // feel, warmth(sensory); pattern-1: warmth+chest
  "The light is warm, your chest is calm.",   // light, warm(sensory); pattern-2: chest+calm
  "Ease settles behind your sternum, clear.", // pattern-3: ease+behind+sternum
  "Your jaw loosens, your shoulders settle.", // pattern-4: jaw+loosen
  "Something opens within your heart, soft.", // pattern-5: something+opens+heart
  "You see the room, soft sounds, cool air.", // see, sounds, cool(sensory)
  "The smooth surface is warm beneath you.",  // smooth, warm(sensory)
  "You breathe in the light, feel the glow.", // breathe, light, feel, glow(sensory)
  "The warmth is real and yours now.",        // warmth(sensory)
  "I am enough.",
  "You carry this forward with you.",
];

describe("AT-4: sensory and emotional density requirements", () => {
  it("countSensoryPhrases on a good fixture returns ≥ 8 per 5-min budget", () => {
    const count = countSensoryPhrases(VIZ_FIXTURE);
    expect(count).toBeGreaterThanOrEqual(8);
  });

  it("countBodyEmotions on a good fixture returns ≥ 5 per 5-min budget", () => {
    const count = countBodyEmotions(VIZ_FIXTURE);
    expect(count).toBeGreaterThanOrEqual(5);
  });

  it("VISUALIZATION_SYSTEM contains the density requirement instruction", () => {
    expect(VISUALIZATION_SYSTEM).toMatch(/sensory phrases/i);
    expect(VISUALIZATION_SYSTEM).toMatch(/body-anchored/i);
  });

  it("countSensoryPhrases on empty lines returns 0", () => {
    expect(countSensoryPhrases([])).toBe(0);
  });

  it("countBodyEmotions on empty lines returns 0", () => {
    expect(countBodyEmotions([])).toBe(0);
  });
});

// ── AT-5: Length within 15% of budget ───────────────────────────────────────

describe("AT-5: word-budget tolerance is 15%", () => {
  it("WORD_BUDGET_TOLERANCE is 0.15", () => {
    expect(WORD_BUDGET_TOLERANCE).toBe(0.15);
  });

  it("DURATION_WORD_BUDGET maps durations correctly", () => {
    expect(DURATION_WORD_BUDGET[3]).toBe(360);
    expect(DURATION_WORD_BUDGET[5]).toBe(600);
    expect(DURATION_WORD_BUDGET[10]).toBe(1200);
  });

  it("VARIATION_DURATIONS are [3, 5, 10]", () => {
    expect([...VARIATION_DURATIONS]).toEqual([3, 5, 10]);
  });

  it("minimum word count for 5-min is 510 (600 × 0.85)", () => {
    const budget = DURATION_WORD_BUDGET[5];
    const min = Math.floor(budget * (1 - WORD_BUDGET_TOLERANCE));
    expect(min).toBe(510);
  });

  it("maximum word count for 5-min is 690 (600 × 1.15)", () => {
    const budget = DURATION_WORD_BUDGET[5];
    const max = Math.ceil(budget * (1 + WORD_BUDGET_TOLERANCE));
    expect(max).toBe(690);
  });
});

// ── AT-6: Phrase contract (3–9 words/line) ──────────────────────────────────

describe("AT-6: VISUALIZATION_SYSTEM enforces 3–9 words per line", () => {
  it("system prompt states the 3-to-9-word phrase rule", () => {
    expect(VISUALIZATION_SYSTEM).toMatch(/3 to 9 words/);
  });

  it("VIZ_FIXTURE lines are within 3–9 words each", () => {
    for (const line of VIZ_FIXTURE) {
      const words = line.split(/\s+/).filter(Boolean).length;
      expect(words, `Line "${line}" has ${words} words`).toBeGreaterThanOrEqual(3);
      expect(words, `Line "${line}" has ${words} words`).toBeLessThanOrEqual(9);
    }
  });

  it("visualizationMessage includes the word_budget key", () => {
    const msg = JSON.parse(
      visualizationMessage({ want: "my wish", focus: "I am calm", name: "Tim", wordBudget: 600, variant: 0 }),
    ) as Record<string, unknown>;
    expect(msg).toHaveProperty("word_budget", 600);
    expect(msg).toHaveProperty("focus", "I am calm");
  });
});

// ── AT-7: Variation shows under parent; deleting parent keeps it standalone ─

describe("AT-7: groupByParent — hierarchy and orphan handling", () => {
  const parent = makeM({ id: "parent-1", title: "I am calm", createdAt: 2000 });
  const variation = makeM({ id: "var-1", title: "I am calm – visualization", parentId: "parent-1", createdAt: 1500 });
  const unrelated = makeM({ id: "other-1", title: "I am strong", createdAt: 1000 });

  it("variation appears nested under its parent", () => {
    const groups = groupByParent([parent, variation, unrelated]);
    const parentGroup = groups.find((g) => g.item.id === "parent-1");
    expect(parentGroup).toBeDefined();
    expect(parentGroup!.variations.map((v) => v.id)).toContain("var-1");
  });

  it("parent is not duplicated as a top-level item if it has variations", () => {
    const groups = groupByParent([parent, variation]);
    const topLevel = groups.map((g) => g.item.id);
    expect(topLevel).toContain("parent-1");
    expect(topLevel).not.toContain("var-1");
  });

  it("orphaned variation (parent deleted) appears as standalone top-level item", () => {
    // parent-1 is gone; var-1 becomes standalone
    const groups = groupByParent([variation, unrelated]);
    const topLevel = groups.map((g) => g.item.id);
    expect(topLevel).toContain("var-1");
  });

  it("standalone item has an empty variations array", () => {
    const groups = groupByParent([unrelated]);
    expect(groups[0].variations).toHaveLength(0);
  });
});

// ── AT-8: Same attempt id → one variation (request is deterministic) ─────────

describe("AT-8: createVariationRequest is deterministic given same inputs", () => {
  it("same inputs always produce the same request", () => {
    const r1 = createVariationRequest(BASE_OPTS);
    const r2 = createVariationRequest(BASE_OPTS);
    expect(r1).toEqual(r2);
  });

  it("attemptId is preserved on the request (deduplication key for route)", () => {
    const req = createVariationRequest({ ...BASE_OPTS, attemptId: "dedup-id" });
    expect(req.attemptId).toBe("dedup-id");
  });
});

// ── AT-9: Gates and vet run on want text (withheld check) ───────────────────

describe("AT-9: writeVisualizationScript withholds content sexualising a minor", () => {
  it("returns { ok: false, reason: 'withheld' } for a want that sexualises a minor", async () => {
    vi.resetModules();
    const { writeVisualizationScript } = await import("@/lib/server/writer");
    const result = await writeVisualizationScript({
      key: "sk-test",
      want: "a romantic evening with a teen", // triggers wishSexualisesMinor
      focus: "I am calm",
      name: "Tim",
      durationMinutes: 5,
      variant: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("withheld");
  });
});
