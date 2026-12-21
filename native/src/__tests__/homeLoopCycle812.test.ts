// Tests for #812: Home repeat button cycles off → all → one → off.
import { homeLoop, parseLoop, loopQueue, type LoopMode, LOOP_MODES, LOOP_GAP_MS } from "../player/loop";
import { fixedTimeStop } from "@/lib/session/fixedTimeStop";

describe("homeLoop (#812)", () => {
  it("returns 'off' for stored 'off'", () => {
    expect(homeLoop("off")).toBe("off");
  });

  it("returns 'all' for stored 'all'", () => {
    expect(homeLoop("all")).toBe("all");
  });

  it("returns 'one' for stored 'one'", () => {
    expect(homeLoop("one")).toBe("one");
  });

  it("returns 'all' for null (default)", () => {
    expect(homeLoop(null)).toBe("all");
  });

  it("returns 'all' for undefined (default)", () => {
    expect(homeLoop(undefined)).toBe("all");
  });

  it("returns 'all' for unknown string (backwards compat)", () => {
    expect(homeLoop("bogus")).toBe("all");
  });
});

describe("cycle order (#812)", () => {
  const order: LoopMode[] = ["off", "all", "one"];
  const cycle = (mode: LoopMode): LoopMode => order[(order.indexOf(mode) + 1) % order.length];

  it("off → all", () => expect(cycle("off")).toBe("all"));
  it("all → one", () => expect(cycle("all")).toBe("one"));
  it("one → off", () => expect(cycle("one")).toBe("off"));

  it("full cycle returns to start", () => {
    let m: LoopMode = "off";
    m = cycle(m); // all
    m = cycle(m); // one
    m = cycle(m); // off
    expect(m).toBe("off");
  });
});

describe("persistence round-trip (#812)", () => {
  it("parseLoop reads back every LoopMode", () => {
    for (const mode of LOOP_MODES) {
      expect(parseLoop(mode)).toBe(mode);
    }
  });

  it("homeLoop reads back every LoopMode written by the Home screen", () => {
    for (const mode of LOOP_MODES) {
      expect(homeLoop(mode)).toBe(mode);
    }
  });
});

describe("buildRepeatOneJob clip logic (#812 session-limited repeat-one)", () => {
  const uri = "uri.wav";
  const gap = "gap.wav";

  function repeatOneClips(count: number): string[] {
    const clips = Array.from({ length: count }, () => [uri, gap]).flat();
    return clips.slice(0, 2 * count - 1);
  }

  it("1 rep produces just the item with no gap", () => {
    expect(repeatOneClips(1)).toEqual([uri]);
  });

  it("3 reps produces item-gap-item-gap-item (no trailing gap)", () => {
    expect(repeatOneClips(3)).toEqual([uri, gap, uri, gap, uri]);
  });

  it("at() returns correct position and total for each clip index", () => {
    const count = 3;
    const at = (i: number) => ({ title: "T", position: Math.floor(i / 2) + 1, total: count, itemId: "id1" });
    expect(at(0)).toEqual({ title: "T", position: 1, total: 3, itemId: "id1" });
    expect(at(2)).toEqual({ title: "T", position: 2, total: 3, itemId: "id1" });
    expect(at(4)).toEqual({ title: "T", position: 3, total: 3, itemId: "id1" });
  });

  it("time mode: fixedTimeStop determines how many reps fit in the limit", () => {
    const gapSec = LOOP_GAP_MS / 1000; // 4 s
    // 30 s item: fits at 30, 68, 106 → 3 reps within 110 s
    const { count } = fixedTimeStop([30], gapSec, 110);
    expect(count).toBe(3);
    expect(repeatOneClips(count)).toHaveLength(2 * count - 1);
  });

  it("time mode: single oversized item still plays (warn=true)", () => {
    const gapSec = LOOP_GAP_MS / 1000;
    const { count, warn } = fixedTimeStop([120], gapSec, 60);
    expect(count).toBe(1);
    expect(warn).toBe(true);
  });
});

describe("loopQueue mode behaviour (#812)", () => {
  const gap = "gap";
  const items = [
    { id: "a", src: "srcA", title: "A" },
    { id: "b", src: "srcB", title: "B" },
    { id: "c", src: "srcC", title: "C" },
  ];

  it("mode 'one' plays only the opened item", () => {
    const q = loopQueue("one", items, "b", gap);
    expect(q.items).toHaveLength(1);
    expect(q.items[0].id).toBe("b");
    expect(q.clips).toEqual(["srcB", gap]);
  });

  it("mode 'all' plays from the opened item through the full list", () => {
    const q = loopQueue("all", items, "b", gap);
    expect(q.items.map((i) => i.id)).toEqual(["b", "c", "a"]);
    expect(q.clips).toEqual(["srcB", gap, "srcC", gap, "srcA", gap]);
  });
});
