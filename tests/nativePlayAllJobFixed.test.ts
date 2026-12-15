// Direct tests for makePlayAll.jobFixed — clip assembly, at() mapping, and loop flag.
// Complements fixedTimeStop.test.ts (which tests the stop-rule pure function) by exercising
// the actual clip list construction and cross-wrap position reporting in playAll.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { LOOP_GAP_MS } from "@/native/src/player/loop";
import { makePlayAll } from "@/native/src/player/playAll";

const GAP_SEC = LOOP_GAP_MS / 1000;

function makePA(srcDurations: Record<string, number>, items: Array<{ id: string; src: string; title: string }>) {
  return makePlayAll({
    save: async (name) => `gap:${name}`,
    load: async () => items,
    bell: async () => false,
    duration: async (src) => srcDurations[src] ?? 0,
  });
}

describe("jobFixed — clip list", () => {
  it("produces loop:false and the right clip count for a simple 3-recording, 10-min limit", async () => {
    // 3 recordings × 180 s each; limit 600 s.
    // fixedTimeStop gives count=3 (540 s < 600; 4th would be 720 s).
    // clips = 2*3-1 = 5 items: [r0, gap, r1, gap, r2].
    const items = [
      { id: "a", src: "a.wav", title: "A" },
      { id: "b", src: "b.wav", title: "B" },
      { id: "c", src: "c.wav", title: "C" },
    ];
    const pa = makePA({ "a.wav": 180, "b.wav": 180, "c.wav": 180 }, items);
    const p = await pa.jobFixed(600).prepare();
    expect(p).not.toBeNull();
    expect(p!.loop).toBe(false);
    expect(p!.clips).toHaveLength(2 * 3 - 1); // 5
  });

  it("last clip is a recording (not a gap)", async () => {
    const items = [
      { id: "a", src: "a.wav", title: "A" },
      { id: "b", src: "b.wav", title: "B" },
    ];
    const pa = makePA({ "a.wav": 180, "b.wav": 240 }, items);
    const p = await pa.jobFixed(600).prepare();
    expect(p).not.toBeNull();
    // Last clip should be a recording URL, not a gap URL.
    const last = p!.clips[p!.clips.length - 1];
    expect(last).not.toMatch(/^gap:/);
  });

  it("wraps correctly: count > library size uses clips from multiple passes", async () => {
    // 2 recordings: 180 s and 240 s, limit 700 s.
    // fixedTimeStop([180,240], GAP_SEC≈4, 700):
    //   rec[0]=180 < 700 → count=1; rec[1]=180+GAP+240 ≈ 424 < 700 → count=2;
    //   rec[0 wrap]=424+GAP+180 ≈ 608 < 700 → count=3; rec[1 wrap]=608+GAP+240 ≈ 852 ≥ 700 → stop.
    // count=3 → clips length = 2*3-1 = 5.
    const items = [
      { id: "a", src: "a.wav", title: "A" },
      { id: "b", src: "b.wav", title: "B" },
    ];
    const pa = makePA({ "a.wav": 180, "b.wav": 240 }, items);
    const p = await pa.jobFixed(700).prepare();
    expect(p).not.toBeNull();
    expect(p!.clips).toHaveLength(5);
    expect(p!.loop).toBe(false);
  });
});

describe("jobFixed — at() position and total", () => {
  it("reports position 1..count and total=count", async () => {
    const items = [
      { id: "a", src: "a.wav", title: "A" },
      { id: "b", src: "b.wav", title: "B" },
      { id: "c", src: "c.wav", title: "C" },
    ];
    const pa = makePA({ "a.wav": 180, "b.wav": 180, "c.wav": 180 }, items);
    const p = await pa.jobFixed(600).prepare(); // count=3
    expect(p).not.toBeNull();
    const at = p!.at;
    expect(at(0)).toMatchObject({ position: 1, total: 3 }); // clip 0: recording 0
    expect(at(2)).toMatchObject({ position: 2, total: 3 }); // clip 2: recording 1
    expect(at(4)).toMatchObject({ position: 3, total: 3 }); // clip 4: recording 2
  });

  it("at() uses correct per-pass title across a wrap", async () => {
    // 2 recordings, limit 700 s → count=3 (A, B, A-wrap).
    const items = [
      { id: "a", src: "a.wav", title: "Alpha" },
      { id: "b", src: "b.wav", title: "Beta" },
    ];
    const pa = makePA({ "a.wav": 180, "b.wav": 240 }, items);
    const p = await pa.jobFixed(700).prepare();
    expect(p).not.toBeNull();
    const at = p!.at;
    // clip 0 → recording 0 → "Alpha"
    expect(at(0).title).toBe("Alpha");
    // clip 2 → recording 1 → "Beta"
    expect(at(2).title).toBe("Beta");
    // clip 4 → recording 2 (wrap: index 2 % 2 = 0 → "Alpha")
    expect(at(4).title).toBe("Alpha");
    expect(at(4)).toMatchObject({ position: 3, total: 3 });
  });

  it("at() on gap clips (odd indices) still returns the surrounding recording's data", async () => {
    const items = [
      { id: "a", src: "a.wav", title: "A" },
      { id: "b", src: "b.wav", title: "B" },
      { id: "c", src: "c.wav", title: "C" },
    ];
    const pa = makePA({ "a.wav": 180, "b.wav": 180, "c.wav": 180 }, items);
    const p = await pa.jobFixed(600).prepare(); // count=3
    expect(p).not.toBeNull();
    // clip 1 is a gap between rec 0 and rec 1; at(1) should give position=1 (Math.floor(1/2)=0 → k+1=1)
    expect(p!.at(1)).toMatchObject({ position: 1, total: 3 });
    expect(p!.at(3)).toMatchObject({ position: 2, total: 3 });
  });
});

describe("jobFixed — fallback when durations unavailable", () => {
  it("falls back to loop:true when no duration function provided", async () => {
    const items = [{ id: "a", src: "a.wav", title: "A" }];
    const pa = makePlayAll({
      save: async (name) => `gap:${name}`,
      load: async () => items,
      bell: async () => false,
      // no duration function
    });
    const p = await pa.jobFixed(600).prepare();
    expect(p).not.toBeNull();
    expect(p!.loop).toBe(true); // continuous-loop fallback
  });

  it("falls back when every duration measurement is zero", async () => {
    const items = [{ id: "a", src: "a.wav", title: "A" }];
    const pa = makePA({ "a.wav": 0 }, items); // 0 is invalid
    const p = await pa.jobFixed(600).prepare();
    expect(p).not.toBeNull();
    expect(p!.loop).toBe(true); // continuous-loop fallback
  });
});
