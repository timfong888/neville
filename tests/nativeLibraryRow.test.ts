// Render tests for LibraryRow (native/src/ui/LibraryRow.tsx).
//
// RT-1: dragHandle slot is rendered at the row's right edge.
// RT-2: pressing the row calls onPress.
// RT-3: VoiceOver move-up action calls onMoveUp; move-down calls onMoveDown.

import { describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

vi.mock("react-native", () => ({
  Animated: {
    Value: class {
      setValue(_n: number) {}
    },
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

vi.mock("@/lib/script", () => ({
  displayTitle: (t: string) => t ?? "Untitled",
}));

type RowProps = Parameters<typeof LibraryRow>[0];

function makeBaseProps(overrides?: Partial<RowProps>): RowProps {
  return {
    m: mockM,
    isPlaying: false,
    isPaused: false,
    onPress: vi.fn(),
    onMoveUp: vi.fn(),
    onMoveDown: vi.fn(),
    ...overrides,
  };
}

describe("LibraryRow render tests", () => {
  it("RT-1: dragHandle slot is rendered when provided", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, makeBaseProps({
          dragHandle: React.createElement("View", { testID: "drag-handle-slot" }),
        })),
      );
    });

    const slots = renderer.root.findAll((n) => n.props.testID === "drag-handle-slot");
    expect(slots).toHaveLength(1);
  });

  it("RT-2: pressing the row calls onPress", () => {
    const onPress = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps({ onPress })));
    });

    const pressable = renderer.root.findAll((n) => n.type === "Pressable")[0];
    act(() => { (pressable.props as Record<string, unknown>).onPress?.(); });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("RT-3: VoiceOver moveUp action calls onMoveUp", () => {
    const onMoveUp = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps({ onMoveUp })));
    });

    const pressable = renderer.root.findAll((n) => n.type === "Pressable")[0];
    act(() => {
      (pressable.props as Record<string, unknown>).onAccessibilityAction?.({
        nativeEvent: { actionName: "moveUp" },
      });
    });
    expect(onMoveUp).toHaveBeenCalledTimes(1);
  });

  it("RT-3b: VoiceOver moveDown action calls onMoveDown", () => {
    const onMoveDown = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps({ onMoveDown })));
    });

    const pressable = renderer.root.findAll((n) => n.type === "Pressable")[0];
    act(() => {
      (pressable.props as Record<string, unknown>).onAccessibilityAction?.({
        nativeEvent: { actionName: "moveDown" },
      });
    });
    expect(onMoveDown).toHaveBeenCalledTimes(1);
  });
});
