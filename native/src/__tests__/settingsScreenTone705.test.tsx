/**
 * AT-705: Settings screen uses the shared ToneSection component.
 * Fails without the fix (Settings had an inline tone group instead of ToneSection).
 */
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("expo-router", () => ({
  useFocusEffect: () => {},
}));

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

jest.mock("../../src/ui/OptionRow", () => ({
  OptionRow: () => null,
  SmallButton: () => null,
}));
jest.mock("../../src/ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../../src/ui/Screen", () => ({
  Screen: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("../../src/theme", () => ({ space: { sm: 4, md: 8, lg: 16 }, radius: { sm: 4, md: 8, lg: 12, pill: 999 } }));
jest.mock("../../src/appearanceContext", () => ({
  useTheme: () => ({ type: { h2: {}, muted: {}, body: {} }, colors: { night: "#000", good: "#0f0", line: "#333", card: "#1a1a1a", bg: "#000", text: "#fff" }, gradients: {} }),
}));
jest.mock("../../src/config", () => ({
  appVersion: "1.0.0", gitSha: "abc1234", nativeBuildVersion: "200", SHOW_VOICE_MODEL: false,
}));
jest.mock("../../src/ui/SettingsFooter", () => ({ SettingsFooter: () => null }));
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
    { id: "soft", label: "Soft", note: "Gentle", speedFactor: 0.97, pauseFactor: 1.2 },
    { id: "sleep", label: "Sleep", note: "Hushed", speedFactor: 0.92, pauseFactor: 1.5 },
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

jest.mock("../../src/ui/DeliverySection", () => {
  const tracker = { callCount: 0, lastProps: null as Record<string, unknown> | null };
  return {
    DeliverySection: (props: Record<string, unknown>) => {
      tracker.callCount++;
      tracker.lastProps = props;
      return null;
    },
    __tracker: tracker,
  };
});

jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Test Voice" }),
}));

import SettingsScreen from "../../app/(tabs)/settings";

it("Settings screen renders the shared DeliverySection with the saved tone (AT-705)", async () => {
  const { __tracker } = jest.requireMock("../../src/ui/DeliverySection") as {
    __tracker: { callCount: number; lastProps: Record<string, unknown> | null };
  };
  __tracker.callCount = 0;
  __tracker.lastProps = null;
  await render(<SettingsScreen />);
  expect(__tracker.callCount).toBeGreaterThan(0);
  expect(__tracker.lastProps).toMatchObject({ toneId: "calm", alwaysOpen: true, voiceOnly: true });
});
