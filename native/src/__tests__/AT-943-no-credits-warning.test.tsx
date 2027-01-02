/**
 * #943 (NEV-73): "You have no recordings left" goes away when a purchase completes,
 * and the purchase sheet stays closed. Runs the real re-record session and credits store.
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import { ApiError } from "@/lib/api/client";

let mockId = "";
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useFocusEffect: (effect: () => void) => require("react").useEffect(effect, [effect]),
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: mockId }),
  useRouter: () => ({ dismissTo: jest.fn(), navigate: jest.fn(), push: jest.fn(), back: jest.fn() }),
}));
jest.mock("../seams/library", () => ({ library: { get: jest.fn(), subscribe: () => () => {}, save: jest.fn() } }));
jest.mock("../seams/kv", () => ({ kv: { get: async () => null, set: async () => true, remove: async () => {} } }));
jest.mock("../seams/audio", () => ({ audio: {} }));
jest.mock("../player/nowPlayingStore", () => ({ nowPlaying: { play: jest.fn() } }));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: false }));
jest.mock("../reportFailure", () => ({ reportUnanswered: jest.fn() }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: true }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => {
  const { Pressable, Text } = require("react-native");
  return { PaywallSheet: ({ onPurchased }: { onPurchased: () => void }) => <Pressable onPress={onPurchased}><Text>Buy</Text></Pressable> };
});
jest.mock("../accountStore", () => ({ useAccountView: () => ({ account: {} }) }));
jest.mock("../api", () => ({ api: { voices: jest.fn(() => Promise.resolve({ voices: [] })), rerecord: jest.fn(), credits: jest.fn() } }));
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: () => null }));
jest.mock("../ui/RerecordFailureFeedback", () => ({ RerecordFailureFeedback: () => null }));
jest.mock("../components/DeepenPanel", () => ({ DeepenPanel: () => null }));
jest.mock("../create/GeneratingScreen", () => ({ GeneratingScreen: () => null }));
jest.mock("../ui/Button", () => {
  const { Pressable, Text } = require("react-native");
  return { Button: ({ label, onPress }: { label: string; onPress?: () => void }) => <Pressable onPress={onPress}><Text>{label}</Text></Pressable> };
});
jest.mock("../ui/Screen", () => {
  const { View } = require("react-native");
  return { Screen: ({ children, hero }: { children: React.ReactNode; hero?: React.ReactNode }) => <View>{hero}{children}</View> };
});
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: {}, type: {} }) }));

import LibraryDetail from "../../app/(tabs)/library/[id]";
import { clearCredits } from "../creditsStore";

const WARNING = "You have no recordings left. Get more to keep going.";
const api = () => jest.requireMock("../api").api as { rerecord: jest.Mock; credits: jest.Mock };
const balance = (n: number) => api().credits.mockResolvedValue({ balance: n, unlimited: false, paywallEnabled: true, hasPurchased: false, packs: [] });

async function open(id: string) {
  mockId = id;
  jest.requireMock("../seams/library").library.get.mockResolvedValue({ id, title: "Sample", want: "calm", firstName: "User", lines: ["I am calm."], voiceId: "v1", voiceName: "Sample Voice", hasAudio: true, createdAt: 1, updatedAt: 1 });
  const screen = await render(<LibraryDetail />);
  await act(async () => {});
  return screen;
}

async function refused(id: string, cachedBalance = 0) {
  balance(cachedBalance);
  api().rerecord.mockRejectedValue(new ApiError("No credits.", 402, "no_credits"));
  const screen = await open(id);
  await fireEvent.press(screen.getByText("Re-Record · 1 recording"));
  await act(async () => {});
  expect(screen.getByText(WARNING)).toBeTruthy();
  return screen;
}

beforeEach(() => { jest.useFakeTimers(); clearCredits(); });
afterEach(() => { jest.useRealTimers(); });

it("clears the warning and the sheet when the purchase completes, before and after the recordings arrive, and after leaving and returning", async () => {
  const screen = await refused("bought");
  await fireEvent.press(screen.getByText("Buy"));
  await act(async () => {});
  // Paid, but the webhook has not added the recordings yet: the balance still reads 0.
  expect(screen.queryByText(WARNING)).toBeNull();
  expect(screen.queryByText("Buy")).toBeNull();

  balance(5);
  await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
  expect(screen.queryByText(WARNING)).toBeNull();
  expect(screen.queryByText("Buy")).toBeNull();
  expect(screen.getByText("Uses 1 recording.")).toBeTruthy();

  await screen.unmount();
  const back = await open("bought");
  expect(back.queryByText(WARNING)).toBeNull();
  expect(back.queryByText("Buy")).toBeNull();
});

it("clears the warning on return when the recordings arrived while the listener was away", async () => {
  const screen = await refused("away");
  await screen.unmount();
  balance(5);
  expect((await open("away")).queryByText(WARNING)).toBeNull();
});

it("keeps the warning when the app had an out-of-date balance", async () => {
  await refused("stale", 1);
});
