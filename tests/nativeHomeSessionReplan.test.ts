// Issue #763 / PR #765: stale-mode P1
//
// When a single-item recording is playing, the session-params effect must NOT
// restart playback unless the user explicitly changed the mode (chip press,
// loops stepper, or time option). The guard is a userChangedSessionRef that is
// only set by the three UI handlers.
//
// Test A — bug scenario (failing on 75d4061, passing after fix):
//   Component mounts with sessionMode = "loops" as if restored from storage.
//   np.id = "item-1" (not "all", so the replan-watcher branch does not apply).
//   Before fix: the initial effect fires and calls nowPlaying.play.
//   After fix:  userChangedSessionRef is false → early return → no play call.
//
// Test B — happy path (always passing):
//   Component mounts with the default "until-stopped" mode.
//   User presses the Loops chip → userChangedSessionRef is set → play IS called.

import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const { mockPlay, modeOverride } = vi.hoisted(() => ({
  mockPlay: vi.fn(),
  modeOverride: { v: "until-stopped" as "until-stopped" | "loops" | "time" },
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }),
  useFocusEffect: (_fn: unknown) => {},
}));

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);

vi.mock("@/native/src/create/saveRecovery", () => ({
  usePendingSaves: () => ({ failed: 0, busy: false }),
  replayPendingSaves: vi.fn(),
}));

// Single item is playing — not a playlist job (id !== "all").
vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({
    id: "item-1", status: "playing", note: "", title: "Track 1",
    position: 0, total: 0, loop: false, route: "/library", itemId: "item-1",
  }),
  nowPlaying: {
    play: mockPlay,
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(),
    atIndex: () => null,
    subscribe: () => () => {},
  },
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0, itemId: "" }) },
    jobFixed: () => ({ prepare: async () => null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
  },
}));

// DEFAULT_SESSION_MODE is read via a getter so each test can set modeOverride.v
// before rendering; useState(DEFAULT_SESSION_MODE) captures it on first render only.
vi.mock("@/native/src/player/sessionStore", () => ({
  get DEFAULT_SESSION_MODE() { return modeOverride.v; },
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
  makeSessionStore: () => ({
    readMode: async () => null,
    readTarget: async () => null,
    writeMode: vi.fn(),
    writeTarget: vi.fn(),
  }),
}));

vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: async () => null, set: async () => true, remove: async () => {} },
}));

vi.mock("@/native/src/seams/useLibrary", () => ({
  useLibrary: () => ({
    lib: { manifestations: [{ id: "item-1", title: "Track 1", hasAudio: true, createdAt: 1000, updatedAt: 2000, want: "", firstName: "", lines: [], voiceId: "", voiceName: "" }] },
    ready: true, error: null, reload: vi.fn(),
  }),
}));

vi.mock("@/native/src/player/playlistOrder", () => ({
  applyOrder: (items: unknown[]) => items,
  readOrder: async () => [],
  reorder: (items: unknown[]) => items,
  writeOrder: async () => {},
}));

vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/DragHandle", () => ({ DragHandle: "View" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/ui/SortableList", () => ({ SortableList: "SortableList" }));
vi.mock("@/native/src/ui/LibraryRow", () => ({ LibraryRow: "LibraryRow" }));
vi.mock("@/native/src/ui/CurrentLinePanel", async () => (await import("./helpers/native-screen-mocks")).currentLinePanelMock);
vi.mock("@/native/src/player/bellStore", () => ({ useBell: () => false, setBell: vi.fn() }));
vi.mock("@/native/src/player/musicStore", () => ({ MUSIC_ENABLED: false }));

vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);
vi.mock("react-native-safe-area-context", async () => (await import("./helpers/native-screen-mocks")).safeAreaContextMock);
vi.mock("@/native/src/seams/audio", async () => (await import("./helpers/native-screen-mocks")).audioSeamMock);
vi.mock("@/native/src/seams/library", async () => (await import("./helpers/native-screen-mocks")).librarySeamMock);
vi.mock("@/native/src/player/homePlayback", async () => (await import("./helpers/native-screen-mocks")).homePlaybackMock);
vi.mock("@/native/src/player/loop", async () => (await import("./helpers/native-screen-mocks")).loopMock);
vi.mock("@/native/src/player/streakStore", async () => (await import("./helpers/native-screen-mocks")).streakStoreMock);
vi.mock("@/native/src/homeHero", async () => (await import("./helpers/native-screen-mocks")).homeHeroMock);
vi.mock("@/lib/waitingQuotes", async () => (await import("./helpers/native-screen-mocks")).waitingQuotesMock);
vi.mock("@/lib/quoteStyle", async () => (await import("./helpers/native-screen-mocks")).quoteStyleMock);
vi.mock("@/lib/quoteCycle", async () => (await import("./helpers/native-screen-mocks")).quoteCycleMock);
vi.mock("@/lib/playerQueue", async () => (await import("./helpers/native-screen-mocks")).playerQueueMock);
vi.mock("@/lib/playingItemId", async () => (await import("./helpers/native-screen-mocks")).playingItemIdMock);
vi.mock("@/lib/script", async () => (await import("./helpers/native-screen-mocks")).libScriptMock);

import HomeScreen from "@/native/app/(tabs)/index";

describe("AT-4 stale-mode restart guard", () => {
  beforeEach(() => {
    mockPlay.mockClear();
    modeOverride.v = "until-stopped";
  });

  it("does NOT restart when session mode is non-default on mount (storage restore scenario)", () => {
    // sessionMode starts as "loops" — same as if useFocusEffect restored it from storage.
    // np.id = "item-1" (not "all"): replan-watcher branch is skipped; without the
    // guard the else-if branch calls nowPlaying.play unconditionally.
    modeOverride.v = "loops";

    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(HomeScreen)); });

    expect(mockPlay).not.toHaveBeenCalled();
    renderer.unmount();
  });

  it("DOES restart when the user explicitly presses the Loops chip while single-item is playing", () => {
    // Start on "until-stopped" (no restore). User explicitly selects Loops.
    modeOverride.v = "until-stopped";

    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(HomeScreen)); });

    expect(mockPlay).not.toHaveBeenCalled(); // no restart on plain mount

    const loopsChip = renderer.root.find((n) => n.props.accessibilityLabel === "Loops");
    act(() => { loopsChip.props.onPress(); });

    expect(mockPlay).toHaveBeenCalledTimes(1);
    renderer.unmount();
  });

  it("restarts indefinitely when switching from Loops to infinity while playing", () => {
    modeOverride.v = "loops";

    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(HomeScreen)); });

    expect(mockPlay).not.toHaveBeenCalled(); // restore path — guard blocks initial fire

    const timeChip = renderer.root.find((n) => n.props.accessibilityLabel === "Time");
    act(() => { timeChip.props.onPress(); });
    mockPlay.mockClear();
    const infinityChip = renderer.root.find((n) => n.props.accessibilityLabel === "Infinite playback");
    act(() => { infinityChip.props.onPress(); });
 
    expect(mockPlay).toHaveBeenCalledTimes(1);
    renderer.unmount();
  });

  it("shows a legacy until-stopped preference as the selected infinity time option", () => {
    modeOverride.v = "until-stopped";
    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(HomeScreen)); });

    const time = renderer.root.find((n) => n.props.accessibilityLabel === "Time");
    const infinity = renderer.root.find((n) => n.props.accessibilityLabel === "Infinite playback");
    expect(time.props.accessibilityState.selected).toBe(true);
    expect(infinity.props.accessibilityState.selected).toBe(true);
    expect(renderer.root.findAll((n) => n.props.accessibilityLabel === "Until stopped")).toHaveLength(0);
    const finite = renderer.root.find((n) => n.props.accessibilityLabel === "10 minutes");
    act(() => { finite.props.onPress(); });
    expect(renderer.root.find((n) => n.props.accessibilityLabel === "10 minutes").props.accessibilityState.selected).toBe(true);
    expect(renderer.root.find((n) => n.props.accessibilityLabel === "Infinite playback").props.accessibilityState.selected).toBe(false);
    renderer.unmount();
  });

  it("does NOT restart when the user presses the already-selected mode chip", () => {
    // Start on "loops". User taps the Loops chip again (no-op tap).
    // Before fix: flag was always set, leaving it armed for a later focus restore.
    modeOverride.v = "loops";

    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(HomeScreen)); });

    expect(mockPlay).not.toHaveBeenCalled();

    // Open the sheet first so the chip is rendered, then press the already-selected chip.
    const slidersBtn = renderer.root.find((n) => n.props.accessibilityLabel === "Playback options");
    act(() => { slidersBtn.props.onPress(); });

    const loopsChip = renderer.root.find((n) => n.props.accessibilityLabel === "Loops");
    act(() => { loopsChip.props.onPress(); });

    // State did not change → effect does not re-run → play must not be called.
    expect(mockPlay).not.toHaveBeenCalled();
    renderer.unmount();
  });
});
