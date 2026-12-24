/**
 * #615: a double-tap on the Review screen's re-record button sends one request,
 * carrying one attempt id. https://github.com/timfong888/neville/issues/615
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import type { ToneId } from "@/lib/delivery";
import type { SpeedStep, CadenceStep } from "@/lib/voice/options";

// ── Mocks ─────────────────────────────────────────────────────────────────────

const BASE_MADE = {
  title: "Neville", lines: ["I am calm."], note: "",
  recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "v1", voiceName: "Sample Voice", starts: [] },
  attemptId: "a1",
  tone: "calm" as ToneId, speedStep: "slower" as SpeedStep, cadenceStep: "natural" as CadenceStep,
};
let mockCreateState = {
  want: "I am calm", used: 0, making: false, gate: false,
  made: BASE_MADE as typeof BASE_MADE & { recording: typeof BASE_MADE.recording | null }, paywallError: null,
  voiceId: "v1", voiceName: "Sample Voice",
  speedStep: "slower" as SpeedStep, cadenceStep: "natural" as CadenceStep, tone: "calm" as ToneId,
  variant: 0, picked: null as string | null, savedId: "", scriptMode: "enhance" as "enhance" | "exact",
};

jest.mock("expo-router", () => {
  const mockNavigation = { addListener: (_type: string, _cb: unknown) => () => {} };
  return {
    Redirect: () => null,
    Stack: { Screen: () => null },
    useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() }),
    useNavigation: () => mockNavigation,
    usePreventRemove: (_prevent?: unknown, _cb?: unknown) => {},
  };
});

jest.mock("@/lib/createGate", () => ({ canCreate: () => true, isSignedIn: () => true }));
jest.mock("../accountStore", () => ({ useAccount: () => ({}) }));

jest.mock("../create/session", () => ({
  clearPaywallError: jest.fn(),
  leave: jest.fn(),
  newVariation: jest.fn(),
  pickVoice: jest.fn(),
  pickTone: jest.fn(),
  pickSpeed: jest.fn(),
  pickCadence: jest.fn(),
  updateMade: jest.fn(),
  useCreate: () => mockCreateState,
}));

jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../create/ui", () => {
  const mockReact = require("react");
  const { Pressable, Text: T } = require("react-native");
  return {
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
      mockReact.createElement(Pressable, { accessibilityRole: "button", disabled, onPress }, mockReact.createElement(T, null, label)),
    Gate: () => null,
    useCreateStyles: () => ({ muted: {}, card: {}, row: {}, p: {}, link: {}, input: {}, area: {}, scriptRow: {} }),
  };
});
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../ui/Screen", () => {
  const mockReact = require("react");
  const { View: V } = require("react-native");
  return {
    Screen: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) =>
      mockReact.createElement(V, null, children, footer),
  };
});
jest.mock("../create/GeneratingScreen", () => ({ GeneratingScreen: () => null }));
jest.mock("../ui/CopyCode", () => ({ CopyCode: () => null }));
jest.mock("@/lib/library/model", () => ({ newId: () => "00000000-0000-4000-8000-000000000000" }));
jest.mock("@/lib/scriptEdit", () => ({
  charOverage: () => 0,
  editEnablesRerecord: () => false,
  editScriptFromMade: () => "I am calm.",
  linesFromText: () => ["I am calm."],
  rrErrorMessage: () => "Recording failed.",
}));
jest.mock("@/lib/reviewStatus", () => ({
  deriveReviewStatus: () => ({ message: "", isError: false, code: null }),
  showTopNote: () => false,
}));
jest.mock("../api", () => ({ api: { rerecord: jest.fn() } }));
jest.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error {} }));
jest.mock("../theme", () => ({ space: { md: 12 } }));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({ colors: { text: "#fff", warn: "#f00", accent: "#00f", muted: "#666" } }),
}));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false }));
jest.mock("../creditsStore", () => ({
  fetchCredits: jest.fn(() => Promise.resolve()),
  settleCreditsAfterPurchase: jest.fn(),
  useCredits: () => null,
}));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("@/lib/paywall", () => ({ shouldShowPaywall: () => false }));
let mockIds = 0;
jest.mock("@/lib/attemptId", () => ({ newAttemptId: () => `attempt-${++mockIds}`, codeRef: (s: string) => s }));
jest.mock("../reference", () => ({ referenceText: () => "ref" }));

// ── DeliverySection tracker ───────────────────────────────────────────────────

const deliveryTracker = { callCount: 0, lastProps: null as Record<string, unknown> | null };
jest.mock("../ui/DeliverySection", () => ({
  DeliverySection: (props: Record<string, unknown>) => {
    deliveryTracker.callCount++;
    deliveryTracker.lastProps = props;
    return null;
  },
}));

import ReviewScript from "../../app/(tabs)/create/script";
import { api } from "../api";

it("#615: a double-tap sends one request; the next tap sends a new attempt id", async () => {
  const mockRerecord = api.rerecord as jest.Mock;
  let fail!: (e: Error) => void;
  mockRerecord.mockImplementation(() => new Promise((_r, reject) => { fail = reject; }));
  mockCreateState = { ...mockCreateState, voiceId: "v2" }; // a change, so the button re-records

  const screen = await render(<ReviewScript />);
  const button = screen.getByText("Re-record with my edits");
  await act(async () => {
    fireEvent.press(button);
    fireEvent.press(button);
  });
  expect(mockRerecord).toHaveBeenCalledTimes(1);

  await act(async () => { fail(new Error("network")); });
  await act(async () => { fireEvent.press(screen.getByText("Re-record with my edits")); });
  expect(mockRerecord).toHaveBeenCalledTimes(2);
  expect(mockRerecord.mock.calls[1][2].attemptId).not.toBe(mockRerecord.mock.calls[0][2].attemptId);
});
