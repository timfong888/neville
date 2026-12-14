/**
 * AT-707-3: Create screen (Wish step) uses the shared DeliverySection component,
 * not the old VoiceSection without tone.
 *
 * Fails without the fix (index.tsx imported VoiceSection).
 */
import React from "react";
import { render } from "@testing-library/react-native";

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock("expo-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => {
    const { Text: T } = require("react-native");
    return <T>{children}</T>;
  },
  useFocusEffect: () => {},
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("@/lib/create", () => ({
  EXAMPLES: ["I am at peace"],
  MAX_WANT: 200,
}));

jest.mock("@/lib/createGate", () => ({
  createAccess: () => "free",
  createButtonProps: () => ({ label: "Create", disabled: false }),
  createDisabledWhileCreditsLoading: () => false,
  freeNoteFor: () => "",
  isSignedIn: () => false,
  nameHintInfo: () => ({ hint: "", nameLabel: null }),
  showResetDemo: () => false,
  needsRecordingFirst: () => false,
}));

jest.mock("../accountStore", () => ({
  refreshAccount: jest.fn(() => Promise.resolve()),
  useAccountView: () => ({ account: {}, checked: true }),
}));

jest.mock("../create/session", () => ({
  create: jest.fn(() => true),
  edit: jest.fn(),
  load: jest.fn(() => Promise.resolve()),
  pickCadence: jest.fn(),
  pickSpeed: jest.fn(),
  pickTone: jest.fn(),
  pickVoice: jest.fn(),
  reset: jest.fn(),
  setScriptMode: jest.fn(),
  useCreate: () => ({
    want: "",
    used: 0,
    variant: 0,
    gate: false,
    making: false,
    picked: null,
    voiceId: "v1",
    voiceName: "Sample Voice",
    speedStep: "slower" as const,
    cadenceStep: "natural" as const,
    tone: "calm" as const,
    made: null,
    savedId: "",
    paywallError: null,
    scriptMode: "enhance" as const,
  }),
}));

jest.mock("../profileNameStore", () => ({
  loadProfileName: jest.fn(() => Promise.resolve()),
  useFirstName: () => null,
}));

jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));

jest.mock("../create/ui", () => {
  const mockReact = require("react");
  const { Pressable, Text: T } = require("react-native");
  return {
    Button: ({ label, onPress }: { label: string; onPress?: () => void }) =>
      mockReact.createElement(Pressable, { onPress }, mockReact.createElement(T, null, label)),
    Gate: () => null,
    useCreateStyles: () => ({ muted: {}, card: {}, row: {}, p: {}, link: {}, input: {}, area: {}, scriptRow: {} }),
  };
});

jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../ui/Screen", () => {
  const mockReact = require("react");
  const { View: V } = require("react-native");
  return {
    Screen: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) =>
      mockReact.createElement(V, null, children, footer),
  };
});

jest.mock("../config", () => ({ PAYWALL_ENABLED: false }));
jest.mock("../creditsStore", () => ({
  fetchCredits: jest.fn(() => Promise.resolve()),
  settleCreditsAfterPurchase: jest.fn(),
  useCredits: () => null,
}));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("@/lib/paywall", () => ({ needsRecordingFirst: () => false, shouldShowPaywall: () => false }));

// ── DeliverySection tracker ───────────────────────────────────────────────────

const deliveryTracker = { callCount: 0, lastProps: null as Record<string, unknown> | null };
jest.mock("../ui/DeliverySection", () => ({
  DeliverySection: (props: Record<string, unknown>) => {
    deliveryTracker.callCount++;
    deliveryTracker.lastProps = props;
    return null;
  },
}));

import Wish from "../../app/(tabs)/create/index";

// ── Test ──────────────────────────────────────────────────────────────────────

beforeEach(() => {
  deliveryTracker.callCount = 0;
  deliveryTracker.lastProps = null;
});

it("AT-707-3: Create screen renders DeliverySection (not VoiceSection)", async () => {
  await render(<Wish />);
  expect(deliveryTracker.callCount).toBeGreaterThan(0);
});

it("AT-707-3: DeliverySection on Create receives toneId from create state", async () => {
  await render(<Wish />);
  expect(deliveryTracker.lastProps).toMatchObject({ toneId: "calm" });
});
