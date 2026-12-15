/**
 * AT-707-6: Settings screen uses DeliverySection (alwaysOpen, showSampleVoices).
 *
 * Fails without the fix (Settings had separate speed/cadence/tone/voice groups).
 */
import React from "react";
import { render } from "@testing-library/react-native";

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock("expo-router", () => ({
  useFocusEffect: () => {},
}));

jest.mock("../../src/create/useSample", () => ({
  useSample: () => ({ playing: null, error: null, stop: jest.fn() }),
}));

jest.mock("../../src/seams/settings", () => ({
  settings: { write: jest.fn() },
  useSettings: () => ({
    settings: { tone: "calm", voiceId: "v1", language: "en", speedStep: "slower", cadenceStep: "natural", appearance: "system" },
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
jest.mock("../../src/theme", () => ({ space: { sm: 4, md: 8, lg: 16 } }));
jest.mock("../../src/appearanceContext", () => ({
  useTheme: () => ({ type: { h2: {}, muted: {}, body: {} }, colors: { night: "#000", good: "#0f0" }, gradients: {} }),
}));
jest.mock("../../src/config", () => ({
  appVersion: "1.0.0", gitSha: "abc1234", nativeBuildVersion: "200",
}));
jest.mock("../../src/ui/SettingsFooter", () => ({ SettingsFooter: () => null }));
jest.mock("../../src/watchSync", () => ({
  useWatchSync: () => ({ text: "", state: { supported: false }, summary: { total: 0 }, syncing: false, syncNow: jest.fn() }),
}));
jest.mock("../../src/watchSyncCore", () => ({ describeSummary: () => "" }));
jest.mock("@/lib/delivery", () => ({
  DEFAULT_TONE_ID: "calm",
  TONES: [
    { id: "calm", label: "Calm" },
    { id: "soft", label: "Soft" },
  ],
}));

jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Sample Voice" }),
}));

// ── DeliverySection tracker ───────────────────────────────────────────────────

const deliveryTracker = { callCount: 0, lastProps: null as Record<string, unknown> | null };
jest.mock("../../src/ui/DeliverySection", () => ({
  DeliverySection: (props: Record<string, unknown>) => {
    deliveryTracker.callCount++;
    deliveryTracker.lastProps = props;
    return null;
  },
}));

import SettingsScreen from "../../app/(tabs)/settings";

beforeEach(() => {
  deliveryTracker.callCount = 0;
  deliveryTracker.lastProps = null;
});

it("AT-707-6: Settings renders DeliverySection with alwaysOpen, showSampleVoices, and correct defaults", async () => {
  await render(<SettingsScreen />);
  expect(deliveryTracker.callCount).toBeGreaterThan(0);
  expect(deliveryTracker.lastProps).toMatchObject({
    toneId: "calm",
    speedStep: "slower",
    cadenceStep: "natural",
    alwaysOpen: true,
    showSampleVoices: true,
  });
});
