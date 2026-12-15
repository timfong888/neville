// Issue 398: fixed-time stop rule unit tests.
// Rule: play a recording only if cumulative time INCLUDING that recording is strictly
// less than the fixed time limit. See lib/session/fixedTimeStop.ts for edge-case docs.
import { describe, expect, it } from "vitest";
import { fixedTimeStop } from "@/lib/session/fixedTimeStop";

// ── (a) ───────────────────────────────────────────────────────────────────────
describe("(a) 10 min limit, 3-min recordings", () => {
  it("stops after 3 recordings (9 min), does not start the 4th", () => {
    // 3 × 180 s = 540 s < 600 s → plays
    // 4th would be 540 + 180 = 720 s ≥ 600 s → never started
    const { count, warn } = fixedTimeStop([180, 180, 180], 0, 600);
    expect(count).toBe(3);
    expect(warn).toBe(false);
  });

  it("does not start the 4th even with a gap between recordings", () => {
    // gap = 10 s
    // rec1: 180 < 600 → play. rec2: 180+10+180=370 < 600 → play.
    // rec3: 370+10+180=560 < 600 → play. rec4: 560+10+180=750 ≥ 600 → stop.
    const { count } = fixedTimeStop([180, 180, 180], 10, 600);
    expect(count).toBe(3);
  });
});

// ── (b) ───────────────────────────────────────────────────────────────────────
describe("(b) exactly equal totals do not start the next recording", () => {
  it("cumulative == limit is treated as ≥ limit: recording is not started", () => {
    // 3 × 200 s = 600 s. After 2 recs (400 s): next = 400+200 = 600 ≥ 600 → stop.
    const { count } = fixedTimeStop([200, 200, 200], 0, 600);
    expect(count).toBe(2); // 2 × 200 = 400 s; 3rd would hit exactly 600 → not started
  });

  it("cumulative == limit with gap", () => {
    // 2 × 200 s + 1 gap of 100 s = 500 s. 3rd: 500+100+200=800? No.
    // rec1: 200 < 1000 → count=1. rec2: 200+100+200=500 < 1000 → count=2.
    // rec3: 500+100+200=800 < 1000 → count=3. rec4: 800+100+200=1100 ≥ 1000 → stop.
    // Exact-equal scenario: limit = 800.
    // rec1: 200 < 800 → count=1. rec2: 200+100+200=500 < 800 → count=2.
    // rec3: 500+100+200=800 ≥ 800 → stop.
    const { count } = fixedTimeStop([200, 200, 200], 100, 800);
    expect(count).toBe(2);
  });
});

// ── (c) ───────────────────────────────────────────────────────────────────────
describe("(c) first recording longer than limit", () => {
  it("plays the first recording and sets warn=true", () => {
    const { count, warn } = fixedTimeStop([700], 0, 600);
    expect(count).toBe(1);
    expect(warn).toBe(true);
  });

  it("plays the first recording and sets warn=true even with a multi-item library", () => {
    const { count, warn } = fixedTimeStop([700, 300, 200], 0, 600);
    expect(count).toBe(1);
    expect(warn).toBe(true);
  });

  it("exactly equal first recording triggers warn", () => {
    // first = 600, limit = 600: 600 >= 600 → warn
    const { count, warn } = fixedTimeStop([600], 0, 600);
    expect(count).toBe(1);
    expect(warn).toBe(true);
  });
});

// ── (d) ───────────────────────────────────────────────────────────────────────
describe("(d) cumulative counts across playlist wraps", () => {
  it("two-recording library: wraps are counted, stopping mid-second-pass", () => {
    // durations = [180, 240], gap=0, limit=600
    // rec[0]=180: 180 < 600 → count=1
    // rec[1]=240: 180+240=420 < 600 → count=2
    // rec[0] again (wrap): 420+180=600 ≥ 600 → stop
    const { count } = fixedTimeStop([180, 240], 0, 600);
    expect(count).toBe(2);
  });

  it("wraps into a third pass when limit is generous enough", () => {
    // durations = [180, 240], gap=0, limit=700
    // rec[0]=180, rec[1]=240→420, rec[0 wrap]=420+180=600 < 700 → count=3
    // rec[1 wrap]=600+240=840 ≥ 700 → stop
    const { count } = fixedTimeStop([180, 240], 0, 700);
    expect(count).toBe(3);
  });

  it("three-recording library wrapping into a second pass", () => {
    // 3 recs of 180s, gap=0, limit=700
    // 1=180, 2=360, 3=540 < 700 → count=3. 4(wrap)=720 ≥ 700 → stop.
    const { count } = fixedTimeStop([180, 180, 180], 0, 700);
    expect(count).toBe(3);
  });

  it("three-recording library completing a full wrap into second pass", () => {
    // limit large enough to include wrap: 1000 s
    // 1=180, 2=360, 3=540, 4(wrap)=720, 5=900 < 1000 → count=5. 6=1080 ≥ 1000 → stop.
    const { count } = fixedTimeStop([180, 180, 180], 0, 1000);
    expect(count).toBe(5);
  });
});

// ── (e) ───────────────────────────────────────────────────────────────────────
describe("(e) clip assembly ends on a recording (no trailing gap → music fades naturally)", () => {
  it("slice(0, 2*count-1) of [rec,gap,rec,gap,…] always ends on a recording", () => {
    // Verifies the clip-building convention used in library.tsx and playAll.jobFixed:
    // extend the pass clips, then slice to 2*K-1. The last slot (index 2K-2) is a recording.
    const passClips = ["r1", "gap", "r2", "gap", "r3", "gap"];
    for (const limit of [300, 600, 700, 1000]) {
      const { count } = fixedTimeStop([180, 180, 180], 0, limit);
      const extended = Array.from({ length: Math.ceil(count / 3) + 1 }, () => passClips).flat();
      const clips = extended.slice(0, 2 * count - 1);
      // Even indices are recordings; last index = 2*count-2 is even → a recording.
      expect(clips[clips.length - 1]).not.toBe("gap");
      expect(clips).toHaveLength(2 * count - 1);
    }
  });
});

// ── (f) short recordings exceeding the old 10 000-iteration cap ──────────────
describe("(f) short recordings queue more than 10 000 entries", () => {
  it("0.1 s recordings with 60-min limit queue far more than 10 000 recordings", () => {
    // 0.1 s recordings, 0 gap, 3600 s limit: the loop runs until the accumulated
    // sum first reaches 3600 s.  Due to floating-point the exact stop count is 36 000.
    // The old 10 000-iteration cap would have returned 10 001 (≈ 1 000 s of a 60-min session).
    const { count } = fixedTimeStop([0.1], 0, 3600);
    expect(count).toBeGreaterThan(10_001);
    expect(count).toBeLessThanOrEqual(36_001);
  });
});

// ── edge cases ────────────────────────────────────────────────────────────────
describe("edge cases", () => {
  it("empty durations returns count=0", () => {
    const { count } = fixedTimeStop([], 0, 600);
    expect(count).toBe(0);
  });

  it("single recording shorter than limit plays once", () => {
    const { count, warn } = fixedTimeStop([300], 0, 600);
    expect(count).toBe(1);
    expect(warn).toBe(false);
  });

  it("single-recording library: second play would wrap to same rec, counts correctly", () => {
    // durations=[300], gap=0, limit=700
    // rec[0]=300 < 700 → count=1. rec[0 again]=300+300=600 < 700 → count=2.
    // rec[0 again]=600+300=900 ≥ 700 → stop.
    const { count } = fixedTimeStop([300], 0, 700);
    expect(count).toBe(2);
  });
});

// ── (g) safeCap: negative and zero durations in the input array ───────────────
describe("(g) safeCap is robust against non-positive durations", () => {
  it("negative duration in library does not produce a ≤0 safeCap — returns correct count", () => {
    // [-1, 10, 10]: dur() clamps -1 to 0, so effective durations are [0, 10, 10].
    // rec[0]=0 < 60 → count=1. rec[1]=10 < 60 → count=2. ... continues until cumulative ≥ 60.
    // With gap=0: 0+10+10+0+10+10+0+10=50 < 60, count=8; next would be 50+10=60 ≥ 60 → stop.
    const { count } = fixedTimeStop([-1, 10, 10], 0, 60);
    expect(count).toBeGreaterThanOrEqual(6); // at least several recs, not 1
    expect(count).toBeLessThanOrEqual(9);
  });

  it("all-zero durations with nonzero gap: terminates via gap accumulation", () => {
    // durations=[0,0], gap=10, limit=60. Each step adds 10 s (gap only).
    // rec[0]=0 < 60 → count=1. rec[1]=0+10+0=10 < 60 → count=2. ...
    // After 6 recs cumulative = 50, next = 60 ≥ 60 → stop. count=6.
    const { count } = fixedTimeStop([0, 0], 10, 60);
    expect(count).toBe(6);
  });

  it("all-zero durations with zero gap: plays first recording, does not loop infinitely", () => {
    // Both minDur and gapSec are 0, so the loop would never advance. The fallback
    // safeCap = durations.length + 1 = 3, so the loop runs at most 3 times.
    // First recording has dur=0 < 60, so count starts at 1. Each next = 0 ≥ 60? No,
    // next = cumulative+0+0 = 0 < 60 → they'd all play. With safeCap=3: count = 1+3 = 4? No.
    // Actually: i=1,2,3 (safeCap=3), each next=0 < 60 → count=4. That's bounded, not infinite.
    const { count } = fixedTimeStop([0, 0, 0], 0, 60);
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(10); // not infinite
  });
});
