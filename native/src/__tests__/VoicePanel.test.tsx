import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import { VoiceSection } from "../ui/VoiceSection";

// ── Mocks ──────────────────────────────────────────────────────────────────────

jest.mock("@/lib/voice/options", () => ({
  SPEED_OPTIONS: [
    { id: "slower", label: "Slower" },
    { id: "normal", label: "Normal" },
    { id: "faster", label: "Faster" },
  ],
  CADENCE_OPTIONS: [
    { id: "short", label: "Short pauses" },
    { id: "natural", label: "Natural" },
    { id: "long", label: "Long pauses" },
  ],
  voiceOptionLabel: (name: string) => name,
}));

let mockVoices: { id: string; name: string; generate: boolean; label: string; sample: string; language?: string }[] = [];

jest.mock("../seams/voiceList", () => ({
  useVoices: () => ({ voices: mockVoices, defaultId: "voice-1" }),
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
    colors: {
      line: "#111", card: "#222", bg: "#333", text: "#fff",
      muted: "#aaa", accent: "#00f", accentText: "#00f",
    },
    type: { muted: { color: "#aaa" }, body: { color: "#fff" } },
  }),
}));

jest.mock("../config", () => ({ SHOW_VOICE_MODEL: false }));

jest.mock("@/lib/voiceDisplay", () => ({
  filterVoicesByLanguage: (voices: { language?: string }[]) => voices,
  voiceRowNote: () => "",
}));

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeVoice(i: number, generate = true) {
  return { id: `voice-${i}`, name: `Voice ${i}`, generate, label: "", sample: "" };
}

const baseProps = {
  voiceId: "voice-1",
  voiceName: "Voice 1",
  speedStep: "normal" as const,
  cadenceStep: "natural" as const,
  onPickVoice: jest.fn(),
  onPickSpeed: jest.fn(),
  onPickCadence: jest.fn(),
};

async function renderOpen() {
  const screen = await render(<VoiceSection {...baseProps} />);
  await act(async () => {
    fireEvent.press(screen.getByLabelText(/Voice settings/i));
  });
  return screen;
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe("VoicePanel scrolling: 20-voice list", () => {
  it("renders all 20 voices so the scroll list is fully reachable", async () => {
    mockVoices = Array.from({ length: 20 }, (_, i) => makeVoice(i + 1));
    const screen = await renderOpen();
    // Every voice radio row must appear in the rendered tree.
    for (let i = 1; i <= 20; i++) {
      expect(screen.queryByLabelText(`Voice ${i}`)).not.toBeNull();
    }
  });
});

describe("VoicePanel generate filter: generate:false voices are hidden", () => {
  it("does not render a voice with generate:false in the record picker", async () => {
    // Mix: one valid voice and one sample-only voice (generate:false).
    mockVoices = [makeVoice(1, true), makeVoice(2, false)];
    const screen = await renderOpen();
    // Voice 1 (generate:true) has a radio row; Voice 2 (generate:false) must not.
    expect(screen.queryByLabelText("Voice 1")).not.toBeNull();
    expect(screen.queryByLabelText("Voice 2")).toBeNull();
  });
});
