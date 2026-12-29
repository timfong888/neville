// Mocks shared by the tests that render the Create screen. Import before the screen.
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
  nameHintInfo: () => ({ nameLabel: null }),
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
    OptionRow: ({ label, note, onPress }: { label: string; note?: string; onPress?: () => void }) => (
      <Pressable accessibilityRole="radio" accessibilityLabel={label} onPress={onPress}><Text>{label}</Text><Text>{note}</Text></Pressable>
    ),
    SmallButton: () => null,
  };
});
