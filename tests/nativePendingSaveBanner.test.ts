// Issue #672 / PR #674: a paid Deepen result that could not be saved is offered again from the
// Library screen, the durable place a user returns to, with a visible "Tap to retry".
//
// The mocks mirror tests/nativeN516LibraryNav.test.ts, which renders the same screen.

import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const { mockReplay, pendingState } = vi.hoisted(() => ({
  mockReplay: vi.fn(async () => 0),
  pendingState: { failed: 0, busy: false },
}));

vi.mock("@/native/src/create/saveRecovery", () => ({
  usePendingSaves: () => pendingState,
  replayPendingSaves: (...args: unknown[]) => mockReplay(...args),
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }),
  useFocusEffect: (_fn: unknown) => {},
}));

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
vi.mock("@/native/src/player/bellStore", () => ({ useBell: () => false, setBell: vi.fn() }));
vi.mock("@/native/src/player/musicStore", () => ({ MUSIC_ENABLED: false }));
vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).nowPlayingStoreMock);
vi.mock("@/native/src/player/sessionStore", async () => (await import("./helpers/native-screen-mocks")).sessionStoreMock);
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: async () => null, set: async () => true, remove: async () => {} },
}));
vi.mock("@/native/src/seams/useLibrary", () => ({
  useLibrary: () => ({ lib: { manifestations: [mockM] }, ready: true, error: null, reload: vi.fn() }),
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
vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);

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

import LibraryScreen from "@/native/app/(tabs)/index";

const texts = (renderer: ReturnType<typeof create>) =>
  renderer.root.findAll((n) => n.type === "Text").flatMap((n) => React.Children.toArray(n.props.children)).map(String);

describe("Library banner for a paid recording that could not be saved", () => {
  beforeEach(() => {
    mockReplay.mockClear();
    pendingState.failed = 0;
    pendingState.busy = false;
  });

  it("shows nothing when every paid result is in the library", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(LibraryScreen)); });
    expect(renderer.root.findAll((n) => n.props.testID === "pending-save-banner")).toHaveLength(0);
  });

  it("names the failed save and Tap to retry runs the replay", () => {
    pendingState.failed = 1;
    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(LibraryScreen)); });

    expect(renderer.root.findAll((n) => n.props.testID === "pending-save-banner")).toHaveLength(1);
    const t = texts(renderer);
    expect(t).toContain("A paid recording could not be saved to your Library.");
    expect(t).toContain("Tap to retry");

    const btn = renderer.root.find((n) => n.props.testID === "btn-retry-pending");
    act(() => { btn.props.onPress(); });
    expect(mockReplay).toHaveBeenCalledTimes(1);
  });

  it("counts several, and reads Retrying… while the replay runs", () => {
    pendingState.failed = 2;
    pendingState.busy = true;
    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(React.createElement(LibraryScreen)); });
    const t = texts(renderer);
    expect(t).toContain("2 paid recordings could not be saved to your Library.");
    expect(t).toContain("Retrying…");
    expect(renderer.root.find((n) => n.props.testID === "btn-retry-pending").props.disabled).toBe(true);
  });
});
