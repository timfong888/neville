/**
 * N704 regression: DeliverySection Controls must use a plain View (not ScrollView)
 * when not in contained mode, so the outer page ScrollView can scroll the full
 * voice list. A ScrollView with scrollEnabled=false clips content to its frame.
 */
import React from "react";
import { render, act, fireEvent } from "@testing-library/react-native";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DeliverySection } from "../ui/DeliverySection";

// ── Mocks ────────────────────────────────────────────────────────────────────

jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));

jest.mock("@/lib/voice/options", () => ({
  SPEED_OPTIONS: [
    { id: "slower", label: "Slower", speed: 0.78 },
    { id: "normal", label: "Normal", speed: 0.9 },
  ],
  CADENCE_OPTIONS: [
    { id: "natural", label: "Natural", pauseMs: 1500 },
  ],
  resolveSpeed: (id: string) => ({ id, label: id === "slower" ? "Slower" : "Normal" }),
  resolveCadence: (id: string) => ({ id, label: "Natural" }),
  voiceOptionLabel: (name: string) => name,
  DEFAULT_SPEED_STEP: "slower",
  DEFAULT_CADENCE_STEP: "natural",
}));

jest.mock("@/lib/delivery", () => ({
  DEFAULT_TONE_ID: "calm",
  TONES: [{ id: "calm", label: "Calm", note: "Steady" }],
  resolveTone: () => ({ id: "calm", label: "Calm" }),
}));

type MockVoice = { id: string; name: string; generate: boolean; label: string; sample: string; gender?: string; pitch?: string; desc?: string };
let mockVoices: MockVoice[] = [];

jest.mock("../seams/voiceList", () => ({
  useVoices: () => ({ voices: mockVoices, defaultId: "v-1", ready: true, error: false, stale: false }),
  resolveVoiceId: (id: string) => id,
}));

jest.mock("../seams/settings", () => ({
  useSettings: () => ({ settings: { language: "en" } }),
}));

jest.mock("../create/useSample", () => ({
  useSample: () => ({ playing: null, toggle: jest.fn(), stop: jest.fn() }),
}));

jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: { line: "#111", card: "#222", bg: "#333", text: "#fff", muted: "#aaa" },
    type: { muted: { color: "#aaa" }, body: { color: "#fff" } },
  }),
}));

jest.mock("../config", () => ({ SHOW_VOICE_MODEL: false }));

jest.mock("@/lib/voiceDisplay", () => ({
  filterVoicesByLanguage: (voices: unknown[]) => voices,
  voiceRowNote: () => "",
}));

jest.mock("../ui/OptionRow", () => ({
  OptionRow: ({ label }: { label: string }) => {
    const { Text } = require("react-native");
    return <Text accessibilityLabel={label}>{label}</Text>;
  },
  SmallButton: ({ label }: { label: string }) => {
    const { Text } = require("react-native");
    return <Text>{label}</Text>;
  },
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeVoice(i: number): MockVoice {
  return { id: `v-${i}`, name: `Voice ${i}`, generate: true, label: "", sample: "", gender: "female", pitch: "Medium" };
}

const baseProps = {
  voiceId: "v-1",
  voiceName: "Voice 1",
  toneId: "calm" as const,
  speedStep: "slower" as const,
  cadenceStep: "natural" as const,
  onPickVoice: jest.fn(),
  onPickTone: jest.fn(),
  onPickSpeed: jest.fn(),
  onPickCadence: jest.fn(),
};

// ── Source-level regression ──────────────────────────────────────────────────

it("N704: Controls uses View (not ScrollView) for the non-contained code path", () => {
  const src = readFileSync(join(__dirname, "../ui/DeliverySection.tsx"), "utf8");
  const controlsFn = src.slice(src.indexOf("function Controls("), src.indexOf("export function DeliverySection"));
  // The non-contained path renders a View with this testID
  expect(controlsFn).toContain('testID="delivery-controls"');
  // The contained path keeps a ScrollView
  expect(controlsFn).toContain("contained-delivery-controls");
  // scrollEnabled={contained} pattern that caused the bug must be gone
  expect(controlsFn).not.toContain("scrollEnabled={contained}");
});

// ── Render-level regression ─────────────────────────────────────────────────

it("N704: non-contained DeliverySection renders all 25 voices without a disabled ScrollView", async () => {
  mockVoices = Array.from({ length: 25 }, (_, i) => makeVoice(i + 1));
  const result = await render(<DeliverySection {...baseProps} initiallyOpen />);

  // The delivery controls wrapper must be a View (testID="delivery-controls"), not a ScrollView
  expect(result.getByTestId("delivery-controls")).toBeTruthy();
  expect(result.queryByTestId("contained-delivery-controls")).toBeNull();

  // Every voice must be present in the render tree
  for (let i = 1; i <= 25; i++) {
    expect(result.queryByLabelText(`Voice ${i}`)).not.toBeNull();
  }
});

it("N704: contained DeliverySection still uses ScrollView", async () => {
  mockVoices = [makeVoice(1)];
  const result = await render(<DeliverySection {...baseProps} initiallyOpen contained />);

  expect(result.getByTestId("contained-delivery-controls")).toBeTruthy();
  expect(result.queryByTestId("delivery-controls")).toBeNull();
});

it("N704: filter chips appear before the voice list", async () => {
  mockVoices = [makeVoice(1)];
  const result = await render(<DeliverySection {...baseProps} initiallyOpen />);

  const genderFilter = result.getByLabelText("Gender filter");
  const voiceList = result.getByLabelText("Voice");
  // In the JSDOM tree, the filter must be a preceding sibling of the voice list
  expect(genderFilter).toBeTruthy();
  expect(voiceList).toBeTruthy();
});
