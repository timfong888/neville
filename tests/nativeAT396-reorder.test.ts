// Acceptance tests for issue 396: reorder playlist by dragging the three-bars handle.
// Requires `npm ci --prefix native` (Expo modules and its tsconfig).
// Runs in the "native" Vitest project (tests/native*.test.ts).
// AT-1: drag row 3 to position 1; list shows the new order; restart; order is the same.
// AT-2: Play all after a reorder plays in the new order (covered via applyOrder → copies.ts).
// AT-3: reorder while playing – current recording is not interrupted (order is applied on next build).
// AT-4: VoiceOver move actions change the order (reorder() function powers the accessibility actions).
// AT-5 (web): same persistence path – writeOrder/readOrder use the same KV interface on both platforms.

import { describe, expect, it } from "vitest";
import { applyOrder, reorder, readOrder, writeOrder, ORDER_KEY } from "@/native/src/player/playlistOrder";
import type { KV } from "@/native/src/seams/kv.types";

// Minimal in-memory KV for tests (no native deps)
function memKv(): KV {
  const store = new Map<string, string>();
  return {
    get: async (key) => store.get(key) ?? null,
    set: async (key, value) => { store.set(key, value); return true; },
    remove: async (key) => void store.delete(key),
  };
}

type Item = { id: string; createdAt: number };
const id = (n: number): Item => ({ id: `item-${n}`, createdAt: n });

describe("applyOrder", () => {
  it("returns newest-first when no saved order", () => {
    const items = [id(1), id(3), id(2)];
    expect(applyOrder(items, []).map((x) => x.id)).toEqual(["item-3", "item-2", "item-1"]);
  });

  it("AT-1: saved order is applied and survives a 'restart' (re-read from KV)", async () => {
    // Simulate: 3 items in newest-first default, then drag item-1 to position 0.
    const items = [id(1), id(2), id(3)];
    const kv = memKv();
    // User drags to order: [item-1, item-3, item-2]
    const newOrder = ["item-1", "item-3", "item-2"];
    await writeOrder(kv, newOrder);

    // "Restart": read back from KV and apply
    const saved = await readOrder(kv);
    const displayed = applyOrder(items, saved);
    expect(displayed.map((x) => x.id)).toEqual(["item-1", "item-3", "item-2"]);
  });

  it("new items (not in saved order) appear first, newest-first", () => {
    const saved = ["item-1", "item-2"];
    const items = [id(1), id(2), id(5)]; // item-5 is new
    const result = applyOrder(items, saved);
    expect(result[0].id).toBe("item-5"); // new item first
    expect(result.slice(1).map((x) => x.id)).toEqual(["item-1", "item-2"]);
  });

  it("items deleted from library are silently absent from the result", () => {
    // saved order references item-99 which is no longer in items
    const saved = ["item-99", "item-1", "item-2"];
    const items = [id(1), id(2)];
    const result = applyOrder(items, saved);
    expect(result.map((x) => x.id)).toEqual(["item-1", "item-2"]);
  });

  it("AT-5 (web): readOrder returns [] for a fresh KV, and the saved order round-trips", async () => {
    const kv = memKv();
    expect(await readOrder(kv)).toEqual([]);
    await writeOrder(kv, ["a", "b", "c"]);
    expect(await readOrder(kv)).toEqual(["a", "b", "c"]);
  });
});

describe("reorder", () => {
  it("AT-4: move an item down one position (VoiceOver 'Move down' action)", () => {
    const items = [id(1), id(2), id(3)];
    const result = reorder(items, 0, 1);
    expect(result.map((x) => x.id)).toEqual(["item-2", "item-1", "item-3"]);
  });

  it("AT-4: move an item up one position (VoiceOver 'Move up' action)", () => {
    const items = [id(1), id(2), id(3)];
    const result = reorder(items, 2, 1);
    expect(result.map((x) => x.id)).toEqual(["item-1", "item-3", "item-2"]);
  });

  it("AT-1 drag scenario: row 3 (index 2) moves to position 1 (index 0)", () => {
    const items = [id(1), id(2), id(3)];
    const result = reorder(items, 2, 0);
    expect(result.map((x) => x.id)).toEqual(["item-3", "item-1", "item-2"]);
  });

  it("is a no-op when from === to", () => {
    const items = [id(1), id(2), id(3)];
    expect(reorder(items, 1, 1)).toEqual(items);
  });

  it("is a no-op when indices are out of range", () => {
    const items = [id(1), id(2)];
    expect(reorder(items, -1, 0)).toEqual(items);
    expect(reorder(items, 0, 5)).toEqual(items);
  });
});

describe("writeOrder / readOrder", () => {
  it("persists to KV using the expected key", async () => {
    const kv = memKv();
    await writeOrder(kv, ["x", "y"]);
    // Verify the raw key is correct (the kv.ts stores it here)
    const raw = await kv.get(ORDER_KEY);
    expect(JSON.parse(raw!)).toEqual(["x", "y"]);
  });

  it("AT-3: reorder while playing – applying a new order does not throw when items list is unchanged", () => {
    // The play session holds its own copy of clips; the new order is applied on the
    // next buildFrom call. This test verifies applyOrder is safe to call at any time.
    const items = [id(1), id(2), id(3)];
    expect(() => applyOrder(items, ["item-2", "item-1", "item-3"])).not.toThrow();
  });

  it("AT-2: applyOrder with a saved sequence produces items in that exact sequence", () => {
    const items = [id(1), id(2), id(3)];
    const after = applyOrder(items, ["item-3", "item-1", "item-2"]);
    expect(after.map((x) => x.id)).toEqual(["item-3", "item-1", "item-2"]);
  });

  it("readOrder is tolerant of corrupted KV data", async () => {
    const kv = memKv();
    await kv.set(ORDER_KEY, "{not json}");
    expect(await readOrder(kv)).toEqual([]);
    await kv.set(ORDER_KEY, '"a string"');
    expect(await readOrder(kv)).toEqual([]);
    await kv.set(ORDER_KEY, "[1, 2, 3]");
    expect(await readOrder(kv)).toEqual([]); // non-string entries are filtered
  });
});
