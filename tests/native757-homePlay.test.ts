// Regression tests for #757: mode "off" plays full queue with music, not a single clip.
//
// Root cause (PR 739): playItemWithMode only sent mode "all" through playAll.jobFrom.
// Mode "off" (the default) fell through to a one-clip path with music: false and total: 1.
// Fix routes both "off" and "all" through selectHomeJob for the full queue.
//
// These tests fail on main (selectHomeJob does not exist) and pass with the fix.

import { describe, expect, it, vi } from "vitest";
import { selectHomeJob } from "@/native/src/player/homePlayback";
import { onLibraryChange } from "@/native/src/player/libraryChange";
import { makePlayAll } from "@/native/src/player/playAll";
import type { LoopMode } from "@/native/src/player/loop";
import type { NowPlayingState } from "@/native/src/player/nowPlaying";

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

function makeJob(pa: ReturnType<typeof makePA>, mode: LoopMode, heroIdx: number) {
  return selectHomeJob(mode, heroIdx, items3, pa.job, (prevId) => pa.jobFrom(prevId));
}

function idleState(overrides: Partial<NowPlayingState> = {}): NowPlayingState {
  return { status: "idle", id: "", title: "", route: "", index: 0, position: 0, total: 0, loop: false, note: "", progress: 0, itemId: "", ...overrides };
}

describe("fix/757: selectHomeJob — full queue routing and loop semantics", () => {
  it("mode 'off' hero mid-list: total equals recordings count", async () => {
    const p = await makeJob(makePA(items3), "off", 1)!.prepare();
    expect(p!.at(0).total).toBe(3);
  });

  it("mode 'off' hero at index 0: uses allJob, total equals recordings count", async () => {
    const p = await makeJob(makePA(items3), "off", 0)!.prepare();
    expect(p!.at(0).total).toBe(3);
  });

  it("mode 'all' hero mid-list: total equals recordings count (no regression)", async () => {
    const p = await makeJob(makePA(items3), "all", 1)!.prepare();
    expect(p!.at(0).total).toBe(3);
  });

  it("mode 'one' returns null so caller handles single-item loop", () => {
    expect(makeJob(makePA(items3), "one", 0)).toBeNull();
  });

  it("mode 'off' queue starts from hero, not the beginning", async () => {
    const p = await makeJob(makePA(items3), "off", 1)!.prepare(); // hero is r2 (idx 1)
    expect(p!.at(0).itemId).toBe("r2");
  });

  it("mode 'off' prepared result has loop: false (plays queue once, not forever)", async () => {
    const p = await makeJob(makePA(items3), "off", 0)!.prepare();
    expect(p!.loop).toBe(false);
  });

  it("mode 'all' prepared result has loop: true (loops the queue)", async () => {
    const p = await makeJob(makePA(items3), "all", 0)!.prepare();
    expect(p!.loop).toBe(true);
  });
});

describe("fix/757: onLibraryChange — off mode stops on rebuild to preserve play-once semantics", () => {
  it("active 'off' session is stopped, not rebuilt, when library changes", () => {
    const pa = makePA(items3);
    const stop = vi.fn();
    const play = vi.fn();
    const np = { state: () => idleState({ id: "all", status: "playing", itemId: "r2", loop: false }), stop, play: play as any, setItemTitle: vi.fn() };
    onLibraryChange(undefined, np, pa);
    expect(stop).toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("active 'all' session is rebuilt (not stopped) when library changes", () => {
    const pa = makePA(items3);
    const stop = vi.fn();
    const play = vi.fn();
    const np = { state: () => idleState({ id: "all", status: "playing", itemId: "r2", loop: true }), stop, play: play as any, setItemTitle: vi.fn() };
    onLibraryChange(undefined, np, pa);
    expect(play).toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
  });
});
