// While a creation is in flight the Review screen shows the Generating view. Popping that screen
// (header back arrow, swipe back, or tapping the Create tab, which pops its stack to the top)
// runs leave() on unmount, which bumps the request counter so the server's answer is dropped
// when it arrives — after the server has already charged the recording. The manifest route
// has no replay for a finished attempt, so the paid recording is gone.
//
// The screen now refuses to be removed while making: no back arrow, no swipe, and React
// Navigation's usePreventRemove (re-exported by expo-router, honoured by Native Stack) armed with
// `true`. Once the request ends (result or failure) it is armed with `false` and the screen can be
// left as before.
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const h = vi.hoisted(() => ({
  /** Every usePreventRemove(preventRemove) argument seen, in render order. */
  prevent: [] as boolean[],
  state: { making: true as boolean },
  leave: vi.fn(),
}));

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  Redirect: "Redirect",
  Link: "Link",
  useRouter: () => ({ navigate: vi.fn(), back: vi.fn(), push: vi.fn(), dismissTo: vi.fn() }),
  usePreventRemove: (prevent: boolean) => { h.prevent.push(prevent); return () => {}; },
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
    used: 0,
    variant: 0,
    gate: false,
    making: h.state.making,
    picked: null,
    voiceId: "v1",
    voiceName: "Leah",
    speedStep: "slower",
    cadenceStep: "natural",
    tone: "calm",
    // When not making, a failed result keeps the Generating view (failure state) on screen.
    made: h.state.making ? null : { title: "A moment of calm", lines: ["x"], note: "Could not write a script.", recording: undefined },
    savedId: "",
    paywallError: null,
    scriptMode: "enhance",
  }),
  leave: h.leave,
  clearPaywallError: vi.fn(),
  newVariation: vi.fn(),
  pickCadence: vi.fn(),
  pickSpeed: vi.fn(),
  pickTone: vi.fn(),
  pickVoice: vi.fn(),
  updateMade: vi.fn(),
}));
vi.mock("@/native/src/accountStore", () => ({ useAccount: () => ({ enabled: true, user: { id: "u1" } }) }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({ status: "idle", id: "", title: "", route: "", index: 0, position: 0, total: 0, loop: false, note: "", progress: 0, itemId: "" }),
}));
vi.mock("@/native/src/creditsStore", () => ({ useCredits: () => null, fetchCredits: vi.fn().mockResolvedValue(null), settleCreditsAfterPurchase: vi.fn() }));
vi.mock("@/native/src/paywall/purchaseClient", () => ({ purchaseClient: {} }));
vi.mock("@/native/src/paywall/PaywallSheet", () => ({ PaywallSheet: "PaywallSheet" }));
vi.mock("@/native/src/api", () => ({ api: {} }));
vi.mock("@/native/src/reference", () => ({ referenceText: () => "" }));
vi.mock("@/native/src/create/ui", () => ({ Button: "Button", Gate: "Gate", useCreateStyles: () => new Proxy({}, { get: () => ({}) }) }));
vi.mock("@/native/src/ui/DeliverySection", () => ({ DeliverySection: "DeliverySection" }));
vi.mock("@/native/src/ui/PlaybackBar", () => ({ PlaybackBar: "PlaybackBar" }));
vi.mock("@/native/src/create/WaitingPhrases", () => ({ WaitingPhrases: "WaitingPhrases" }));
vi.mock("@/native/src/create/GeneratingScreen", () => ({ GeneratingScreen: "GeneratingScreen" }));
vi.mock("@/native/src/ui/CopyCode", () => ({ CopyCode: "CopyCode" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));

import ReviewScript from "@/native/app/(tabs)/create/script";

const render = async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(React.createElement(ReviewScript)); });
  return r;
};
const stackOptions = (r: ReturnType<typeof create>) => r.root.find((n) => n.type === "StackScreen").props.options as Record<string, unknown>;

const armed = () => h.prevent[h.prevent.length - 1];

beforeEach(() => { h.prevent.length = 0; h.leave.mockClear(); h.state.making = true; });

describe("the Review screen cannot be left while a paid creation is in flight", () => {
  it("while making: no back arrow, no swipe back, and removal is prevented", async () => {
    h.state.making = true;
    const r = await render();
    expect(stackOptions(r)).toMatchObject({ title: "Creating…", gestureEnabled: false, headerBackVisible: false });
    expect(h.prevent.length, "usePreventRemove is called on every render").toBeGreaterThan(0);
    expect(armed()).toBe(true);
  });

  it("once the request has ended (failure shown): back works again and removal is allowed", async () => {
    h.state.making = false;
    const r = await render();
    expect(stackOptions(r)).toMatchObject({ title: "Creation failed" });
    expect(stackOptions(r).gestureEnabled).toBe(true);
    expect(stackOptions(r).headerBackVisible).toBe(true);
    expect(armed()).toBe(false);
  });

  it("the lock is released when making ends while the screen stays mounted", async () => {
    h.state.making = true;
    const r = await render();
    expect(armed()).toBe(true);
    h.state.making = false;
    await act(async () => { r.update(React.createElement(ReviewScript)); });
    expect(armed()).toBe(false);
    expect(stackOptions(r).gestureEnabled).toBe(true);
  });
});
