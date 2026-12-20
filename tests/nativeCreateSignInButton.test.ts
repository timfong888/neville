// The "Couldn't create your recording" screen for a signed-out listener (401 sign_in_required)
// said "Sign in to continue recording." and offered only "← Change my wish". Nothing on the
// screen signed the listener in; the Profile tab was the only way, unlabelled. This renders the
// real Review screen in that state and presses the Sign in button it must now have.
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  back: vi.fn(),
  leave: vi.fn(),
  clearPaywallError: vi.fn(),
}));

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  Redirect: "Redirect",
  Link: "Link",
  useRouter: () => ({ navigate: h.navigate, back: h.back, push: vi.fn(), dismissTo: vi.fn() }),
  useNavigation: () => ({ addListener: (_type: string, _cb: unknown) => () => {} }),
  usePreventRemove: (_prevent?: boolean, _cb?: unknown): void => {},
}));
vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);
vi.mock("@/native/src/appearanceContext", () => ({
  useTheme: () => ({
    scheme: "dark",
    colors: new Proxy({}, { get: () => "#000" }),
    type: new Proxy({}, { get: () => ({}) }),
    gradients: new Proxy({}, { get: () => ["#000", "#000"] }),
  }),
}));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true, SHOW_VOICE_MODEL: false, gitSha: "dev" }));
vi.mock("@/native/src/create/session", () => ({
  useCreate: () => ({
    want: "I am calm and confident",
    used: 1,
    variant: 0,
    gate: false,
    making: false,
    picked: null,
    voiceId: "v1",
    voiceName: "Leah",
    speedStep: "slower",
    cadenceStep: "natural",
    tone: "calm",
    made: null,
    savedId: "",
    paywallError: { type: "sign_in" },
    scriptMode: "enhance",
  }),
  leave: h.leave,
  clearPaywallError: h.clearPaywallError,
  newVariation: vi.fn(),
  pickCadence: vi.fn(),
  pickSpeed: vi.fn(),
  pickTone: vi.fn(),
  pickVoice: vi.fn(),
  updateMade: vi.fn(),
}));
vi.mock("@/native/src/accountStore", () => ({ useAccount: () => null }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({ status: "idle", id: "", title: "", route: "", index: 0, position: 0, total: 0, loop: false, note: "", progress: 0, itemId: "" }),
}));
vi.mock("@/native/src/creditsStore", () => ({ useCredits: () => null, fetchCredits: vi.fn().mockResolvedValue(null), settleCreditsAfterPurchase: vi.fn() }));
vi.mock("@/native/src/paywall/purchaseClient", () => ({ purchaseClient: {} }));
vi.mock("@/native/src/paywall/PaywallSheet", () => ({ PaywallSheet: "PaywallSheet" }));
vi.mock("@/native/src/api", () => ({ api: {} }));
vi.mock("@/native/src/reference", () => ({ referenceText: () => "" }));
vi.mock("@/native/src/create/ui", () => ({
  Button: "Button",
  Gate: "Gate",
  useCreateStyles: () => new Proxy({}, { get: () => ({}) }),
}));
vi.mock("@/native/src/ui/DeliverySection", () => ({ DeliverySection: "DeliverySection" }));
vi.mock("@/native/src/ui/PlaybackBar", () => ({ PlaybackBar: "PlaybackBar" }));
vi.mock("@/native/src/create/WaitingPhrases", () => ({ WaitingPhrases: "WaitingPhrases" }));
vi.mock("@/native/src/create/GeneratingScreen", () => ({ GeneratingScreen: "GeneratingScreen" }));
vi.mock("@/native/src/ui/CopyCode", () => ({ CopyCode: "CopyCode" }));
// The Screen shell renders its footer, as the real one does, so the footer's buttons are in the tree.
vi.mock("@/native/src/ui/Screen", async () => {
  const R = await import("react");
  return {
    Screen: ({ children, footer }: { children?: React.ReactNode; footer?: React.ReactNode }) =>
      R.createElement("View", null, children, footer),
  };
});

import ReviewScript from "@/native/app/(tabs)/create/script";

beforeEach(() => { h.navigate.mockClear(); h.back.mockClear(); h.leave.mockClear(); h.clearPaywallError.mockClear(); });

describe("signed-out Create refused by the server: the screen offers Sign in", () => {
  it("renders a Sign in button beside the note", async () => {
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(React.createElement(ReviewScript)); });
    const texts = r.root.findAll((n) => n.type === "Text").map((n) => String(n.props.children));
    expect(texts.some((t) => t.includes("Sign in"))).toBe(true);
    const signIn = r.root.findAll((n) => n.type === "Button" && n.props.label === "Sign in");
    expect(signIn, 'a "Sign in" button').toHaveLength(1);
  });

  it("Sign in clears the error, drops the request and opens Profile", async () => {
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(React.createElement(ReviewScript)); });
    const signIn = r.root.find((n) => n.type === "Button" && n.props.label === "Sign in");
    await act(async () => { signIn.props.onPress(); });
    expect(h.clearPaywallError).toHaveBeenCalled();
    expect(h.leave).toHaveBeenCalled();
    expect(h.navigate).toHaveBeenCalledWith("/account");
  });
});
