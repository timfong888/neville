import React from "react";
import { cleanup, fireEvent, render } from "@testing-library/react-native";
import Wish from "../../app/(tabs)/create/index";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockCreate = jest.fn();
const mockUseCreate = jest.fn();
const mockUseFocusEffect = jest.fn();
const mockUseSegments = jest.fn();

const DEFAULT_CREATE_STATE = {
  want: "I am calm", used: 0, making: false, gate: false, made: null as null,
  paywallError: null, voiceId: "voice", voiceName: "Voice",
  speedStep: "normal" as const, cadenceStep: "normal" as const, scriptMode: "enhance" as const,
  variant: 0, picked: null, savedId: "",
};

jest.mock("expo-router", () => {
  const mockReact = require("react");
  const { Text: MockText } = require("react-native");
  const mockNavigation = { addListener: (_type: string, _cb: unknown) => () => {} };
  return {
    Link: ({ children }: { children: React.ReactNode }) => mockReact.createElement(MockText, null, children),
    useFocusEffect: (...args: unknown[]) => mockUseFocusEffect(...args),
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useNavigation: () => mockNavigation,
    usePreventRemove: (_prevent?: unknown, _cb?: unknown) => {},
    useSegments: () => mockUseSegments(),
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
jest.mock("../api", () => ({ api: { voices: jest.fn().mockResolvedValue({ voices: [] }) } }));
jest.mock("../accountStore", () => ({ refreshAccount: jest.fn(() => Promise.resolve()), useAccountView: () => ({ account: {}, checked: true }) }));
jest.mock("../create/session", () => ({
  clearPaywallError: jest.fn(),
  create: (...args: unknown[]) => mockCreate(...args),
  edit: jest.fn(), load: jest.fn(), pickCadence: jest.fn(), pickSpeed: jest.fn(), pickTone: jest.fn(), pickVoice: jest.fn(), reset: jest.fn(), setScriptMode: jest.fn(),
  useCreate: (...args: unknown[]) => mockUseCreate(...args),
}));
jest.mock("../profileNameStore", () => ({ loadProfileName: jest.fn(), useFirstName: () => "" }));
jest.mock("../ui/VoiceSection", () => ({ VoiceSection: () => null }));
jest.mock("../ui/DeliverySection", () => ({ DeliverySection: () => null }));
jest.mock("../config", () => ({ PAYWALL_ENABLED: true }));
jest.mock("@/lib/paywall", () => ({ needsRecordingFirst: () => false, shouldShowPaywall: () => false }));
jest.mock("../creditsStore", () => ({ fetchCredits: jest.fn(() => Promise.resolve()), refreshCredits: jest.fn(), settleCreditsAfterPurchase: jest.fn(), useCredits: () => ({ paywallEnabled: true, balance: 1, unlimited: false }) }));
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

afterEach(() => cleanup());

beforeEach(() => {
  mockPush.mockReset();
  mockBack.mockReset();
  mockCreate.mockReset();
  mockUseFocusEffect.mockReset();
  mockUseCreate.mockReset();
  mockUseCreate.mockReturnValue({ ...DEFAULT_CREATE_STATE });
  mockUseSegments.mockReset();
  // Default: user is on the Create tab (Wish or Script on top).
  mockUseSegments.mockReturnValue(['', 'create', 'index']);
});

it("navigates to Creating immediately while the generate request is pending", async () => {
  let resolveGenerate!: () => void;
  mockCreate.mockImplementation(() => {
    // Simulate: create() kicks off async work but returns true immediately.
    // The pending promise represents in-flight generation; navigation must not wait for it.
    void new Promise<void>((resolve) => { resolveGenerate = resolve; });
    return true;
  });

  const { getByText } = await render(<Wish />);
  await fireEvent.press(getByText("Create"));

  // Push happens synchronously with the press — before resolveGenerate() is called below.
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith("/create/script");

  // Resolve the pending work after asserting — confirms push was not gated on it.
  resolveGenerate();
});

it("does NOT navigate back when gate-blocked (Script handles it inline)", async () => {
  // New design: Script owns the result. Wish never calls router.back() for gate blocks.
  mockCreate.mockReturnValue(true);

  const { getByText, rerender } = await render(<Wish />);
  await fireEvent.press(getByText("Create"));

  // Eager navigation happened
  expect(mockPush).toHaveBeenCalledWith("/create/script");
  expect(mockBack).not.toHaveBeenCalled();

  // Gate-blocked result arrives from the server
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      gateBlock: true as const,
      note: "This content is not allowed.",
      title: "Neville",
      lines: [],
      recording: null,
      attemptId: "test-attempt",
    },
  });
  await rerender(<Wish />);

  // Wish must NOT navigate back — Script shows the inline error
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it("does not navigate back for a gate block on a fresh render without a prior go()", async () => {
  // If c.made already has a gate block when the component mounts (e.g. from a previous session),
  // the effect must not call router.back() because we never navigated forward.
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    made: {
      gateBlock: true as const,
      note: "Pre-existing gate block.",
      title: "Neville",
      lines: [],
      recording: null,
      attemptId: "old-attempt",
    },
  });

  await render(<Wish />);

  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
});

it("does not navigate back when gate block arrives after user manually returned to Wish from Script", async () => {
  // P1 regression: if the user pressed Back from Script while a request was in flight,
  // navigatingRef must be cleared by useFocusEffect so a later gate-block result
  // does not call router.back() a second time (which would pop them out of Create).
  mockCreate.mockReturnValue(true);
  const { getByText, rerender } = await render(<Wish />);

  // go() pushes Script and sets navigatingRef
  await fireEvent.press(getByText("Create"));
  expect(mockPush).toHaveBeenCalledWith("/create/script");

  // User manually presses Back from Script → Wish regains focus → useFocusEffect callback.
  // Retrieve the callback that was passed to useFocusEffect and invoke it synchronously.
  const focusCb = mockUseFocusEffect.mock.calls[mockUseFocusEffect.mock.calls.length - 1]?.[0] as (() => void) | undefined;
  focusCb?.();

  // Gate-block result arrives after the user is already back on Wish
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    made: {
      gateBlock: true as const,
      note: "Not allowed.",
      title: "Neville",
      lines: [],
      recording: null,
      attemptId: "test-attempt",
    },
  });
  await rerender(<Wish />);

  // navigatingRef was cleared by focus — back() must not fire
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it("does NOT navigate back when paywall error arrives (Script handles it inline)", async () => {
  // New design: Script owns paywall errors. Wish never calls router.back() for them.
  mockCreate.mockReturnValue(true);
  const { getByText, rerender } = await render(<Wish />);

  await fireEvent.press(getByText("Create"));
  expect(mockPush).toHaveBeenCalledWith("/create/script");
  expect(mockBack).not.toHaveBeenCalled();

  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    paywallError: { type: "no_credits" as const },
  });
  await rerender(<Wish />);

  // Wish must NOT navigate back — Script shows the paywall inline
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it("does not navigate back for a paywall error present on mount without a prior go()", async () => {
  // Stale paywall error from a previous session must not trigger router.back().
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    paywallError: { type: "timeout" as const, creditReturned: false },
  });

  await render(<Wish />);

  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
});

it("does not navigate back for a gate block that arrives after the original go() already succeeded", async () => {
  // P1 regression: navigatingRef must be cleared when the first request succeeds so that
  // a later newVariation() gate block does not pop Script back to Wish.
  mockCreate.mockReturnValue(true);
  const { getByText, rerender } = await render(<Wish />);

  // go() pushes Script and sets navigatingRef
  await fireEvent.press(getByText("Create"));
  expect(mockPush).toHaveBeenCalledWith("/create/script");

  // First request completes successfully
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      gateBlock: false as unknown as true,
      title: "Neville",
      lines: ["I am free."],
      recording: { uri: "file://rec.m4a" },
      note: null,
      supportCode: null,
      creditReturned: false,
      attemptId: "first",
    },
  });
  await rerender(<Wish />);

  // navigatingRef should be cleared by the success — no back() fired
  expect(mockBack).not.toHaveBeenCalled();

  // A variation request later returns a gate block (newVariation, not go())
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    making: false,
    made: {
      gateBlock: true as const,
      note: "Not allowed.",
      title: "Neville",
      lines: [],
      recording: null,
      attemptId: "variation",
    },
  });
  await rerender(<Wish />);

  // navigatingRef was cleared by the earlier success, so back() must not fire
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it("does not navigate back for a gate block after the user switched away from the Create tab", async () => {
  // P1 regression: user tapped Create (Script pushed, navigatingRef=true), then switched to
  // the Account tab while Script was showing. useFocusEffect on Wish does NOT fire in this
  // case (Wish was already unfocused when Script was pushed). A delayed gate-block result
  // must NOT call router.back() from the Account tab.
  mockCreate.mockReturnValue(true);
  const { getByText, rerender } = await render(<Wish />);

  // go() sets navigatingRef and pushes Script
  await fireEvent.press(getByText("Create"));
  expect(mockPush).toHaveBeenCalledWith("/create/script");

  // User switches to a different tab — useSegments now reflects the Account tab
  mockUseSegments.mockReturnValue(['', 'account']);

  // Gate-block arrives while user is on Account tab
  mockUseCreate.mockReturnValue({
    ...DEFAULT_CREATE_STATE,
    made: {
      gateBlock: true as const,
      note: "Not allowed.",
      title: "Neville",
      lines: [],
      recording: null,
      attemptId: "test-attempt",
    },
  });
  await rerender(<Wish />);

  // Must NOT navigate back — the user is not in the Create tab
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledTimes(1);
});
