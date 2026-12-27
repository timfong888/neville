import { beforeEach, expect, it, vi } from "vitest";
import React, { useEffect } from "react";
import { Modal } from "react-native";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

const { mockPlay, modeOverride } = vi.hoisted(() => ({
  mockPlay: vi.fn(),
  modeOverride: { v: "until-stopped" as "until-stopped" | "loops" | "time" },
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => { useEffect(effect, [effect]); },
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

vi.mock("@/native/src/player/sessionStore", () => ({
  DEFAULT_SESSION_MODE: "until-stopped",
  DEFAULT_TIME: 10,
  makeSessionStore: () => ({
    readMode: async () => modeOverride.v,
    readTarget: async () => 3,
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

beforeEach(() => {
  mockPlay.mockClear();
  modeOverride.v = "until-stopped";
});

it("AT-907-1: the playing Home card opens playback options without session length controls", async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(HomeScreen)); });
  const press = async (label: string) => {
    const button = renderer.root.find((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === "function");
    await act(async () => { button.props.onPress(); });
  };

  try {
    for (let i = 0; i < 2; i++) {
      await press("Playback options");
      const sheet = renderer.root.findByType(Modal);
      expect(sheet.props.visible).toBe(true);
      const sessionControls = sheet.findAll((node) =>
        /^(Session length|Loops|Time|Infinite playback|\d+ minutes|Fewer loops|More loops)$/.test(
          node.props.accessibilityLabel ?? (typeof node.props.children === "string" ? node.props.children : ""),
        ),
      ).map((node) => node.props.accessibilityLabel ?? node.props.children);
      expect(sessionControls).toEqual([]);
      await press("Done");
      expect(sheet.props.visible).toBe(false);
    }
    expect(mockPlay).not.toHaveBeenCalled();
  } finally {
    await act(async () => { renderer.unmount(); });
  }
});

it("restoring a saved session length on focus does not restart the active recording", async () => {
  modeOverride.v = "loops";
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(HomeScreen)); });
  try {
    expect(mockPlay).not.toHaveBeenCalled();
  } finally {
    await act(async () => { renderer.unmount(); });
  }
});
