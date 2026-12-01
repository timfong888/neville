// AT-329-1: Focus-frame states.
//
// AT-6: Script focus frame appears in every playing state; full script list is Edit-screen only.
//       shouldShowPhraseBox drives visibility — true only during active playback.
// AT-7: Done state is visually distinct from speaking and next-line states.
//       computeLinePhase returns the correct phase and railFill for each scenario.

import { describe, expect, it } from "vitest";
import { computeLinePhase, shouldShowPhraseBox } from "@/lib/focusFrame";

// ─── AT-6: Phrase box visibility ────────────────────────────────────────────

describe("AT-6: shouldShowPhraseBox", () => {
  it("shows when playing", () => {
    expect(shouldShowPhraseBox("playing")).toBe(true);
  });
  it("shows when stopped-mid (paused mid-session)", () => {
    expect(shouldShowPhraseBox("stopped-mid")).toBe(true);
  });
  it("hides when idle", () => {
    expect(shouldShowPhraseBox("idle")).toBe(false);
  });
  it("hides when preparing", () => {
    expect(shouldShowPhraseBox("preparing")).toBe(false);
  });
  it("hides when done (session finished)", () => {
    expect(shouldShowPhraseBox("done")).toBe(false);
  });
  it("hides for any unknown status", () => {
    expect(shouldShowPhraseBox("recording")).toBe(false);
  });
});

// ─── AT-7: Focus frame state machine ────────────────────────────────────────

describe("AT-7: computeLinePhase — speaking state", () => {
  const lineStarts = [0, 0.5, 1]; // two lines: 0–0.5, 0.5–1

  it("rail fills proportionally mid-line", () => {
    const r = computeLinePhase(0.25, 0, 0, lineStarts, undefined);
    expect(r.phase).toBe("speaking");
    expect(r.railFill).toBeCloseTo(0.5);
  });

  it("rail is 0 at line start", () => {
    const r = computeLinePhase(0, 0, 0, lineStarts, undefined);
    expect(r.phase).toBe("speaking");
    expect(r.railFill).toBe(0);
  });

  it("rail approaches 1 near line boundary (no lineEnds)", () => {
    const r = computeLinePhase(0.49, 0, 0, lineStarts, undefined);
    expect(r.phase).toBe("speaking");
    expect(r.railFill).toBeGreaterThan(0.95);
  });

  it("works for second line", () => {
    const r = computeLinePhase(0.75, 1, 1, lineStarts, undefined);
    expect(r.phase).toBe("speaking");
    expect(r.railFill).toBeCloseTo(0.5);
  });

  it("falls back gracefully with no lineStarts", () => {
    const r = computeLinePhase(0.5, 0, 0, undefined, undefined);
    expect(r.phase).toBe("speaking");
    expect(r.railFill).toBeCloseTo(0.5);
  });
});

describe("AT-7: computeLinePhase — done state (requires lineEnds)", () => {
  const lineStarts = [0, 0.5];
  // Speech ends at 0.4 and 0.9; the gap runs 0.4–0.5 and 0.9–1.
  const lineEnds = [0.4, 0.9];

  it("phase=done when progress is past lineEnd", () => {
    const r = computeLinePhase(0.45, 0, 0, lineStarts, lineEnds);
    expect(r.phase).toBe("done");
    expect(r.railFill).toBe(1);
  });

  it("phase=done exactly at lineEnd", () => {
    const r = computeLinePhase(0.4, 0, 0, lineStarts, lineEnds);
    expect(r.phase).toBe("done");
    expect(r.railFill).toBe(1);
  });

  it("phase=speaking just before lineEnd", () => {
    const r = computeLinePhase(0.39, 0, 0, lineStarts, lineEnds);
    expect(r.phase).toBe("speaking");
    expect(r.railFill).toBeLessThan(1);
  });
});

describe("AT-7: computeLinePhase — next-line transition", () => {
  const lineStarts = [0, 0.5];

  it("phase=next when lineIndex changed", () => {
    const r = computeLinePhase(0.5, 1, 0, lineStarts, undefined);
    expect(r.phase).toBe("next");
    expect(r.railFill).toBe(0);
  });

  it("phase=next regardless of progress value when line changed", () => {
    const r = computeLinePhase(0.75, 1, 0, lineStarts, undefined);
    expect(r.phase).toBe("next");
  });

  it("phase=speaking on same line after transition settles", () => {
    const r = computeLinePhase(0.75, 1, 1, lineStarts, undefined);
    expect(r.phase).toBe("speaking");
  });
});
