// Regression tests for issue #436: "Release reorder" does not commit the new order.
//
// AT-1: mount real LibraryRow → grant → move → re-render mid-drag → release writes correct order to KV.
// AT-2: a press immediately after a drag is suppressed by the justDragged guard (web regression).
// AT-5: structural — DragHandle appears once and AnimatedPressable is the unconditional outer container.
//
// All three tests fail on the parent commit:
//   - AT-1 and AT-2 fail because @/native/src/ui/LibraryRow and @/native/src/ui/DragHandle did not exist.
//   - If they did exist: AT-1 fails because latestDy resets mid-drag (the #436 bug).
//   - If they did exist: AT-2 fails because there is no justDragged guard and onPress always fires.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";
import { reorder, readOrder, writeOrder } from "@/native/src/player/playlistOrder";
import type { KV } from "@/native/src/seams/kv.types";

// vi.mock is hoisted: react-native must be mocked BEFORE LibraryRow is imported,
// because LibraryRow calls Animated.createAnimatedComponent and PanResponder.create
// at module load time / in the first render.
vi.mock("react-native", () => ({
  Animated: {
    Value: class {
      setValue(_n: number) {}
    },
    // createAnimatedComponent(C) → C lets AnimatedPressable behave as Pressable in tests.
    createAnimatedComponent: <T>(C: T): T => C,
    View: "AnimatedView",
    timing: () => ({ start: (_cb?: () => void) => { _cb?.(); } }),
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({}),
  },
  // PanResponder.create returns panHandlers as the raw handlers object so tests
  // can find them by prop name on the DragHandle's inner View element.
  PanResponder: {
    create: (handlers: unknown) => ({ panHandlers: handlers }),
  },
  View: "View",
  Pressable: "Pressable",
  Text: "Text",
  StyleSheet: { create: <T>(s: T): T => s },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: {
    OS: "ios",
    select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default,
  },
}));

// Importing DragHandle from the extracted file is intentional: if DragHandle.tsx does not
// exist (parent commit), this import throws and every test in this file fails, keeping it
// as a structural regression guard against reverting the fix.
import { DragHandle } from "@/native/src/ui/DragHandle";
import { LibraryRow } from "@/native/src/ui/LibraryRow";
import { Animated } from "react-native";
import type { Manifestation } from "@/lib/library/model";

const mockM: Manifestation = {
  id: "m1",
  title: "Test title",
  want: "Test want",
  firstName: "Test",
  lines: ["line1"],
  voiceId: "v1",
  voiceName: "Voice",
  hasAudio: false,
  createdAt: 1000,
  updatedAt: 2000,
};

function memKv(): KV {
  const store = new Map<string, string>();
  return {
    get: async (key) => store.get(key) ?? null,
    set: async (key, value) => { store.set(key, value); return true; },
    remove: async (key) => void store.delete(key),
  };
}

type RowProps = Parameters<typeof LibraryRow>[0];

function makeBaseProps(isDragged: boolean, overrides?: Partial<RowProps>): RowProps {
  const AnimatedValue = (Animated as unknown as { Value: new (n: number) => { setValue(n: number): void } }).Value;
  return {
    m: mockM,
    isDragged,
    isPlaying: false,
    isPaused: false,
    isInsertTarget: false,
    dragOffset: new AnimatedValue(0) as unknown as import("react-native").Animated.Value,
    index: 0,
    onDragGrant: vi.fn(),
    onDragMove: vi.fn(),
    onDragRelease: vi.fn(),
    onDragTerminate: vi.fn(),
    onPress: vi.fn(),
    onMoveUp: vi.fn(),
    onMoveDown: vi.fn(),
    ...overrides,
  };
}

const ROW_HEIGHT = 72;

describe("AT-436: release-reorder render tests", () => {
  it("AT-1: grant → move → re-render mid-drag → release writes correct order to KV", async () => {
    const kv = memKv();
    type Item = { id: string; createdAt: number };
    const item = (n: number): Item => ({ id: `item-${n}`, createdAt: n });
    const items = [item(1), item(2), item(3)];
    await writeOrder(kv, items.map((x) => x.id));

    const targetDy = ROW_HEIGHT * 2; // 2 rows down
    const released: { dy: number; index: number }[] = [];
    let writePromise: Promise<void> | null = null;

    const onDragRelease = (dy: number, index: number) => {
      released.push({ dy, index });
      const len = items.length;
      const to = Math.max(0, Math.min(len - 1, Math.round(index + dy / ROW_HEIGHT)));
      if (to !== index) {
        const next = reorder(items, index, to);
        writePromise = writeOrder(kv, next.map((m) => m.id));
      }
    };

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onDragRelease })));
    });

    // findHandle locates the DragHandle View by its accessibilityLabel.
    // With the PanResponder mock, panHandlers IS the raw handlers object spread on the View.
    const findHandle = () =>
      renderer.root.findAll((n) => n.props.accessibilityLabel === "Drag to reorder")[0];

    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderGrant?.(); });
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderMove?.({}, { dy: targetDy }); });

    // Re-render mid-drag (parent calls setDragIndex → isDragged=true).
    // On the parent commit the outer container changed type here, unmounting DragHandle
    // and terminating the gesture, which reset latestDy to 0 (the #436 bug).
    act(() => {
      renderer.update(React.createElement(LibraryRow, makeBaseProps(true, { onDragRelease })));
    });

    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderRelease?.(); });

    // onDragRelease must receive the accumulated dy, not 0
    expect(released).toHaveLength(1);
    expect(released[0].dy).toBe(targetDy);
    expect(released[0].index).toBe(0);

    // KV must reflect the reordered list
    if (writePromise) await writePromise;
    const persisted = await readOrder(kv);
    expect(persisted).toEqual(["item-2", "item-3", "item-1"]);
  });

  it("AT-2: a press right after a drag is suppressed by the justDragged guard", () => {
    vi.useFakeTimers();

    const onPress = vi.fn();

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onPress })));
    });

    const findHandle = () =>
      renderer.root.findAll((n) => n.props.accessibilityLabel === "Drag to reorder")[0];
    // AnimatedPressable = Animated.createAnimatedComponent(Pressable) = Pressable (string) in test
    const findPressable = () =>
      renderer.root.findAll((n) => n.type === "Pressable")[0];

    // Grant + move beyond the threshold → justDragged becomes true
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderGrant?.(); });
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderMove?.({}, { dy: ROW_HEIGHT }); });
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderRelease?.(); });
    // setTimeout(() => { justDraggedRef.current = false; }, 0) is now pending

    // Simulate the DOM click that react-native-web fires synchronously after mouseup
    act(() => { (findPressable().props as Record<string, unknown>).onPress?.(); });
    expect(onPress).not.toHaveBeenCalled(); // justDragged blocked it

    // After the timer fires, the guard clears
    act(() => { vi.runAllTimers(); });

    // Next tap fires normally
    act(() => { (findPressable().props as Record<string, unknown>).onPress?.(); });
    expect(onPress).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it("AT-5: structural — DragHandle appears once and AnimatedPressable is the unconditional outer container", () => {
    // DragHandle being importable from @/native/src/ui/DragHandle is itself a regression guard:
    // the file was created as part of the #436 fix. If it does not exist (parent commit), the
    // import at the top of this file throws and all tests in this file fail.
    expect(typeof DragHandle).toBe("function");

    const src = readFileSync(
      fileURLToPath(new URL("../native/src/ui/LibraryRow.tsx", import.meta.url)),
      "utf-8",
    );

    // Guard 1: exactly one <DragHandleComponent in LibraryRow.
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
    expect(animIdx).toBeLessThan(condIdx); // AnimatedPressable must precede the ternary
  });
});
