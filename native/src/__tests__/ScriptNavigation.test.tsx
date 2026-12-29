/**
 * Tests for the new design: Script owns its result.
 * Gate blocks, paywall errors, and stale results are all handled inline on Script —
 * Wish never calls router.back().
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react-native";
import ReviewScript from "../../app/(tabs)/create/script";
import { mockCopyCode } from "../testing/copyCodeMock";

const mockPush = jest.fn();
const mockScriptDiffers = jest.fn(() => false);
const mockRerecord = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockLeave = jest.fn();
const mockNewVariation = jest.fn();
const mockUseCreate = jest.fn();
const mockUseCredits = jest.fn();

const DEFAULT_CREATE_STATE = {
  want: "I am calm", used: 0, making: true, gate: false, made: null as null,
  paywallError: null, voiceId: "voice", voiceName: "Voice",
  speedStep: "normal" as const, cadenceStep: "normal" as const, tone: "calm" as const,
  scriptMode: "enhance" as const, variant: 0, picked: null, savedId: "",
};

jest.mock("expo-router", () => {
  const { View } = require("react-native");
  const mockNavigation = { addListener: (_type: string, _cb: unknown) => () => {} };
  return {
    Redirect: () => null,
    Stack: { Screen: () => null },
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo }),
    useNavigation: () => mockNavigation,
    usePreventRemove: (_prevent?: unknown, _cb?: unknown) => {},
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
  pickTone: jest.fn(),
  pickSpeed: jest.fn(),
  pickCadence: jest.fn(),
  pickVoice: jest.fn(),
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
jest.mock("../ui/CopyCode", () => require("../testing/copyCodeMock"));
jest.mock("@/lib/library/model", () => ({ newId: () => "00000000-0000-4000-8000-000000000000" }));
jest.mock("@/lib/scriptEdit", () => ({
  charOverage: () => 0,
  editEnablesRerecord: () => mockScriptDiffers(),
  editScriptFromMade: () => "My script.",
  linesFromText: () => ["My script."],
  rrErrorMessage: () => "Recording failed.",
}));
jest.mock("@/lib/reviewStatus", () => ({
  deriveReviewStatus: (o: { rrMessage: string; rrCode?: string }) =>
    o.rrMessage ? { message: o.rrMessage, code: o.rrCode, isError: true } : { message: "", isError: false, code: null },
  showTopNote: () => false,
}));
jest.mock("../api", () => ({ api: { rerecord: (...args: unknown[]) => mockRerecord(...args) } }));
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
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: ({ fixedVoiceName }: { fixedVoiceName?: string }) => {
  const { Text } = require("react-native");
  return fixedVoiceName ? <Text>Fixed voice: {fixedVoiceName}</Text> : null;
} }));

afterEach(() => cleanup());

beforeEach(() => {
  mockPush.mockReset();
  mockBack.mockReset();
  mockDismissTo.mockReset();
  mockLeave.mockReset();
  mockNewVariation.mockReset();
  mockUseCreate.mockReset();
  mockUseCredits.mockReset();
  mockScriptDiffers.mockReturnValue(false);
  mockRerecord.mockReset();
  mockCopyCode.mockClear();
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

// Case 2: tab switch — a content block stays on the failure screen, never calls back()
it("content block after tab switch shows failure instead of the script editor", async () => {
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

  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.getByText("Failed")).toBeTruthy();
  expect(screen.queryByLabelText("Script")).toBeNull();
  expect(screen.queryByText("Alternative script.")).toBeNull();
});

// Case 3: a content-blocked variation replaces the editor with failure.
it("content block on a variation shows failure without exposing an alternative script", async () => {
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

  expect(mockBack).not.toHaveBeenCalled();
  expect(screen.getByText("Failed")).toBeTruthy();
  expect(screen.queryByLabelText("Script")).toBeNull();
  expect(screen.queryByText("Alternative.")).toBeNull();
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

// Issue #715: a re-record that gets no answer still copies a reference, and it is this re-record's own
// attempt id (the one sent with the request), not the earlier generation's.
it("re-record failure with no server answer: CopyCode names this attempt, not the generation", async () => {
  mockScriptDiffers.mockReturnValue(true);
  mockRerecord.mockRejectedValueOnce(new Error("Network request failed"));
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      title: "Neville",
      lines: ["I am free."],
      note: "",
      recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "voice", voiceName: "Voice", starts: [] },
      attemptId: "first-generation-id",
      supportCode: "first123",
    },
  });
  await render(<ReviewScript />);
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Re-record with my edits" })); });
  await act(async () => {});

  const sent = mockRerecord.mock.calls[0][2] as { attemptId?: string };
  expect(sent.attemptId).toBe("00000000-0000-4000-8000-000000000000");
  expect(screen.getByText("Recording failed.")).toBeTruthy();
  const copy = mockCopyCode.mock.calls.at(-1)?.[0];
  expect(copy?.text).toContain(sent.attemptId);
  expect(copy?.text).not.toContain("first");
});


function fixedVoiceRecording() {
  return {
    ...DEFAULT_CREATE_STATE, making: false,
    made: {
      title: "Neville", lines: ["My script."], note: "",
      tone: "calm", speedStep: "normal", cadenceStep: "normal",
      recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "orpheus-tara", voiceName: "Dedicated voice", requestedVoiceId: "previous-picker", voiceRoute: "adult", starts: [] },
    },
  };
}

it("does not re-record a fixed voice because the picker selection differs", async () => {
  mockUseCreate.mockReturnValue(fixedVoiceRecording());
  await render(<ReviewScript />);
  expect(screen.getByText("Fixed voice: Dedicated voice")).toBeTruthy();
  expect(screen.queryByText("Re-record with my edits")).toBeNull();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Record this" })); });
  expect(mockRerecord).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledWith("/create/recording");
});

it.each(["script", "cadence"])("still records a real %s edit with the fixed voice", async (edit) => {
  const state = fixedVoiceRecording();
  if (edit === "script") mockScriptDiffers.mockReturnValue(true);
  if (edit === "cadence") { state.made.cadenceStep = "long"; state.made.lines = ["My script.", "Another line."]; }
  mockUseCreate.mockReturnValue(state);
  mockRerecord.mockResolvedValue({ audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "orpheus-tara", voiceRoute: "adult" });
  await render(<ReviewScript />);
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Re-record with my edits" })); });
  expect(mockRerecord).toHaveBeenCalledWith(expect.any(Array), "orpheus-tara", expect.objectContaining({ originalLines: state.made.lines }));
});

it.each(["tone", "speed"])("does not spend a credit for unsupported fixed-voice %s changes", async edit => {
  const state = fixedVoiceRecording();
  if (edit === "tone") state.made.tone = "soft";
  else state.made.speedStep = "slower";
  mockUseCreate.mockReturnValue(state);
  await render(<ReviewScript />);
  expect(screen.queryByText("Re-record with my edits")).toBeNull();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Record this" })); });
  expect(mockRerecord).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledWith("/create/recording");
});

// NEV-60 B (#928): a voice with no style instruction carries the tone only in the pauses between lines.
describe("AT-928-B7: a paid re-record is offered for a tone change only when it can change the audio", () => {
  it.each([
    ["fixed adult voice, one line", "orpheus-tara", "adult", 1, false],
    ["fixed adult voice, two lines", "orpheus-tara", "adult", 2, true],
    ["standard voice without style, one line", "orpheus-tara", undefined, 1, false],
    ["standard voice without style, two lines", "orpheus-tara", undefined, 2, true],
    ["standard voice with style, one line", "gemini-kore", undefined, 1, true],
  ] as const)("%s", async (_, voiceId, voiceRoute, lineCount, offered) => {
    const state = fixedVoiceRecording();
    state.made.tone = "soft";
    state.made.lines = ["My script.", "Another line."].slice(0, lineCount);
    state.made.recording = { ...state.made.recording, voiceId, voiceRoute: voiceRoute as string };
    mockUseCreate.mockReturnValue({ ...state, voiceId });
    await render(<ReviewScript />);
    expect(screen.queryByText("Re-record with my edits") !== null).toBe(offered);
  });
});
