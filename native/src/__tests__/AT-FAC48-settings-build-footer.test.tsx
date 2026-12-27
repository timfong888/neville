/**
 * FAC-48: "I see at the footer [of Settings] the TestFlight build number so that I know what build
 * I am evaluating."
 *
 * The real config.ts runs against expo-constants as an iOS binary exposes it: CFBundleVersion is at
 * platform.ios.buildNumber, and there is no top-level nativeBuildVersion.
 */
import React from "react";
import { render } from "@testing-library/react-native";

const mockConstants = { expoConfig: { version: "" }, platform: { ios: { buildNumber: "" } } };
jest.mock("expo-constants", () => ({ __esModule: true, default: mockConstants }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));
jest.mock("../seams/settings", () => ({
  settings: { write: jest.fn() },
  useSettings: () => ({
    settings: { tone: "calm", voiceId: "v1", language: "en", speedStep: "normal", cadenceStep: "normal", appearance: "system" },
  }),
}));
jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../seams/music", () => ({ musicPlayer: {} }));
jest.mock("../ui/OptionRow", () => ({ OptionRow: () => null, SmallButton: () => null }));
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../ui/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
jest.mock("../ui/CollapsibleSection", () => ({ CollapsibleSection: () => null }));
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: () => null }));
jest.mock("../ui/ToneSection", () => ({ ToneSection: () => null }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ type: {}, colors: {} }) }));
jest.mock("../watchSync", () => ({ useWatchSync: () => ({ state: { supported: false } }) }));

async function renderSettings(version: string, buildNumber: string) {
  mockConstants.expoConfig.version = version;
  mockConstants.platform.ios.buildNumber = buildNumber;
  jest.resetModules();
  // config.ts reads Constants once at import, so reload it, but keep the renderer's React.
  jest.doMock("react", () => React);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SettingsScreen = require("../../app/(tabs)/settings").default;
  return render(<SettingsScreen />);
}

it("AT-FAC48-1: a TestFlight build's Settings footer shows its version and build number", async () => {
  const { getByText } = await renderSettings("2.0.0", "223");
  expect(getByText(/^v2\.0\.0 \(build 223\) · /)).toBeTruthy();
});

it("AT-FAC48-2: the App Store release's Settings footer shows that release's version and build number", async () => {
  const { getByText } = await renderSettings("2.1.0", "240");
  expect(getByText(/^v2\.1\.0 \(build 240\) · /)).toBeTruthy();
});
