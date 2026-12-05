// Regression test for issue #435: "Create my manifestation does nothing — button stuck."
//
// Root cause: PR 430 (66587df) added `|| making` to the button's disabled prop via
// createButtonProps(). When the user presses Create, navigates to script.tsx, then
// presses Back, they return to the Create tab with c.making=true (generation still in
// flight). The button is now permanently disabled ("Creating…") until the API resolves.
// In build 192 the button was always enabled so the stuck state was invisible; build 194
// made it visible — Tim saw "nothing happens."
//
// Fix: call leave() in create.tsx's useFocusEffect so that returning to the Create tab
// always resets the generation state, ensuring the button is re-enabled.
//
// N435-1 FAILS on current main (useFocusEffect does NOT call leave()).
// N435-1 passes after the fix.
//
// N435-2 verifies leave() is not called a second time (idempotent focus behaviour).

import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

// create.tsx references __DEV__ directly in JSX (the "Reset demo" button).
// Define it before the component module is imported.
// @ts-ignore
globalThis.__DEV__ = false;

// --- Spies hoisted so mock factories can reference them ---
const { mockLeave, mockLoad, mockNavigate, mockPush, capturedFocusCallback, makingState } = vi.hoisted(() => ({
  mockLeave: vi.fn(),
  mockLoad: vi.fn().mockResolvedValue(undefined),
  mockNavigate: vi.fn(),
  mockPush: vi.fn(),
  capturedFocusCallback: { current: null as (() => void) | null },
  makingState: { value: false },
}));

// --- Router mock ---
vi.mock(
  "../native/node_modules/expo-router/build/index.js",
  () => ({
    useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
    useFocusEffect: (cb: () => void) => { capturedFocusCallback.current = cb; },
    Link: "Link",
  }),
);

// --- react-native mock ---
vi.mock("react-native", () => ({
  Animated: {
    Value: class { setValue(_n: number) {} },
    createAnimatedComponent: <T>(C: T): T => C,
    View: "AnimatedView",
    timing: () => ({ start: (_cb?: () => void) => { _cb?.(); } }),
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({}),
  },
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  View: "View",
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  StyleSheet: { create: <T>(s: T): T => s },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
  Share: { share: vi.fn() },
}));

// --- session mock (fully stubbed — no importActual to avoid expo's __DEV__ requirement) ---
vi.mock("@/native/src/create/session", () => ({
  create: vi.fn(() => false),
  clearPaywallError: vi.fn(),
  edit: vi.fn(),
  leave: mockLeave,
  load: mockLoad,
  pickCadence: vi.fn(),
  pickSpeed: vi.fn(),
  pickVoice: vi.fn(),
  reset: vi.fn(),
  setScriptMode: vi.fn(),
  useCreate: () => ({
    want: "",
    used: 0,
    variant: 0,
    gate: false,
    making: makingState.value,
    picked: null,
    voiceId: "alloy",
    voiceName: "Alloy",
    speedStep: "slower" as const,
    cadenceStep: "natural" as const,
    made: null,
    savedId: "",
    paywallError: null,
    scriptMode: "enhance" as const,
  }),
}));

// --- misc dependency mocks ---
vi.mock("@/lib/script", () => ({ displayTitle: (t: string) => t ?? "Untitled" }));
vi.mock("@/lib/create", () => ({
  EXAMPLES: ["I am calm"],
  MAX_WANT: 200,
}));
vi.mock("@/native/src/accountStore", () => ({
  refreshAccount: vi.fn().mockResolvedValue(undefined),
  useAccountView: () => ({ account: null, checked: true }),
}));
vi.mock("@/native/src/profileNameStore", () => ({
  loadProfileName: vi.fn().mockResolvedValue(undefined),
  useFirstName: () => null,
}));
vi.mock("@/native/src/creditsStore", () => ({
  fetchCredits: vi.fn(),
  refreshCredits: vi.fn().mockResolvedValue(undefined),
  useCredits: () => null,
}));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/player/nowPlaying", () => ({ isActive: () => false }));
vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({ id: null, status: "idle" }),
}));
vi.mock("@/native/src/theme", () => ({
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00", accentText: "#fff" },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4 },
  type: { body: {}, muted: {} },
}));
vi.mock("@/native/src/ui/VoiceSection", () => ({ VoiceSection: "View" }));
vi.mock("@/native/src/ui/PlaybackBar", () => ({ PlaybackBar: "View" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/create/ui", () => ({
  Button: "Button",
  Gate: "View",
  s: { muted: {}, card: {}, input: {}, area: {}, row: {}, link: {}, p: {} },
}));
vi.mock("@/native/src/paywall/mockPurchase", () => ({ mockPurchaseClient: {} }));
vi.mock("@/native/src/paywall/PaywallSheet", () => ({ PaywallSheet: "View" }));
vi.mock("@/lib/paywall", () => ({ shouldShowPaywall: () => false }));
vi.mock("@/lib/createGate", () => ({
  createAccess: () => "free",
  createButtonProps: (want: string, checking: boolean, making: boolean) => ({
    label: making ? "Creating…" : "Create my manifestation",
    disabled: !want.trim() || checking || making,
  }),
  freeNoteFor: () => null,
  isSignedIn: () => false,
  nameHintInfo: () => ({ hint: "", nameLabel: null }),
  showResetDemo: () => false,
}));

import CreateScreen from "@/native/app/(tabs)/create";

describe("N435: Create button re-enables when returning to Create tab", () => {
  afterEach(() => {
    mockLeave.mockClear();
    mockNavigate.mockClear();
    mockPush.mockClear();
    capturedFocusCallback.current = null;
    makingState.value = false;
  });

  it("N435-1: useFocusEffect calls leave() so c.making is reset on tab focus", () => {
    // This test FAILS on current main because useFocusEffect does NOT call leave().
    // After the fix, leave() is called, resetting making=false so the button re-enables.
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(CreateScreen));
    });

    // The focus callback must have been captured by the mock useFocusEffect.
    expect(capturedFocusCallback.current).not.toBeNull();

    // Trigger focus (simulates user returning to Create tab, e.g. pressing back
    // from script.tsx while generation was in flight).
    act(() => { capturedFocusCallback.current?.(); });

    // Before fix: mockLeave not called → FAILS here.
    // After fix:  mockLeave called once → passes.
    expect(mockLeave).toHaveBeenCalledTimes(1);

    renderer.unmount();
  });

  it("N435-2: leave() called exactly once per focus — idempotent, no double-reset", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(CreateScreen));
    });

    // Two focus events (e.g. background → foreground twice)
    act(() => { capturedFocusCallback.current?.(); });
    act(() => { capturedFocusCallback.current?.(); });

    // Each focus fires leave() exactly once — no extra calls.
    expect(mockLeave).toHaveBeenCalledTimes(2);

    renderer.unmount();
  });

  it("N435-3: when c.making is true on focus, navigate to create/script instead of calling leave()", () => {
    // Calling leave() while a generation is in flight increments `run` and discards the
    // request — the user has already spent a credit or free creation and gets nothing.
    // Fix: when c.making is true, route back to the script screen so the result is delivered.
    makingState.value = true;

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(CreateScreen));
    });

    act(() => { capturedFocusCallback.current?.(); });

    // Should navigate to script, not cancel the generation.
    expect(mockPush).toHaveBeenCalledWith("/create/script");
    expect(mockLeave).not.toHaveBeenCalled();

    renderer.unmount();
  });
});
