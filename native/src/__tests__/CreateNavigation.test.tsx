import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import Wish from "../../app/(tabs)/create/index";

const mockPush = jest.fn();
const mockCreate = jest.fn();

jest.mock("expo-router", () => {
  const mockReact = require("react");
  const { Text: MockText } = require("react-native");
  return {
    Link: ({ children }: { children: React.ReactNode }) => mockReact.createElement(MockText, null, children),
    useFocusEffect: jest.fn(),
    useRouter: () => ({ push: mockPush }),
  };
});
jest.mock("@/lib/create", () => ({ EXAMPLES: ["A fulfilled wish"], MAX_WANT: 280 }));
jest.mock("@/lib/createGate", () => ({
  createAccess: () => "allowed",
  createButtonProps: (want: string, disabled: boolean, making: boolean) => ({ label: making ? "Creating…" : "Create", disabled: disabled || !want }),
  createDisabledWhileCreditsLoading: () => false,
  freeNoteFor: () => null,
  isSignedIn: () => true,
  nameHintInfo: () => ({ hint: "", nameLabel: "" }),
  showResetDemo: () => false,
}));
jest.mock("../accountStore", () => ({ refreshAccount: jest.fn(), useAccountView: () => ({ account: {}, checked: true }) }));
jest.mock("../create/session", () => ({
  clearPaywallError: jest.fn(),
  create: (...args: unknown[]) => mockCreate(...args),
  edit: jest.fn(), load: jest.fn(), pickCadence: jest.fn(), pickSpeed: jest.fn(), pickVoice: jest.fn(), reset: jest.fn(), setScriptMode: jest.fn(),
  useCreate: () => ({ want: "I am calm", used: 0, making: false, gate: false, made: null, paywallError: null, voiceId: "voice", voiceName: "Voice", speedStep: "normal", cadenceStep: "normal", scriptMode: "enhance" }),
}));
jest.mock("../profileNameStore", () => ({ loadProfileName: jest.fn(), useFirstName: () => "" }));
jest.mock("../ui/VoiceSection", () => ({ VoiceSection: () => null }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: true }));
jest.mock("@/lib/paywall", () => ({ needsRecordingFirst: () => false, shouldShowPaywall: () => false }));
jest.mock("../creditsStore", () => ({ fetchCredits: jest.fn(), refreshCredits: jest.fn(), settleCreditsAfterPurchase: jest.fn(), useCredits: () => ({ paywallEnabled: true, balance: 1, unlimited: false }) }));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: { muted: "#666" } }) }));
jest.mock("../create/ui", () => {
  const mockReact = require("react");
  const { Pressable: MockPressable, Text: MockText } = require("react-native");
  return {
    Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) => mockReact.createElement(MockPressable, { accessibilityRole: "button", disabled, onPress }, mockReact.createElement(MockText, null, label)),
    Gate: () => null,
    useCreateStyles: () => ({ muted: {}, card: {}, row: {}, input: {}, area: {}, link: {}, scriptRow: {} }),
  };
});
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("../ui/Screen", () => {
  const mockReact = require("react");
  const { View: MockView } = require("react-native");
  return { Screen: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => mockReact.createElement(MockView, null, children, footer) };
});

beforeEach(() => {
  mockPush.mockReset();
  mockCreate.mockReset();
});

it("navigates to Creating immediately while the generate request is pending", async () => {
  let resolveGenerate!: () => void;
  const generate = new Promise<void>((resolve) => { resolveGenerate = resolve; });
  mockCreate.mockImplementation(() => {
    void generate;
    return true;
  });

  const { getByText } = await render(<Wish />);
  fireEvent.press(getByText("Create"));

  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith("/create/script");
  resolveGenerate();
});
