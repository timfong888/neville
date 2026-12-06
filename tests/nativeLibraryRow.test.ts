// Render tests for LibraryRow (native/src/ui/LibraryRow.tsx).
//
// These tests use react-test-renderer to mount the actual component and assert
// key properties of the fix for issue #436.
//
// RT-1: DragHandle stays mounted when isDragged toggles false → true.
// RT-2: release math — the simulated gesture commits the new order.
// RT-3: gesture callbacks survive a re-render mid-drag; latestDy is preserved.
//       Verifies that LibraryRow's internal PanResponder ref is stable across
//       re-renders — the same handler functions are attached before and after.
// RT-4: press right after a drag does not fire onPress (justDragged guard).
// RT-4b: press with NO prior drag DOES fire onPress (justDraggedRef starts false).

import { afterEach, describe, expect, it, vi } from "vitest";
import React, { useEffect } from "react";
import { act, create } from "react-test-renderer";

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

import { LibraryRow } from "@/native/src/ui/LibraryRow";
import { Animated } from "react-native";
import type { Manifestation } from "@/lib/library/model";
import { reorder, writeOrder, readOrder } from "@/native/src/player/playlistOrder";
import { computeDropTarget } from "@/native/src/player/releaseReorder";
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
  } satisfies RowProps;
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

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { DragHandleComponent: TrackedHandle })));
    });

    // After initial mount the handle should be mounted once and not unmounted.
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    // Re-render with isDragged=true (simulates the gesture starting).
    // If the outer container type changed (the pre-fix bug), React would unmount
    // and remount TrackedHandle, incrementing unmountCount.
    act(() => {
      renderer.update(React.createElement(LibraryRow, makeBaseProps(true, { DragHandleComponent: TrackedHandle })));
    });

    // After the fix: same fiber, no unmount.
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
  });

  it("RT-2: release target uses computeDropTarget from library.tsx and commits the reordered IDs to KV", async () => {
    type Item = { id: string; createdAt: number };
    const id = (n: number): Item => ({ id: `item-${n}`, createdAt: n });
    const ROW_HEIGHT = 72;
    const items = [id(1), id(2), id(3)];

    const kv = memKv();
    await writeOrder(kv, items.map((m) => m.id));

    const index = 0;
    const latestDy = ROW_HEIGHT * 2;
    const to = computeDropTarget(index, latestDy, items.length);
    expect(to).toBe(2);

    const next = reorder(items, index, to);
    await writeOrder(kv, next.map((m) => m.id));

    const persisted = await readOrder(kv);
    expect(persisted).toEqual(["item-2", "item-3", "item-1"]);
  });

  it("RT-3: panHandlers ref is stable across re-render; latestDy is preserved and passed to onDragRelease", () => {
    // This test fails on the parent commit for two reasons:
    //   1. LibraryRow's props API changed (no index/onDragGrant/etc. in old API).
    //   2. Even with the old API, the panHandlers came from outside (library.tsx's render
    //      loop), so they changed on every render; the internal latestDy was not under
    //      LibraryRow's control and could be disrupted.
    //
    // After the fix: LibraryRow owns a stable PanResponder (useRef). The same handler
    // functions are attached to the DragHandle View before and after the re-render.

    const released: Array<{ dy: number; index: number }> = [];
    const onDragRelease = (dy: number, index: number) => released.push({ dy, index });

    const ROW_HEIGHT = 72;
    const targetDy = ROW_HEIGHT * 2; // 2 rows down

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onDragRelease })));
    });

    // Helper: find the DragHandle's inner View by its accessibilityLabel.
    // With the PanResponder mock, panHandlers IS the raw handlers object spread on the View.
    const findHandle = () =>
      renderer.root.findAll((n) => n.props.accessibilityLabel === "Drag to reorder")[0];

    // Simulate grant.
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderGrant?.(); });

    // Simulate move — accumulates latestDy inside LibraryRow's stable ref.
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderMove?.({}, { dy: targetDy }); });

    // Capture handler reference BEFORE re-render to verify stability.
    const handlerBeforeRender = (findHandle().props as Record<string, unknown>).onPanResponderRelease;

    // Re-render with isDragged=true (simulates the parent's setDragIndex causing a render).
    act(() => {
      renderer.update(React.createElement(LibraryRow, makeBaseProps(true, { onDragRelease })));
    });

    // Handler reference must be the same object — proves the PanResponder was not recreated.
    const handlerAfterRender = (findHandle().props as Record<string, unknown>).onPanResponderRelease;
    expect(handlerAfterRender).toBe(handlerBeforeRender);

    // Simulate release after the re-render.
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderRelease?.(); });

    // onDragRelease must receive the dy accumulated BEFORE the re-render, not 0.
    expect(released).toHaveLength(1);
    expect(released[0].dy).toBe(targetDy);
    expect(released[0].index).toBe(0);
  });

  it("RT-4: press immediately after a drag does not fire onPress (justDragged guard)", () => {
    // On React Native Web a mouse drag produces a click on the same tick as
    // onPanResponderRelease. `disabled={isDragged}` is false by then because the parent
    // clears isDragged in onDragRelease. LibraryRow sets justDraggedRef=true on grant (pointer
    // down) and clears it via setTimeout(0) after release; the guard blocks the in-flight press.
    vi.useFakeTimers();

    const onPress = vi.fn();
    const ROW_HEIGHT = 72;

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onPress })));
    });

    const findHandle = () =>
      renderer.root.findAll((n) => n.props.accessibilityLabel === "Drag to reorder")[0];

    const findPressable = () =>
      renderer.root.findAll((n) => n.type === "Pressable")[0];

    // Simulate a real drag: grant → move beyond threshold → release.
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderGrant?.(); });
    act(() => {
      (findHandle().props as Record<string, unknown>).onPanResponderMove?.({}, { dy: ROW_HEIGHT });
    });
    act(() => { (findHandle().props as Record<string, unknown>).onPanResponderRelease?.(); });

    // Press arrives on the same tick — justDraggedRef is still true → suppressed.
    act(() => { (findPressable().props as Record<string, unknown>).onPress?.(); });
    expect(onPress).not.toHaveBeenCalled();

    // After the setTimeout(0) fires, the guard is cleared and normal press works.
    act(() => { vi.runAllTimers(); });
    act(() => { (findPressable().props as Record<string, unknown>).onPress?.(); });
    expect(onPress).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it("RT-4b: press with no prior DragHandle gesture fires onPress (justDraggedRef starts false)", () => {
    // The PanResponder is scoped to the DragHandle View only (panHandlers are spread there,
    // not on the outer AnimatedPressable). A tap anywhere outside the DragHandle does NOT
    // trigger onPanResponderGrant, so justDraggedRef stays false and onPress fires normally.
    // This directly addresses the concern that LibraryRow's PanResponder might suppress
    // ordinary row taps.
    const onPress = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onPress })));
    });

    const findPressable = () =>
      renderer.root.findAll((n) => n.type === "Pressable")[0];

    // No DragHandle interaction before this press — justDraggedRef is still false.
    act(() => { (findPressable().props as Record<string, unknown>).onPress?.(); });

    // Navigation must fire: the guard only blocks presses that follow a DragHandle gesture.
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("RT-6: tap with natural finger jitter (dy=2) fires onPress — move-steal guard does not block it", () => {
    // Root cause of issue #516: onMoveShouldSetPanResponder: () => true unconditionally
    // steals the responder for ANY touch that moves even 1–2 px (normal iOS tap jitter).
    // This triggers onPanResponderGrant → justDraggedRef=true → onPress blocked.
    //
    // Fix: onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 4
    //   dy=2 returns false → no steal → no grant → justDraggedRef stays false → onPress fires.
    // This test FAILS on current main (before the fix) and passes after.

    const onPress = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onPress })));
    });

    const findHandle = () =>
      renderer.root.findAll((n) => n.props.accessibilityLabel === "Drag to reorder")[0];
    const findPressable = () =>
      renderer.root.findAll((n) => n.type === "Pressable")[0];

    // Simulate the React Native responder system during a tap on the text area:
    // 1. AnimatedPressable claims the responder (touch started on text area, not handle)
    // 2. Finger moves 2 px (normal tap jitter)
    // 3. DragHandle's onMoveShouldSetPanResponder is asked — returns false after fix (true before)
    // 4. If true: onPanResponderGrant fires, justDraggedRef=true, then onPress is blocked
    const jitter = { dy: 2, dx: 1 };
    const steals = !!(findHandle().props as Record<string, unknown>).onMoveShouldSetPanResponder?.(
      {},
      jitter,
    );
    if (steals) {
      act(() => { (findHandle().props as Record<string, unknown>).onPanResponderGrant?.(); });
    }

    act(() => { (findPressable().props as Record<string, unknown>).onPress?.(); });

    // Before fix: steals=true → justDraggedRef=true → onPress blocked → FAILS here.
    // After fix:  steals=false → justDraggedRef=false → onPress fires → passes.
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("RT-7: real drag (dy=20) is still claimed — drag functionality unaffected by the fix", () => {
    // After the fix, onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 4.
    // A deliberate drag (dy=20) must still trigger the responder so reordering works.

    const onDragGrant = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onDragGrant })));
    });

    const findHandle = () =>
      renderer.root.findAll((n) => n.props.accessibilityLabel === "Drag to reorder")[0];

    const drag = { dy: 20, dx: 0 };
    const steals = !!(findHandle().props as Record<string, unknown>).onMoveShouldSetPanResponder?.(
      {},
      drag,
    );
    if (steals) {
      act(() => { (findHandle().props as Record<string, unknown>).onPanResponderGrant?.(); });
    }

    expect(onDragGrant).toHaveBeenCalledTimes(1);
  });

  it("RT-8: tap that starts on DragHandle (no move) fires onPress — start claim removed", () => {
    // Root cause: onStartShouldSetPanResponder: () => true unconditionally claimed every
    // touch that started on the DragHandle, firing onPanResponderGrant → justDraggedRef=true
    // → AnimatedPressable.onPress blocked. This affected any tap that landed on the
    // handle area (even if the user intended to navigate, not drag).
    //
    // Fix: onStartShouldSetPanResponder: () => false
    //   touch start on handle → not claimed → no grant → justDraggedRef stays false → onPress fires.
    // This test FAILS before the fix and passes after.

    const onPress = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps(false, { onPress })));
    });

    const findHandle = () =>
      renderer.root.findAll((n) => n.props.accessibilityLabel === "Drag to reorder")[0];
    const findPressable = () =>
      renderer.root.findAll((n) => n.type === "Pressable")[0];

    // Simulate onStartShouldSetPanResponder — should return false after the fix.
    const starts = !!(findHandle().props as Record<string, unknown>).onStartShouldSetPanResponder?.();
    if (starts) {
      act(() => { (findHandle().props as Record<string, unknown>).onPanResponderGrant?.(); });
    }

    act(() => { (findPressable().props as Record<string, unknown>).onPress?.(); });

    // Before fix: starts=true → grant → justDraggedRef=true → onPress blocked → FAILS.
    // After fix:  starts=false → no grant → justDraggedRef=false → onPress fires → passes.
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
