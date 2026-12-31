/**
 * NEV-90 https://github.com/timfong888/neville/issues/986
 * Review Your Script: top-level Tone, Speed and Pauses, one Record button, a clear ×, and Cancel.
 */
import React from "react";
import { StyleSheet } from "react-native";
import { act, fireEvent, render, type RenderResult } from "@testing-library/react-native";

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
jest.mock("expo-router", () => ({
  Link: () => null,
  Redirect: () => null,
  Stack: { Screen: () => null },
  useFocusEffect: () => {},
  useRouter: () => mockRouter,
  usePreventRemove: () => {},
}));

const MADE = {
  title: "Neville", lines: ["I am calm."], note: "", tone: "calm", speedStep: "slower", cadenceStep: "natural",
  recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "gemini-kore", voiceName: "Kore", starts: [] },
};
const INITIAL = {
  want: "I am calm", used: 0, making: false, gate: false, made: MADE, paywallError: null,
  voiceId: "gemini-kore", voiceName: "Kore", speedStep: "slower", cadenceStep: "natural", tone: "calm",
};
let mockState = { ...INITIAL };
jest.mock("../create/session", () => ({
  clearPaywallError: jest.fn(),
  edit: jest.fn(),
  leave: jest.fn(),
  newVariation: jest.fn(),
  updateMade: jest.fn(),
  pickVoice: jest.fn(),
  pickTone: jest.fn((tone: string) => { mockState = { ...mockState, tone }; }),
  pickSpeed: jest.fn((speedStep: string) => { mockState = { ...mockState, speedStep }; }),
  pickCadence: jest.fn((cadenceStep: string) => { mockState = { ...mockState, cadenceStep }; }),
  useCreate: () => mockState,
}));
jest.mock("@/lib/createGate", () => ({ canCreate: () => true, isSignedIn: () => true, gateCard: () => null }));
jest.mock("../accountStore", () => ({ useAccount: () => ({}) }));
jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ nowPlaying: { stop: jest.fn() }, useNowPlaying: () => null }));
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../create/GeneratingScreen", () => ({ GeneratingScreen: () => null }));
jest.mock("../ui/CopyCode", () => ({ CopyCode: () => null }));
jest.mock("../ui/Screen", () => {
  const { View } = require("react-native");
  return {
    Screen: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) => (
      <View>{children}<View testID="footer">{footer}</View></View>
    ),
  };
});
jest.mock("../api", () => ({ api: { rerecord: jest.fn(() => new Promise(() => {})) } }));
jest.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error {} }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false, SHOW_VOICE_MODEL: false }));
jest.mock("../creditsStore", () => ({ fetchCredits: jest.fn(), settleCreditsAfterPurchase: jest.fn(), useCredits: () => null }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("../reference", () => ({ referenceText: () => "ref" }));
jest.mock("../seams/voiceList", () => ({
  useVoices: () => ({ voices: [{ id: "gemini-kore", name: "Kore", generate: true }], defaultId: "gemini-kore", ready: true, error: false }),
  resolveVoiceId: (id: string) => id,
}));
jest.mock("../seams/settings", () => ({ useSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("@/lib/voiceDisplay", () => ({ filterVoicesByLanguage: (v: unknown[]) => v, voiceRowNote: () => "" }));
jest.mock("../create/useSample", () => ({ useSample: () => ({ playing: null, toggle: jest.fn(), stop: jest.fn() }) }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: {}, type: {} }) }));

import ReviewScript from "../../app/(tabs)/create/script";
import { Button } from "../create/ui";
import { edit, leave, newVariation } from "../create/session";
import { api } from "../api";

const press = async (screen: RenderResult, name: string, role: "button" | "radio" = "button") => {
  await act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockState = { ...INITIAL };
});

it("AT-986-1: Voice, Tone, Speed and Pauses are separate top-level controls", async () => {
  const screen = await render(<ReviewScript />);
  for (const name of ["Voice: Kore", "Tone: Calm", "Speed: Slower", "Pauses: Natural"]) {
    expect(screen.getByRole("button", { name })).toBeTruthy();
  }
  await press(screen, "Voice: Kore");
  expect(screen.queryByRole("radiogroup", { name: "Tone" })).toBeNull();
  expect(screen.queryByRole("radiogroup", { name: "Speed" })).toBeNull();
  expect(screen.queryByRole("radiogroup", { name: "Pauses" })).toBeNull();
});

it("AT-986-2: one Record button in the footer, styled as Create's main button", async () => {
  const create = await render(<Button label="Create my manifestation" onPress={() => {}} />);
  const createStyle = StyleSheet.flatten(create.getByRole("button").props.style);
  await create.unmount();

  const screen = await render(<ReviewScript />);
  const records = screen.getAllByRole("button", { name: /record/i });
  expect(records).toHaveLength(1);
  expect(records[0]).toHaveTextContent("Record", { exact: true });
  expect(StyleSheet.flatten(records[0].props.style)).toEqual(createStyle);
  expect(screen.getByTestId("footer")).toContainElement(records[0]);
});

it("AT-986-3: no Write a new script and no Create another", async () => {
  const screen = await render(<ReviewScript />);
  expect(screen.queryByText(/write a new script/i)).toBeNull();
  expect(screen.queryByText(/create another/i)).toBeNull();
});

it("AT-986-4: the × empties the box and returns to Create without a new recording", async () => {
  const screen = await render(<ReviewScript />);
  await press(screen, "Clear script");
  expect(edit).toHaveBeenCalledWith({ want: "" });
  expect(leave).toHaveBeenCalled();
  expect(mockRouter.dismissTo).toHaveBeenCalledWith("/create");
  expect(newVariation).not.toHaveBeenCalled();
  expect(api.rerecord).not.toHaveBeenCalled();
});

it("AT-986-4: Cancel returns to Create and keeps the wish", async () => {
  const screen = await render(<ReviewScript />);
  await press(screen, "Cancel");
  expect(leave).toHaveBeenCalled();
  expect(mockRouter.dismissTo).toHaveBeenCalledWith("/create");
  expect(edit).not.toHaveBeenCalled();
});

it("AT-986-5: the chosen tone, speed and pauses go to the recording", async () => {
  const screen = await render(<ReviewScript />);
  for (const [chip, choice] of [["Tone: Calm", "Sleep"], ["Speed: Slower", "Faster"], ["Pauses: Natural", "Long"]]) {
    await press(screen, chip);
    await press(screen, choice, "radio");
    await screen.rerender(<ReviewScript />);
  }
  await press(screen, "Record");
  expect(api.rerecord).toHaveBeenCalledWith(
    MADE.lines, "gemini-kore", expect.objectContaining({ tone: "sleep", speedStep: "faster", cadenceStep: "long" }),
  );
});
