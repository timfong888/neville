/**
 * AT-707-1: DeliverySection renders voice, tone, speed, and pauses (in that order)
 * when expanded.
 *
 * Tests 2–6 (surfaces) live in their own PR test files:
 *   ScriptDelivery707, CreateDelivery707, LibraryDelivery707,
 *   DeepenDelivery707, SettingsDelivery707.
 */
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { DeliverySection } from "../ui/DeliverySection";

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock("expo-router", () => ({ useFocusEffect: () => {} }));

jest.mock("@/lib/voice/options", () => ({
  SPEED_OPTIONS: [
    { id: "slower", label: "Slower", speed: 0.78 },
    { id: "normal", label: "Normal", speed: 0.9 },
    { id: "faster", label: "Faster", speed: 1.05 },
  ],
  CADENCE_OPTIONS: [
    { id: "short", label: "Short pauses", pauseMs: 900 },
    { id: "natural", label: "Natural", pauseMs: 1500 },
    { id: "long", label: "Long pauses", pauseMs: 2600 },
  ],
  resolveSpeed: (id: string) => ({ id, label: id === "slower" ? "Slower" : id === "faster" ? "Faster" : "Normal" }),
  resolveCadence: (id: string) => ({ id, label: id === "short" ? "Short pauses" : id === "long" ? "Long pauses" : "Natural" }),
  voiceOptionLabel: (name: string) => name,
  DEFAULT_SPEED_STEP: "slower",
  DEFAULT_CADENCE_STEP: "natural",
}));

jest.mock("@/lib/delivery", () => ({
  DEFAULT_TONE_ID: "calm",
  TONES: [
    { id: "energetic", label: "Energetic", note: "Upbeat" },
    { id: "calm", label: "Calm", note: "Steady" },
    { id: "soft", label: "Soft", note: "Gentle" },
    { id: "sleep", label: "Sleep", note: "Hushed" },
  ],
  resolveTone: (id: string) => ({ id, label: id === "energetic" ? "Energetic" : id === "calm" ? "Calm" : id === "soft" ? "Soft" : "Sleep" }),
}));

type MockVoice = { id: string; name: string; generate: boolean; label: string; sample: string; gender?: string; pitch?: string };
let mockVoices: MockVoice[] = [{ id: "v1", name: "Sample Voice", generate: true, label: "", sample: "" }];

jest.mock("../seams/voiceList", () => ({
  useVoices: () => ({ voices: mockVoices, defaultId: "v1", ready: true, error: false, stale: false }),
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
  OptionRow: ({ label, onPress, selected, right }: { label: string; onPress?: () => void; selected?: boolean; right?: React.ReactNode }) => {
    const { Pressable, Text, View } = require("react-native");
    return (
      <View>
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ checked: selected }}
          accessibilityLabel={label}
          onPress={onPress}
        >
          <Text>{label}</Text>
        </Pressable>
        {right}
      </View>
    );
  },
  SmallButton: ({ label, a11y, onPress, disabled }: { label: string; a11y?: string; onPress?: () => void; disabled?: boolean }) => {
    const { Pressable, Text } = require("react-native");
    return <Pressable accessibilityLabel={a11y ?? label} accessibilityState={{ disabled: !!disabled }} onPress={onPress}><Text>{label}</Text></Pressable>;
  },
}));

// ToneSection is used directly — keep real (mocked at module level only for surface tests)

// ── Props ─────────────────────────────────────────────────────────────────────

const baseProps = {
  voiceId: "v1",
  voiceName: "Sample Voice",
  toneId: "calm" as const,
  speedStep: "slower" as const,
  cadenceStep: "natural" as const,
  onPickVoice: jest.fn(),
  onPickTone: jest.fn(),
  onPickSpeed: jest.fn(),
  onPickCadence: jest.fn(),
};

async function renderOpen() {
  const result = await render(<DeliverySection {...baseProps} />);
  await act(async () => {
    fireEvent.press(result.getByLabelText(/Delivery settings/i));
  });
  return result;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("AT-707-1: DeliverySection renders all four control groups when expanded", () => {
  it("shows Voice radiogroup", async () => {
    await renderOpen();
    expect(screen.getByLabelText("Voice")).toBeTruthy();
  });

  it("shows Tone radiogroup", async () => {
    await renderOpen();
    expect(screen.getByLabelText("Tone")).toBeTruthy();
  });

  it("shows Speed radiogroup", async () => {
    await renderOpen();
    expect(screen.getByLabelText("Speed")).toBeTruthy();
  });

  it("shows Pauses radiogroup", async () => {
    await renderOpen();
    expect(screen.getByLabelText("Pauses")).toBeTruthy();
  });

  it("shows all four Tone options", async () => {
    await renderOpen();
    expect(screen.getByLabelText("Energetic")).toBeTruthy();
    expect(screen.getByLabelText("Calm")).toBeTruthy();
    expect(screen.getByLabelText("Soft")).toBeTruthy();
    expect(screen.getByLabelText("Sleep")).toBeTruthy();
  });

  it("shows Speed options (Slower, Normal, Faster)", async () => {
    await renderOpen();
    expect(screen.getByLabelText("Slower")).toBeTruthy();
    expect(screen.getByLabelText("Normal")).toBeTruthy();
    expect(screen.getByLabelText("Faster")).toBeTruthy();
  });

  it("shows Pauses options (Short pauses, Natural, Long pauses)", async () => {
    await renderOpen();
    expect(screen.getByLabelText("Short pauses")).toBeTruthy();
    expect(screen.getByLabelText("Natural")).toBeTruthy();
    expect(screen.getByLabelText("Long pauses")).toBeTruthy();
  });

  it("calls onPickTone when a tone is selected", async () => {
    const onPickTone = jest.fn();
    await render(<DeliverySection {...baseProps} onPickTone={onPickTone} />);
    await act(async () => {
      fireEvent.press(screen.getByLabelText(/Delivery settings/i));
    });
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Energetic"));
    });
    expect(onPickTone).toHaveBeenCalledWith("energetic");
  });

  it("calls onPickSpeed when a speed chip is tapped", async () => {
    const onPickSpeed = jest.fn();
    await render(<DeliverySection {...baseProps} onPickSpeed={onPickSpeed} />);
    await act(async () => {
      fireEvent.press(screen.getByLabelText(/Delivery settings/i));
    });
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Faster"));
    });
    expect(onPickSpeed).toHaveBeenCalledWith("faster");
  });

  it("calls onPickCadence when a pauses chip is tapped", async () => {
    const onPickCadence = jest.fn();
    await render(<DeliverySection {...baseProps} onPickCadence={onPickCadence} />);
    await act(async () => {
      fireEvent.press(screen.getByLabelText(/Delivery settings/i));
    });
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Long pauses"));
    });
    expect(onPickCadence).toHaveBeenCalledWith("long");
  });
});

describe("AT-707-P1-3: sample-only voices can be played in Settings (showSampleVoices)", () => {
  afterEach(() => {
    mockVoices = [{ id: "v1", name: "Sample Voice", generate: true, label: "", sample: "" }];
  });

  it("Play button for a sample-only voice is enabled when not recording", async () => {
    mockVoices = [
      { id: "v-gen", name: "Gen Voice", generate: true, label: "", sample: "s1.mp3" },
      { id: "v-sample", name: "Sample Only", generate: false, label: "", sample: "s2.mp3" },
    ];
    await render(<DeliverySection {...baseProps} showSampleVoices alwaysOpen />);
    // The play button for the sample-only voice must not be disabled
    const playBtn = screen.getByLabelText("Play sample of Sample Only");
    expect(playBtn).toBeTruthy();
    // accessibilityState.disabled must be falsy (not disabled)
    expect(playBtn.props.accessibilityState?.disabled).toBeFalsy();
  });
});

describe("AT-707-1: alwaysOpen renders controls without collapse header", () => {
  it("renders Tone, Speed and Pauses directly without needing a tap", async () => {
    await render(<DeliverySection {...baseProps} alwaysOpen />);
    expect(screen.getByLabelText("Tone")).toBeTruthy();
    expect(screen.getByLabelText("Speed")).toBeTruthy();
    expect(screen.getByLabelText("Pauses")).toBeTruthy();
  });

  it("does not render a collapse toggle button", async () => {
    await render(<DeliverySection {...baseProps} alwaysOpen />);
    expect(screen.queryByLabelText(/Delivery settings/i)).toBeNull();
  });
});


describe("fixed voice controls", () => {
  it.each([false, true])("hides the picker while preserving delivery controls (alwaysOpen=%s)", async (alwaysOpen) => {
    const onPickVoice = jest.fn();
    const onPickSpeed = jest.fn();
    await render(<DeliverySection {...baseProps} voiceId="gemini-sulafat" voiceName="Old picker voice" fixedVoiceName="Dedicated voice" initiallyOpen alwaysOpen={alwaysOpen} onPickVoice={onPickVoice} onPickSpeed={onPickSpeed} />);
    expect(screen.getByText("Voice fixed for your account: Dedicated voice")).toBeTruthy();
    expect(screen.queryByLabelText("Voice")).toBeNull();
    expect(screen.queryByLabelText("Gender filter")).toBeNull();
    await act(async () => { fireEvent.press(screen.getByLabelText("Faster")); });
    expect(onPickSpeed).toHaveBeenCalledWith("faster");
    expect(onPickVoice).not.toHaveBeenCalled();
  });
});

it("offers only supported delivery controls for the fixed Tara voice", async () => {
  await render(<DeliverySection {...baseProps} voiceId="orpheus-tara" fixedVoiceName="Tara" initiallyOpen alwaysOpen />);
  expect(screen.queryByLabelText("Tone")).toBeNull();
  expect(screen.queryByLabelText("Speed")).toBeNull();
  expect(screen.getByLabelText("Pauses")).toBeTruthy();
});
