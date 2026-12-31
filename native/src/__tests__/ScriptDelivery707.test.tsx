/**
 * AT-707-2: Review your script screen shows DeliverySection (voice, tone,
 * speed, pauses) before "Record", defaulted from Settings.
 *
 * Fails without the fix (script.tsx showed only "Voice: … · Change").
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
  save: jest.fn(() => Promise.resolve("saved")),
  useCreate: () => mockCreateState,
}));

jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ nowPlaying: { stop: jest.fn() }, useNowPlaying: () => null }));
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
import { api } from "../api";
import { pickSpeed, pickCadence } from "../create/session";

// ── Test ──────────────────────────────────────────────────────────────────────

beforeEach(() => {
  deliveryTracker.callCount = 0;
  deliveryTracker.lastProps = null;
  (api.rerecord as jest.Mock).mockClear();
  mockCreateState = {
    want: "I am calm", used: 0, making: false, gate: false,
    made: BASE_MADE as typeof BASE_MADE & { recording: typeof BASE_MADE.recording | null }, paywallError: null,
    voiceId: "v1", voiceName: "Sample Voice",
    speedStep: "slower" as SpeedStep, cadenceStep: "natural" as CadenceStep, tone: "calm" as ToneId,
    variant: 0, picked: null as string | null, savedId: "", scriptMode: "enhance" as "enhance" | "exact",
  };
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

it("AT-707-P1: non-default delivery matching recording does not trigger spurious re-record", async () => {
  // All delivery values match the recording snapshot → needsRerecord must be false
  const nonDefaultMade = {
    ...BASE_MADE,
    tone: "energetic" as const,
    speedStep: "faster" as const,
    cadenceStep: "long" as const,
    recording: { ...BASE_MADE.recording, voiceId: "v1" },
  };
  mockCreateState = {
    ...mockCreateState,
    made: nonDefaultMade,
    tone: "energetic" as const,
    speedStep: "faster" as const,
    cadenceStep: "long" as const,
    voiceId: "v1",
  };
  const screen = await render(<ReviewScript />);
  await act(async () => { fireEvent.press(screen.getByText("Record")); });
  expect(api.rerecord).not.toHaveBeenCalled();
});

it("AT-707-P1: voice-only change triggers re-record", async () => {
  // create state picks a different voice than what the recording used
  mockCreateState = { ...mockCreateState, voiceId: "v2" };
  const screen = await render(<ReviewScript />);
  await act(async () => { fireEvent.press(screen.getByText("Record")); });
  expect(api.rerecord).toHaveBeenCalledTimes(1);
});

it("#887: Review Script offers a separate voice retry when another voice spoke", async () => {
  const recording = { ...BASE_MADE.recording, requestedVoiceId: "v2" };
  mockCreateState = { ...mockCreateState, made: { ...BASE_MADE, recording }, voiceId: "v2" };
  const screen = await render(<ReviewScript />);
  expect(screen.getByText("Record")).toBeTruthy();

  jest.mocked(api.rerecord).mockRejectedValueOnce(new Error("Voice unavailable"));
  await fireEvent.press(screen.getByText("Re-record with selected voice"));
  expect(api.rerecord).toHaveBeenCalledWith(BASE_MADE.lines, "v2", expect.objectContaining({ originalVoiceId: "v1" }));

  mockCreateState = { ...mockCreateState, voiceId: recording.voiceId };
  await screen.rerender(<ReviewScript />);
  expect(screen.queryByText("Re-record with selected voice")).toBeNull();
});

it("AT-707-P1: speed/cadence picks on script screen do not persist to Settings (asDefault=false)", async () => {
  await render(<ReviewScript />);
  const { onPickSpeed, onPickCadence } = deliveryTracker.lastProps as Record<string, (id: string) => void>;
  onPickSpeed("faster");
  onPickCadence("long");
  expect(pickSpeed).toHaveBeenCalledWith("faster", false);
  expect(pickCadence).toHaveBeenCalledWith("long", false);
});

it("AT-707-P1: pressing Record when tone changed triggers re-record with the chosen tone", async () => {
  const mockRerecord = api.rerecord as jest.Mock;
  mockRerecord.mockResolvedValueOnce({
    audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "v1", voiceName: "Voice", starts: [],
  });
  // User changed tone to energetic while recording was made with calm. This voice takes no style
  // instruction, so the tone needs a second line to change the audio (#928).
  mockCreateState = { ...mockCreateState, tone: "energetic" as const, made: { ...BASE_MADE, lines: ["I am calm.", "I am here."] } };

  const screen = await render(<ReviewScript />);
  await act(async () => {
    fireEvent.press(screen.getByText("Record"));
  });
  expect(mockRerecord).toHaveBeenCalledTimes(1);
  expect(mockRerecord.mock.calls[0][2]).toMatchObject({ tone: "energetic" });
});
