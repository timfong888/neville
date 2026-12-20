/**
 * Acceptance tests for user story:
 * "I can see the exact app version and build, so a bug report names what I run."
 * Tickets: #633 (Settings footer), #678 (Profile footer). Both shipped.
 *
 * AC-1: Settings screen renders the version footer.
 * AC-2: Profile screen renders the version footer. (covered by ProfileFooter.test.tsx)
 * AC-3: Tapping the footer copies the full string to the clipboard.
 * AC-4: SHA shows the real commit when built with one. (covered by config.test.ts)
 * AC-5: SHA shows "dev" when no commit is injected. (covered by config.test.ts + settingsFooter.test.tsx)
 * AC-6: Env var takes priority over gitsha.json. (covered by config.test.ts)
 */
import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";

// --- AC-3: SettingsFooter component tap-to-copy ---

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(() => Promise.resolve()) }));

import { SettingsFooter } from "../ui/SettingsFooter";

it("AC-3 (#633): tapping the footer copies the version string to the clipboard", async () => {
  const { getByLabelText, getByText } = await render(
    <SettingsFooter version="2.0.0" buildNumber="210" sha="a1b2c3d" />,
  );

  fireEvent.press(getByLabelText("App version — tap to copy"));

  await waitFor(() => {
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith("v2.0.0 (build 210) · a1b2c3d");
    expect(getByText("Copied")).toBeTruthy();
  });
});

// --- AC-1: Settings screen renders the footer with real values ---

jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));
jest.mock("../../src/seams/voiceList", () => ({
  useVoices: () => ({ voices: [], defaultId: "v1", ready: true }),
}));
jest.mock("../../src/create/useSample", () => ({
  useSample: () => ({ playing: null, error: null, toggle: jest.fn(), stop: jest.fn(), clearError: jest.fn() }),
}));
jest.mock("../../src/seams/settings", () => ({
  settings: { write: jest.fn(), subscribe: jest.fn().mockReturnValue(() => {}) },
  useSettings: () => ({
    settings: { tone: "calm", voiceId: "v1", language: "en", speedStep: "normal", cadenceStep: "normal", appearance: "system" },
    ready: true,
  }),
}));
jest.mock("../../src/player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../../src/player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../../src/seams/music", () => ({
  musicPlayer: { diagnostics: () => ({ hasSession: false, shouldPlay: false, loadedPlaying: false, loading: null, events: [] }) },
}));
jest.mock("../../src/ui/OptionRow", () => ({ OptionRow: () => null, SmallButton: () => null }));
jest.mock("../../src/ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../../src/ui/Screen", () => ({
  Screen: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("../../src/theme", () => ({ space: { sm: 4, md: 8, lg: 16 }, radius: { sm: 4, md: 8, lg: 12, pill: 999 } }));
jest.mock("../../src/appearanceContext", () => ({
  useTheme: () => ({ type: { h2: {}, muted: {}, body: {} }, colors: { night: "#000", good: "#0f0", line: "#333", card: "#1a1a1a", bg: "#000", text: "#fff" }, gradients: {} }),
}));
jest.mock("../../src/config", () => ({
  appVersion: "2.0.0", gitSha: "b937c6e", nativeBuildVersion: "210", SHOW_VOICE_MODEL: false,
}));
jest.mock("@/lib/voiceDisplay", () => ({
  filterVoicesByLanguage: (voices: unknown[]) => voices,
  resolveVoiceForLanguage: () => ({ id: "v1", notice: null }),
  voiceRowNote: () => "",
}));
jest.mock("../../src/watchSync", () => ({
  useWatchSync: () => ({ text: "", state: { supported: false }, summary: { total: 0 }, syncing: false, syncNow: jest.fn() }),
}));
jest.mock("../../src/watchSyncCore", () => ({ describeSummary: () => "" }));
jest.mock("@/lib/delivery", () => ({
  DEFAULT_TONE_ID: "calm",
  TONES: [
    { id: "energetic", label: "Energetic", note: "Upbeat", speedFactor: 1, pauseFactor: 0.8 },
    { id: "calm", label: "Calm", note: "Steady", speedFactor: 1, pauseFactor: 1 },
  ],
}));
jest.mock("@/lib/voice/options", () => ({
  CADENCE_OPTIONS: [{ id: "natural", label: "Natural" }],
  DEFAULT_CADENCE_STEP: "natural",
  DEFAULT_SPEED_STEP: "slower",
  SPEED_OPTIONS: [{ id: "slower", label: "Slower" }],
  resolveSpeed: () => ({ id: "slower", label: "Slower" }),
  resolveCadence: () => ({ id: "natural", label: "Natural" }),
}));
jest.mock("../../src/ui/ToneSection", () => ({ ToneSection: () => null }));
jest.mock("../../src/ui/CollapsibleSection", () => ({
  CollapsibleSection: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("../../src/ui/DeliverySection", () => ({ DeliverySection: () => null }));
jest.mock("@/lib/voices", () => ({ resolveVoice: () => ({ id: "v1", name: "Test Voice" }) }));

import SettingsScreen from "../../app/(tabs)/settings";

it("AC-1 (#633): Settings screen renders the version footer with version, build and sha", async () => {
  const { getByText } = await render(<SettingsScreen />);
  expect(getByText("v2.0.0 (build 210) · b937c6e")).toBeTruthy();
});
