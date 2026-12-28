/**
 * AT-945-1..4 https://github.com/timfong888/neville/issues/945
 * Voice, Tone, Speed and Pauses are four chips on Create.
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

jest.mock("expo-router", () => ({
  Link: () => null,
  useFocusEffect: () => {},
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock("@/lib/createGate", () => ({
  createAccess: () => "free",
  createButtonProps: (_want: string, disabled: boolean) => ({ label: "Create", disabled }),
  createDisabledWhileCreditsLoading: () => false,
  freeNoteFor: () => "",
  isSignedIn: () => false,
  nameHintInfo: () => ({ hint: "", nameLabel: null }),
  showResetDemo: () => false,
}));
jest.mock("@/lib/paywall", () => ({ needsRecordingFirst: () => false }));
jest.mock("../accountStore", () => ({
  refreshAccount: () => Promise.resolve(),
  useAccountView: () => ({ account: {}, checked: true }),
}));
jest.mock("../create/session", () => ({
  create: jest.fn(() => true),
  edit: jest.fn(),
  load: jest.fn(),
  pickCadence: jest.fn(),
  pickSpeed: jest.fn(),
  pickTone: jest.fn(),
  pickVoice: jest.fn(),
  reset: jest.fn(),
  setScriptMode: jest.fn(),
  useCreate: () => ({ want: "I am", used: 0, voiceId: "gemini-kore", voiceName: "Kore", speedStep: "slower", cadenceStep: "natural", tone: "calm", scriptMode: "enhance" }),
}));
jest.mock("../profileNameStore", () => ({ loadProfileName: () => Promise.resolve(), useFirstName: () => null }));
jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../create/ui", () => {
  const { Pressable, Text } = require("react-native");
  return {
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) => (
      <Pressable onPress={onPress} accessibilityRole="button" disabled={disabled}><Text>{label}</Text></Pressable>
    ),
    Gate: () => null,
    useCreateStyles: () => ({}),
  };
});
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../ui/Screen", () => {
  const { View } = require("react-native");
  return { Screen: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) => <View>{children}{footer}</View> };
});
let mockFixed: { id: string; name: string } | undefined;
jest.mock("../api", () => ({
  api: { voices: async () => ({ voices: [], default: "gemini-kore", voiceRoute: mockFixed ? "adult" : "standard", fixedVoice: mockFixed }) },
}));
jest.mock("../adultVoice", () => ({ adultVoiceOff: async () => false, setAdultVoiceOff: jest.fn() }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false, SHOW_VOICE_MODEL: false }));
jest.mock("../creditsStore", () => ({ fetchCredits: jest.fn(), settleCreditsAfterPurchase: jest.fn(), useCredits: () => null }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
const mockVoices = [
  { id: "gemini-kore", name: "Kore", generate: true },
  { id: "gemini-charon", name: "Charon", generate: true },
  { id: "sample-only", name: "Sampler", generate: false },
];
jest.mock("../seams/voiceList", () => ({
  useVoices: () => ({ voices: mockVoices, defaultId: "gemini-kore", ready: true, error: false }),
  resolveVoiceId: (id: string) => id,
}));
jest.mock("../seams/settings", () => ({ useSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("@/lib/voiceDisplay", () => ({ filterVoicesByLanguage: (v: unknown[]) => v, voiceRowNote: () => "" }));
jest.mock("../create/useSample", () => ({ useSample: () => ({ playing: null, toggle: jest.fn(), stop: jest.fn() }) }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: {}, type: {} }) }));
jest.mock("../ui/OptionRow", () => {
  const { Pressable, Text } = require("react-native");
  return {
    OptionRow: ({ label, onPress }: { label: string; onPress?: () => void }) => (
      <Pressable accessibilityRole="radio" accessibilityLabel={label} onPress={onPress}><Text>{label}</Text></Pressable>
    ),
    SmallButton: () => null,
  };
});

import Wish from "../../app/(tabs)/create/index";

const CHIPS = /^(Voice|Tone|Speed|Pauses): /;
type Screen = Awaited<ReturnType<typeof render>>;
const chips = (screen: Screen) => screen.getAllByRole("button", { name: CHIPS }).map((c) => c.props.accessibilityLabel);
const press = (screen: Screen, role: "button" | "radio", name: string | RegExp) =>
  act(async () => { fireEvent.press(screen.getByRole(role, { name })); });
const groups = (screen: Screen) =>
  ["Voice", "Tone", "Speed", "Pauses"].filter((label) => screen.queryByLabelText(label) !== null);

beforeEach(() => { mockFixed = undefined; });

it("AT-945-1: four chips with their values, and no combined Voice row", async () => {
  const screen = await render(<Wish />);
  expect(chips(screen)).toEqual(["Voice: Kore", "Tone: Calm", "Speed: Slower", "Pauses: Natural"]);
  expect(screen.queryByRole("button", { name: /Delivery settings/ })).toBeNull();
  expect(screen.queryAllByRole("radio")).toHaveLength(0);
});

it("AT-945-2: each chip opens only its own choices and closes again", async () => {
  const screen = await render(<Wish />);
  for (const label of ["Voice", "Tone", "Speed", "Pauses"]) {
    await press(screen, "button", new RegExp(`^${label}: `));
    expect(groups(screen)).toEqual([label]);
  }
  await press(screen, "button", /^Pauses: /);
  expect(screen.queryAllByRole("radio")).toHaveLength(0);

  const session = jest.requireMock("../create/session");
  await press(screen, "button", /^Tone: /);
  await press(screen, "radio", "Sleep");
  expect(session.pickTone).toHaveBeenCalledWith("sleep");
});

it("AT-945-3: Pauses reads Short and Long, and the chips share one line", async () => {
  const screen = await render(<Wish />);
  await press(screen, "button", /^Pauses: /);
  expect(screen.getByRole("radio", { name: "Short" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Long" })).toBeTruthy();
  expect(screen.queryByText(/ pauses$/)).toBeNull();
  expect(StyleSheet.flatten(screen.getByTestId("delivery-chips").props.style)).toMatchObject({ flexDirection: "row", flexWrap: "nowrap" });
});

it("AT-945-4: a locked adult voice keeps Tone and Speed hidden", async () => {
  mockFixed = { id: "orpheus-tara", name: "Tara" };
  const screen = await render(<Wish />);
  expect(chips(screen)).toEqual(["Voice: Tara", "Pauses: Natural"]);
  await press(screen, "button", "Voice: Tara");
  expect(screen.getByText("Voice fixed for your account: Tara")).toBeTruthy();
  expect(groups(screen)).toEqual([]);
});
