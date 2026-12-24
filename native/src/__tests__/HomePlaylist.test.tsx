// Regression tests for #757b: playlist scroller below the hero card.
// Tests fail on main (HomePlaylist does not exist) and pass with the fix.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

// ── Seam mocks — HomePlaylist is props-driven; mocking seams keeps module loading clean ──
jest.mock("expo-font", () => ({ useFonts: () => [true] }));
jest.mock("expo-router", () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = require("react-native");
  return { SafeAreaView: View };
});
jest.mock("../seams/audio", () => ({
  audio: { configure: jest.fn(() => Promise.resolve()), duration: jest.fn(() => Promise.resolve(10)), save: jest.fn() },
}));
jest.mock("../seams/library", () => ({
  library: { audioUri: jest.fn(() => Promise.resolve(null)) },
}));
jest.mock("../seams/kv", () => ({
  kv: { get: jest.fn(() => Promise.resolve(null)), set: jest.fn() },
}));
jest.mock("../seams/useLibrary", () => ({
  useLibrary: () => ({ lib: { manifestations: [] }, ready: true, error: "", reload: jest.fn() }),
}));
jest.mock("../player/nowPlayingStore", () => ({
  nowPlaying: { play: jest.fn(), pause: jest.fn(), resume: jest.fn(), stop: jest.fn() },
  playAll: {
    job: { id: "all", title: "Neville", route: "/library", empty: "", prepare: jest.fn() },
    jobFrom: jest.fn(),
    jobFixed: jest.fn(() => ({ prepare: jest.fn(() => Promise.resolve(null)) })),
    reset: jest.fn(),
  },
  useNowPlaying: () => ({ status: "idle", id: "", itemId: "", position: 0, total: 0, loop: false, note: "", progress: 0, title: "", route: "", index: 0 }),
}));
jest.mock("../player/streakStore", () => ({ streakStore: { read: jest.fn(() => Promise.resolve({ days: 0, todayDone: false })) } }));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({ colors: { text: "#fff", accent: "#b97755", accentFaint: "#321100", border: "#555", bg: "#000", bgTint: "#111", heroBg: "#222", muted: "#888", accentText: "#fff", accentInk: "#000", nightRaised: "#333" }, scheme: "dark", type: {} }),
}));
jest.mock("../homeHero", () => ({ selectHeroItem: (ms: unknown[]) => ms[0] ?? null }));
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
  homeLoop: (v: string | null) => v === "off" ? "off" : v === "one" ? "one" : "all",
  makeLoopStore: () => ({ read: jest.fn(() => Promise.resolve("off")), write: jest.fn() }),
  loopQueue: jest.fn(() => ({ clips: [], items: [] })),
  playerGapName: jest.fn(() => "gap.wav"),
  LOOP_MODES: ["off", "one", "all"],
  DEFAULT_BELL: true,
  makeBellStore: () => ({ read: jest.fn(() => Promise.resolve(true)), write: jest.fn(() => Promise.resolve(true)) }),
}));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: true }));
jest.mock("../player/sessionStore", () => ({
  DEFAULT_SESSION_MODE: "until-stopped",
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
  makeSessionStore: () => ({ readMode: jest.fn(() => Promise.resolve("until-stopped")), readTarget: jest.fn(() => Promise.resolve(10)), writeMode: jest.fn(), writeTarget: jest.fn() }),
}));
jest.mock("../player/bellStore", () => ({
  setBell: jest.fn(),
  useBell: () => true,
}));
jest.mock("../create/saveRecovery", () => ({
  replayPendingSaves: jest.fn(),
  usePendingSaves: () => ({ failed: 0, busy: false }),
}));
jest.mock("@/lib/playingItemId", () => ({
  playingItemId: () => null,
}));
jest.mock("../ui/LibraryRow", () => ({
  LibraryRow: "View",
}));
jest.mock("../ui/SortableList", () => ({
  SortableList: ({ items, renderRow }: { items: unknown[]; renderRow: (m: unknown, i: number) => unknown }) =>
    items.map((m, i) => renderRow(m, i)),
}));
jest.mock("../ui/PlayOptions", () => ({
  PlayOptions: "View",
}));
jest.mock("../player/playlistOrder", () => ({
  applyOrder: (items: unknown[]) => items,
  readOrder: jest.fn(() => Promise.resolve([])),
  reorder: (arr: unknown[], from: number, to: number) => {
    const r = [...arr]; const [item] = r.splice(from, 1); r.splice(to, 0, item); return r;
  },
  writeOrder: jest.fn(() => Promise.resolve()),
}));
jest.mock("../player/homePlayback", () => ({
  selectHomeJob: jest.fn(() => null),
}));
jest.mock("../player/replanWatcher", () => ({
  makeReplanWatcher: () => ({ setPending: jest.fn(), dispose: jest.fn() }),
}));
jest.mock("../ui/Button", () => ({
  Button: "Button",
}));

import type { Manifestation } from "@/lib/library/model";
import { HomePlaylist } from "../../app/(tabs)/index";

const m = (id: string, title: string): Manifestation => ({
  id, title, want: "", firstName: "", lines: [], voiceId: "", voiceName: "",
  hasAudio: true, createdAt: 0, updatedAt: 0,
});

const items = [m("r1", "Alpha"), m("r2", "Beta"), m("r3", "Gamma")];
const colors = { text: "#fff", accent: "#b97755", accentFaint: "#321100", border: "#555555" };

describe("HomePlaylist (#757b)", () => {
  it("renders a row for every recording with audio", async () => {
    const { getAllByTestId } = await render(
      <HomePlaylist items={items} playingId="" isPlaying={false} onPlay={jest.fn()} colors={colors} />,
    );
    expect(getAllByTestId("home-playlist-row")).toHaveLength(3);
  });

  it("renders nothing when items list is empty", async () => {
    const { queryAllByTestId } = await render(
      <HomePlaylist items={[]} playingId="" isPlaying={false} onPlay={jest.fn()} colors={colors} />,
    );
    expect(queryAllByTestId("home-playlist-row")).toHaveLength(0);
  });

  it("tap row 2 calls onPlay with the item at index 1", async () => {
    // Verifies dispatch chain: tap → onPlay(items[1]).
    // selectHomeJob + makePlayAll side is covered by native757-homePlay.test.ts.
    const onPlay = jest.fn();
    const { getAllByTestId } = await render(
      <HomePlaylist items={items} playingId="" isPlaying={false} onPlay={onPlay} colors={colors} />,
    );
    fireEvent.press(getAllByTestId("home-playlist-row")[1]);
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onPlay).toHaveBeenCalledWith(items[1]);
  });

  it("playing row is highlighted: active row gets accent background; others do not", async () => {
    const { getAllByTestId } = await render(
      <HomePlaylist items={items} playingId="r2" isPlaying={true} onPlay={jest.fn()} colors={colors} />,
    );
    const rows = getAllByTestId("home-playlist-row");
    expect(rows[1].props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ backgroundColor: colors.accentFaint })]),
    );
    expect(rows[0].props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ backgroundColor: "transparent" })]),
    );
    expect(rows[2].props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ backgroundColor: "transparent" })]),
    );
  });

  it("not-playing row with matching id is not highlighted", async () => {
    const { getAllByTestId } = await render(
      <HomePlaylist items={items} playingId="r2" isPlaying={false} onPlay={jest.fn()} colors={colors} />,
    );
    const rows = getAllByTestId("home-playlist-row");
    expect(rows[1].props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ backgroundColor: "transparent" })]),
    );
  });
});
