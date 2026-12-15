// Regression test for #757: mode "off" plays full queue with music, not a single clip.
//
// Root cause (PR 739): playItemWithMode only sent mode "all" through playAll.jobFrom.
// Mode "off" (the default when no preference is stored) fell through to a one-clip path
// with music: false and total: 1. The fix routes both "off" and "all" through selectHomeJob,
// which calls playAll.job or playAll.jobFrom(prevId) for the full queue.
//
// This test fails on main (selectHomeJob does not exist) and passes with the fix.

import { describe, expect, it } from "vitest";
import { selectHomeJob } from "@/native/src/player/homePlayback";
import { makePlayAll } from "@/native/src/player/playAll";

const items3 = [
  { id: "r1", src: "r1.wav", title: "R1" },
  { id: "r2", src: "r2.wav", title: "R2" },
  { id: "r3", src: "r3.wav", title: "R3" },
];

function makePA(items: typeof items3) {
  return makePlayAll({
    save: async (name) => `gap:${name}`,
    load: async () => items,
    bell: async () => false,
  });
}

describe("fix/757: selectHomeJob — mode 'off' routes through the full queue", () => {
  it("mode 'off' hero mid-list: total equals recordings count", async () => {
    const pa = makePA(items3);
    const heroIdx = items3.findIndex((m) => m.id === "r2"); // 1
    const job = selectHomeJob("off", heroIdx, items3, pa.job, (prevId) => pa.jobFrom(prevId));
    expect(job).not.toBeNull();
    const p = await job!.prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).total).toBe(3);
  });

  it("mode 'off' hero at index 0: uses allJob, total equals recordings count", async () => {
    const pa = makePA(items3);
    const heroIdx = items3.findIndex((m) => m.id === "r1"); // 0
    const job = selectHomeJob("off", heroIdx, items3, pa.job, (prevId) => pa.jobFrom(prevId));
    expect(job).not.toBeNull();
    const p = await job!.prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).total).toBe(3);
  });

  it("mode 'all' hero mid-list: total equals recordings count (no regression)", async () => {
    const pa = makePA(items3);
    const heroIdx = items3.findIndex((m) => m.id === "r2"); // 1
    const job = selectHomeJob("all", heroIdx, items3, pa.job, (prevId) => pa.jobFrom(prevId));
    expect(job).not.toBeNull();
    const p = await job!.prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).total).toBe(3);
  });

  it("mode 'one' returns null so caller handles single-item loop", () => {
    const pa = makePA(items3);
    const job = selectHomeJob("one", 0, items3, pa.job, (prevId) => pa.jobFrom(prevId));
    expect(job).toBeNull();
  });

  it("mode 'off' queue starts from hero, not the beginning", async () => {
    const pa = makePA(items3);
    // Hero is r2 (idx 1). jobFrom(r1.id) starts from the item after r1 → r2.
    const heroIdx = 1;
    const job = selectHomeJob("off", heroIdx, items3, pa.job, (prevId) => pa.jobFrom(prevId));
    const p = await job!.prepare();
    expect(p).not.toBeNull();
    // at(0) should be r2 (the hero), not r1.
    expect(p!.at(0).itemId).toBe("r2");
  });

  it("mode 'off' prepared result has loop: false (plays queue once, not forever)", async () => {
    const pa = makePA(items3);
    const job = selectHomeJob("off", 0, items3, pa.job, (prevId) => pa.jobFrom(prevId));
    const p = await job!.prepare();
    expect(p).not.toBeNull();
    expect(p!.loop).toBe(false);
  });

  it("mode 'all' prepared result has loop: true (loops the queue)", async () => {
    const pa = makePA(items3);
    const job = selectHomeJob("all", 0, items3, pa.job, (prevId) => pa.jobFrom(prevId));
    const p = await job!.prepare();
    expect(p).not.toBeNull();
    expect(p!.loop).toBe(true);
  });
});
