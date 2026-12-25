import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import { DeepenPanel } from "../components/DeepenPanel";

jest.mock("expo-linear-gradient", () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock("@/lib/library/model", () => ({
  deepenSourceText: (m: { lines: string[]; want: string }) => (m.lines.length ? m.lines.join(" ") : m.want).slice(0, 8000),
  VARIATION_DURATIONS: [3, 5, 10],
  MAX_FOCUS: 120,
  defaultFocus: () => "I am at peace",
  normaliseFocus: (s: string) => s,
}));

jest.mock("@/lib/api/client", () => ({
  ApiError: class ApiError extends Error {},
}));

jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Test Voice" }),
}));

jest.mock("@/lib/voice/options", () => ({
  DEFAULT_SPEED_STEP: "0",
  DEFAULT_CADENCE_STEP: "0",
  resolveSpeed: (id: unknown) => ({ id: id || "0", label: String(id || "0") }),
  resolveCadence: (id: unknown) => ({ id: id || "0", label: String(id || "0") }),
  filterVoicesByLanguage: (voices: unknown[]) => voices,
}));

jest.mock("@/lib/attemptId", () => ({ newAttemptId: () => "attempt-1" }));

jest.mock("../seams/library", () => ({ library: { save: jest.fn() } }));

jest.mock("../api", () => ({
  api: {
    deepen: jest.fn(),
  },
}));

jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: { text: "#fff", card: "#222", line: "#333", accent: "#0af", muted: "#aaa", accentInk: "#000", accentFaint: "#0af1", accentText: "#fff" },
    gradients: { action: ["#0af", "#0af"], danger: ["#f00", "#f00"], outline: ["#333", "#333"] },
    type: { h2: {}, muted: {} },
  }),
}));

jest.mock("../seams/voiceList", () => ({
  resolveVoiceId: () => "v1",
  useVoices: () => ({ voices: [{ id: "v1", name: "Test Voice", generate: true }], defaultId: "v1", ready: true, error: false, stale: false }),
}));

jest.mock("../seams/settings", () => ({
  useSettings: () => ({ settings: { tone: "calm", voiceId: "v1", language: "en" }, ready: true }),
}));

jest.mock("../ui/VoiceSection", () => ({
  VoiceSection: () => null,
}));

jest.mock("../ui/DeliverySection", () => ({
  DeliverySection: () => null,
}));

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn() }),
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
      // Use require (not dynamic import) so jest.mock intercepts it correctly
      const { api } = require("../api") as { api: { deepen: jest.Mock } };
      void Promise.resolve()
        .then(() => api.deepen({}))
        .then(() => set({ making: false, savedId: "new-id" }),
              (e: unknown) => set({ making: false, failedNote: e instanceof Error ? e.message : "Error" }));
    }),
    retryDeepen: jest.fn(),
    cancelDeepen: jest.fn(),
  };
});

beforeEach(() => {
  const { __reset } = jest.requireMock("../create/deepenSession") as { __reset: () => void };
  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  __reset();
  api.deepen.mockReset();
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

describe("DeepenPanel", () => {
  it("shows the Deepen button and not the form when default", async () => {
    const screen = await render(<DeepenPanel m={m} />);
    expect(screen.getByRole("button", { name: "Deepen" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
  });

  it("opens the form in one tap from the Edit tab (initiallyOpen)", async () => {
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    // Form is immediately visible — no second tap required
    expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deepen" })).toBeNull();
  });

  it("requires two taps when initiallyOpen is omitted", async () => {
    const screen = await render(<DeepenPanel m={m} />);
    // First tap: Deepen button is visible, form is not
    expect(screen.getByRole("button", { name: "Deepen" })).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Deepen" })); });
    // Second tap opens the form
    expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
  });

  it("two quick taps on Create start only one Deepen", async () => {
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    startDeepen.mockClear();
    const screen = await render(<DeepenPanel m={m} initiallyOpen />);
    const btn = screen.getByRole("button", { name: "Create" });
    await act(async () => {
      fireEvent.press(btn);
      fireEvent.press(btn); // second tap before re-render; ref guard rejects it synchronously
    });
    expect(startDeepen).toHaveBeenCalledTimes(1);
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({
      want: "I want peace",
      sourceScript: "I am at peace.",
    }));
  });

  it("uses the original wish without a source script when the recording has no script", async () => {
    const { startDeepen } = jest.requireMock("../create/deepenSession") as { startDeepen: jest.Mock };
    startDeepen.mockClear();
    const screen = await render(<DeepenPanel m={{ ...m, lines: ["  "] }} initiallyOpen />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    expect(startDeepen).toHaveBeenCalledWith(expect.objectContaining({
      want: "I want peace",
      sourceScript: undefined,
    }));
  });

  it("stays mounted with error and retry UI when API call fails before audio", async () => {
    const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
    api.deepen.mockRejectedValue(new Error("Network error"));
    const onClose = jest.fn();
    const screen = await render(<DeepenPanel m={m} initiallyOpen onClose={onClose} />);
    // Form is open
    expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
    // Submit
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
    // Panel stays mounted — error box and retry button are visible, onClose NOT called
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
