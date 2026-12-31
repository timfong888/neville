// N516 regression — PlaybackBar uses router.navigate (not router.push) to move inside the
// Tabs layout, so the tab navigator can handle the action.
//
// RT-5b: PlaybackBar "Now playing" navigates to the Home player, not the Recording editor.
// Note on navigator-mount tests: mounting the full expo-router context in vitest
// requires expo-router/testing-library which is not available in this environment.
// RT-5b pins the call site only: it checks the argument passed to a mocked router, not where the route
// resolves at runtime. It passed on main before N516 because PlaybackBar already used router.navigate.
// Route-tree verification lives in nativeHiddenTabRoutes.test.ts and AT-341-1.test.ts; end-to-end
// resolution is covered by TestFlight / manual testing.

import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const { mockNavigate, mockPush } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockPush: vi.fn(),
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
}));

vi.mock("react-native", () => ({
  View: "View",
  Pressable: "Pressable",
  Text: "Text",
  StyleSheet: { create: <T>(s: T): T => s },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
}));

// ─── PlaybackBar ──────────────────────────────────────────────────────────────

vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({
    id: "m1", status: "playing", title: "My wish",
    route: "/library/m1", position: 1, total: 1,
    loop: false, note: "", progress: 0.5, index: 0, itemId: "m1",
  }),
  nowPlaying: { play: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), atIndex: () => null },
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0, itemId: "" }) },
    jobFixed: () => ({ prepare: async () => null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
  },
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
  useMusic: () => null,
  useMusicView: () => ({ active: false, choice: "none" }),
}));

vi.mock("@/lib/music", () => ({
  musicTrack: () => null,
}));

vi.mock("@/native/src/theme", () => ({
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00" },
  darkColors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.6)", accentFaint: "rgba(124,92,252,0.15)", appleBg: "#fff", appleInk: "#000" },
  lightColors: { bg: "#fff", text: "#000", card: "#fff", line: "#ccc", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.4)", accentFaint: "rgba(108,70,255,0.12)", appleBg: "#fff", appleInk: "#000" },
  darkGradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  lightGradients: { background: ["#fff", "#fff"], action: ["#00f", "#00f"], hero: ["#fff", "#fff"], danger: ["#fff", "#fff"] },
  gradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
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

  it("navigates to Home from Now playing even when the playback job points to Recording", () => {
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

    expect(mockNavigate).toHaveBeenCalledWith("/", { withAnchor: true });
    expect(mockPush).not.toHaveBeenCalled();
  });
});
