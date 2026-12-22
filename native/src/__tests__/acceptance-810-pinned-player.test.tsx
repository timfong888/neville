// Acceptance tests for #810: Home player stays visible while playlist scrolls.
//
// Implementation must add these testIDs:
//   "pinned-player"   — on the hero card container that lives OUTSIDE the playlist scroll
//   "playlist-scroll" — on the scrollable container that wraps only the playlist
//
// These tests verify structural layout, not visual position (RNTL has no layout engine).

import React from "react";
import { render, within, fireEvent, act, cleanup } from "@testing-library/react-native";

// ── Dependency mocks (same surface as HomePlaylist.test.tsx) ────────────────
jest.mock("expo-font", () => ({ useFonts: () => [true] }));
jest.mock("expo-router", () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = require("react-native");
  return { SafeAreaView: View };
});
jest.mock("../seams/audio", () => ({
  audio: { configure: jest.fn(() => Promise.resolve()), duration: jest.fn(() => Promise.resolve(10)), save: jest.fn() },
}));
jest.mock("../seams/library", () => ({
  library: { audioUri: jest.fn(() => Promise.resolve("file://test.m4a")) },
}));
jest.mock("../seams/kv", () => ({
  kv: { get: jest.fn(() => Promise.resolve(null)), set: jest.fn() },
}));

const mockManifestations: any[] = [];
const mockLib = { manifestations: mockManifestations };
const mockReload = jest.fn();
jest.mock("../seams/useLibrary", () => ({
  useLibrary: () => ({ lib: mockLib, ready: true, error: "", reload: mockReload }),
}));

jest.mock("../player/nowPlayingStore", () => ({
  nowPlaying: { play: jest.fn(), pause: jest.fn(), resume: jest.fn(), stop: jest.fn() },
  playAll: {
    job: { id: "all", title: "Neville", route: "/library", empty: "", prepare: jest.fn() },
    jobFrom: jest.fn(),
    jobFixed: jest.fn(() => ({ prepare: jest.fn(() => Promise.resolve(null)) })),
    reset: jest.fn(),
    prepare: jest.fn(() => Promise.resolve()),
  },
  useNowPlaying: () => ({ status: "idle", id: "", itemId: "", position: 0, total: 0, loop: false, note: "", progress: 0, title: "", route: "", index: 0 }),
}));
jest.mock("../player/streakStore", () => ({
  streakStore: { read: jest.fn(() => Promise.resolve({ days: 0, todayDone: false })) },
}));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: {
      text: "#fff", accent: "#b97755", accentFaint: "#321100", border: "#555",
      bg: "#000", bgTint: "#111", heroBg: "#222", muted: "#888", accentText: "#fff",
      accentInk: "#000", nightRaised: "#333", overlay: "rgba(0,0,0,0.5)",
      danger: "#f00", line: "#444", violet: "#7c3aed",
    },
    scheme: "dark",
    type: {},
  }),
}));
// All test items share updatedAt: 0; real logic picks max-updatedAt with hasAudio: true.
// Mock mirrors the hasAudio filter so hasAudio: false items are never promoted to hero.
jest.mock("../homeHero", () => ({ selectHeroItem: (ms: any[]) => ms.find((m: any) => m.hasAudio) ?? null }));
jest.mock("@/lib/waitingQuotes", () => ({
  QUOTES: [{ text: "Test quote", durationMs: 5000 }],
  nextQuote: (s: unknown) => ({ quote: { text: "Next", durationMs: 5000 }, nextState: s }),
  emptyQuoteState: () => ({}),
}));
jest.mock("@/lib/quoteStyle", () => ({ FADE_MS: 300, QUOTE_WRAP_HEIGHT: 80, QUOTE_LINE_HEIGHT: 20 }));
jest.mock("@/lib/quoteCycle", () => ({ startQuoteCycle: jest.fn(() => () => {}) }));
jest.mock("@/lib/playerQueue", () => ({ gapClip: jest.fn(() => new Uint8Array()), roundAt: (i: number) => ({ round: i, inGap: false }) }));
jest.mock("../player/loop", () => ({
  LOOP_GAP_MS: 4000, DEFAULT_GAP_MS: 4000, LOOP_KEY: "nvn_loop", DEFAULT_LOOP: "off",
  parseLoop: (v: string | null) => v ?? "off",
  makeLoopStore: () => ({ read: jest.fn(() => Promise.resolve("off")), write: jest.fn() }),
  loopQueue: jest.fn(() => ({ clips: [], items: [] })),
  playerGapName: jest.fn(() => "gap.wav"),
  LOOP_MODES: ["off", "one", "all"],
  DEFAULT_BELL: true,
  makeBellStore: () => ({ read: jest.fn(() => Promise.resolve(true)), write: jest.fn(() => Promise.resolve(true)) }),
  homeLoop: (raw: string | null) => (raw === "off" ? "off" : "all"),
}));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: true }));
jest.mock("../player/sessionStore", () => ({
  DEFAULT_SESSION_MODE: "until-stopped",
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
  makeSessionStore: () => ({
    readMode: jest.fn(() => Promise.resolve("until-stopped")),
    readTarget: jest.fn(() => Promise.resolve(10)),
    writeMode: jest.fn(),
    writeTarget: jest.fn(),
  }),
}));
jest.mock("../player/bellStore", () => ({ setBell: jest.fn(), useBell: () => true }));
jest.mock("../create/saveRecovery", () => ({
  replayPendingSaves: jest.fn(),
  usePendingSaves: () => ({ failed: 0, busy: false }),
}));
jest.mock("@/lib/playingItemId", () => ({ playingItemId: () => null }));
jest.mock("../ui/LibraryRow", () => {
  const { View, Text } = require("react-native");
  return {
    LibraryRow: ({ m }: any) => (
      <View testID="library-row"><Text>{m.title}</Text></View>
    ),
  };
});
jest.mock("../ui/SortableList", () => ({
  SortableList: ({ items, renderRow }: any) => {
    const { View } = require("react-native");
    return <View testID="sortable-list">{items.map((m: any, i: number) => renderRow(m, i))}</View>;
  },
}));
// PlayOptions is mocked as a plain View (renders no children).
// The "Playback options" title text in AC-7 is rendered by HomeScreen's Modal directly
// (ms.sheetTitle), not inside PlayOptions — so queryByText("Playback options") is valid.
jest.mock("../ui/PlayOptions", () => ({ PlayOptions: "View" }));
jest.mock("../player/playlistOrder", () => ({
  applyOrder: (items: unknown[]) => items,
  readOrder: jest.fn(() => Promise.resolve([])),
  reorder: (arr: unknown[], from: number, to: number) => {
    const r = [...arr]; const [item] = r.splice(from, 1); r.splice(to, 0, item); return r;
  },
  writeOrder: jest.fn(() => Promise.resolve()),
}));
jest.mock("../player/homePlayback", () => ({ selectHomeJob: jest.fn(() => null) }));
jest.mock("../player/replanWatcher", () => ({
  makeReplanWatcher: () => ({ setPending: jest.fn(), dispose: jest.fn() }),
}));
jest.mock("../ui/Button", () => ({ Button: "Button" }));
jest.mock("@/lib/create", () => ({
  lineForProgress: () => 0,
  resolveLineStarts: () => [],
}));
jest.mock("../ui/CurrentLinePanel", () => ({ CurrentLinePanel: "View" }));

import HomeScreen from "../../app/(tabs)/index";

const mk = (id: string, title: string, overrides: Partial<{ hasAudio: boolean }> = {}) => ({
  id, title, want: "", firstName: "", lines: ["Line one"], voiceId: "", voiceName: "",
  hasAudio: true, createdAt: 0, updatedAt: 0,
  ...overrides,
});

// Flush all microtask queues so effects settle after render.
async function flushEffects() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

async function renderHome() {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(<HomeScreen />);
    await flushEffects();
  });
  // Additional act to settle any remaining state updates
  await act(async () => { await flushEffects(); });
  return result!;
}

afterEach(() => {
  cleanup();
  mockManifestations.length = 0;
});

describe("Acceptance: #810 — Home player stays visible while playlist scrolls", () => {
  // ── AC-1: PINNED PLAYER ──────────────────────────────────────────────────
  describe("AC-1: hero card is pinned outside the playlist scroll area", () => {
    it("renders pinned-player above and separate from playlist-scroll", async () => {
      mockManifestations.push(mk("r1", "Alpha"), mk("r2", "Beta"), mk("r3", "Gamma"));
      const { queryByTestId } = await renderHome();

      expect(queryByTestId("pinned-player")).not.toBeNull();
      const scroll = queryByTestId("playlist-scroll");
      expect(scroll).not.toBeNull();
      expect(within(scroll!).queryByTestId("pinned-player")).toBeNull();
    }, 15000);
  });

  // ── AC-2: INDEPENDENT SCROLL ─────────────────────────────────────────────
  describe("AC-2: playlist has its own scrollable container", () => {
    it("playlist rows live inside playlist-scroll", async () => {
      mockManifestations.push(mk("r1", "Alpha"), mk("r2", "Beta"), mk("r3", "Gamma"));
      const { queryByTestId } = await renderHome();

      const scroll = queryByTestId("playlist-scroll");
      expect(scroll).not.toBeNull();
      expect(within(scroll!).getAllByTestId("library-row")).toHaveLength(3);
    }, 15000);

    it("header text is NOT inside playlist-scroll", async () => {
      mockManifestations.push(mk("r1", "Alpha"));
      const { queryByTestId } = await renderHome();

      const scroll = queryByTestId("playlist-scroll");
      expect(scroll).not.toBeNull();
      expect(within(scroll!).queryByText("Neville")).toBeNull();
    }, 15000);
  });

  // ── AC-4: NO-RECORDING STATE ─────────────────────────────────────────────
  describe("AC-4: no empty pinned area when library is empty", () => {
    it("pinned-player is rendered when recordings exist", async () => {
      mockManifestations.push(mk("r1", "Alpha"));
      const { queryByTestId } = await renderHome();
      expect(queryByTestId("pinned-player")).not.toBeNull();
    }, 15000);

    it("pinned-player is NOT rendered when library is empty", async () => {
      const { queryByTestId, getByText } = await renderHome();
      expect(queryByTestId("pinned-player")).toBeNull();
      expect(getByText("No recordings yet.")).toBeTruthy();
    }, 15000);

    it("AC-4b: shows processing message when items exist but none have audio", async () => {
      mockManifestations.push(mk("r1", "Alpha", { hasAudio: false }));
      const { getByText, queryByTestId } = await renderHome();
      expect(queryByTestId("pinned-player")).toBeNull();
      expect(getByText(/processing/i)).toBeTruthy();
    }, 15000);
  });

  // ── AC-6: TRANSPORT CONTROLS on pinned card ──────────────────────────────
  describe("AC-6: transport controls work on the pinned hero card", () => {
    it("Play button is inside pinned-player", async () => {
      mockManifestations.push(mk("r1", "Alpha"), mk("r2", "Beta"));
      const { queryByTestId } = await renderHome();

      const pinned = queryByTestId("pinned-player");
      expect(pinned).not.toBeNull();
      expect(within(pinned!).queryByLabelText("Play")).not.toBeNull();
    }, 15000);

    it("Previous / Next buttons are inside pinned-player with multiple recordings", async () => {
      mockManifestations.push(mk("r1", "Alpha"), mk("r2", "Beta"));
      const { queryByTestId } = await renderHome();

      const pinned = queryByTestId("pinned-player");
      expect(pinned).not.toBeNull();
      expect(within(pinned!).queryByLabelText("Previous")).not.toBeNull();
      expect(within(pinned!).queryByLabelText("Next")).not.toBeNull();
    }, 15000);
  });

  // ── AC-7: EXISTING FEATURES — playback options modal ─────────────────────
  describe("AC-7: playback options modal still opens from pinned card", () => {
    it("pressing options button in pinned-player opens the sheet", async () => {
      mockManifestations.push(mk("r1", "Alpha"));
      const utils = await renderHome();

      const pinned = utils.queryByTestId("pinned-player");
      expect(pinned).not.toBeNull();
      const optBtn = within(pinned!).queryByLabelText("Playback options");
      expect(optBtn).not.toBeNull();
      await act(async () => {
        fireEvent.press(optBtn!);
        await flushEffects();
      });
      expect(utils.queryByText("Playback options")).not.toBeNull();
    }, 15000);
  });

  // ── AC-5: COMPACT SCREEN ─────────────────────────────────────────────────
  describe("AC-5: compact screen (≤568pt) renders pinned player without errors", () => {
    beforeEach(() => {
      jest.spyOn(require("react-native"), "useWindowDimensions").mockReturnValue({ width: 320, height: 568 });
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it("renders pinned-player on iPhone SE-sized screen", async () => {
      mockManifestations.push(mk("r1", "Alpha"), mk("r2", "Beta"));
      const { queryByTestId } = await renderHome();
      expect(queryByTestId("pinned-player")).not.toBeNull();
    }, 15000);

    it("playlist-scroll is still present on compact screen", async () => {
      mockManifestations.push(mk("r1", "Alpha"));
      const { queryByTestId } = await renderHome();
      expect(queryByTestId("playlist-scroll")).not.toBeNull();
    }, 15000);

    it("hero title is clamped to 1 line on compact screen to preserve playlist viewport", async () => {
      const title = "A Very Long Title That Would Normally Wrap To Two Lines";
      mockManifestations.push(mk("r1", title));
      const utils = await renderHome();
      const pinned = utils.queryByTestId("pinned-player");
      expect(pinned).not.toBeNull();
      // getAllByText returns the rendered Text instances; on compact screens numberOfLines must be 1
      const titleNodes = utils.getAllByText(title);
      const clampedNode = titleNodes.find((node: any) => node.props.numberOfLines === 1);
      expect(clampedNode).toBeTruthy();
    }, 15000);
  });
});
