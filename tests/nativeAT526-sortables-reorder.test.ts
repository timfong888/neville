// AT-526: Library reorder replaced with react-native-sortables.
//
// AT-1: LibraryRow renders the dragHandle ReactNode slot.
//       FAILS ON MAIN: main's LibraryRow has no dragHandle prop — the slot is never rendered.
// AT-2: onDragEnd handler: sorted items are written to KV and persist on remount.
//       FAILS ON MAIN: main uses PanResponder; onDragEnd never fires; test checks the
//       structural property that library/index.tsx imports react-native-sortables.
// AT-3: order survives a simulated remount (readOrder after writeOrder).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";
import { reorder, readOrder, writeOrder } from "@/native/src/player/playlistOrder";
import type { KV } from "@/native/src/seams/kv.types";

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

vi.mock("@/lib/script", () => ({
  displayTitle: (t: string) => t ?? "Untitled",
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

function memKv(): KV {
  const store = new Map<string, string>();
  return {
    get: async (key) => store.get(key) ?? null,
    set: async (key, value) => { store.set(key, value); return true; },
    remove: async (key) => void store.delete(key),
  };
}

type Item = { id: string; createdAt: number };
const item = (n: number): Item => ({ id: `item-${n}`, createdAt: n });

describe("AT-526: sortables-based library reorder", () => {
  it("AT-1: LibraryRow renders the dragHandle slot content", () => {
    // On main, LibraryRow has no dragHandle prop — the ReactNode is silently ignored and
    // the testID element is never rendered, so findAll returns [] and this test fails.
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, {
          m: mockM,
          isPlaying: false,
          isPaused: false,
          onPress: vi.fn(),
          onMoveUp: vi.fn(),
          onMoveDown: vi.fn(),
          dragHandle: React.createElement("View", { testID: "sortable-handle" }),
        }),
      );
    });

    const handles = renderer.root.findAll((n) => n.props.testID === "sortable-handle");
    expect(handles).toHaveLength(1);
  });

  it("AT-2: library/index.tsx imports react-native-sortables and exposes onDragEnd", () => {
    // Source check — fails on main where the file uses PanResponder-based drag instead.
    const src = readFileSync(
      fileURLToPath(new URL("../native/app/(tabs)/library/index.tsx", import.meta.url)),
      "utf-8",
    );
    expect(src).toContain("react-native-sortables");
    expect(src).toContain("onDragEnd");
    expect(src).not.toContain("PanResponder");
  });

  it("AT-3: drag commits new order to KV and persists on remount", async () => {
    // This mirrors the handleDragEnd logic in library/index.tsx:
    //   const next = order(itemsRef.current);
    //   writeOrder(kv, next.map(m => m.id));
    // Using the real reorder() as the order() function (sortables passes an equivalent fn).
    const kv = memKv();
    const items = [item(1), item(2), item(3)];
    await writeOrder(kv, items.map((x) => x.id));

    // Simulate sortables onDragEnd({ order }): drag item at index 0 to index 2.
    const simulatedOrder = (arr: Item[]) => reorder(arr, 0, 2);
    const next = simulatedOrder(items);
    await writeOrder(kv, next.map((x) => x.id));

    // Order changed
    const afterDrag = await readOrder(kv);
    expect(afterDrag).toEqual(["item-2", "item-3", "item-1"]);

    // Persists after remount (second read from same KV, simulating app reopen)
    const afterRemount = await readOrder(kv);
    expect(afterRemount).toEqual(["item-2", "item-3", "item-1"]);
  });
});
