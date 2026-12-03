// Render tests for LibraryRow (native/src/ui/LibraryRow.tsx).
//
// These tests use react-test-renderer to mount the actual component and assert
// that the DragHandleComponent's React fiber is never unmounted when isDragged
// toggles. They fail on the parent commit because LibraryRow.tsx did not exist
// before the issue-#436 fix.
//
// RT-1: DragHandle stays mounted when isDragged changes false → true.
// RT-2: release math — the simulated gesture commits the new order.

import { describe, expect, it, vi } from "vitest";
import React, { useEffect } from "react";
import { act, create } from "react-test-renderer";

// vi.mock is hoisted: react-native must be mocked BEFORE LibraryRow is imported,
// because LibraryRow calls Animated.createAnimatedComponent at module load time.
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

import { LibraryRow } from "@/native/src/ui/LibraryRow";
import { Animated } from "react-native";
import type { Manifestation } from "@/lib/library/model";
import { reorder, writeOrder, readOrder } from "@/native/src/player/playlistOrder";
import type { KV } from "@/native/src/seams/kv.types";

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

describe("RT-436: LibraryRow render — DragHandle node stability", () => {
  it("RT-1: DragHandle stays mounted when isDragged toggles false → true", () => {
    let mountCount = 0;
    let unmountCount = 0;

    function TrackedHandle({ panHandlers }: { panHandlers: object }) {
      useEffect(() => {
        mountCount++;
        return () => { unmountCount++; };
      }, []);
      return React.createElement("View", { ...panHandlers, accessibilityLabel: "Drag to reorder" });
    }

    // Animated.Value from the mock
    const AnimatedValue = (Animated as unknown as { Value: new (n: number) => { setValue(n: number): void } }).Value;
    const dragOffset = new AnimatedValue(0);

    const makeProps = (isDragged: boolean) => ({
      m: mockM,
      isDragged,
      isPlaying: false,
      isPaused: false,
      isInsertTarget: false,
      dragOffset: dragOffset as unknown as import("react-native").Animated.Value,
      panHandlers: {},
      onPress: () => {},
      onMoveUp: () => {},
      onMoveDown: () => {},
      DragHandleComponent: TrackedHandle,
    });

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeProps(false)));
    });

    // After initial mount the handle should be mounted once and not unmounted.
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    // Re-render with isDragged=true (simulates the gesture starting).
    // If the outer container type changed (the pre-fix bug), React would unmount
    // and remount TrackedHandle, incrementing unmountCount.
    act(() => {
      renderer.update(React.createElement(LibraryRow, makeProps(true)));
    });

    // After the fix: same fiber, no unmount.
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
  });

  it("RT-2: simulated release commits the reordered IDs to KV", async () => {
    type Item = { id: string; createdAt: number };
    const id = (n: number): Item => ({ id: `item-${n}`, createdAt: n });
    const ROW_HEIGHT = 72;
    const items = [id(1), id(2), id(3)];

    const kv = memKv();
    await writeOrder(kv, items.map((m) => m.id));

    // Simulate the makePanResponder release logic from library.tsx:
    const index = 0;
    const latestDy = ROW_HEIGHT * 2; // drag 2 rows down
    const to = Math.max(0, Math.min(items.length - 1, Math.round(index + latestDy / ROW_HEIGHT)));
    expect(to).toBe(2);

    const next = reorder(items, index, to);
    await writeOrder(kv, next.map((m) => m.id));

    const persisted = await readOrder(kv);
    expect(persisted).toEqual(["item-2", "item-3", "item-1"]);
  });
});
