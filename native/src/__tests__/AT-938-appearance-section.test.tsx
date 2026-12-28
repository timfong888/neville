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

import SettingsScreen from "../../app/(tabs)/settings";

const header = "Appearance: System";

beforeEach(() => mockWrite.mockClear());

test("AT-938-1: Appearance expands and collapses like Speed and Tone", async () => {
  const screen = await render(<SettingsScreen />);
  expect(screen.queryByRole("radio", { name: "Dark" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: header }));
  expect(screen.getByRole("radio", { name: "Dark" })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: header }));
  expect(screen.queryByRole("radio", { name: "Dark" })).toBeNull();
});

test("AT-938-2: Appearance sits directly after Pauses", async () => {
  const screen = await render(<SettingsScreen />);
  const shown = screen.container.queryAll((n) => n.type === "Text").map((n) => n.children.join(""));
  const pauses = shown.indexOf("Pauses");
  expect(shown.slice(pauses, pauses + 7)).toEqual(["Pauses", "Natural", "▼", "Appearance", "System", "▼", "Language"]);
});

test("AT-938-3: the Appearance choices and saved value are unchanged", async () => {
  const screen = await render(<SettingsScreen />);
  await fireEvent.press(screen.getByRole("button", { name: header }));
  for (const note of ["Follows your device setting", "Deep space immersive", "Calm lavender air"]) {
    expect(screen.getByText(note)).toBeTruthy();
  }
  expect(screen.getByRole("radio", { name: "System" }).props.accessibilityState?.checked).toBe(true);
  await fireEvent.press(screen.getByRole("radio", { name: "Dark" }));
  expect(mockWrite).toHaveBeenCalledWith({ appearance: "dark" });
  await waitFor(() => expect(screen.getByText("Saved. Dark appearance set on this device.")).toBeTruthy());
});
