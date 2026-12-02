// Regression tests for issue #436: "Release reorder" does not commit the new order.
//
// Root cause: library.tsx used isDragged to toggle the entire row between two different
// View trees (Animated.View vs Link > Pressable). React Native unmounts the DragHandle's
// native node when that outer container changes, which terminates the active gesture
// responder. onPanResponderTerminate resets latestDyRef.current to 0, so the subsequent
// onPanResponderRelease computes to === index and never calls writeOrder/setSavedOrder.
//
// Fix: always render Animated.View as the outer container; only toggle the text area
// (isDragged ? View : Link > Pressable). DragHandle stays at the same native-node
// position throughout the gesture.
//
// AT-1: full drag commit — grant → moves → release writes the new order to KV.
// AT-2: gesture-terminate mid-drag (latestDy reset to 0) → no spurious commit.
// AT-3: drag to same position is a no-op.
// AT-4: order persists across a simulated reload (readOrder after writeOrder).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyOrder, reorder, readOrder, writeOrder } from "@/native/src/player/playlistOrder";
import type { KV } from "@/native/src/seams/kv.types";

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
const ROW_HEIGHT = 72; // matches the constant in library.tsx

// Encodes the exact logic from onPanResponderRelease.
function simulateRelease(items: Item[], index: number, latestDy: number) {
  const to = Math.max(0, Math.min(items.length - 1, Math.round(index + latestDy / ROW_HEIGHT)));
  if (to === index) return null; // no-op
  return { to, next: reorder(items, index, to) };
}

describe("AT-436: release-reorder", () => {
  it("AT-1: full drag — 2 rows down commits new order to KV and to applyOrder", async () => {
    const kv = memKv();
    const items = [id(1), id(2), id(3)];
    await writeOrder(kv, items.map((x) => x.id));

    // Simulate: grant (latestDy=0) → move to 1 row → move to 2 rows → release
    const latestDy = ROW_HEIGHT * 2; // 2 rows down
    const result = simulateRelease(items, 0, latestDy);
    expect(result).not.toBeNull();
    expect(result!.to).toBe(2);

    const ids = result!.next.map((m) => m.id);
    await writeOrder(kv, ids);

    const persisted = await readOrder(kv);
    expect(persisted).toEqual(["item-2", "item-3", "item-1"]);
    expect(applyOrder(items, persisted).map((x) => x.id)).toEqual(["item-2", "item-3", "item-1"]);
  });

  it("AT-2: terminate mid-drag (latestDy reset to 0) does not commit a spurious reorder", async () => {
    // Before the fix, onPanResponderTerminate fired when the DragHandle View unmounted,
    // resetting latestDyRef.current to 0. The subsequent release would compute to===index
    // and silently do nothing — the user's intended reorder was lost.
    const kv = memKv();
    const items = [id(1), id(2), id(3)];
    await writeOrder(kv, items.map((x) => x.id));

    // latestDy = 0 (what terminate would have produced before the fix)
    const latestDy = 0;
    const result = simulateRelease(items, 1, latestDy);
    expect(result).toBeNull(); // to === index → no commit

    // Order unchanged
    const persisted = await readOrder(kv);
    expect(persisted).toEqual(["item-1", "item-2", "item-3"]);
  });

  it("AT-3: drag to the same slot is a no-op", async () => {
    const kv = memKv();
    const items = [id(1), id(2), id(3)];
    await writeOrder(kv, items.map((x) => x.id));

    // Small dy that rounds back to the same index
    const result = simulateRelease(items, 1, 10); // 10px < 0.5 × ROW_HEIGHT
    expect(result).toBeNull();

    expect(await readOrder(kv)).toEqual(["item-1", "item-2", "item-3"]);
  });

  it("AT-4: committed order survives a simulated reload (readOrder → applyOrder)", async () => {
    const kv = memKv();
    const items = [id(1), id(2), id(3)];

    // Drag item-3 (index 2) to the top (index 0)
    const latestDy = -(ROW_HEIGHT * 2); // 2 rows up
    const result = simulateRelease(items, 2, latestDy);
    expect(result).not.toBeNull();
    expect(result!.to).toBe(0);

    await writeOrder(kv, result!.next.map((m) => m.id));

    // Simulate reload: fresh readOrder → applyOrder
    const reloaded = await readOrder(kv);
    const displayed = applyOrder(items, reloaded);
    expect(displayed.map((x) => x.id)).toEqual(["item-3", "item-1", "item-2"]);
  });

  it("AT-5: structural — DragHandle is outside the isDragged ternary, Animated.View is the unconditional outer container", () => {
    // Regression guard for the outer-container bug in issue #436.
    // Old code toggled the entire row between Animated.View (dragging) and Link/Pressable
    // (rest) via {isDragged ? ...}. When isDragged changed, React Native unmounted DragHandle's
    // native node, terminating the gesture responder. The fix always renders Animated.View as
    // the outer container and only toggles the text area, keeping DragHandle mounted throughout.
    //
    // Guard 1 catches duplicated DragHandle across both branches (old code).
    // Guard 2 catches Animated.View moved inside the isDragged branch (old code).
    // Both guards pass only when DragHandle is a sibling after the closed ternary.

    const src = readFileSync(
      fileURLToPath(new URL("../native/app/(tabs)/library.tsx", import.meta.url)),
      "utf-8",
    );

    // Guard 1: exactly one <DragHandle invocation.
    // The buggy code duplicated it inside each branch of the isDragged ternary.
    const dragHandleCount = (src.match(/<DragHandle/g) ?? []).length;
    expect(dragHandleCount).toBe(1);

    // Guard 2: <Animated.View appears as the outer wrapper BEFORE {isDragged ?,
    // not inside it. In the buggy code, <Animated.View was the first branch of isDragged ?,
    // so its last occurrence before <DragHandle came AFTER {isDragged ?.
    const dragIdx = src.indexOf("<DragHandle");
    const animIdx = src.lastIndexOf("<Animated.View", dragIdx);
    const condIdx = src.lastIndexOf("{isDragged ?", dragIdx);
    expect(animIdx).toBeGreaterThan(0); // sanity: outer Animated.View exists
    expect(condIdx).toBeGreaterThan(0); // sanity: isDragged ternary exists
    // Animated.View must precede the ternary (outer wrapper, not a branch of it).
    expect(animIdx).toBeLessThan(condIdx);
  });
});
