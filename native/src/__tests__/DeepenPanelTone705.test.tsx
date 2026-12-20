/**
 * AT-705: Tone picker in native DeepenPanel.
 *
 * AT-705-5: The panel renders all four tone options (Energetic, Calm, Soft, Sleep)
 *           when opened.
 * AT-705-6: The panel preselects the Settings tone.
 * AT-705-7: startDeepen is called with the chosen tone.
 *
 * These tests fail on main because DeepenPanel has no tone picker.
 */

import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import { DeepenPanel } from "../components/DeepenPanel";

jest.mock("expo-linear-gradient", () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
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

jest.mock("@/lib/api/client", () => ({
  ApiError: class ApiError extends Error {},
}));

jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Test Voice" }),
}));

jest.mock("@/lib/voice/options", () => ({
  DEFAULT_SPEED_STEP: "normal",
  DEFAULT_CADENCE_STEP: "natural",
  SPEED_OPTIONS: [{ id: "slower", label: "Slower" }, { id: "normal", label: "Normal" }, { id: "faster", label: "Faster" }],
  CADENCE_OPTIONS: [{ id: "short", label: "Short" }, { id: "natural", label: "Natural" }, { id: "long", label: "Long" }],
  resolveSpeed: (id: string) => ({ id: id || "normal", label: id || "Normal" }),
  resolveCadence: (id: string) => ({ id: id || "natural", label: id || "Natural" }),
  filterVoicesByLanguage: (voices: unknown[]) => voices,
}));

jest.mock("@/lib/delivery", () => ({
  TONES: [
    { id: "energetic", label: "Energetic", note: "Grounded and quietly confident.", speedFactor: 1, pauseFactor: 0.8, style: "", scriptNote: "Upbeat and confident." },
    { id: "calm", label: "Calm", note: "Steady and warm.", speedFactor: 1, pauseFactor: 1, style: "", scriptNote: "Steady, warm and grounded." },
    { id: "soft", label: "Soft", note: "Close and quiet.", speedFactor: 0.97, pauseFactor: 1.2, style: "", scriptNote: "Gentle and intimate." },
    { id: "sleep", label: "Sleep", note: "Hushed and drowsy.", speedFactor: 0.92, pauseFactor: 1.5, style: "", scriptNote: "Drowsy and restful." },
  ],
  DEFAULT_TONE_ID: "calm",
  resolveTone: (id: unknown) => {
    const tones = [
      { id: "energetic", label: "Energetic", scriptNote: "Upbeat and confident." },
      { id: "calm", label: "Calm", scriptNote: "Steady, warm and grounded." },
      { id: "soft", label: "Soft", scriptNote: "Gentle and intimate." },
      { id: "sleep", label: "Sleep", scriptNote: "Drowsy and restful." },
    ];
    return tones.find((t) => t.id === id) ?? tones.find((t) => t.id === "calm")!;
  },
}));

jest.mock("@/lib/attemptId", () => ({ newAttemptId: () => "attempt-1" }));

jest.mock("../seams/library", () => ({ library: { save: jest.fn() } }));

jest.mock("../api", () => ({
  api: { deepen: jest.fn() },
}));

jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: { text: "#fff", card: "#222", line: "#333", accent: "#0af", muted: "#aaa", accentInk: "#000", accentFaint: "#0af1", accentText: "#fff" },
    gradients: { action: ["#0af", "#0af"], danger: ["#f00", "#f00"], outline: ["#333", "#333"] },
    type: { h2: {}, muted: {}, body: {} },
  }),
}));

jest.mock("../seams/voiceList", () => ({
  resolveVoiceId: () => "v1",
  useVoices: () => ({ voices: [{ id: "v1", name: "Test Voice", generate: true }], defaultId: "v1" }),
}));

// Settings mock — mutable so individual tests can simulate async hydration.
let mockSettingsValue = { settings: { tone: "soft" }, ready: true };
jest.mock("../seams/settings", () => ({
  useSettings: jest.fn(() => mockSettingsValue),
}));

jest.mock("../ui/VoiceSection", () => ({
  VoiceSection: () => null,
}));

jest.mock("../create/useSample", () => ({
  useSample: () => ({ playing: null, play: jest.fn(), stop: jest.fn() }),
}));

jest.mock("../config", () => ({ SHOW_VOICE_MODEL: false, PAYWALL_ENABLED: false }));

jest.mock("@/lib/voiceDisplay", () => ({
  filterVoicesByLanguage: (voices: unknown[]) => voices,
  voiceRowNote: () => "",
}));


jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn() }),
  useFocusEffect: () => {},
}));

jest.mock("../create/deepenSession", () => {
  const { useSyncExternalStore } = require("react") as typeof import("react");
  type MockState = { making: boolean; failedNote: string | null; supportCode: string | null; attemptId: string | null; creditReturned: boolean; savedId: string | null; wish: string; parentId: string | null };
  const IDLE_STATE: MockState = { making: false, failedNote: null, supportCode: null, attemptId: null, creditReturned: false, savedId: null, wish: "", parentId: null };
  let state: MockState = { ...IDLE_STATE };
  const subs = new Set<() => void>();
  const set = (p: Partial<MockState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
  return {
    useDeepen: () => useSyncExternalStore(
      (f: () => void) => { subs.add(f); return () => void subs.delete(f); },
      () => state,
      () => state,
    ),
    __reset: () => set({ ...IDLE_STATE }),
    startDeepen: jest.fn().mockImplementation((params: { parentId: string }) => {
      set({ making: true, failedNote: null, parentId: params.parentId });
    }),
    retryDeepen: jest.fn(),
    cancelDeepen: jest.fn(),
  };
});

beforeEach(() => {
  mockSettingsValue = { settings: { tone: "soft" }, ready: true };
  const { __reset } = jest.requireMock("../create/deepenSession") as { __reset: () => void };
  __reset();
});

const m = {
  id: "m1",
  title: "Test",
  want: "I want peace",
  firstName: "Tim",
  lines: ["I am at peace."],
  voiceId: "v1",
  voiceName: "Test Voice",
  hasAudio: true,
  createdAt: 0,
  updatedAt: 0,
};

// ── AT-705-5: Four tones rendered ─────────────────────────────────────────────

describe("AT-705-5: DeepenPanel renders all four tone options when opened", () => {
  it("shows Energetic, Calm, Soft and Sleep options", async () => {
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    expect(screen.getByRole("radio", { name: "Energetic" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Calm" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Soft" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Sleep" })).toBeTruthy();
  });
});

// ── AT-705-6: Preselects Settings tone ────────────────────────────────────────

describe("AT-705-6: DeepenPanel preselects the Settings tone", () => {
  it("Soft is checked because Settings returns tone:soft", async () => {
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    const softRadio = screen.getByRole("radio", { name: "Soft" });
    // aria-checked maps to accessibilityState in @testing-library/react-native
    const checked = softRadio.props["aria-checked"] ?? softRadio.props.accessibilityState?.checked;
    expect(checked).toBe(true);
  });

  it("Calm is not checked when Settings returns tone:soft", async () => {
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    const calmRadio = screen.getByRole("radio", { name: "Calm" });
    const checked = calmRadio.props["aria-checked"] ?? calmRadio.props.accessibilityState?.checked;
    expect(checked).toBeFalsy();
  });
});

// ── AT-705-7: startDeepen receives the chosen tone ───────────────────────────

describe("AT-705-7: startDeepen is called with the chosen tone", () => {
  it("startDeepen receives the preselected tone when Create is tapped without changing it", async () => {
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({ tone: "soft" }));
  });

  it("startDeepen receives the newly chosen tone after the user picks Sleep", async () => {
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    await act(async () => { fireEvent.press(screen.getByRole("radio", { name: "Sleep" })); });
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({ tone: "sleep" }));
  });
});

// ── AT-705-8: Recording-level tone takes precedence over Settings ─────────────

describe("AT-705-8: Recording's stored tone wins over Settings tone", () => {
  const mWithTone = { ...m, tone: "sleep" as const };

  it("preselects the recording's tone (Sleep) even when Settings has a different tone (Soft)", async () => {
    // Settings has tone:soft but the recording stores tone:sleep
    mockSettingsValue = { settings: { tone: "soft" }, ready: true };
    const screen = await render(<DeepenPanel m={mWithTone} initiallyOpen />);
    const sleepRadio = screen.getByRole("radio", { name: "Sleep" });
    const checked = sleepRadio.props["aria-checked"] ?? sleepRadio.props.accessibilityState?.checked;
    expect(checked).toBe(true);
  });

  it("does not apply Settings tone after async load when recording has a stored tone", async () => {
    mockSettingsValue = { settings: { tone: "calm" }, ready: false };
    const { getByRole, rerender } = await render(<DeepenPanel m={mWithTone} initiallyOpen />);

    // Settings resolves — but recording-level tone must still win
    mockSettingsValue = { settings: { tone: "energetic" }, ready: true };
    await act(async () => { await rerender(<DeepenPanel m={mWithTone} initiallyOpen />); });

    const sleepRadio = getByRole("radio", { name: "Sleep" });
    const checked = sleepRadio.props["aria-checked"] ?? sleepRadio.props.accessibilityState?.checked;
    expect(checked).toBe(true);
  });

  it("startDeepen receives the recording's tone when Create is tapped", async () => {
    mockSettingsValue = { settings: { tone: "soft" }, ready: true };
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    const screen = await render(<DeepenPanel m={mWithTone} initiallyOpen />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({ tone: "sleep" }));
  });
});

// ── AT-705-6-delayed: Async settings hydration ───────────────────────────────

describe("AT-705-6-delayed: DeepenPanel syncs tone after async settings load", () => {
  it("adopts stored non-Calm tone when settings becomes ready after mount", async () => {
    // Simulate: settings not yet loaded on first render
    mockSettingsValue = { settings: { tone: "calm" }, ready: false };
    const { getByRole, rerender } = await render(<DeepenPanel m={m} initiallyOpen />);

    // Settings resolves with stored tone = "soft"
    mockSettingsValue = { settings: { tone: "soft" }, ready: true };
    await act(async () => {
      await rerender(<DeepenPanel m={m} initiallyOpen />);
    });

    const softRadio = getByRole("radio", { name: "Soft" });
    const checked = softRadio.props["aria-checked"] ?? softRadio.props.accessibilityState?.checked;
    expect(checked).toBe(true);
  });

  it("preserves manual selection when settings updates after a user pick", async () => {
    const { getByRole, rerender } = await render(<DeepenPanel m={m} initiallyOpen />);

    // User manually picks Sleep
    await act(async () => { fireEvent.press(getByRole("radio", { name: "Sleep" })); });

    // Settings changes externally (e.g. user edits tone in another screen)
    mockSettingsValue = { settings: { tone: "energetic" }, ready: true };
    await act(async () => {
      await rerender(<DeepenPanel m={m} initiallyOpen />);
    });

    // Manual pick (Sleep) must not be overwritten
    const sleepRadio = getByRole("radio", { name: "Sleep" });
    const checked = sleepRadio.props["aria-checked"] ?? sleepRadio.props.accessibilityState?.checked;
    expect(checked).toBe(true);
  });
});

// ── AT-707-9: speed/cadence fall back to Settings for legacy recordings ────────

describe("AT-707-9: DeepenPanel falls back to Settings speed/cadence for legacy recordings", () => {
  it("startDeepen receives settings.speedStep when recording has no stored speedStep", async () => {
    (mockSettingsValue as unknown as Record<string, unknown>) = { settings: { tone: "calm", speedStep: "faster", cadenceStep: "natural" }, ready: true };
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({ speedStep: "faster" }));
  });

  it("startDeepen receives settings.cadenceStep when recording has no stored cadenceStep", async () => {
    (mockSettingsValue as unknown as Record<string, unknown>) = { settings: { tone: "calm", speedStep: "slower", cadenceStep: "long" }, ready: true };
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({ cadenceStep: "long" }));
  });

  it("recording-level speedStep wins over Settings speedStep", async () => {
    (mockSettingsValue as unknown as Record<string, unknown>) = { settings: { tone: "calm", speedStep: "faster", cadenceStep: "natural" }, ready: true };
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    const mWithSpeed = { ...m, speedStep: "slower" as const };
    const screen = await render(<DeepenPanel m={mWithSpeed} initiallyOpen />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({ speedStep: "slower" }));
  });
});
