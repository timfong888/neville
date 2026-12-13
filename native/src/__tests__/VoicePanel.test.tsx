import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import { VoiceSection, applyVoiceFilters } from "../ui/VoiceSection";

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

type MockVoice = {
  id: string; name: string; generate: boolean; label: string; sample: string;
  language?: string; gender?: "female" | "male"; pitch?: "Low" | "Medium" | "High"; desc?: string;
};
let mockVoices: MockVoice[] = [];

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

function makeVoice(i: number, generate = true): MockVoice {
  return { id: `voice-${i}`, name: `Voice ${i}`, generate, label: "", sample: "" };
}

function makeVoiceMeta(
  i: number,
  opts: { gender?: "female" | "male"; pitch?: "Low" | "Medium" | "High"; desc?: string } = {},
): MockVoice {
  return { id: `voice-${i}`, name: `Voice ${i}`, generate: true, label: "", sample: "", ...opts };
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

// ── Filter logic unit tests (applyVoiceFilters) ───────────────────────────────

describe("applyVoiceFilters: filter logic", () => {
  const voices = [
    makeVoiceMeta(1, { gender: "female", pitch: "Low" }),
    makeVoiceMeta(2, { gender: "female", pitch: "High" }),
    makeVoiceMeta(3, { gender: "male", pitch: "Low" }),
    makeVoiceMeta(4, {}), // no gender, no pitch — shows under All/Any only
  ];

  it("All / Any returns every voice", () => {
    expect(applyVoiceFilters(voices, "all", "any")).toHaveLength(4);
  });

  it("Female filter hides male and ungrouped voices", () => {
    const result = applyVoiceFilters(voices, "female", "any");
    expect(result.map((v) => v.id)).toEqual(["voice-1", "voice-2"]);
  });

  it("Male filter hides female and ungrouped voices", () => {
    const result = applyVoiceFilters(voices, "male", "any");
    expect(result.map((v) => v.id)).toEqual(["voice-3"]);
  });

  it("Low pitch filter returns only Low-pitch voices", () => {
    const result = applyVoiceFilters(voices, "all", "Low");
    expect(result.map((v) => v.id)).toEqual(["voice-1", "voice-3"]);
  });

  it("Female + High returns exactly one voice", () => {
    const result = applyVoiceFilters(voices, "female", "High");
    expect(result.map((v) => v.id)).toEqual(["voice-2"]);
  });

  it("Male + High returns empty list", () => {
    expect(applyVoiceFilters(voices, "male", "High")).toHaveLength(0);
  });

  it("voice with no gender does not appear under Female filter", () => {
    const result = applyVoiceFilters(voices, "female", "any");
    expect(result.find((v) => v.id === "voice-4")).toBeUndefined();
  });

  it("voice with no pitch does not appear under Low filter", () => {
    const result = applyVoiceFilters(voices, "all", "Low");
    expect(result.find((v) => v.id === "voice-4")).toBeUndefined();
  });
});

// ── Filter chip render tests ──────────────────────────────────────────────────

describe("VoicePanel filter chips render and filter", () => {
  it("shows gender and pitch filter chips when the panel is open", async () => {
    mockVoices = [makeVoiceMeta(1, { gender: "female", pitch: "Low" })];
    const screen = await renderOpen();
    // Gender chips
    expect(screen.queryByLabelText("All")).not.toBeNull();
    expect(screen.queryByLabelText("Female")).not.toBeNull();
    expect(screen.queryByLabelText("Male")).not.toBeNull();
    // Pitch chips
    expect(screen.queryByLabelText("Any")).not.toBeNull();
    expect(screen.queryByLabelText("Low")).not.toBeNull();
  });

  it("Female chip hides male voices from the list", async () => {
    mockVoices = [
      makeVoiceMeta(1, { gender: "female", desc: "Soft female voice" }),
      makeVoiceMeta(2, { gender: "male", desc: "Deep male voice" }),
    ];
    const screen = await renderOpen();
    // Both visible under All filter.
    expect(screen.queryByText("Soft female voice")).not.toBeNull();
    expect(screen.queryByText("Deep male voice")).not.toBeNull();
    // Press Female chip — male voice must disappear.
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Female"));
    });
    expect(screen.queryByText("Soft female voice")).not.toBeNull();
    expect(screen.queryByText("Deep male voice")).toBeNull();
  });

  it("shows empty state when no voices match the active filters", async () => {
    mockVoices = [makeVoiceMeta(1, { gender: "female", pitch: "Low" })];
    const screen = await renderOpen();
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Male"));
    });
    expect(screen.queryByText("No voices match — try All.")).not.toBeNull();
  });
});
