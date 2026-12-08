// Width tests for Library rows (issue #605).
//
// W-1: rows with very different title lengths both render at full width (rowWrap has width:"100%").
// W-2: a row with no title still renders at full width.
// W-3: Sortable.Flex container has width="fill" so the flex container spans the full list width.
// W-4: SortableList measures its container and passes an explicit pixel width to each item so
//      Sortable.Flex's absolute-position wrappers (which have no explicit width) cannot shrink-wrap
//      short titles. Fails on main where items use width:"100%" (string). A style-string check is
//      not sufficient — this test verifies an actual numeric width from onLayout.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("@/lib/script", async () => (await import("./helpers/native-screen-mocks")).libScriptMock);
vi.mock("@/native/src/ui/DragHandle", () => ({ DragHandle: "View" }));
vi.mock("@/native/src/appearanceContext", () => ({
  useTheme: () => ({
    colors: { muted: "#888", text: "#fff", border: "#222", nightRaised: "#111", violet: "#70f", accentInk: "#fff" },
    type: { h1: {}, body: {}, muted: {} },
  }),
}));

import { LibraryRow } from "@/native/src/ui/LibraryRow";
import { SortableList } from "@/native/src/ui/SortableList.native";
import type { Manifestation } from "@/lib/library/model";

function makeM(title: string): Manifestation {
  return {
    id: "m1",
    title,
    want: "",
    firstName: "",
    lines: ["line1"],
    voiceId: "v1",
    voiceName: "Voice",
    hasAudio: false,
    createdAt: 1000,
    updatedAt: 2000,
  };
}

function rootWidth(renderer: ReturnType<typeof create>): unknown {
  const root = renderer.root;
  const outerView = root.findAll((n) => n.type === "View")[0];
  const style = outerView.props.style as Record<string, unknown>;
  return style.width;
}

describe("W-605: Library rows render at full width regardless of title length", () => {
  it("W-1a: short title row has rowWrap width 100%", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, {
          m: makeM("Hi"),
          isPlaying: false,
          isPaused: false,
          onPress: vi.fn(),
          onMoveUp: vi.fn(),
          onMoveDown: vi.fn(),
        }),
      );
    });
    expect(rootWidth(renderer)).toBe("100%");
  });

  it("W-1b: long title row has rowWrap width 100%", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, {
          m: makeM("I am abundantly blessed and divinely favored in all my undertakings"),
          isPlaying: false,
          isPaused: false,
          onPress: vi.fn(),
          onMoveUp: vi.fn(),
          onMoveDown: vi.fn(),
        }),
      );
    });
    expect(rootWidth(renderer)).toBe("100%");
  });

  it("W-2: untitled row has rowWrap width 100%", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, {
          m: makeM(""),
          isPlaying: false,
          isPaused: false,
          onPress: vi.fn(),
          onMoveUp: vi.fn(),
          onMoveDown: vi.fn(),
        }),
      );
    });
    expect(rootWidth(renderer)).toBe("100%");
  });

  it("W-3: SortableList.native passes width='fill' to Sortable.Flex so the container spans the full list width", () => {
    // Without width="fill", Sortable.Flex auto-sizes to its widest item, so the
    // width:"100%" on each row wrapper resolves against content width, not the list.
    // Fails on main where this prop is absent.
    const src = readFileSync(
      fileURLToPath(new URL("../native/src/ui/SortableList.native.tsx", import.meta.url)),
      "utf-8",
    );
    expect(src).toContain('width="fill"');
  });
});

describe("W-605 layout measurement: SortableList items get an explicit pixel width from onLayout", () => {
  // Root cause (see SortableFlex.tsx in react-native-sortables): alignItems defaults to
  // 'flex-start' so items measure at intrinsic (content) width, then get positioned absolutely.
  // An absolute Animated.View has no explicit width, so width:"100%" on a child resolves against
  // that content-sized wrapper — not the list container. The fix: measure the container via
  // onLayout and assign an explicit numeric width to every item.

  it("W-4: after onLayout fires with a known container width, every item receives that width as a number, not a string", () => {
    const shortItem = makeM("Hi");
    const longItem = makeM("I am abundantly blessed and divinely favored in all my undertakings");
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(SortableList, {
          items: [shortItem, longItem],
          renderRow: (m) => React.createElement("View", { testID: `row-${m.id}` }, m.title),
          gap: 8,
          onDragStart: vi.fn(),
          onDragEnd: vi.fn(),
        }),
      );
    });

    // The outer wrapper must have an onLayout handler — it's the measurement hook.
    // On main this handler does not exist, so this assertion fails there.
    const root = renderer.root;
    const withOnLayout = root.findAll(
      (n) => n.type === "View" && typeof n.props.onLayout === "function",
    );
    expect(withOnLayout.length).toBeGreaterThan(0);
    const wrapper = withOnLayout[0];

    // Simulate the native layout engine reporting the container width.
    act(() => {
      wrapper.props.onLayout({ nativeEvent: { layout: { width: 390, height: 800, x: 0, y: 0 } } });
    });

    // Collect all item-wrapper Views (direct children of Sortable.Flex).
    // Each should carry the measured numeric width, not a percentage string.
    const itemViews = root.findAll((n) => {
      if (n.type !== "View") return false;
      const style = n.props.style as Record<string, unknown> | null | undefined;
      if (!style || !("width" in style)) return false;
      // The outer wrapper has width:"100%" — exclude it; we want the numeric ones.
      return typeof style.width === "number";
    });

    // Both items must be present and identical in width.
    expect(itemViews.length).toBe(2);
    for (const item of itemViews) {
      const w = (item.props.style as { width: unknown }).width;
      expect(w).toBe(390);
    }
  });
});
