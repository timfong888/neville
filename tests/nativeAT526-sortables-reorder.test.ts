// AT-526: Library reorder replaced with react-native-sortables.
//
// AT-1: LibraryRow renders the dragHandle ReactNode slot.
//       FAILS ON MAIN: main's LibraryRow has no dragHandle prop — the slot is never rendered.
// AT-2: onDragEnd handler: sorted items are written to KV and persist on remount.
//       FAILS ON MAIN: main uses PanResponder; onDragEnd never fires; test checks the
//       structural property that library/index.tsx imports react-native-sortables.
// AT-3: order survives a simulated remount (readOrder after writeOrder).
// AT-4: invoking Sortable.Flex onDragEnd (through the rendered component) commits new
//       order to KV — proves the gesture callback path is wired, not just the data layer.
//       FAILS ON MAIN: Sortable.Flex wasn't used (PanResponder was), so onDragEnd never fired.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";
import { reorder, readOrder, writeOrder } from "@/native/src/player/playlistOrder";
import type { KV } from "@/native/src/seams/kv.types";

// kv spy — used by AT-4 to verify writeOrder is called via handleDragEnd in LibraryScreen.
const { kvSpy, screenItems } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const kvSpy = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (_key: string, _value: string) => { store.set(_key, _value); return true as const; }),
    remove: vi.fn(async (key: string) => void store.delete(key)),
  };
  const screenItems = [
    { id: "ma", title: "A", want: "W", firstName: "F", lines: ["l"], voiceId: "v1", voiceName: "V", hasAudio: false, createdAt: 2, updatedAt: 2 },
    { id: "mb", title: "B", want: "W", firstName: "F", lines: ["l"], voiceId: "v1", voiceName: "V", hasAudio: false, createdAt: 1, updatedAt: 1 },
  ];
  return { kvSpy, screenItems };
});

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("@/lib/script", async () => (await import("./helpers/native-screen-mocks")).libScriptMock);

// Mocks for LibraryScreen (AT-4)
vi.mock("@/native/src/seams/kv", () => ({ kv: kvSpy }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }),
  useFocusEffect: () => {},
}));
vi.mock("@/native/src/player/bellStore", () => ({ useBell: () => false, setBell: vi.fn() }));
vi.mock("@/native/src/player/musicStore", () => ({ MUSIC_ENABLED: false }));
vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).nowPlayingStoreMock);
vi.mock("@/native/src/player/sessionStore", async () => (await import("./helpers/native-screen-mocks")).sessionStoreMock);
vi.mock("@/native/src/seams/useLibrary", () => ({
  useLibrary: () => ({ lib: { manifestations: screenItems }, ready: true, error: null, reload: vi.fn() }),
}));
vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/DragHandle", () => ({ DragHandle: "View" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);

vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
vi.mock("@/native/src/seams/audio", () => ({ audio: { configure: vi.fn(() => Promise.resolve()), duration: vi.fn(() => Promise.resolve(0)), save: vi.fn(() => Promise.resolve("")) } }));
vi.mock("@/native/src/seams/library", () => ({ library: { audioUri: vi.fn(() => Promise.resolve(null)) } }));
vi.mock("@/native/src/player/homePlayback", () => ({ selectHomeJob: vi.fn(() => null) }));
vi.mock("@/native/src/player/loop", () => ({ LOOP_GAP_MS: 4000, LOOP_KEY: "nvn_loop", parseLoop: (v: unknown) => v ?? "off", makeLoopStore: () => ({ read: vi.fn(() => Promise.resolve("off")), write: vi.fn() }), loopQueue: vi.fn(() => ({ clips: [] })), playerGapName: vi.fn(() => "gap.wav") }));
vi.mock("@/native/src/player/streakStore", () => ({ streakStore: { read: vi.fn(() => Promise.resolve({ days: 0, todayDone: false })) } }));
vi.mock("@/native/src/homeHero", () => ({ selectHeroItem: (ms: unknown[]) => ms[0] ?? null }));
vi.mock("@/lib/waitingQuotes", () => ({ QUOTES: [{ text: "Q", durationMs: 5000 }], nextQuote: (s: unknown) => ({ quote: { text: "Q2", durationMs: 5000 }, nextState: s }), emptyQuoteState: () => ({}) }));
vi.mock("@/lib/quoteStyle", () => ({ FADE_MS: 300, QUOTE_WRAP_HEIGHT: 80, QUOTE_LINE_HEIGHT: 20 }));
vi.mock("@/lib/quoteCycle", () => ({ startQuoteCycle: vi.fn(() => () => {}) }));
vi.mock("@/lib/playerQueue", () => ({ gapClip: vi.fn(() => new Uint8Array()) }));
vi.mock("@/lib/playingItemId", () => ({ playingItemId: () => null }));

import { LibraryRow } from "@/native/src/ui/LibraryRow";
import LibraryScreen from "@/native/app/(tabs)/index";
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

  it("AT-2: sortables drag is wired — SortableList.native uses react-native-sortables, home index exposes onDragEnd via SortableList", () => {
    // After refactor, react-native-sortables lives in SortableList.native.tsx (not index).
    // app/(tabs)/index.tsx uses <SortableList> and passes onDragEnd down.
    // Fails on main where PanResponder was used instead of sortables for drag-to-reorder.
    const sortableListSrc = readFileSync(
      fileURLToPath(new URL("../native/src/ui/SortableList.native.tsx", import.meta.url)),
      "utf-8",
    );
    expect(sortableListSrc).toContain("react-native-sortables");
    expect(sortableListSrc).not.toContain("PanResponder");

    const indexSrc = readFileSync(
      fileURLToPath(new URL("../native/app/(tabs)/index.tsx", import.meta.url)),
      "utf-8",
    );
    expect(indexSrc).toContain("onDragEnd");
    expect(indexSrc).toContain("SortableList");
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

describe("AT-526 AT-4: Sortable.Flex onDragEnd wiring", () => {
  beforeEach(() => {
    kvSpy.set.mockClear();
    kvSpy.get.mockClear();
  });

  it("AT-4: invoking Sortable.Flex onDragEnd commits new order to KV (not bypassing the callback)", async () => {
    // Renders LibraryScreen and invokes the onDragEnd prop on the Sortable.Flex node
    // (stubbed as "View" in vitest.config.ts) — proving handleDragEnd is wired to
    // writeOrder(kv, ...) on the real KV seam, not just the data-layer functions in isolation.
    //
    // screenItems: [ma(createdAt:2), mb(createdAt:1)]
    // applyOrder with [] savedOrder → sorted newest-first → [ma, mb]
    // onDragEnd({ order: reorder(arr, 0, 1) }) → [mb, ma]
    // Expected: kv.set(ORDER_KEY, '["mb","ma"]')
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(React.createElement(LibraryScreen));
    });

    // Sortable.Flex is stubbed as "View"; find the View that carries the onDragEnd prop.
    const sortableFlexNode = renderer.root.findAll(
      (n) => n.type === "View" && typeof n.props.onDragEnd === "function",
    )[0];
    expect(sortableFlexNode).toBeDefined();

    // Invoke onDragEnd as sortables would: an { order } fn that reorders the items array.
    await act(async () => {
      (sortableFlexNode.props as { onDragEnd: (arg: { order: (arr: Manifestation[]) => Manifestation[] }) => void })
        .onDragEnd({ order: (arr: Manifestation[]) => reorder(arr, 0, 1) });
    });

    // writeOrder(kv, ["mb", "ma"]) → kv.set(ORDER_KEY, '["mb","ma"]')
    expect(kvSpy.set).toHaveBeenCalledWith(
      expect.any(String),
      JSON.stringify(["mb", "ma"]),
    );
  });

  it("AT-4b: onDragEnd with no-op order does NOT write KV (guard against spurious reset)", async () => {
    // A drop that doesn't move a row must not write KV or reset playAll.
    // identity order fn: returns items in same order.
    let renderer!: ReturnType<typeof create>;
    await act(async () => {
      renderer = create(React.createElement(LibraryScreen));
    });

    const sortableFlexNode = renderer.root.findAll(
      (n) => n.type === "View" && typeof n.props.onDragEnd === "function",
    )[0];
    expect(sortableFlexNode).toBeDefined();

    await act(async () => {
      (sortableFlexNode.props as { onDragEnd: (arg: { order: (arr: Manifestation[]) => Manifestation[] }) => void })
        .onDragEnd({ order: (arr: Manifestation[]) => arr });
    });

    expect(kvSpy.set).not.toHaveBeenCalled();
  });
});
