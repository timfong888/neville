/**
 * P1-2 regression: Cancel must be a no-op while a Deepen request is in-flight.
 * Isolated in its own file so the pending-state left after the test cannot
 * contaminate subsequent tests in the main DeepenPanel suite.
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
  DEFAULT_SPEED_STEP: "0",
  DEFAULT_CADENCE_STEP: "0",
  resolveSpeed: (id: unknown) => ({ id: id || "0", label: String(id || "0") }),
  resolveCadence: (id: unknown) => ({ id: id || "0", label: String(id || "0") }),
  filterVoicesByLanguage: (voices: unknown[]) => voices,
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
    type: { h2: {}, muted: {} },
  }),
}));

jest.mock("../seams/voiceList", () => ({
  resolveVoiceId: () => "v1",
  useVoices: () => ({ voices: [{ id: "v1", name: "Test Voice", generate: true }], defaultId: "v1" }),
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

it("Cancel is a no-op while a Deepen request is in flight (P1-2)", async () => {
  const { api } = jest.requireMock("../api") as { api: { deepen: jest.Mock } };
  const { cancelDeepen } = jest.requireMock("../create/deepenSession") as { cancelDeepen: jest.Mock };
  // api.deepen never resolves — keeps making: true throughout the test
  api.deepen.mockReturnValue(new Promise<never>(() => {}));
  cancelDeepen.mockClear();
  const onClose = jest.fn();

  const screen = await render(<DeepenPanel m={m} initiallyOpen onClose={onClose} />);
  // Press Create — fires startDeepen; api.deepen is pending so making stays true
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Create" })); });
  // Press Cancel while in-flight — handleCancel must guard on making and return early
  fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
  expect(cancelDeepen).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
