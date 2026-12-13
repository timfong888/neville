/**
 * Tests for the new design: Script owns its result.
 * Gate blocks, paywall errors, and stale results are all handled inline on Script —
 * Wish never calls router.back().
 */
import React from "react";
import { cleanup, render, screen } from "@testing-library/react-native";
import ReviewScript from "../../app/(tabs)/create/script";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockLeave = jest.fn();
const mockNewVariation = jest.fn();
const mockUseCreate = jest.fn();
const mockUseCredits = jest.fn();

const DEFAULT_CREATE_STATE = {
  want: "I am calm", used: 0, making: true, gate: false, made: null as null,
  paywallError: null, voiceId: "voice", voiceName: "Voice",
  speedStep: "normal" as const, cadenceStep: "normal" as const, scriptMode: "enhance" as const,
  variant: 0, picked: null, savedId: "",
};

jest.mock("expo-router", () => {
  const { View } = require("react-native");
  return {
    Redirect: () => null,
    Stack: { Screen: () => null },
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo }),
  };
});
jest.mock("@/lib/createGate", () => ({ canCreate: () => true, isSignedIn: () => true }));
jest.mock("../accountStore", () => ({ useAccount: () => ({}) }));
jest.mock("../create/session", () => ({
  clearPaywallError: jest.fn(),
  leave: (...args: unknown[]) => mockLeave(...args),
  newVariation: (...args: unknown[]) => mockNewVariation(...args),
  useCreate: (...args: unknown[]) => mockUseCreate(...args),
  updateMade: jest.fn(),
}));
jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../create/ui", () => {
  const mockReact = require("react");
  const { Pressable, Text: MockText } = require("react-native");
  return {
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
      mockReact.createElement(Pressable, { accessibilityRole: "button", disabled, onPress }, mockReact.createElement(MockText, null, label)),
    Gate: () => null,
    useCreateStyles: () => ({ muted: {}, card: {}, row: {}, p: {}, link: {}, input: {}, area: {}, scriptRow: {} }),
  };
});
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../ui/Screen", () => {
  const mockReact = require("react");
  const { View: MockView } = require("react-native");
  return {
    Screen: ({ title, children, footer }: { title?: string; children: React.ReactNode; footer?: React.ReactNode }) => {
      const { Text: MockText } = require("react-native");
      return mockReact.createElement(
        MockView,
        null,
        title ? mockReact.createElement(MockText, null, title) : null,
        children,
        footer,
      );
    },
  };
});
jest.mock("../create/GeneratingScreen", () => ({
  GeneratingScreen: ({ making }: { making: boolean }) => {
    const mockReact = require("react");
    const { Text: MockText } = require("react-native");
    return mockReact.createElement(MockText, { testID: "generating-screen" }, making ? "Creating…" : "Failed");
  },
}));
jest.mock("@/lib/attemptId", () => ({
  codeRef: (id: string) => (id ?? "").replace(/-/g, "").slice(0, 8).toLowerCase(),
  clipboardText: (attemptId?: string | null, supportCode?: string | null) => `ref:${attemptId ?? supportCode ?? ""}`,
}));
jest.mock("../ui/CopyCode", () => ({
  CopyCode: (props: { code: string; prefix?: string }) => {
    const mockReact = require("react");
    const { Text: MockText } = require("react-native");
    return mockReact.createElement(MockText, { testID: "copy-code" }, `${props.prefix ?? "Support"}: ${props.code}`);
  },
}));
jest.mock("@/lib/scriptEdit", () => ({
  charOverage: () => 0,
  editEnablesRerecord: () => false,
  editScriptFromMade: () => "My script.",
  linesFromText: () => ["My script."],
  rrErrorMessage: () => "",
}));
jest.mock("@/lib/reviewStatus", () => ({
  deriveReviewStatus: () => ({ message: "", isError: false, code: null }),
  showTopNote: () => false,
}));
jest.mock("../api", () => ({ api: {} }));
jest.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error {} }));
jest.mock("../theme", () => ({ space: { md: 12 } }));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({ colors: { text: "#fff", warn: "#f00", accent: "#00f", muted: "#666", border: "#333" } }),
}));
jest.mock("../config", () => ({ PAYWALL_ENABLED: true }));
jest.mock("../creditsStore", () => ({
  fetchCredits: jest.fn(() => Promise.resolve()),
  settleCreditsAfterPurchase: jest.fn(),
  useCredits: (...args: unknown[]) => mockUseCredits(...args),
}));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({
  PaywallSheet: () => {
    const mockReact = require("react");
    const { Text: MockText } = require("react-native");
    return mockReact.createElement(MockText, { testID: "paywall-sheet" }, "PaywallSheet");
  },
}));
jest.mock("@/lib/paywall", () => ({ shouldShowPaywall: () => false }));

afterEach(() => cleanup());

beforeEach(() => {
  mockPush.mockReset();
  mockBack.mockReset();
  mockDismissTo.mockReset();
  mockLeave.mockReset();
  mockNewVariation.mockReset();
  mockUseCreate.mockReset();
  mockUseCredits.mockReset();
  mockUseCreate.mockReturnValue({ ...DEFAULT_CREATE_STATE });
  mockUseCredits.mockReturnValue(null);
});

// Case 1: back during Creating
it("unmounts cleanly while creating and cancels the in-flight request via leave()", async () => {
  mockUseCreate.mockReturnValue({ ...DEFAULT_CREATE_STATE, making: true });
  const { unmount } = await render(<ReviewScript />);

  // GeneratingScreen is showing while making=true
  expect(screen.getByTestId("generating-screen")).toBeTruthy();

  // Simulate user pressing Back — Script is popped; act() flushes the cleanup effect.
  const { act } = require("@testing-library/react-native");
  await act(async () => { unmount(); });
  expect(mockLeave).toHaveBeenCalledTimes(1);
  expect(mockBack).not.toHaveBeenCalled();
});

// Case 2: tab switch — gate block arrives; Script shows it inline, never calls back()
it("gate block after tab switch is shown inline on Script — no router.back()", async () => {
  mockUseCreate.mockReturnValue({ ...DEFAULT_CREATE_STATE, making: true });
  const { rerender } = await render(<ReviewScript />);
  expect(screen.getByTestId("generating-screen")).toBeTruthy();

  // Simulate: user switched to another tab while generating; gate block result arrives
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      gateBlock: true as const,
      note: "Content not allowed.",
      title: "Neville",
      lines: ["Alternative script."],
      recording: null,
      attemptId: "test-attempt",
    },
  });
  await rerender(<ReviewScript />);

  // Script must not navigate — gate block is shown inline in the review section
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
  // GeneratingScreen gone; review section present (Script textarea)
  expect(screen.queryByTestId("generating-screen")).toBeNull();
  expect(screen.getByLabelText("Script")).toBeTruthy();
});

// Case 3: variation after first success — gate block stays on Script
it("gate block on a variation stays inline on Script — no router.back()", async () => {
  // Start: first request succeeded (c.made has recording)
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      title: "Neville",
      lines: ["I am free."],
      note: "",
      recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "voice", voiceName: "Voice", starts: [] },
      attemptId: "first",
    },
  });
  const { rerender } = await render(<ReviewScript />);

  // Review section is showing (TextInput accessible as "Script")
  expect(screen.getByLabelText("Script")).toBeTruthy();

  // Variation returns a gate block
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      gateBlock: true as const,
      note: "Not allowed.",
      title: "Neville",
      lines: ["Alternative."],
      recording: null,
      attemptId: "variation",
    },
  });
  await rerender(<ReviewScript />);

  // Script must keep showing the result inline — no Wish back-navigation
  expect(mockBack).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Script")).toBeTruthy();
});

// Case 4: paywall error on a variation — shown on Script, never pops to Wish
it("paywall error on a variation is shown inline on Script — no router.back()", async () => {
  // Start: first request succeeded
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      title: "Neville",
      lines: ["I am free."],
      note: "",
      recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "voice", voiceName: "Voice", starts: [] },
      attemptId: "first",
    },
  });
  const { rerender } = await render(<ReviewScript />);
  expect(screen.getByLabelText("Script")).toBeTruthy();

  // Variation returns a paywall error
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    paywallError: { type: "timeout" as const, creditReturned: true },
  });
  await rerender(<ReviewScript />);

  // Script shows the paywall inline — not on Wish
  expect(mockBack).not.toHaveBeenCalled();
  expect(screen.getByText("Recording timed out. Your recording balance was restored.")).toBeTruthy();
});
