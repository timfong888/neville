// Render tests for the dark-immersive library restyle (issue #554).
//
// RS-1: Default row renders a cover tile (testID="cover-tile") and meta text.
// RS-2: Active/playing row has violet border color from libraryTokens.lt.violet.
// RS-3: Drag handle slot is present (testID="drag-handle") on the left of the row.
// RS-5: dragHandle node stays mounted when isPlaying toggles (node stability with sortables).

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
  Image: "Image",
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
  Modal: "Modal",
  Switch: "Switch",
}));

import { LibraryRow } from "@/native/src/ui/LibraryRow";
import { lt } from "@/native/src/ui/libraryTokens";
import type { Manifestation } from "@/lib/library/model";

const mockM: Manifestation = {
  id: "m1",
  title: "Test title",
  want: "Test want",
  firstName: "Test",
  lines: ["line1", "line2"],
  voiceId: "v1",
  voiceName: "Alloy",
  hasAudio: true,
  createdAt: new Date("2024-01-15").getTime(),
  updatedAt: new Date("2024-01-15").getTime(),
  durationMinutes: 5,
};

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

describe("RS-554: Library restyle — dark immersive row", () => {
  it("RS-1: default row renders cover tile and meta text", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps()));
    });

    // Cover tile must be present
    const tiles = renderer.root.findAll((n) => n.props.testID === "cover-tile");
    expect(tiles.length).toBe(1);

    // Meta text must include voiceName, duration, and a date
    const texts = renderer.root.findAll((n) => n.type === "Text");
    const allText = texts.map((t) => String(t.props.children ?? "")).join(" ");
    expect(allText).toContain("Alloy");
    expect(allText).toContain("5 min");
  });

  it("RS-2: playing row has violet border color", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps({ isPlaying: true })));
    });

    // The pressable row should have rowPlaying style with violet border
    const pressable = renderer.root.findAll((n) => n.type === "Pressable")[0];
    const styleArr: unknown[] = Array.isArray(pressable.props.style)
      ? pressable.props.style
      : [pressable.props.style];
    const flatStyle = Object.assign({}, ...styleArr.filter(Boolean));
    expect(flatStyle.borderColor).toBe(lt.violet);
  });

  it("RS-3: drag handle slot appears before cover tile in tree order (left side)", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps()));
    });

    // findAll returns nodes in depth-first order, mirroring left-to-right layout
    const marked = renderer.root.findAll(
      (n) => n.props.testID === "drag-handle" || n.props.testID === "cover-tile",
    );
    expect(marked.length).toBeGreaterThanOrEqual(2);
    expect(marked[0].props.testID).toBe("drag-handle");
    expect(marked[1].props.testID).toBe("cover-tile");
  });

  it("RS-5: dragHandle node stays mounted when isPlaying toggles (sortables stability)", () => {
    // Verifies that the dragHandle slot does not unmount/remount when row state changes.
    // With sortables, the handle must stay stable throughout a drag so the gesture stays attached.
    let mountCount = 0;
    let unmountCount = 0;
    const { useEffect: ue } = React;

    function TrackedHandle() {
      ue(() => {
        mountCount++;
        return () => { unmountCount++; };
      }, []);
      return React.createElement("View", { accessibilityLabel: "Drag to reorder" });
    }

    const handle = React.createElement(TrackedHandle);

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryRow, makeBaseProps({ dragHandle: handle })));
    });
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    // Toggle isPlaying — the dragHandle element identity stays the same, so it must not remount.
    act(() => {
      renderer.update(React.createElement(LibraryRow, makeBaseProps({ isPlaying: true, dragHandle: handle })));
    });
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
  });
});
