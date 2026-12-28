import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));
jest.mock("../create/useSample", () => ({ useSample: () => ({ playing: null, error: null, stop: jest.fn() }) }));
const mockWrite = jest.fn().mockResolvedValue(true);
jest.mock("../seams/settings", () => ({
  settings: { write: (patch: unknown) => mockWrite(patch) },
  useSettings: () => ({
    settings: { tone: "calm", voiceId: "v1", language: "en", speedStep: "normal", cadenceStep: "natural", appearance: "system" },
    ready: true,
  }),
}));
jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../seams/music", () => ({ musicPlayer: { diagnostics: () => ({}) } }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ type: {}, colors: {} }) }));
jest.mock("../config", () => ({ appVersion: "1.0.0", gitSha: "abc1234", nativeBuildVersion: "200" }));
jest.mock("../watchSync", () => ({ useWatchSync: () => ({ state: { supported: false } }) }));
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../ui/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
jest.mock("../ui/SettingsFooter", () => ({ SettingsFooter: () => null }));
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: () => null }));
jest.mock("../ui/ToneSection", () => ({ ToneSection: () => null }));
// Appearance has its own story (NEV-68), so its section and rows are left out of this one.
jest.mock("../ui/CollapsibleSection", () => ({ CollapsibleSection: () => null }));
jest.mock("../ui/OptionRow", () => {
  const { Pressable } = jest.requireActual("react-native");
  return {
    OptionRow: ({ label, onPress }: { label: string; onPress: () => void }) => <Pressable accessibilityLabel={label} onPress={onPress} />,
    SmallButton: () => null,
  };
});

import SettingsScreen from "../../app/(tabs)/settings";

const texts = (screen: Awaited<ReturnType<typeof render>>) =>
  screen.container.queryAll((n) => n.type === "Text").map((n) => n.children.join("")).filter((t) => t && t !== "Appearance");

test('AT-939-1: the "Your choices are kept" paragraph no longer shows', async () => {
  const screen = await render(<SettingsScreen />);
  expect(screen.queryByText(/Your choices are kept/)).toBeNull();
});

test("AT-939-2: no other Settings text or behaviour changes", async () => {
  const screen = await render(<SettingsScreen />);
  const kept = ["Language", "Voices are shown for the language you choose."];
  expect(texts(screen)).toEqual(kept);
  await fireEvent.press(screen.getByLabelText("English"));
  expect(mockWrite).toHaveBeenCalledWith({ language: "en" });
  await waitFor(() => expect(texts(screen)).toEqual([...kept, "Saved. Language set to English on this device."]));
});
