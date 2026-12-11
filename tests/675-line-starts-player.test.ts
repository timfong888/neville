// Regression guard for issue 675: the library player must use
// Manifestation.lineStarts (exact byte-proportional offsets) rather than
// the character-proportion estimate from lineStarts(lines).
//
// Three production code paths are covered:
//  1. resolveLineStarts() in lib/create.ts — the helper used by the [id].tsx useMemo.
//  2. toManifestation() in lib/create.ts — asserts audioStarts is propagated to lineStarts.
//  3. The native create path contract: recording must carry audioStarts so (2) can persist it.

import { describe, expect, it } from "vitest";
import { lineAt, lineForProgress, resolveLineStarts, toManifestation, type Made } from "@/lib/create";
import { lineStarts as estimateStarts } from "@/lib/audio";

// Lines deliberately uneven: first line is ~70% of all characters, so the
// character-proportion estimate places line 1 at ~0.69 and line 2 at ~0.77.
// Real equal-time offsets are [0, 0.33, 0.67] — clearly different.
const LINES = [
  "Long line that occupies most of the script text here.", // 52 chars
  "Brief.",                                                // 6 chars
  "Medium line here.",                                    // 17 chars
];

const REAL_STARTS: number[] = [0, 0.33, 0.67];
const ESTIMATED_STARTS = estimateStarts(LINES);

// ─── 1. resolveLineStarts (production helper used by [id].tsx useMemo) ────────

describe("675: resolveLineStarts — production helper", () => {
  it("returns stored offsets unchanged when present", () => {
    const starts = resolveLineStarts(REAL_STARTS, LINES);
    expect(starts).toBe(REAL_STARTS); // exact reference — no copy made
  });

  it("falls back to character estimate when lineStarts is absent (old recording)", () => {
    const starts = resolveLineStarts(undefined, LINES);
    expect(starts).toEqual(ESTIMATED_STARTS);
  });

  it("stored offsets give the correct line at several progress points", () => {
    const starts = resolveLineStarts(REAL_STARTS, LINES);
    expect(lineAt(starts, 0.0)).toBe(0);
    expect(lineAt(starts, 0.33)).toBe(1);
    expect(lineAt(starts, 0.5)).toBe(1);
    expect(lineAt(starts, 0.67)).toBe(2);
    expect(lineAt(starts, 0.9)).toBe(2);
  });

  it("stored offsets disagree with estimate at progress=0.4 (proves fix matters)", () => {
    expect(lineAt(resolveLineStarts(REAL_STARTS, LINES), 0.4)).toBe(1);
    expect(lineAt(resolveLineStarts(undefined,    LINES), 0.4)).toBe(0); // estimate: wrong
  });

  it("stored offsets disagree with estimate at progress=0.7", () => {
    expect(lineAt(resolveLineStarts(REAL_STARTS, LINES), 0.7)).toBe(2);
    expect(lineAt(resolveLineStarts(undefined,    LINES), 0.7)).toBe(1); // estimate: wrong
  });
});

// ─── 2. toManifestation save path: audioStarts → Manifestation.lineStarts ─────

describe("675: toManifestation — audioStarts is persisted as lineStarts", () => {
  const wish = { want: "I am calm", name: "Tim" };

  it("lineStarts is set when recording carries audioStarts", () => {
    const made: Made = {
      title: "Test", lines: LINES, note: "",
      recording: { audio: new ArrayBuffer(0), mime: "audio/wav", voiceId: "v1", voiceName: "V1", starts: REAL_STARTS, audioStarts: REAL_STARTS },
    };
    const m = toManifestation(made, wish, "id-1");
    expect(m.lineStarts).toEqual(REAL_STARTS);
  });

  it("lineStarts is absent when recording has no audioStarts (old recording path)", () => {
    const made: Made = {
      title: "Test", lines: LINES, note: "",
      recording: { audio: new ArrayBuffer(0), mime: "audio/wav", voiceId: "v1", voiceName: "V1", starts: REAL_STARTS },
    };
    const m = toManifestation(made, wish, "id-2");
    expect(m.lineStarts).toBeUndefined();
  });
});

// ─── 3. lineForProgress with real offsets (loop and gap safety) ───────────────

describe("675: lineForProgress — loop and gap safety", () => {
  it("returns correct line at several progress points with real offsets", () => {
    expect(lineForProgress(0, 0.0,  REAL_STARTS)).toBe(0);
    expect(lineForProgress(0, 0.33, REAL_STARTS)).toBe(1);
    expect(lineForProgress(0, 0.67, REAL_STARTS)).toBe(2);
    expect(lineForProgress(0, 0.9,  REAL_STARTS)).toBe(2);
  });

  it("loop restart: even index + progress=0 always returns line 0 (offsets are per-pass)", () => {
    for (const index of [0, 2, 4, 100]) {
      expect(lineForProgress(index, 0, REAL_STARTS)).toBe(0);
    }
  });

  it("gap clips (odd index) return null — holds last shown line", () => {
    expect(lineForProgress(1, 0.5, REAL_STARTS)).toBeNull();
    expect(lineForProgress(3, 0.5, REAL_STARTS)).toBeNull();
  });

  it("resolveLineStarts falls back to estimate when stored offsets absent (old recording)", () => {
    const starts = resolveLineStarts(undefined, LINES);
    expect(lineAt(starts, 0.4)).toBe(lineAt(ESTIMATED_STARTS, 0.4));
    expect(lineAt(starts, 0.4)).toBe(0); // estimate: still on line 0 at 0.4
  });

  it("resolveLineStarts uses stored offsets when present (new recording path)", () => {
    const starts = resolveLineStarts(REAL_STARTS, LINES);
    expect(lineAt(starts, 0.4)).toBe(1);
    expect(lineAt(starts, 0.7)).toBe(2);
  });
});
