import { describe, expect, it } from "vitest";
import { type PlayingState, playingItemId } from "@/lib/playingItemId";

const st = (overrides: Partial<PlayingState>): PlayingState => ({
  status: "idle", id: "", itemId: "", ...overrides,
});

describe("playingItemId", () => {
  it("returns null when idle", () => {
    expect(playingItemId(st({}))).toBeNull();
    expect(playingItemId(st({ status: "idle", id: "a", itemId: "a" }))).toBeNull();
    expect(playingItemId(st({ status: "idle", id: "all", itemId: "a" }))).toBeNull();
  });

  it("returns the item id for a single item playing", () => {
    expect(playingItemId(st({ status: "playing", id: "a", itemId: "" }))).toBe("a");
    expect(playingItemId(st({ status: "playing", id: "d", itemId: "" }))).toBe("d");
  });

  it("keeps the id while stopped-mid on a single item", () => {
    expect(playingItemId(st({ status: "stopped-mid", id: "c", itemId: "" }))).toBe("c");
  });

  it("returns the id while preparing a single item", () => {
    expect(playingItemId(st({ status: "preparing", id: "a", itemId: "" }))).toBe("a");
  });

  describe("Play all (id === 'all')", () => {
    it("returns itemId while playing", () => {
      expect(playingItemId(st({ status: "playing", id: "all", itemId: "a" }))).toBe("a");
      expect(playingItemId(st({ status: "playing", id: "all", itemId: "c" }))).toBe("c");
    });

    it("returns itemId while stopped-mid", () => {
      expect(playingItemId(st({ status: "stopped-mid", id: "all", itemId: "a" }))).toBe("a");
      expect(playingItemId(st({ status: "stopped-mid", id: "all", itemId: "c" }))).toBe("c");
    });

    it("returns null when itemId is empty (e.g. during preparing)", () => {
      expect(playingItemId(st({ status: "preparing", id: "all", itemId: "" }))).toBeNull();
    });

    it("matches the item set alongside title regardless of library reorder", () => {
      // If a reorder or prefetch rebuilt the queue with a different starting item,
      // playingItemId still returns the value that was set by the playing session's at().
      expect(playingItemId(st({ status: "playing", id: "all", itemId: "b" }))).toBe("b");
    });
  });
});
