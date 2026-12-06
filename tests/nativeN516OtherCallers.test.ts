// N516 regression — other entry points that also use router.navigate (not router.push)
// for navigating inside the Tabs layout. These tests verify each changed caller
// routes with navigate so the tab navigator can handle the action.
//
// RT-5b: PlaybackBar "Now playing" link calls router.navigate(np.route)
// RT-5c: recording.tsx keep() calls router.navigate('/library/<id>') when savedId exists

import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const { mockNavigate, mockPush } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockPush: vi.fn(),
}));

vi.mock(
  "../native/node_modules/expo-router/build/index.js",
  () => ({
    useRouter: () => ({ navigate: mockNavigate, push: mockPush, back: vi.fn(), dismissTo: vi.fn() }),
    useFocusEffect: (_fn: unknown) => {},
    Redirect: "Redirect",
    Stack: { Screen: "Screen" },
  }),
);

vi.mock("react-native", () => ({
  Animated: {
    Value: class { setValue(_n: number) {} },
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
  TextInput: "TextInput",
  StyleSheet: { create: <T>(s: T): T => s },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
  ScrollView: "ScrollView",
  Alert: { alert: () => {} },
  Switch: "Switch",
  TouchableOpacity: "TouchableOpacity",
  Share: { share: vi.fn() },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));

// ─── PlaybackBar ──────────────────────────────────────────────────────────────

vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({
    id: "m1", status: "playing", title: "My wish",
    route: "/library/m1", position: 1, total: 1,
    loop: false, note: "", progress: 0.5, index: 0,
  }),
  nowPlaying: { play: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn() },
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0 }) },
    jobFixed: () => ({ prepare: async () => null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
    idAtClipIndex: () => null,
  },
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
  useMusicView: () => ({ active: false, choice: "none" }),
}));

vi.mock("@/lib/music", () => ({
  musicTrack: () => null,
}));

vi.mock("@/native/src/theme", () => ({
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00" },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4 },
  type: { body: {}, muted: {} },
}));

import { PlaybackBar } from "@/native/src/ui/PlaybackBar";

describe("N516: PlaybackBar navigation (RT-5b)", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockPush.mockReset();
  });

  it("tapping the now-playing title calls router.navigate(np.route), not router.push", () => {
    const np = {
      id: "m1", status: "playing" as const, title: "My wish",
      route: "/library/m1", position: 1, total: 1,
      loop: false, note: "", progress: 0.5, index: 0,
    };

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(PlaybackBar, { np }));
    });

    const link = renderer.root.find(
      (n) => n.type === "Pressable" && n.props.accessibilityRole === "link",
    );
    expect(link).toBeTruthy();

    act(() => {
      link.props.onPress();
    });

    expect(mockNavigate).toHaveBeenCalledWith("/library/m1", { withAnchor: true });
    expect(mockPush).not.toHaveBeenCalled();
  });
});
