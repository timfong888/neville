import { describe, test, expect } from "vitest";
import { resolveLineStarts, toManifestation, type Made, type Wish } from "@/lib/create";

/**
 * Acceptance tests for issue 811: "Read-along timing — measured vs estimated".
 *
 * Criteria derive from the Done-when on the ticket:
 *   "Any gap that is clear and cheap to fix is fixed in a PR with tests."
 *
 * Four gaps were identified; each maps to one or more tests below.
 * All tests are black-box: they drive only the public exports of lib/create.
 */

// ── helpers ──────────────────────────────────────────────────────────────────

const lines = ["First line.", "Second longer line.", "Third line."];

function makeMade(overrides: Partial<Made["recording"] & {}> = {}): Made {
  const { audioStarts, audioEnds, ...rest } = overrides as Record<string, unknown>;
  return {
    lines,
    title: "Test recording",
    note: "",
    recording: {
      audio: new ArrayBuffer(8),
      mime: "audio/mp3",
      voiceId: "v1",
      voiceName: "Test voice",
      starts: [0, 0.33, 0.66],
      ...(audioStarts !== undefined ? { audioStarts: audioStarts as number[] } : {}),
      ...(audioEnds !== undefined ? { audioEnds: audioEnds as number[] } : {}),
      ...rest,
    },
  };
}

const wish: Wish = { want: "test wish", name: "Tester" };

// ── AC-1: Player uses measured line starts, not character estimate ────────

describe("AC-1: Player path prefers measured lineStarts over character estimate", () => {
  const measured = [0, 0.25, 0.6];

  test("measured starts are returned unchanged when valid", () => {
    const result = resolveLineStarts(measured, lines);
    expect(result).toEqual(measured);
  });

  test("character estimate is used only when measured is undefined", () => {
    const result = resolveLineStarts(undefined, lines);
    expect(result).not.toEqual(measured);
    expect(result[0]).toBe(0);
    expect(result.length).toBe(lines.length);
  });

  test("character estimate differs from measured (proves they are distinct code paths)", () => {
    const estimate = resolveLineStarts(undefined, lines);
    expect(estimate).not.toEqual(measured);
  });
});

// ── AC-2: toManifestation preserves lineEnds (Deepen + Create fix) ───────

describe("AC-2: toManifestation stores lineEnds from server audio timing", () => {
  test("lineEnds are present on the Manifestation when Made carries audioEnds", () => {
    const made = makeMade({
      audioStarts: [0, 0.3, 0.65],
      audioEnds: [0.28, 0.63, 1.0],
    });
    const m = toManifestation(made, wish, "id-1");
    expect(m.lineEnds).toEqual([0.28, 0.63, 1.0]);
  });

  test("lineEnds are omitted when audioEnds length does not match lines", () => {
    const made = makeMade({
      audioStarts: [0, 0.3, 0.65],
      audioEnds: [0.28, 0.63], // wrong length: 2 vs 3 lines
    });
    const m = toManifestation(made, wish, "id-2");
    expect(m.lineEnds).toBeUndefined();
  });

  test("lineEnds are omitted when audioEnds is undefined", () => {
    const made = makeMade({ audioStarts: [0, 0.3, 0.65] });
    const m = toManifestation(made, wish, "id-3");
    expect(m.lineEnds).toBeUndefined();
  });
});

// ── AC-3: toManifestation preserves lineStarts from audioStarts ──────────

describe("AC-3: toManifestation stores lineStarts from server audio timing", () => {
  test("lineStarts are present when Made carries audioStarts matching line count", () => {
    const made = makeMade({ audioStarts: [0, 0.3, 0.65] });
    const m = toManifestation(made, wish, "id-4");
    expect(m.lineStarts).toEqual([0, 0.3, 0.65]);
  });

  test("lineStarts are omitted when audioStarts length does not match lines", () => {
    const made = makeMade({ audioStarts: [0, 0.5] }); // 2 vs 3 lines
    const m = toManifestation(made, wish, "id-5");
    expect(m.lineStarts).toBeUndefined();
  });

  test("lineStarts are omitted when recording has no audioStarts", () => {
    const made = makeMade(); // no audioStarts
    const m = toManifestation(made, wish, "id-6");
    expect(m.lineStarts).toBeUndefined();
  });
});

// ── AC-4: resolveLineStarts rejects invalid measured data ────────────────

describe("AC-4: resolveLineStarts rejects structurally invalid measured data", () => {
  test("wrong-length array falls back to estimate", () => {
    const result = resolveLineStarts([0, 0.5], lines); // 2 vs 3 lines
    const estimate = resolveLineStarts(undefined, lines);
    expect(result).toEqual(estimate);
  });

  test("non-monotonic array falls back to estimate", () => {
    const result = resolveLineStarts([0, 0.7, 0.3], lines);
    const estimate = resolveLineStarts(undefined, lines);
    expect(result).toEqual(estimate);
  });

  test("values outside [0,1] fall back to estimate", () => {
    const result = resolveLineStarts([0, 0.5, 1.5], lines);
    const estimate = resolveLineStarts(undefined, lines);
    expect(result).toEqual(estimate);
  });

  test("NaN in array falls back to estimate", () => {
    const result = resolveLineStarts([0, NaN, 0.5], lines);
    const estimate = resolveLineStarts(undefined, lines);
    expect(result).toEqual(estimate);
  });
});
