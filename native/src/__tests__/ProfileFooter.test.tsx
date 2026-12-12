import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import Profile from "../../app/(tabs)/account";

const mockUseFocusEffect = jest.fn();

jest.mock("expo-router", () => ({
  useFocusEffect: (...args: unknown[]) => mockUseFocusEffect(...args),
}));
jest.mock("expo-apple-authentication", () => ({ isAvailableAsync: jest.fn(() => Promise.resolve(false)) }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(() => Promise.resolve()) }));
jest.mock("@/lib/deviceDataCopy", () => ({ ACCOUNT_DELETED: "Deleted", deleteAccountPrompt: () => "Delete?" }));
jest.mock("@/lib/firstName", () => ({ validateFirstName: () => "", MAX_FIRST_NAME: 50 }));
jest.mock("@/lib/architecture", () => ({ FREE_ANON_GENERATIONS: 1 }));
jest.mock("@/lib/credits", () => ({ CREDITS: { freeCredits: 1 } }));
jest.mock("@/lib/paywall", () => ({ shouldShowPaywall: () => false }));
jest.mock("../api", () => ({ api: { deleteAccount: jest.fn() } }));
jest.mock("../accountStore", () => ({ clearUser: jest.fn(), refreshAccount: jest.fn(() => Promise.resolve()), useAccount: () => null }));
jest.mock("../auth", () => ({ appleCodeForDeletion: jest.fn(), authClient: { signOut: jest.fn() }, signInWithApple: jest.fn(), signInWithAppleOnWeb: jest.fn() }));
jest.mock("../onboardingStore", () => ({ openOnboarding: jest.fn() }));
jest.mock("../deviceData", () => ({ deviceData: jest.fn() }));
jest.mock("../creditsStore", () => ({ clearCredits: jest.fn(), refreshCredits: jest.fn(), settleCreditsAfterPurchase: jest.fn(), useCredits: () => null }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("../profileNameStore", () => ({ loadProfileName: jest.fn(() => Promise.resolve()), saveProfileName: jest.fn(), useFirstName: () => "" }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false, appVersion: "2.0.0", nativeBuildVersion: "205", gitSha: "b937c6e" }));
jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: { muted: "#666", card: "#111", line: "#333", warn: "#f00", appleBg: "#fff", appleInk: "#000", text: "#fff" },
    type: { h2: {}, body: {}, muted: {} },
  }),
}));
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../ui/Screen", () => {
  const mockReact = require("react");
  const { View: MockView } = require("react-native");
  return { Screen: ({ children }: { children: React.ReactNode }) => mockReact.createElement(MockView, null, children) };
});

it("shows Profile's version footer and copies it when tapped", async () => {
  const { getByText, getByLabelText } = await render(<Profile />);
  const label = "v2.0.0 (build 205) · b937c6e";

  expect(getByText(label)).toBeTruthy();
  fireEvent.press(getByLabelText("App version — tap to copy"));

  await waitFor(() => {
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(label);
    expect(getByText("Copied")).toBeTruthy();
  });
});
