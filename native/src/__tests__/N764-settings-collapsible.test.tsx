import React from "react";
import { View } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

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
jest.mock("../../src/theme", () => ({ space: { sm: 4, md: 8, lg: 16 }, radius: { md: 8 } }));
jest.mock("../../src/appearanceContext", () => ({
  useTheme: () => ({ type: { h2: {}, muted: {}, body: {} }, colors: { night: "#000", good: "#0f0", line: "#333", card: "#1a1a1a", bg: "#000", text: "#fff" }, gradients: {} }),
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
    { id: "calm", label: "Calm", note: "Default" },
    { id: "soft", label: "Soft", note: "Gentle" },
  ],
}));
jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Sample Voice" }),
}));
jest.mock("@/lib/voice/options", () => ({
  SPEED_OPTIONS: [{ id: "slower", label: "Slower" }, { id: "normal", label: "Normal" }],
  CADENCE_OPTIONS: [{ id: "natural", label: "Natural" }, { id: "slow", label: "Slow" }],
  resolveSpeed: () => ({ id: "slower", label: "Slower" }),
  resolveCadence: () => ({ id: "natural", label: "Natural" }),
}));
jest.mock("../../src/ui/ToneSection", () => ({ ToneSection: () => null }));
const deliveryTracker: { callCount: number; lastProps: Record<string, unknown> | null } = { callCount: 0, lastProps: null };
jest.mock("../../src/ui/DeliverySection", () => ({
  DeliverySection: (props: Record<string, unknown>) => {
    deliveryTracker.callCount++;
    deliveryTracker.lastProps = props;
    return null;
  },
}));
jest.mock("../../src/ui/CollapsibleSection", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require("react-native");
  return {
    CollapsibleSection: ({ children, testID }: { children: React.ReactNode; testID?: string }) => (
      <View testID={testID}>{children}</View>
    ),
  };
});

import SettingsScreen from "../../app/(tabs)/settings";

beforeEach(() => {
  deliveryTracker.callCount = 0;
  deliveryTracker.lastProps = null;
});

describe("N764 Settings collapsible sections", () => {
  it("renders a collapsible Voice section", async () => {
    const { getByTestId } = await render(<SettingsScreen />);
    expect(getByTestId("settings-voice-section")).toBeTruthy();
  });

  it("renders a collapsible Tone section", async () => {
    const { getByTestId } = await render(<SettingsScreen />);
    expect(getByTestId("settings-tone-section")).toBeTruthy();
  });

  it("renders a collapsible Speed section", async () => {
    const { getByTestId } = await render(<SettingsScreen />);
    expect(getByTestId("settings-speed-section")).toBeTruthy();
  });

  it("renders a collapsible Pauses section", async () => {
    const { getByTestId } = await render(<SettingsScreen />);
    expect(getByTestId("settings-pauses-section")).toBeTruthy();
  });

  it("does not pass showSampleVoices to DeliverySection", async () => {
    await render(<SettingsScreen />);
    expect(deliveryTracker.callCount).toBeGreaterThan(0);
    expect(deliveryTracker.lastProps).not.toHaveProperty("showSampleVoices", true);
  });

  it("renders all four collapsible sections", async () => {
    const { getByTestId } = await render(<SettingsScreen />);
    expect(getByTestId("settings-voice-section")).toBeTruthy();
    expect(getByTestId("settings-tone-section")).toBeTruthy();
    expect(getByTestId("settings-speed-section")).toBeTruthy();
    expect(getByTestId("settings-pauses-section")).toBeTruthy();
  });
});

describe("CollapsibleSection toggle", () => {
  it("body is hidden by default and shown after pressing the header", async () => {
    // Use the real component to verify the toggle interaction isn't broken
    const { CollapsibleSection: Real } = jest.requireActual("../../src/ui/CollapsibleSection") as typeof import("../../src/ui/CollapsibleSection");
    const { queryByTestId, getByRole } = await render(
      <Real title="Voice" summary="Sample Voice" testID="cs-wrap">
        <View testID="cs-body" />
      </Real>,
    );
    expect(queryByTestId("cs-body")).toBeNull();
    fireEvent.press(getByRole("button"));
    await waitFor(() => expect(queryByTestId("cs-body")).not.toBeNull());
  });
});
