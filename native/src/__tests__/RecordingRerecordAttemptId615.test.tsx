/**
 * #615: a double-tap on the Recording screen's re-record button sends one request,
 * carrying one attempt id. https://github.com/timfong888/neville/issues/615
 */
import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import type { SpeedStep, CadenceStep } from "@/lib/voice/options";

// ── Mocks ─────────────────────────────────────────────────────────────────────

const BASE_MADE = {
  title: "Neville", lines: ["I am calm."], note: "",
  recording: { audio: new ArrayBuffer(0), mime: "audio/m4a", voiceId: "v1", voiceName: "Old Voice", starts: [], audioStarts: [], audioEnds: [] },
  attemptId: "a1",
  // gateBlock = true prevents autoplay, so `playing` stays false and the re-record button isn't disabled
  gateBlock: true,
};
let mockCreateState = {
  made: BASE_MADE as typeof BASE_MADE & { recording: typeof BASE_MADE.recording | null },
  // voiceId differs from recording.voiceId so voiceChanged = true from the start
  voiceId: "v2", voiceName: "New Voice",
  speedStep: "normal" as SpeedStep, cadenceStep: "natural" as CadenceStep,
  making: false, gate: false, used: 0, savedId: "",
  want: "I am calm", variant: 0, picked: null as string | null,
};

jest.mock("expo-router", () => {
  const mockNavigation = { addListener: (_type: string, _cb: unknown) => () => {} };
  return {
    Redirect: () => null,
    Stack: { Screen: () => null },
    useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), navigate: jest.fn() }),
    useNavigation: () => mockNavigation,
    usePreventRemove: (_prevent?: unknown, _cb?: unknown) => {},
  };
});

jest.mock("@/lib/createGate", () => ({ canCreate: () => true, isSignedIn: () => true }));
jest.mock("../accountStore", () => ({ useAccount: () => ({}) }));

jest.mock("../create/session", () => ({
  canSpeak: () => true,
  leave: jest.fn(),
  newVariation: jest.fn(() => true),
  pickVoice: jest.fn(),
  pickSpeed: jest.fn(),
  pickCadence: jest.fn(),
  renameRecording: jest.fn(async () => undefined),
  save: jest.fn(async () => "saved-id"),
  updateMade: jest.fn(async () => undefined),
  useCreate: () => mockCreateState,
}));

jest.mock("../player/nowPlaying", () => ({ isActive: () => false }));
jest.mock("../player/nowPlayingStore", () => ({ useNowPlaying: () => null }));
jest.mock("../create/playback", () => ({
  play: jest.fn(() => ({ stop: jest.fn(), active: jest.fn(() => false), resume: jest.fn(), foregroundOnly: false })),
}));
jest.mock("../create/pauseWatch", () => ({
  pauseWatch: jest.fn(() => ({ reset: jest.fn(), appState: jest.fn(), playing: jest.fn() })),
}));
jest.mock("../player/bellStore", () => ({ setBell: jest.fn(), useBell: () => false }));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: false, useMusic: () => null }));
jest.mock("../seams/music", () => ({ musicPlayer: { stop: jest.fn(), pause: jest.fn(), resume: jest.fn() } }));

jest.mock("../create/ui", () => {
  const mockReact = require("react");
  const { Pressable, Text: T } = require("react-native");
  return {
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
      mockReact.createElement(Pressable, { accessibilityRole: "button", disabled, onPress }, mockReact.createElement(T, null, label)),
    Gate: () => null,
    useCreateStyles: () => ({ muted: {}, card: {}, row: {}, p: {}, link: {}, input: {}, area: {}, scriptRow: {} }),
  };
});

jest.mock("../ui/Screen", () => {
  const mockReact = require("react");
  const { View: V } = require("react-native");
  return {
    Screen: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) =>
      mockReact.createElement(V, null, children, footer),
  };
});
jest.mock("../ui/PlaybackBar", () => ({ PlaybackBar: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }) }));
jest.mock("../ui/VoiceSection", () => ({ VoiceSection: () => null }));
jest.mock("../ui/PlayOptions", () => ({ PlayOptions: () => null }));
jest.mock("../ui/CopyCode", () => ({ CopyCode: () => null }));
jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../create/GeneratingScreen", () => ({ GeneratingScreen: () => null }));

jest.mock("@/lib/library/model", () => ({ newId: () => "00000000-0000-4000-8000-000000000000" }));
jest.mock("@/lib/scriptEdit", () => ({
  charOverage: () => 0,
  editEnablesRerecord: () => false,
  linesFromText: () => ["I am calm."],
  rrButtonLabel: () => "Re-record in New Voice",
  rrErrorMessage: () => "Recording failed.",
}));
jest.mock("@/lib/api/client", () => ({ ApiError: class ApiError extends Error { code?: string; } }));
jest.mock("@/lib/attemptId", () => {
  let n = 0;
  return { newAttemptId: () => `attempt-${++n}`, codeRef: (s: string) => s };
});
jest.mock("@/lib/failureRef", () => ({ failureRef: () => ({}) }));
jest.mock("@/lib/voice/options", () => ({
  resolveSpeed: () => ({ label: "Normal", id: "normal" }),
  resolveCadence: () => ({ label: "Natural", id: "natural" }),
}));
jest.mock("@/lib/create", () => ({ LIBRARY_TAB_ROUTE: "/library", playlistLabel: () => "Open Library" }));
jest.mock("@/lib/prompt", () => ({ CLOSING: "Session complete." }));
jest.mock("@/lib/music", () => ({ MUSIC_TRACKS: [] }));
jest.mock("../theme", () => ({ space: { sm: 8, md: 12, lg: 16, xl: 20 }, radius: { sm: 8, md: 12, lg: 16, pill: 999 } }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    type: "dark",
    colors: {
      text: "#fff", warn: "#f00", accent: "#00f", muted: "#666",
      border: "#333", violet: "#7f5af0", accentInk: "#fff",
      nightRaised: "#1a1a2e", overlay: "rgba(0,0,0,0.5)",
    },
  }),
}));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false }));
jest.mock("../creditsStore", () => ({
  fetchCredits: jest.fn(() => Promise.resolve()),
  settleCreditsAfterPurchase: jest.fn(),
  useCredits: () => null,
}));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("@/lib/paywall", () => ({ shouldShowPaywall: () => false }));
jest.mock("../reference", () => ({ referenceText: () => "ref" }));
jest.mock("../api", () => ({ api: { rerecord: jest.fn() } }));

import Recording from "../../app/(tabs)/create/recording";
import { api } from "../api";

it("#615: Recording screen — a double-tap sends one request; the next tap sends a new attempt id", async () => {
  const mockRerecord = api.rerecord as jest.Mock;
  let fail!: (e: Error) => void;
  mockRerecord.mockImplementation(() => new Promise((_r, reject) => { fail = reject; }));

  const screen = await render(<Recording />);

  // Open the voice sheet — voiceChanged is already true (c.voiceId "v2" ≠ recording.voiceId "v1")
  const voiceChip = screen.getByLabelText("Voice: New Voice");
  await act(async () => { fireEvent.press(voiceChip); });

  // "Record with this voice" appears because voiceChanged = true
  const rrBtn = screen.getByLabelText("Record with this voice");

  // Double-tap before the first request completes
  await act(async () => {
    fireEvent.press(rrBtn);
    fireEvent.press(rrBtn);
  });
  expect(mockRerecord).toHaveBeenCalledTimes(1);

  // After the first fails and the lock is released, a fresh tap starts a new attempt
  await act(async () => { fail(new Error("network")); });

  // Re-open the voice sheet to find the button again
  const chip2 = screen.getByLabelText("Voice: New Voice");
  await act(async () => { fireEvent.press(chip2); });
  const rrBtn2 = screen.getByLabelText("Record with this voice");
  await act(async () => { fireEvent.press(rrBtn2); });

  expect(mockRerecord).toHaveBeenCalledTimes(2);
  expect(mockRerecord.mock.calls[1][2].attemptId).not.toBe(mockRerecord.mock.calls[0][2].attemptId);
});
