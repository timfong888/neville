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
  clearMaking: vi.fn(),
}));

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  Redirect: "Redirect",
  Link: "Link",
  useRouter: () => ({ navigate: vi.fn(), back: vi.fn(), push: vi.fn(), dismissTo: vi.fn() }),
  usePreventRemove: (prevent: boolean): void => { h.prevent.push(prevent); },
}));
vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);
vi.mock("@/native/src/appearanceContext", async () => (await import("./helpers/native-screen-mocks")).createScriptAppearanceContextMock);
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
  clearMaking: h.clearMaking,
  clearPaywallError: vi.fn(),
  newVariation: vi.fn(),
  pickCadence: vi.fn(),
  pickSpeed: vi.fn(),
  pickTone: vi.fn(),
  pickVoice: vi.fn(),
  updateMade: vi.fn(),
}));
vi.mock("@/native/src/accountStore", () => ({ useAccount: () => ({ enabled: true, user: { id: "u1" } }) }));
vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).createScriptNowPlayingStoreMock);
vi.mock("@/native/src/creditsStore", async () => (await import("./helpers/native-screen-mocks")).createScriptCreditsStoreMock);
vi.mock("@/native/src/paywall/purchaseClient", async () => (await import("./helpers/native-screen-mocks")).createScriptPurchaseClientMock);
vi.mock("@/native/src/paywall/PaywallSheet", async () => (await import("./helpers/native-screen-mocks")).createScriptPaywallSheetMock);
vi.mock("@/native/src/api", async () => (await import("./helpers/native-screen-mocks")).createScriptApiMock);
vi.mock("@/native/src/reference", async () => (await import("./helpers/native-screen-mocks")).createScriptReferenceMock);
vi.mock("@/native/src/create/ui", async () => (await import("./helpers/native-screen-mocks")).createScriptUIMock);
vi.mock("@/native/src/ui/DeliverySection", async () => (await import("./helpers/native-screen-mocks")).createScriptDeliverySectionMock);
vi.mock("@/native/src/ui/PlaybackBar", async () => (await import("./helpers/native-screen-mocks")).createScriptPlaybackBarMock);
vi.mock("@/native/src/create/WaitingPhrases", async () => (await import("./helpers/native-screen-mocks")).createScriptWaitingPhrasesMock);
vi.mock("@/native/src/create/GeneratingScreen", async () => (await import("./helpers/native-screen-mocks")).createScriptGeneratingScreenMock);
vi.mock("@/native/src/ui/CopyCode", async () => (await import("./helpers/native-screen-mocks")).createScriptCopyCodeMock);
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));

import ReviewScript from "@/native/app/(tabs)/create/script";

const render = async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(React.createElement(ReviewScript)); });
  return r;
};
const stackOptions = (r: ReturnType<typeof create>) => r.root.find((n) => n.type === "StackScreen").props.options as Record<string, unknown>;

const armed = () => h.prevent[h.prevent.length - 1];

beforeEach(() => { h.prevent.length = 0; h.leave.mockClear(); h.clearMaking.mockClear(); h.state.making = true; });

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

  it("the 90 s watchdog calls clearMaking() (not leave) when stuck making", async () => {
    vi.useFakeTimers();
    try {
      h.state.making = true;
      await render();
      expect(h.clearMaking).not.toHaveBeenCalled();
      expect(h.leave).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(90_000); });
      expect(h.clearMaking).toHaveBeenCalledOnce();
      expect(h.leave).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
