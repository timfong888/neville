/**
 * AT-707-2: Review your script screen shows DeliverySection (voice, tone,
 * speed, pauses) before "Record this", defaulted from Settings.
 *
 * Fails without the fix (script.tsx showed only "Voice: … · Change").
 */
import React from "react";
import { render } from "@testing-library/react-native";

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock("expo-router", () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() }),
}));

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
  useCreate: () => ({
    want: "I am calm",
    used: 0,
    making: false,
    gate: false,
    made: {
      title: "Neville",
      lines: ["I am calm."],
      note: "",
      recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "v1", voiceName: "Sample Voice", starts: [] },
      attemptId: "a1",
    },
    paywallError: null,
    voiceId: "v1",
    voiceName: "Sample Voice",
    speedStep: "slower" as const,
    cadenceStep: "natural" as const,
    tone: "calm" as const,
    variant: 0,
    picked: null,
    savedId: "",
    scriptMode: "enhance" as const,
  }),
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
jest.mock("@/lib/attemptId", () => ({ newAttemptId: () => "attempt-1", codeRef: (s: string) => s }));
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

// ── Test ──────────────────────────────────────────────────────────────────────

beforeEach(() => {
  deliveryTracker.callCount = 0;
  deliveryTracker.lastProps = null;
});

it("AT-707-2: script screen renders DeliverySection with tone from create state", async () => {
  await render(<ReviewScript />);
  expect(deliveryTracker.callCount).toBeGreaterThan(0);
  expect(deliveryTracker.lastProps).toMatchObject({ toneId: "calm" });
});

it("AT-707-2: DeliverySection on script screen receives voiceId and speedStep from create state", async () => {
  await render(<ReviewScript />);
  expect(deliveryTracker.lastProps).toMatchObject({
    voiceId: "v1",
    speedStep: "slower",
    cadenceStep: "natural",
  });
});
