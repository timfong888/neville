// Tests for #812: Home repeat button cycles off → all → one → off.
import { homeLoop, parseLoop, loopQueue, type LoopMode, LOOP_MODES } from "../player/loop";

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
