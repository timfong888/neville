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
  state: { making: true as boolean, gate: false, signedIn: true },
  leave: vi.fn(),
  retry: vi.fn(),
}));

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  Redirect: "Redirect",
  Link: "Link",
  useRouter: () => ({ navigate: vi.fn(), back: vi.fn(), push: vi.fn(), dismissTo: vi.fn() }),
  useNavigation: () => ({ addListener: (_type: string, _cb: unknown) => () => {} }),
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
    gate: h.state.gate,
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
  newVariation: h.retry,
  pickCadence: vi.fn(),
  pickSpeed: vi.fn(),
  pickTone: vi.fn(),
  pickVoice: vi.fn(),
  updateMade: vi.fn(),
}));
vi.mock("@/lib/createGate", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/createGate")>(),
  canCreate: () => true,
  isSignedIn: () => h.state.signedIn,
}));
vi.mock("@/native/src/accountStore", () => ({ useAccount: () => ({ enabled: true, user: { id: "u1" } }) }));
vi.mock("@/native/src/player/nowPlayingStore", async () => (await import("./helpers/native-screen-mocks")).createScriptNowPlayingStoreMock);
vi.mock("@/native/src/creditsStore", async () => (await import("./helpers/native-screen-mocks")).createScriptCreditsStoreMock);
vi.mock("@/native/src/paywall/purchaseClient", async () => (await import("./helpers/native-screen-mocks")).createScriptPurchaseClientMock);
vi.mock("@/native/src/paywall/PaywallSheet", async () => (await import("./helpers/native-screen-mocks")).createScriptPaywallSheetMock);
vi.mock("@/native/src/api", async () => (await import("./helpers/native-screen-mocks")).createScriptApiMock);
vi.mock("@/native/src/reference", async () => (await import("./helpers/native-screen-mocks")).createScriptReferenceMock);
vi.mock("@/native/src/create/ui", async (importOriginal) => ({
  ...(await import("./helpers/native-screen-mocks")).createScriptUIMock,
  Gate: (await importOriginal<typeof import("@/native/src/create/ui")>()).Gate,
}));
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
const stackOptions = (r: ReturnType<typeof create>) => {
  const screens = r.root.findAll((n) => n.type === "StackScreen");
  if (!screens.length) throw new Error("no StackScreen rendered — component may have taken a Redirect branch");
  return screens[0].props.options as Record<string, unknown>;
};

const armed = () => h.prevent[h.prevent.length - 1];

beforeEach(() => {
  h.prevent.length = 0;
  h.leave.mockClear();
  h.retry.mockReset();
  Object.assign(h.state, { making: true, gate: false, signedIn: true });
});

describe("the Review screen cannot be left while a paid creation is in flight", () => {
  it("while making: no back arrow, no swipe back, and removal is prevented", async () => {
    h.state.making = true;
    const r = await render();
    expect(stackOptions(r)).toMatchObject({ title: "Creating…", gestureEnabled: false, headerBackVisible: false });
    expect(h.prevent.length, "usePreventRemove is called on every render").toBeGreaterThan(0);
    expect(armed()).toBe(true);
  });

  it("when creation has already ended in failure: back works and removal is not prevented", async () => {
    h.state.making = false;
    const r = await render();
    expect(stackOptions(r)).toMatchObject({ title: "Creation failed" });
    expect(stackOptions(r).gestureEnabled).toBe(true);
    expect(stackOptions(r).headerBackVisible).toBe(true);
    expect(armed()).toBe(false);
  });

  it("failed generation offers retry but no edit escape to device playback", async () => {
    h.state.making = false;
    const r = await render();
    const failed = r.root.findByType("GeneratingScreen");
    expect(failed.props.failedNote).toBe("Could not write a script.");
    expect(failed.props.onEditScript).toBeUndefined();
    await act(async () => { failed.props.onRetry(); });
    expect(h.retry).toHaveBeenCalledOnce();
    expect(r.root.findAll((n) => n.props.label === "Continue")).toEqual([]);
  });

  it("explains a blocked retry with the account gate rather than a dead retry button", async () => {
    Object.assign(h.state, { making: false, signedIn: false });
    h.retry.mockImplementation(() => { h.state.gate = true; return false; });
    const r = await render();
    await act(async () => { r.root.findByType("GeneratingScreen").props.onRetry(); });
    await act(async () => { r.update(React.createElement(ReviewScript)); });
    const text = JSON.stringify(r.toJSON());
    expect(text).toContain("Create a free account");
    expect(r.root.findAllByType("GeneratingScreen")).toEqual([]);

    h.state.signedIn = true;
    await act(async () => { r.update(React.createElement(ReviewScript)); });
    expect(JSON.stringify(r.toJSON())).not.toContain("Create a free account");
    const failed = r.root.findByType("GeneratingScreen");
    expect(failed.props.failedNote).toBe("Could not write a script.");
    await act(async () => { failed.props.onRetry(); });
    expect(h.retry).toHaveBeenCalledTimes(2);
    await act(async () => { r.unmount(); });
  });

  it("the lock is released when making ends while the screen stays mounted", async () => {
    h.state.making = true;
    const r = await render();
    expect(armed()).toBe(true);
    expect(h.leave).not.toHaveBeenCalled();
    h.state.making = false;
    await act(async () => { r.update(React.createElement(ReviewScript)); });
    expect(armed()).toBe(false);
    expect(stackOptions(r).gestureEnabled).toBe(true);
    expect(h.leave).not.toHaveBeenCalled();
  });

});
