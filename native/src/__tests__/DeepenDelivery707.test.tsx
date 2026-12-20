/**
 * AT-707-5: DeepenPanel uses DeliverySection (not VoiceSection + ToneSection).
 *
 * Fails without the fix (DeepenPanel had separate VoiceSection and ToneSection).
 */
import React from "react";
import { render } from "@testing-library/react-native";
import { DeepenPanel } from "../components/DeepenPanel";

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn() }),
}));

jest.mock("@/lib/library/model", () => {
  const MAX_DEEPEN_SOURCE_CHARS = 8000;
  return {
    VARIATION_DURATIONS: [3, 5, 10],
    MAX_FOCUS: 120,
    MAX_DEEPEN_SOURCE_CHARS,
    defaultFocus: () => "I am at peace",
    normaliseFocus: (s: string) => s,
    deepenSourceText: (m: { lines?: string[]; want?: string }) => {
      const source = m.lines?.some((l: string) => l.trim().length > 0)
        ? m.lines.map((l: string) => l.trim()).filter((l: string) => l.length > 0).join(" ")
        : (m.want ?? "").trim();
      return source.slice(0, MAX_DEEPEN_SOURCE_CHARS);
    },
  };
});

jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Test Voice" }),
}));

jest.mock("@/lib/voice/options", () => ({
  DEFAULT_SPEED_STEP: "normal",
  DEFAULT_CADENCE_STEP: "natural",
  SPEED_OPTIONS: [],
  CADENCE_OPTIONS: [],
  resolveSpeed: (id: string) => ({ id: id || "normal", label: id || "Normal" }),
  resolveCadence: (id: string) => ({ id: id || "natural", label: id || "Natural" }),
}));

jest.mock("@/lib/delivery", () => ({
  DEFAULT_TONE_ID: "calm",
  TONES: [],
  resolveTone: (id: string) => ({ id: id || "calm", label: id || "Calm" }),
}));

jest.mock("../seams/settings", () => ({
  useSettings: () => ({ settings: { tone: "calm" }, ready: true }),
}));

jest.mock("../create/deepenSession", () => ({
  useDeepen: () => ({ making: false, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null, wish: "", parentId: null }),
  startDeepen: jest.fn(),
  retryDeepen: jest.fn(),
  cancelDeepen: jest.fn(),
}));

jest.mock("expo-linear-gradient", () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: { text: "#fff", card: "#222", line: "#333", accent: "#0af", muted: "#aaa", accentText: "#fff", bg: "#000", accentInk: "#000" },
    gradients: { action: ["#0af", "#0af"], danger: ["#f00", "#f00"], outline: ["#333", "#333"] },
    type: { h2: {}, muted: {}, body: {} },
  }),
}));

// ── DeliverySection tracker ───────────────────────────────────────────────────

const deliveryTracker = { callCount: 0, lastProps: null as Record<string, unknown> | null };
jest.mock("../ui/DeliverySection", () => ({
  DeliverySection: (props: Record<string, unknown>) => {
    deliveryTracker.callCount++;
    deliveryTracker.lastProps = props;
    return null;
  },
}));

// ── Test setup ────────────────────────────────────────────────────────────────

const m = {
  id: "m1",
  title: "Test recording",
  want: "I am at peace",
  firstName: "User",
  lines: ["I am at peace."],
  voiceId: "v1",
  voiceName: "Test Voice",
  hasAudio: true,
  createdAt: 0,
  updatedAt: 0,
  tone: "calm" as const,
};

beforeEach(() => {
  deliveryTracker.callCount = 0;
  deliveryTracker.lastProps = null;
});

it("AT-707-5: DeepenPanel renders DeliverySection with toneId when open", async () => {
  await render(<DeepenPanel m={m} initiallyOpen />);
  expect(deliveryTracker.callCount).toBeGreaterThan(0);
  expect(deliveryTracker.lastProps).toMatchObject({ toneId: "calm" });
});

it("AT-707-7: DeepenPanel preselects speedStep and cadenceStep from recording", async () => {
  const mWithDelivery = { ...m, speedStep: "faster", cadenceStep: "long" };
  await render(<DeepenPanel m={mWithDelivery} initiallyOpen />);
  expect(deliveryTracker.lastProps).toMatchObject({ speedStep: "faster", cadenceStep: "long" });
});

it("AT-707-7b: DeepenPanel falls back to defaults when recording has no delivery settings", async () => {
  const mNoDelivery = { ...m, speedStep: undefined, cadenceStep: undefined };
  await render(<DeepenPanel m={mNoDelivery} initiallyOpen />);
  expect(deliveryTracker.lastProps).toMatchObject({ speedStep: "normal", cadenceStep: "natural" });
});
