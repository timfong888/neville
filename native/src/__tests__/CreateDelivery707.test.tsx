/**
 * AT-707-3: Create screen (Wish step) uses the shared DeliverySection component,
 * not the old VoiceSection without tone.
 *
 * Fails without the fix (index.tsx imported VoiceSection).
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";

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
  createButtonProps: (_want: string, disabled: boolean) => ({ label: "Create", disabled }),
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
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
      mockReact.createElement(Pressable, { onPress, accessibilityRole: "button", disabled }, mockReact.createElement(T, null, label)),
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

jest.mock("../api", () => ({ api: { voices: jest.fn().mockResolvedValue({ voices: [] }) } }));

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
  jest.requireMock("../api").api.voices.mockReset().mockResolvedValue({ voices: [] });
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


it("names the account's fixed voice on the initial Create form", async () => {
  jest.requireMock("../api").api.voices.mockResolvedValue({ voices: [], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" } });
  await render(<Wish />);
  expect(deliveryTracker.lastProps).toMatchObject({ fixedVoiceName: "Tara" });
});

it("blocks Create while the voice lookup is pending or failed, then permits retry", async () => {
  let fail!: (error: Error) => void;
  jest.requireMock("../api").api.voices.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  const screen = await render(<Wish />);
  expect(screen.getByRole("button", { name: "Create" }).props.accessibilityState?.disabled).toBe(true);
  expect(deliveryTracker.callCount).toBe(0);
  await act(async () => { fail(new Error("Offline")); });
  expect(screen.getByRole("button", { name: "Create" }).props.accessibilityState?.disabled).toBe(true);
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Retry voice lookup" })); });
  expect(deliveryTracker.callCount).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Create" }).props.accessibilityState?.disabled).toBe(false);
});
