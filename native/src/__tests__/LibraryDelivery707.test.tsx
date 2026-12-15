/**
 * AT-707-4: Library player Voice tab renders DeliverySection (not VoiceSheet).
 *
 * Verifies that the voice tab mounts DeliverySection with toneId.
 * Fails without the fix (voice tab had VoiceSheet with no tone).
 */
import React from "react";
import { render, act, fireEvent } from "@testing-library/react-native";

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({ id: "m1" }),
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn(), back: jest.fn() }),
}));

jest.mock("@/lib/library/model", () => ({
  MAX_TITLE: 100,
  applyRename: jest.fn(),
  cleanTitle: (s: string) => s,
  doneMessage: () => "Done.",
  linesFromText: (s: string) => s.split("\n"),
  sameLines: () => true,
}));

jest.mock("@/lib/script", () => ({ displayTitle: (s: string) => s }));
jest.mock("@/lib/paywall", () => ({
  isEditScriptGated: () => false,
  isLibraryPlayAllowed: () => true,
  needsRecordingFirst: () => false,
  shouldShowPaywall: () => false,
}));
jest.mock("@/lib/createGate", () => ({
  createDisabledWhileCreditsLoading: () => false,
  isSignedIn: () => false,
  shouldGateDeepenPanel: () => false,
}));
jest.mock("@/lib/create", () => ({
  FALLBACK_TITLE: "Neville",
  lineForProgress: () => null,
  resolveLineStarts: () => [],
}));
jest.mock("@/lib/playerQueue", () => ({
  buildQueue: jest.fn(),
  gapClip: jest.fn(),
  roundAt: () => ({ round: 0, inGap: false }),
}));
jest.mock("@/lib/session/planSession", () => ({ planSession: jest.fn() }));
jest.mock("@/lib/library/editCountSync", () => ({
  queueAndReplayEditCount: jest.fn(),
  replayPendingEditCount: jest.fn(),
}));
jest.mock("@/lib/rerecordState", () => ({ computeFailMessage: () => "" }));
jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Sample Voice" }),
}));
jest.mock("@/lib/voice/options", () => ({
  DEFAULT_CADENCE_STEP: "natural",
  DEFAULT_SPEED_STEP: "slower",
  resolveCadence: (id: string) => ({ id, label: id }),
  resolveSpeed: (id: string) => ({ id, label: id }),
}));
jest.mock("@/lib/delivery", () => ({
  DEFAULT_TONE_ID: "calm",
}));

jest.mock("../seams/library", () => ({
  library: { get: jest.fn(() => Promise.resolve(null)), subscribe: jest.fn(() => () => {}), save: jest.fn(), remove: jest.fn(), audioUri: jest.fn(() => Promise.resolve(null)) },
}));
jest.mock("../seams/audio", () => ({
  audio: { configure: jest.fn(() => Promise.resolve()), duration: jest.fn(() => Promise.resolve(10)), save: jest.fn(), keep: jest.fn() },
}));
jest.mock("../seams/kv", () => ({
  kv: { get: jest.fn(() => Promise.resolve(null)), set: jest.fn(), remove: jest.fn() },
}));
jest.mock("../player/nowPlayingStore", () => ({
  nowPlaying: { play: jest.fn(), pause: jest.fn(), resume: jest.fn(), stop: jest.fn(), atIndex: jest.fn() },
  playAll: { jobFrom: jest.fn() },
  useNowPlaying: () => ({ id: null, status: "idle", progress: 0, index: 0, loop: false, total: 0 }),
}));
jest.mock("../player/copies", () => ({ inOrder: jest.fn() }));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: false }));
jest.mock("../player/demo", () => ({ DEMO_ID: "demo", demoAudioUri: jest.fn() }));
jest.mock("../player/loop", () => ({
  LOOP_GAP_MS: 2000,
  loopQueue: jest.fn(),
  playerGapName: jest.fn(),
}));
jest.mock("../player/sessionStore", () => ({
  DEFAULT_LOOPS: 3,
  DEFAULT_SESSION_MODE: "until-stopped",
  DEFAULT_TIME: 10,
  MAX_LOOPS: 20,
  SESSION_MODES: ["until-stopped", "loops", "time"],
  TIME_OPTIONS: [5, 10, 15],
  makeSessionStore: () => ({
    readMode: jest.fn(() => Promise.resolve("until-stopped")),
    readTarget: jest.fn(() => Promise.resolve(10)),
    writeMode: jest.fn(),
    writeTarget: jest.fn(),
  }),
}));
jest.mock("../ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress?: () => void }) => {
    const { Pressable, Text: T } = require("react-native");
    return <Pressable onPress={onPress}><T>{label}</T></Pressable>;
  },
}));
jest.mock("../ui/CurrentLinePanel", () => ({ CurrentLinePanel: () => null }));
jest.mock("../ui/RecordingTabs", () => ({
  RecordingTabs: ({ onSelect }: { onSelect: (t: string) => void }) => {
    const { Pressable, Text: T } = require("react-native");
    return <Pressable testID="voice-tab-btn" onPress={() => onSelect("voice")}><T>Voice</T></Pressable>;
  },
}));
jest.mock("../components/DeepenPanel", () => ({ DeepenPanel: () => null }));
jest.mock("../ui/PlayOptions", () => ({ PlayOptions: () => null }));
jest.mock("../ui/Screen", () => {
  const mockReact = require("react");
  const { View: V } = require("react-native");
  return {
    Screen: ({ children, hero }: { children: React.ReactNode; hero?: React.ReactNode }) =>
      mockReact.createElement(V, { testID: "screen" }, hero, children),
  };
});
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: { text: "#fff", card: "#222", line: "#333", muted: "#aaa", accentText: "#0af", warn: "#f00", bg: "#000", overlay: "#0008", nightRaised: "#111", border: "#444", violet: "#a0a" },
    type: { muted: { color: "#aaa" }, body: { color: "#fff" }, h2: { color: "#fff" } },
    scheme: "dark",
  }),
}));
jest.mock("../accountStore", () => ({
  useAccountView: () => ({ account: {}, checked: true }),
}));
jest.mock("../config", () => ({ PAYWALL_ENABLED: false }));
jest.mock("../creditsStore", () => ({
  fetchCredits: jest.fn(() => Promise.resolve()),
  refreshCredits: jest.fn(),
  settleCreditsAfterPurchase: jest.fn(),
  useCredits: () => null,
}));
jest.mock("../paywall/purchaseClient", () => ({ purchaseClient: {} }));
jest.mock("../paywall/PaywallSheet", () => ({ PaywallSheet: () => null }));
jest.mock("../rerecordSession", () => ({
  editSaved: jest.fn(),
  initSession: jest.fn(),
  startRecording: jest.fn(),
  useRerecordState: () => ({ status: "idle", balance: null, failReason: null, failHint: null, failCode: null, supportCode: null, attemptId: null, build: null, creditReturned: false }),
}));
jest.mock("../api", () => ({ api: { library: { notifyScriptEdit: jest.fn() } } }));
jest.mock("../ui/RerecordFailureFeedback", () => ({ RerecordFailureFeedback: () => null }));
jest.mock("../image/Gallery", () => ({ ImageGallery: () => null }));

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
  title: "Sample recording",
  want: "I am calm",
  firstName: "User",
  lines: ["I am calm."],
  voiceId: "v1",
  voiceName: "Sample Voice",
  hasAudio: true,
  createdAt: 1000,
  updatedAt: 1000,
  tone: "calm" as const,
};

import LibraryDetail from "../../app/(tabs)/library/[id]";

beforeEach(() => {
  deliveryTracker.callCount = 0;
  deliveryTracker.lastProps = null;
  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue(m);
  const rr = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  rr.startRecording.mockClear();
});

it("AT-707-4: library voice tab renders DeliverySection with toneId", async () => {
  const screen = await render(<LibraryDetail />);

  // Switch to voice tab (m is loaded after render flushes effects)
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  expect(deliveryTracker.callCount).toBeGreaterThan(0);
  expect(deliveryTracker.lastProps).toMatchObject({ toneId: "calm" });
});

it("AT-707-P1-2: pressing Record sends tone with the re-record request", async () => {
  const rr = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  const screen = await render(<LibraryDetail />);

  // Load the manifestation and switch to voice tab
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  // Press Record — should call startRecording with the current rrTone
  await act(async () => {
    fireEvent.press(screen.getByText("Record"));
  });

  expect(rr.startRecording).toHaveBeenCalledTimes(1);
  expect(rr.startRecording.mock.calls[0][0]).toMatchObject({ tone: "calm" });
});
