import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  np: { id: "recording", itemId: "recording", status: "playing", index: 0, progress: 0.8, position: 1, total: 1, loop: false, note: "" },
  get: vi.fn(),
  scrollTo: vi.fn(),
}));

// The shared mocks are imported inside factories because Vitest hoists mock registration.
vi.mock("react-native", async () => ({
  ...(await import("./helpers/native-screen-mocks")).reactNativeMock,
  Switch: "Switch", TextInput: "TextInput", TouchableOpacity: "TouchableOpacity",
}));
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" }, useLocalSearchParams: () => ({ id: "recording" }),
  useRouter: () => ({}), useFocusEffect: () => {},
}));
vi.mock("@/native/src/seams/library", () => ({ library: { get: state.get, subscribe: () => () => {}, audioUri: async () => null } }));
vi.mock("@/native/src/seams/audio", () => ({ audio: { configure: async () => {}, keep: async (_: string, uri: string) => uri } }));
vi.mock("@/native/src/seams/kv", () => ({ kv: { get: async () => null, set: async () => true } }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => state.np,
  nowPlaying: { atIndex: () => null }, playAll: {},
}));
vi.mock("@/native/src/player/sessionStore", async () => ({
  ...(await import("./helpers/native-screen-mocks")).sessionStoreMock,
  DEFAULT_LOOPS: 3, SESSION_MODES: ["until-stopped", "loops", "time"],
}));
vi.mock("@/native/src/player/musicStore", () => ({ MUSIC_ENABLED: false }));
vi.mock("@/native/src/accountStore", () => ({ useAccountView: () => ({ account: null }) }));
vi.mock("@/native/src/creditsStore", () => ({ useCredits: () => null }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/rerecordSession", () => ({ initSession: () => {}, useRerecordState: () => ({ status: "idle", balance: null }) }));
vi.mock("@/native/src/appearanceContext", async () => {
  const t = (await import("./helpers/native-screen-mocks")).themeMock;
  return { useTheme: () => ({ colors: t.colors, type: t.type, scheme: "dark" }) };
});
vi.mock("@/native/src/ui/Screen", () => ({ Screen: ({ hero, children }: { hero?: React.ReactNode; children?: React.ReactNode }) => React.createElement("Screen", null, hero, children) }));
vi.mock("@/native/src/ui/CurrentLinePanel", () => ({ CurrentLinePanel: "CurrentLinePanel" }));
vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/RecordingTabs", () => ({ RecordingTabs: "RecordingTabs" }));
vi.mock("@/native/src/components/DeepenPanel", () => ({ DeepenPanel: "DeepenPanel" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/image/Gallery", () => ({ ImageGallery: "ImageGallery" }));
vi.mock("@/native/src/paywall/PaywallSheet", () => ({ PaywallSheet: "PaywallSheet" }));
vi.mock("@/native/src/paywall/purchaseClient", () => ({ purchaseClient: {} }));
vi.mock("@/native/src/ui/DeliverySection", () => ({ DeliverySection: "DeliverySection" }));
vi.mock("@/native/src/ui/RerecordFailureFeedback", () => ({ RerecordFailureFeedback: "RerecordFailureFeedback" }));
vi.mock("@/native/src/api", () => ({ api: { library: {} } }));

import LibraryDetail from "@/native/app/(tabs)/library/[id]";

const lines = ["A long script line that wraps across several rows on a narrow device. ".repeat(4), "Second line", "The later line"];
const recording = { id: "recording", title: "Recording", lines, lineStarts: [0, 0.3, 0.7], hasAudio: true, updatedAt: 0 };

async function mount() {
  const { promise, resolve } = Promise.withResolvers<typeof recording>();
  state.get.mockReturnValue(promise);
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(LibraryDetail), { createNodeMock: () => ({ scrollTo: state.scrollTo }) }); });
  expect(renderer.root.findAllByProps({ testID: "script-scroll-list" })).toHaveLength(0);
  await act(async () => { resolve(recording); });
  return renderer;
}

function layout(height: number) { return { nativeEvent: { layout: { height } } }; }

beforeEach(() => {
  state.get.mockReset(); state.scrollTo.mockReset();
  Object.assign(state.np, { id: "recording", itemId: "recording", status: "playing", index: 0, progress: 0.8 });
});

describe("library detail playback script", () => {
  it("shows wrapped text and recenters using measured row heights, including later changes", async () => {
    const renderer = await mount();
    const list = renderer.root.findByProps({ testID: "script-scroll-list" });
    const rows = list.findAllByType("Text" as never);
    expect(rows.map((row) => row.props.children)).toEqual(lines);
    expect(rows[0].props.numberOfLines).toBeUndefined();
    await act(async () => {
      list.props.onLayout(layout(100));
      rows[0].props.onLayout(layout(120));
      rows[1].props.onLayout(layout(32));
      rows[2].props.onLayout(layout(32));
    });
    expect(state.scrollTo).toHaveBeenLastCalledWith({ y: 118, animated: true });
    await act(async () => { rows[0].props.onLayout(layout(172)); });
    expect(state.scrollTo).toHaveBeenLastCalledWith({ y: 170, animated: true });
    await act(async () => { renderer.unmount(); });
  });

  it.each(["single", "playlist"])("opens already-playing %s at its later line and holds it through the gap", async (mode) => {
    if (mode === "playlist") state.np.id = "all";
    const renderer = await mount();
    expect(renderer.root.findByType("CurrentLinePanel" as never).props.line).toBe(lines[2]);
    await act(async () => {
      state.np.index = 1;
      state.np.progress = 0;
      renderer.update(React.createElement(LibraryDetail));
    });
    expect(renderer.root.findByType("CurrentLinePanel" as never).props.line).toBe(lines[2]);
    await act(async () => { renderer.unmount(); });
  });
});
