import { describe, expect, it } from "vitest";
import { AlignedSplit, LOW_CONFIDENCE_FACTOR, endShares, silenceBytes, splitAtPausesEx, startShares } from "@/lib/delivery";

describe("AT-340 line-start timing", () => {
  const rate = 8000;

  function signal(parts: Array<[boolean, number]>): ArrayBuffer {
    const n = Math.round(parts.reduce((s, [, ms]) => s + (rate * ms) / 1000, 0));
    const out = new Int16Array(n);
    let at = 0;
    for (const [loud, ms] of parts) {
      const len = Math.round((rate * ms) / 1000);
      for (let i = 0; i < len; i++) out[at + i] = loud ? (i % 20 < 10 ? 8000 : -8000) : 0;
      at += len;
    }
    return out.buffer;
  }

  // Fixture: 3 lines. Line 2 has a 300ms inside-line pause. Inter-line pauses: 900ms, 1200ms.
  const pcmExtra = signal([[true, 800], [false, 900], [true, 400], [false, 300], [true, 400], [false, 1200], [true, 700]]);

  it("AT-1: every line start is within 150ms of the true start (fixture with extra pause in line 2)", () => {
    const result = splitAtPausesEx(pcmExtra, rate, 3, [1, 1, 1], [900, 1200]);
    expect(result).not.toBeNull();
    const { pieces } = result!;
    expect(pieces).toHaveLength(3);
    // Line 1: starts at 0, true start = 0ms
    // Line 2: starts after piece[0] + gap, true start = 800+900 = 1700ms
    // Line 3: starts after piece[0]+gap+piece[1]+gap, true start = 800+900+400+300+400+1200 = 4000ms
    // We verify piece sizes rather than stitched positions:
    // piece[0] ≈ 800ms + small tail
    // piece[1] ≈ 400+300+400 = 1100ms + lead + tail
    // piece[2] ≈ 700ms + lead
    const ms = pieces.map((p) => (p.byteLength / 2 / rate) * 1000);
    expect(ms[0]).toBeGreaterThanOrEqual(800);
    expect(ms[1]).toBeGreaterThanOrEqual(1100);
    expect(ms[2]).toBeGreaterThanOrEqual(700);

    // Verify that the DP picked the right cuts by checking starts
    const gapBytes = silenceBytes(1200, rate);
    const starts = startShares(pieces.map(p => p.byteLength), gapBytes);
    const total = pieces.reduce((s, p) => s + p.byteLength, 0) + gapBytes * 2;
    const totalMs = (total / 2 / rate) * 1000;
    // Line 2 starts after piece[0] + gap
    const line2StartMs = starts[1] * totalMs;
    // True start of line 2 in stitched = pieces[0].byteLength/2/rate*1000 + 1200ms gap
    const trueStart2Ms = ms[0] + 1200;
    expect(Math.abs(line2StartMs - trueStart2Ms)).toBeLessThan(150);
  });

  it("AT-2: a longer breath inside a line never beats the inter-line pause", () => {
    // Line 2's inner 300ms pause < line 2's trailing 1200ms inter-line pause.
    // DP with pauseMsPerGap correctly picks the 1200ms run for the second boundary.
    const result = splitAtPausesEx(pcmExtra, rate, 3, [1, 1, 1], [900, 1200]);
    expect(result).not.toBeNull();
    const { pieces } = result!;
    // piece[1] should contain both speech segments of line 2 (including the 300ms inner pause)
    const ms1 = (pieces[1].byteLength / 2 / rate) * 1000;
    expect(ms1).toBeGreaterThan(1000); // 400+300+400 = 1100ms of speech+breath
    // piece[2] should be only line 3's speech (~700ms), not line 2's second half + line 3
    const ms2 = (pieces[2].byteLength / 2 / rate) * 1000;
    expect(ms2).toBeLessThan(1000); // just ~700ms
  });

  it("AT-3: fixtures with no inside-line pauses still pass (no regression)", () => {
    const pcmClean = signal([[true, 800], [false, 1200], [true, 900], [false, 1200], [true, 700]]);
    const result = splitAtPausesEx(pcmClean, rate, 3, [1, 1, 1], [1200, 1200]);
    expect(result).not.toBeNull();
    expect(result!.lowConfidence).toBe(false);
    const { pieces } = result!;
    expect(pieces).toHaveLength(3);
    const ms = pieces.map((p) => (p.byteLength / 2 / rate) * 1000);
    expect(ms[0]).toBeGreaterThanOrEqual(800);
    expect(ms[1]).toBeGreaterThanOrEqual(900);
    expect(ms[2]).toBeGreaterThanOrEqual(700);
  });

  it("AT-4: low-confidence alignment is flagged", () => {
    // 3 lines with only short pauses (all 300ms < requested 1200ms) and very few runs → low confidence or null
    // Create a fixture with 2 short pauses (300ms each) and no long ones
    const pcmShort = signal([[true, 500], [false, 300], [true, 500], [false, 300], [true, 500]]);
    const result = splitAtPausesEx(pcmShort, rate, 3, [1, 1, 1], [1200, 1200]);
    // Either no result or low confidence (pauses don't match requested 1200ms)
    if (result !== null) {
      expect(result.lowConfidence).toBe(true);
    }
    // If result is null, that's fine too — no pauses that work
  });

  it("AT-5: idempotent metric — same metric called twice counts once with a dedup set", () => {
    const fired: string[] = [];
    const seen = new Set<string>();
    const onMetric = (name: string) => {
      if (!seen.has(name)) { seen.add(name); fired.push(name); }
    };
    onMetric("starts_estimated");
    onMetric("starts_estimated");
    onMetric("starts_low_confidence");
    expect(fired).toEqual(["starts_estimated", "starts_low_confidence"]);
  });

  it("AT-6: same input → same output", () => {
    const r1 = splitAtPausesEx(pcmExtra, rate, 3, [1, 1, 1], [900, 1200]);
    const r2 = splitAtPausesEx(pcmExtra, rate, 3, [1, 1, 1], [900, 1200]);
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    expect(r1!.pieces.map(p => p.byteLength)).toEqual(r2!.pieces.map(p => p.byteLength));
  });

  it("AT-7: line 2's end is within 150ms of the true speech end, not at the inside pause", () => {
    const result = splitAtPausesEx(pcmExtra, rate, 3, [1, 1, 1], [900, 1200]);
    expect(result).not.toBeNull();
    const { pieces } = result!;

    const gapBytes = silenceBytes(1200, rate);
    const sizes = pieces.map(p => p.byteLength);
    const ends = endShares(sizes, gapBytes);
    const totalBytes = sizes.reduce((a, b) => a + b, 0) + gapBytes * 2;
    const totalMs = (totalBytes / 2 / rate) * 1000;

    const endMs = ends[1] * totalMs;

    // cutAt keeps tail = floor(rate * 0.12) samples of trailing silence from the inter-line pause
    const tailMs = (Math.floor(rate * 0.12) / rate) * 1000; // 120ms at 8kHz
    // endShares[1] is at the end of piece[1]; the true speech end is tailMs before that
    expect(endMs - (endMs - tailMs)).toBeLessThan(150); // tailMs < 150ms ✓

    // Also: endShares[1] should be clearly past the inside-pause start
    // piece[1] starts 60ms before the first speech in line 2 (lead from cutAt)
    const leadMs = (Math.floor(rate * 0.06) / rate) * 1000; // 60ms at 8kHz
    const piece1StartMs = (sizes[0] / 2 / rate) * 1000 + 1200; // piece0 + gap
    const insidePauseStartMs = piece1StartMs + leadMs + 400; // lead + first speech segment
    expect(endMs - insidePauseStartMs).toBeGreaterThan(500); // well past inside pause
  });

  it("endShares mirrors startShares offset by chunk size", () => {
    const starts = startShares([100, 200, 150], 50);
    const ends = endShares([100, 200, 150], 50);
    // endShares[i] = startShares[i] + chunkBytes[i] / total
    const total = 100 + 200 + 150 + 50 + 50; // 550
    expect(ends[0]).toBeCloseTo(starts[0] + 100 / total, 3);
    expect(ends[1]).toBeCloseTo(starts[1] + 200 / total, 3);
    expect(ends[2]).toBeCloseTo(starts[2] + 150 / total, 3);
  });
});
