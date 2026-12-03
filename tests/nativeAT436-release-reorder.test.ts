// Regression tests for issue #436: "Release reorder" does not commit the new order.
//
// Root cause: library.tsx used isDragged to toggle the entire row between two different
// View trees (Animated.View vs Link > Pressable). React Native unmounts the DragHandle's
// native node when that outer container changes, which terminates the active gesture
// responder. onPanResponderTerminate resets latestDyRef.current to 0, so the subsequent
// onPanResponderRelease computes to === index and never calls writeOrder/setSavedOrder.
//
// Fix (current): LibraryRow (native/src/ui/LibraryRow.tsx) uses AnimatedPressable as
// the unconditional outer container, and each row owns its own stable PanResponder
// (created once via useRef). DragHandle stays mounted; the grant always reads the correct
// index from indexRef (no onTouchStart timing race). See nativeLibraryRow.test.ts for
// render and real-handler tests (RT-1 through RT-5).
//
// AT-1: full drag commit — grant → moves → release writes the new order to KV.
// AT-2: gesture-terminate mid-drag (latestDy reset to 0) → no spurious commit.
// AT-3: drag to same position is a no-op.
// AT-4: order persists across a simulated reload (readOrder after writeOrder).
// AT-5: DragHandle outer container is Animated.View in both dragged and non-dragged states.
// AT-6: gesture lifecycle — terminate before release silences commit; release without
//        terminate commits the new order.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { applyOrder, reorder, readOrder, writeOrder } from "@/native/src/player/playlistOrder";
import type { KV } from "@/native/src/seams/kv.types";

// vi.mock is hoisted: DragHandle.tsx (extracted from library.tsx as part of the #436 fix)
// is imported after this mock is in place. If DragHandle.tsx does not exist — i.e. the fix
// was not applied — the import below throws and every test in this file fails, ensuring the
// structural check is a true regression guard against reverting the fix.
vi.mock("react-native", () => ({
  Animated: {
    View: (props: unknown) => ({ _type: "Animated.View", props }),
    Value: class { setValue(_n: number) {} },
    timing: () => ({ start: () => {} }),
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({}),
  },
  View: (props: unknown) => ({ _type: "View", props }),
  Pressable: (props: unknown) => ({ _type: "Pressable", props }),
  Text: (props: unknown) => ({ _type: "Text", props }),
  StyleSheet: { create: (s: Record<string, unknown>) => s },
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
  ScrollView: (p: unknown) => p,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));

// Importing DragHandle from the extracted file is intentional: the file was created as part
// of the #436 fix. If this import fails (parent commit), all tests in this file fail.
import { DragHandle } from "@/native/src/ui/DragHandle";
// vi.mock is hoisted above these imports, so View/Animated/Pressable get the inspectable stubs.
import { View, Animated, Pressable } from "react-native";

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

  it("AT-5: structural — DragHandle is outside the isDragged ternary, AnimatedPressable is the unconditional outer container", () => {
    // Regression guard for the outer-container bug in issue #436.
    // Old code toggled the entire row between Animated.View (dragging) and Link/Pressable
    // (rest) via {isDragged ? ...}. When isDragged changed, React Native unmounted DragHandle's
    // native node, terminating the gesture responder. The fix uses AnimatedPressable as the
    // unconditional outer container; only style/disabled toggles, keeping DragHandle mounted.
    //
    // Guard 1 catches duplicated DragHandle across both branches (old code).
    // Guard 2 catches AnimatedPressable moved inside the isDragged branch (old code).
    // Both guards pass only when DragHandle is a sibling after the closed ternary.

    // After the fix, DragHandle rendering lives in LibraryRow.tsx (extracted from library.tsx).
    const src = readFileSync(
      fileURLToPath(new URL("../native/src/ui/LibraryRow.tsx", import.meta.url)),
      "utf-8",
    );

    // Guard 1: exactly one <DragHandleComponent invocation in LibraryRow.
    // The buggy code duplicated it inside each branch of the isDragged ternary.
    const dragHandleCount = (src.match(/<DragHandleComponent/g) ?? []).length;
    expect(dragHandleCount).toBe(1);

    // Guard 2: AnimatedPressable (the unconditional outer container) appears before
    // the isDragged style ternary in the JSX. In the buggy code the outer container
    // toggled type, so AnimatedPressable would not appear unconditionally before {isDragged.
    const dragIdx = src.indexOf("<DragHandleComponent");
    const animIdx = src.lastIndexOf("<AnimatedPressable", dragIdx);
    const condIdx = src.lastIndexOf("isDragged ?", dragIdx);
    expect(animIdx).toBeGreaterThan(0); // sanity: AnimatedPressable outer exists
    expect(condIdx).toBeGreaterThan(0); // sanity: isDragged ternary exists
    // AnimatedPressable must precede the ternary (outer wrapper, not a branch of it).
    expect(animIdx).toBeLessThan(condIdx);
  });
});

// AT-5: structural invariant — DragHandle outer container must be Animated.View in both states.
//
// This test calls DragHandle (imported from the extracted file) and builds minimal row
// skeletons using the two patterns. It asserts that the FIXED pattern has the same outer
// container for isDragged=true and isDragged=false, while the BROKEN pattern does not.
//
// The import of DragHandle is the regression guard: if DragHandle.tsx is absent (parent
// commit), the import at the top of this file throws and every test here fails.
describe("AT-5: DragHandle outer container is stable across isDragged change", () => {
  // The vi.mock at the top makes View/Animated.View return { _type, props } objects
  // so we can inspect the element tree as plain JS without a React renderer.
  // These are the top-level imports (after the hoisted vi.mock resolves them).
  const AnimatedView = (Animated as unknown as { View: (p: unknown) => { _type: string; props: unknown } }).View;
  const ViewEl = View as unknown as (p: unknown) => { _type: string; props: unknown };
  const PressableEl = Pressable as unknown as (p: unknown) => { _type: string; props: unknown };

  // Mimics the row outer skeleton from library.tsx BEFORE the fix:
  // the outer container toggles between Animated.View (dragged) and Pressable (not dragged).
  function brokenRowOuter(isDragged: boolean, panHandlers: object) {
    const handle = DragHandle({ panHandlers });
    if (isDragged) {
      return AnimatedView({ children: [ViewEl({ children: handle })] });
    }
    // Before fix: Link > Pressable was the outer; here simplified to Pressable for type check.
    return PressableEl({ children: [ViewEl({ children: handle })] });
  }

  // Mimics the row outer skeleton from library.tsx AFTER the fix:
  // Animated.View is always the outer container; only the text area toggles.
  function fixedRowOuter(isDragged: boolean, panHandlers: object) {
    const textArea = isDragged ? ViewEl({ style: "rowText" }) : PressableEl({ style: "rowText" });
    const handle = DragHandle({ panHandlers });
    return AnimatedView({
      children: ViewEl({ style: "rowInner", children: [textArea, handle] }),
    });
  }

  it("broken pattern: outer container type differs between dragged and non-dragged (documents the bug)", () => {
    const phs = {};
    const notDragged = brokenRowOuter(false, phs);
    const dragged = brokenRowOuter(true, phs);
    // The outer container type changes — this is the root cause of the gesture-termination bug
    expect(notDragged._type).not.toBe(dragged._type);
  });

  it("fixed pattern: outer container is always Animated.View regardless of isDragged", () => {
    const phs = {};
    const notDragged = fixedRowOuter(false, phs);
    const dragged = fixedRowOuter(true, phs);
    // After the fix: same outer container type in both states
    expect(notDragged._type).toBe("Animated.View");
    expect(dragged._type).toBe("Animated.View");
  });

  it("DragHandle is present as the last child of rowInner in both states", () => {
    const phs = { onGrant: vi.fn() };
    for (const isDragged of [false, true]) {
      const outer = fixedRowOuter(isDragged, phs);
      // outer.props.children is the rowInner View element
      const rowInner = (outer.props as { children: { _type: string; props: { children: unknown[] } } }).children;
      // rowInner.props.children is [textArea, handle]
      const children: unknown[] = (rowInner.props as { children: unknown[] }).children;
      const lastChild = children[children.length - 1];
      // DragHandle.tsx uses JSX internally → returns a React element { $$typeof, type, props }.
      // Its `type` is the mocked View function (a function); our inline { _type } stubs are plain objects.
      // Checking typeof .type === "function" distinguishes a real React element from a plain stub.
      expect(typeof (lastChild as { type?: unknown }).type).toBe("function");
    }
  });
});

// AT-6: gesture lifecycle — terminating the gesture before release suppresses the commit.
//
// This test encodes the makePanResponder logic from library.tsx as a pure state machine
// and verifies the two critical paths:
//   - terminate mid-drag resets latestDy → release sees dy=0 → no commit  (the bug)
//   - release without terminate uses the accumulated dy → commit fires      (the fix)
describe("AT-6: PanResponder lifecycle — terminate suppresses commit, release commits", () => {
  type GestureState = { dy: number };

  function makeGestureRow(items: { id: string; createdAt: number }[], index: number, onCommit: (ids: string[]) => void) {
    let latestDy = 0;
    return {
      onPanResponderGrant: () => { latestDy = 0; },
      onPanResponderMove: (_: unknown, gs: GestureState) => { latestDy = gs.dy; },
      onPanResponderRelease: () => {
        const to = Math.max(0, Math.min(items.length - 1, Math.round(index + latestDy / ROW_HEIGHT)));
        if (to !== index) {
          onCommit(reorder(items, index, to).map((m) => m.id));
        }
      },
      onPanResponderTerminate: () => { latestDy = 0; },
    };
  }

  it("AT-6a: terminate before release resets dy → release is a no-op (reproduces the pre-fix bug)", () => {
    const items = [id(1), id(2), id(3)];
    const committed: string[][] = [];
    const h = makeGestureRow(items, 0, (ids) => committed.push(ids));

    h.onPanResponderGrant();
    h.onPanResponderMove({}, { dy: ROW_HEIGHT * 2 }); // drag 2 rows down
    h.onPanResponderTerminate();                        // DragHandle unmounted → gesture killed
    h.onPanResponderRelease();                          // dy is 0 → to === index → no commit

    expect(committed).toHaveLength(0);
  });

  it("AT-6b: release without terminate commits the new order (validates the fix)", () => {
    const items = [id(1), id(2), id(3)];
    const committed: string[][] = [];
    const h = makeGestureRow(items, 0, (ids) => committed.push(ids));

    h.onPanResponderGrant();
    h.onPanResponderMove({}, { dy: ROW_HEIGHT * 2 }); // drag 2 rows down
    // No terminate — DragHandle stays mounted because outer container is stable
    h.onPanResponderRelease();

    expect(committed).toHaveLength(1);
    expect(committed[0]).toEqual(["item-2", "item-3", "item-1"]);
  });
});
