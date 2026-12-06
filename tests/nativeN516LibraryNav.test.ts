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

// expo-router from library.tsx resolves to native/node_modules/expo-router.
// Target the resolved path so the mock intercepts the same module instance.
vi.mock(
  "../native/node_modules/expo-router/build/index.js",
  () => ({
    useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
    useFocusEffect: (_fn: unknown) => {},
  }),
);

// react-native is aliased to tests/stubs/react-native.ts for ESM imports, but
// CJS requires inside node_modules bypass the alias. vi.mock overrides both.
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
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
  Modal: () => null,
  ScrollView: "ScrollView",
  Alert: { alert: () => {} },
}));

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

vi.mock("@/lib/script", () => ({
  displayTitle: (t: string) => t ?? "Untitled",
  neutralScript: () => [""],
  scriptLines: () => [],
  toYouStatement: (s: string) => s,
  linesFromText: (t: string) => t.split("\n"),
}));

vi.mock("@/native/src/player/bellStore", () => ({
  useBell: () => false,
  setBell: vi.fn(),
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
}));

vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({
    id: null,
    status: "idle",
    note: "",
    title: "",
    position: 0,
    total: 0,
    loop: false,
    route: "/library",
  }),
  nowPlaying: { play: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn() },
  playAll: {
    job: {
      prepare: async () => null,
      at: (i: number) => ({ title: "", position: i, total: 0 }),
    },
    jobFixed: () => ({ prepare: async () => null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
    idAtClipIndex: () => null,
  },
}));

vi.mock("@/native/src/player/sessionStore", () => ({
  DEFAULT_SESSION_MODE: "until-stopped",
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
  makeSessionStore: () => ({
    readMode: async () => "until-stopped",
    readTarget: async () => 10,
    writeMode: vi.fn(),
    writeTarget: vi.fn(),
  }),
}));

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

vi.mock("@/native/src/player/releaseReorder", () => ({
  computeDropTarget: (index: number) => index,
  ROW_HEIGHT: 72,
}));

vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));

// Screen renders its children so the list is accessible to findAll.
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));

vi.mock("@/native/src/theme", () => ({
  colors: {
    bg: "#000",
    text: "#fff",
    card: "#111",
    line: "#222",
    accent: "#00f",
    muted: "#888",
    warn: "#f00",
  },
  darkColors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.6)", accentFaint: "rgba(124,92,252,0.15)", appleBg: "#fff", appleInk: "#000" },
  lightColors: { bg: "#fff", text: "#000", card: "#fff", line: "#ccc", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.4)", accentFaint: "rgba(108,70,255,0.12)", appleBg: "#fff", appleInk: "#000" },
  darkGradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  lightGradients: { background: ["#fff", "#fff"], action: ["#00f", "#00f"], hero: ["#fff", "#fff"], danger: ["#fff", "#fff"] },
  gradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4, xl: 20 },
  type: { body: {}, muted: {} },
}));

// Keep LibraryRow real — the whole point is to verify the onPress wiring.
import LibraryScreen from "@/native/app/(tabs)/library";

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
