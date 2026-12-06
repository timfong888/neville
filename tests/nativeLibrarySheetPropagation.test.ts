// RS-6: Regression test for PR #559 review finding P1.
// Verifies that the session-mode sheet's inner Pressable calls e.stopPropagation()
// so that tap events on chips do not bubble to the backdrop and close the sheet.

import { describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

// expo-router resolves to native/node_modules; target the resolved path directly
// (same technique used in nativeN516LibraryNav.test.ts).
vi.mock(
  "../native/node_modules/expo-router/build/index.js",
  () => ({
    useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }),
    useFocusEffect: (_fn: unknown) => {},
  }),
);

vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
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
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  View: "View",
  Pressable: "Pressable",
  Text: "Text",
  ScrollView: "ScrollView",
  Modal: "Modal",
  Switch: "Switch",
  StyleSheet: { create: <T>(s: T): T => s },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
}));

vi.mock("@/lib/playingItemId", () => ({
  playingItemId: () => null,
}));

vi.mock("@/native/src/player/bellStore", () => ({
  setBell: vi.fn(),
  useBell: () => false,
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
}));

vi.mock("@/native/src/player/nowPlayingStore", () => ({
  nowPlaying: { play: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn() },
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0 }) },
    jobFixed: () => ({ prepare: async () => null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
    idAtClipIndex: () => null,
  },
  useNowPlaying: () => ({
    id: null, status: "idle", note: "", title: "", position: 0, total: 0, index: 0, progress: 0,
  }),
}));

vi.mock("@/native/src/player/sessionStore", () => ({
  makeSessionStore: () => ({
    readMode: async () => "until-stopped",
    readTarget: async () => 3,
    writeMode: vi.fn(),
    writeTarget: vi.fn(),
  }),
  DEFAULT_SESSION_MODE: "until-stopped",
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
}));

vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: async () => null, set: async () => true, remove: async () => {} },
}));

vi.mock("@/native/src/seams/useLibrary", () => ({
  useLibrary: () => ({
    lib: {
      manifestations: [{
        id: "m1", title: "Test", want: "calm", firstName: "Test",
        lines: ["line1"], voiceId: "v1", voiceName: "Voice",
        hasAudio: true, createdAt: 1000, updatedAt: 2000,
      }],
    },
    ready: true,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock("@/native/src/player/playlistOrder", () => ({
  applyOrder: (items: unknown[]) => items,
  readOrder: async () => [],
  reorder: (items: unknown[], _from: number, _to: number) => items,
  writeOrder: async () => {},
}));

vi.mock("@/native/src/player/releaseReorder", () => ({
  computeDropTarget: (index: number) => index,
  ROW_HEIGHT: 72,
}));

vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));

vi.mock("@/native/src/theme", () => ({
  colors: {
    night: "#0e1020", violet: "#7c5cfc", nightRaised: "#161a30",
    muted: "#8e9bb5", border: "rgba(255,255,255,0.14)", text: "#ffffff",
    danger: "#f08a96", blue: "#60a5fa",
  },
  radius: { sm: 8, md: 12, lg: 16, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
  type: { body: {}, muted: {} },
}));

import LibraryScreen from "@/native/app/(tabs)/library";

describe("RS-554 sheet event propagation (fix for PR #559 review P1)", () => {
  it("RS-6: sheet container's onPress calls e.stopPropagation() to prevent backdrop close on option tap", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(LibraryScreen));
    });

    // The Modal wrapping the sheet is always rendered in the tree
    const modals = renderer.root.findAll((n) => n.type === "Modal");
    expect(modals).toHaveLength(1);

    // Inside the Modal the layout is:
    //   <Pressable onPress={() => setShowSheet(false)}>   ← backdrop
    //     <Pressable onPress={(e) => e.stopPropagation()}> ← sheet (the fix)
    //       ... chips ...
    const pressablesInModal = modals[0].findAll((n) => n.type === "Pressable");
    expect(pressablesInModal.length).toBeGreaterThanOrEqual(2);

    const sheetPressable = pressablesInModal[1]; // inner sheet container

    // Call its onPress with a spy event — the fix must call stopPropagation()
    const mockEvent = { stopPropagation: vi.fn() };
    act(() => { sheetPressable.props.onPress(mockEvent); });

    expect(mockEvent.stopPropagation).toHaveBeenCalledOnce();
  });
});
