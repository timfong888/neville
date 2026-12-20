// While a creation is in flight the Review screen shows the Generating view. Popping that screen
// (header back arrow, swipe back, or tapping the Create tab, which pops its stack to the top)
// runs leave() on unmount, which bumps the request counter so the server's answer is dropped
// when it arrives — after the server has already charged the recording. The manifest route
// has no replay for a finished attempt, so the paid recording is gone.
//
// The screen now refuses to be removed while making: no back arrow, no swipe, and a
// beforeRemove listener that prevents the pop. Once the request ends (result or failure) the
// screen can be left as before.
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const h = vi.hoisted(() => ({
  listeners: [] as Array<{ event: string; cb: (e: { preventDefault: () => void }) => void }>,
  state: { making: true as boolean },
  leave: vi.fn(),
}));

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen" },
  Redirect: "Redirect",
  Link: "Link",
  useRouter: () => ({ navigate: vi.fn(), back: vi.fn(), push: vi.fn(), dismissTo: vi.fn() }),
  useNavigation: () => ({
    addListener: (event: string, cb: (e: { preventDefault: () => void }) => void) => {
      const entry = { event, cb };
      h.listeners.push(entry);
      return () => { h.listeners.splice(h.listeners.indexOf(entry), 1); };
    },
  }),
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

beforeEach(() => { h.listeners.length = 0; h.leave.mockClear(); });

describe("the Review screen cannot be left while a paid creation is in flight", () => {
  it("while making: no back arrow, no swipe back, and a pop is prevented", async () => {
    h.state.making = true;
    const r = await render();
    expect(stackOptions(r)).toMatchObject({ title: "Creating…", gestureEnabled: false, headerBackVisible: false });

    const before = h.listeners.filter((l) => l.event === "beforeRemove");
    expect(before, "a beforeRemove listener while making").toHaveLength(1);
    const preventDefault = vi.fn();
    before[0].cb({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);

    // Guard against stale-closure bugs: after making ends the same callback must not block.
    h.state.making = false;
    await act(async () => { r.update(React.createElement(ReviewScript)); });
    before[0].cb({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1); // still 1, not 2
  });

  it("once the request has ended (failure shown): back works again and nothing prevents a pop", async () => {
    h.state.making = false;
    const r = await render();
    expect(stackOptions(r)).toMatchObject({ title: "Creation failed" });
    expect(stackOptions(r).gestureEnabled).toBe(true);
    expect(stackOptions(r).headerBackVisible).toBe(true);
    expect(h.listeners.filter((l) => l.event === "beforeRemove")).toHaveLength(0);
  });

  it("the lock is released when making ends while the screen stays mounted", async () => {
    h.state.making = true;
    const r = await render();
    expect(h.listeners.filter((l) => l.event === "beforeRemove")).toHaveLength(1);
    h.state.making = false;
    await act(async () => { r.update(React.createElement(ReviewScript)); });
    expect(h.listeners.filter((l) => l.event === "beforeRemove")).toHaveLength(0);
    expect(stackOptions(r).gestureEnabled).toBe(true);
  });
});
