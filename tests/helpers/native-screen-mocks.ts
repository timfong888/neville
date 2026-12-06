// Shared mock objects for native tests that render LibraryScreen or LibraryRow.
// Import via async vi.mock factory: `vi.mock("...", async () => (await import("./helpers/native-screen-mocks")).xMock)`
// Each test file gets a fresh copy (Vitest isolates modules per file).
import { vi } from "vitest";

export const reactNativeMock = {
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
  StyleSheet: { create: <T>(s: T): T => s },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
  Alert: { alert: () => {} },
  ScrollView: "ScrollView",
  Modal: "Modal",
};

export const libScriptMock = {
  displayTitle: (t: string) => t ?? "Untitled",
  neutralScript: () => [""],
  scriptLines: () => [],
  toYouStatement: (s: string) => s,
  linesFromText: (t: string) => t.split("\n"),
};

export const sessionStoreMock = {
  DEFAULT_SESSION_MODE: "until-stopped" as const,
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
  makeSessionStore: () => ({
    readMode: async () => "until-stopped" as const,
    readTarget: async () => 10 as number,
    writeMode: vi.fn(),
    writeTarget: vi.fn(),
  }),
};

export const nowPlayingStoreMock = {
  useNowPlaying: () => ({
    id: null as null, status: "idle" as const, note: "", title: "",
    position: 0, total: 0, loop: false, route: "/library",
  }),
  nowPlaying: { play: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn() },
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0 }) },
    jobFixed: () => ({ prepare: async () => null as null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
    idAtClipIndex: () => null as null,
  },
};

export const themeMock = {
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00" },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4, xl: 20 },
  type: { body: {}, muted: {} },
};
