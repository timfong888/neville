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
// (created once via useState lazy init). DragHandle stays mounted; the grant always
// reads the correct index from indexRef (no onTouchStart timing race).
// See nativeLibraryRow.test.ts for render and real-handler tests (RT-1 through RT-4).
//
// AT-5: DragHandle outer container is AnimatedPressable in both dragged and non-dragged states.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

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

describe("AT-5: DragHandle outer container is stable across isDragged change", () => {
  // The vi.mock at the top makes View/Animated.View return { _type, props } objects
  // so we can inspect the element tree as plain JS without a React renderer.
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

  it("AT-5: structural — AnimatedPressable is the unconditional outer container in LibraryRow source", () => {
    // Regression guard for the outer-container bug in issue #436.
    // Old code toggled the entire row between Animated.View (dragging) and Link/Pressable
    // (rest) via {isDragged ? ...}. When isDragged changed, React Native unmounted DragHandle's
    // native node, terminating the gesture responder. The fix uses AnimatedPressable as the
    // unconditional outer container; only style/disabled toggles, keeping DragHandle mounted.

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
