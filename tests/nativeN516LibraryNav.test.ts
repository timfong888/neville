// N516 regression: Library row tap must call router.navigate('/library/<id>'),
// not router.push. In Expo Router 58, push fires a PUSH action that tab
// navigators don't handle (they expect NAVIGATE); navigate fires NAVIGATE which
// correctly selects the hidden library/[id] tab screen.
//
// RT-5: tapping a row calls router.navigate('/library/<id>'), not router.push

import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

// vi.hoisted runs before all vi.mock factories — the only way to share a spy
// between a mock factory (which runs at hoist time) and the test body.
const { mockNavigate, mockPush } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockPush: vi.fn(),
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
  useFocusEffect: (_fn: unknown) => {},
}));

// react-native is aliased to tests/stubs/react-native.ts for ESM imports, but
// CJS requires inside node_modules bypass the alias. vi.mock overrides both.
vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);

const mockM = {
  id: "m1",
  title: "Test title",
  want: "Test want",
  firstName: "Test",
  lines: ["line1"],
  voiceId: "v1",
  voiceName: "Voice",
  hasAudio: true,
  createdAt: 1000,
  updatedAt: 2000,
};

vi.mock("@/lib/script", async () => (await import("./helpers/native-screen-mocks")).libScriptMock);

vi.mock("@/native/src/player/bellStore", () => ({
  useBell: () => false,
  setBell: vi.fn(),
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
}));

vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).nowPlayingStoreMock);
vi.mock("@/native/src/player/sessionStore", async () => (await import("./helpers/native-screen-mocks")).sessionStoreMock);

vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: async () => null, set: async () => true, remove: async () => {} },
}));

vi.mock("@/native/src/seams/useLibrary", () => ({
  useLibrary: () => ({
    lib: { manifestations: [mockM] },
    ready: true,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock("@/native/src/player/playlistOrder", () => ({
  applyOrder: (items: unknown[]) => items,
  readOrder: async () => [],
  reorder: (items: unknown[], from: number, to: number) => {
    const r = [...items];
    const [item] = r.splice(from, 1);
    r.splice(to, 0, item);
    return r;
  },
  writeOrder: async () => {},
}));

vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/DragHandle", () => ({ DragHandle: "View" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));

// Screen renders its children so the list is accessible to findAll.
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));

vi.mock("@/native/src/theme", () => ({
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00" },
  darkColors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.6)", accentFaint: "rgba(124,92,252,0.15)", appleBg: "#fff", appleInk: "#000" },
  lightColors: { bg: "#fff", text: "#000", card: "#fff", line: "#ccc", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.4)", accentFaint: "rgba(108,70,255,0.12)", appleBg: "#fff", appleInk: "#000" },
  darkGradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  lightGradients: { background: ["#fff", "#fff"], action: ["#00f", "#00f"], hero: ["#fff", "#fff"], danger: ["#fff", "#fff"] },
  gradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4, xl: 20 },
  type: { body: {}, muted: {} },
}));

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
// SortableList is intentionally NOT mocked — the real SortableList.native.tsx
// calls renderRow for each item, which is required for LibraryRow to appear in
// the tree so we can verify the onPress wiring.

// Keep LibraryRow real — the whole point is to verify the onPress wiring.
import LibraryScreen from "@/native/app/(tabs)/index";

describe("N516: Library row navigation", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockPush.mockReset();
  });

  it("RT-5: tapping a row calls router.navigate('/library/<id>'), not router.push", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryScreen));
    });

    // LibraryRow's AnimatedPressable renders as "Pressable" with accessibilityRole="link".
    // Session-mode chip Pressables don't have this role.
    const rows = renderer.root.findAll(
      (n) =>
        n.type === "Pressable" &&
        n.props.accessibilityRole === "link" &&
        typeof n.props.onPress === "function",
    );
    expect(rows.length).toBeGreaterThan(0);

    act(() => {
      rows[0].props.onPress();
    });

    // navigate must be called — it fires NAVIGATE, which Tabs navigators handle.
    expect(mockNavigate).toHaveBeenCalledWith("/library/m1");
    // push must NOT be called — it fires PUSH, which Tabs navigators ignore.
    expect(mockPush).not.toHaveBeenCalledWith("/library/m1");
  });
});
