/**
 * AT-707-4: Library player Voice tab renders DeliverySection (not VoiceSheet).
 * N761: edited-not-recorded banner, voice-tab scroll fix, Recorded date.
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
  describeVoice: () => ({ id: "v1", name: "Sample Voice" }),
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
  playAll: { jobFrom: jest.fn(), jobStartingAt: jest.fn(() => ({ prepare: jest.fn(() => Promise.resolve(null)) })), subscribe: jest.fn(() => () => {}) },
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
    return <Pressable accessibilityRole="button" onPress={onPress}><T>{label}</T></Pressable>;
  },
}));
jest.mock("../ui/CurrentLinePanel", () => ({ CurrentLinePanel: () => null }));
jest.mock("../ui/RecordingTabs", () => ({
  RecordingTabs: ({ onSelect }: { onSelect: (t: string) => void }) => {
    const { View, Pressable, Text: T } = require("react-native");
    return (
      <View>
        <Pressable testID="voice-tab-btn" onPress={() => onSelect("voice")}><T>Voice</T></Pressable>
      </View>
    );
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
jest.mock("../api", () => ({
  api: {
    voices: jest.fn().mockResolvedValue({ voices: [], default: "v1" }),
    library: { notifyScriptEdit: jest.fn() },
  },
}));
jest.mock("../ui/RerecordFailureFeedback", () => ({ RerecordFailureFeedback: () => null }));
jest.mock("../image/Gallery", () => ({ ImageGallery: () => null }));

// ── Rerecord state control (N761) ─────────────────────────────────────────────

let mockRrStatus: string = "idle";
jest.mock("../rerecordSession", () => ({
  editSaved: jest.fn(),
  initSession: jest.fn(),
  startRecording: jest.fn(),
  useRerecordState: () => ({
    status: mockRrStatus,
    balance: null, failReason: null, failHint: null, failCode: null,
    supportCode: null, attemptId: null, build: null, creditReturned: false,
  }),
}));

// ── DeliverySection tracker ───────────────────────────────────────────────────

type DSProps = { contained?: boolean; toneId?: string; [key: string]: unknown };
const dsTracker: { calls: DSProps[] } = { calls: [] };
const deliveryTracker = {
  get callCount() { return dsTracker.calls.length; },
  get lastProps() { return dsTracker.calls[dsTracker.calls.length - 1] ?? null; },
};
jest.mock("../ui/DeliverySection", () => ({
  DeliverySection: (props: DSProps) => {
    dsTracker.calls.push({ ...props });
    return null;
  },
}));

// ── Fixture ───────────────────────────────────────────────────────────────────

const m = {
  id: "m1",
  title: "Sample recording",
  want: "I am calm",
  firstName: "User",
  lines: ["I am calm."],
  voiceId: "v1",
  voiceName: "Sample Voice",
  hasAudio: true,
  createdAt: 1000000000000,
  updatedAt: 1000000000000,
  tone: "calm" as const,
};

import LibraryDetail from "../../app/(tabs)/library/[id]";

beforeEach(() => {
  jest.requireMock("../api").api.voices.mockReset().mockResolvedValue({ voices: [], default: "v1" });
  dsTracker.calls = [];
  mockRrStatus = "idle";
  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue({ ...m });
  const rr = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  rr.startRecording.mockReset();
});

it.each([
  ["native file", "file://old.m4a", "file://new.m4a", true],
  ["web object URL", "blob:old", "blob:new", false],
])("AT-855: after Sleep re-recording, Play loads the replacement %s", async (_platform, oldUri, newUri, knownChange) => {
  const { library } = jest.requireMock("../seams/library") as {
    library: { get: jest.Mock; audioUri: jest.Mock; subscribe: jest.Mock };
  };
  const { audio } = jest.requireMock("../seams/audio") as { audio: { keep: jest.Mock } };
  const { inOrder } = jest.requireMock("../player/copies") as { inOrder: jest.Mock };
  const { loopQueue } = jest.requireMock("../player/loop") as { loopQueue: jest.Mock };
  const { nowPlaying } = jest.requireMock("../player/nowPlayingStore") as { nowPlaying: { play: jest.Mock } };
  const { startRecording } = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  library.audioUri.mockResolvedValue(oldUri);
  audio.keep.mockImplementation(async (_name: string, uri: string) => uri);
  inOrder.mockImplementation((fn: () => unknown) => fn());
  loopQueue.mockImplementation((_mode, _items, _id, gap, item) => ({ clips: [item.src, gap] }));
  nowPlaying.play.mockClear();

  const screen = await render(<LibraryDetail />);
  await act(async () => { fireEvent.press(screen.getByTestId("voice-tab-btn")); });
  await act(async () => { (deliveryTracker.lastProps!.onPickTone as (tone: string) => void)("sleep"); });

  startRecording.mockImplementation(async (recording) => {
    library.get.mockResolvedValue({ ...recording, recordedAt: 2000000000000 });
    library.audioUri.mockResolvedValue(newUri);
    const listener = library.subscribe.mock.calls.at(-1)?.[0];
    listener(knownChange ? { id: m.id, title: m.title, sameAudio: false } : undefined);
  });
  await act(async () => { fireEvent.press(screen.getByText("Record")); });
  expect(startRecording.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ tone: "sleep" }));
  await act(async () => { fireEvent.press(screen.getByText("Play")); });
  const job = nowPlaying.play.mock.calls.at(-1)?.[0];
  expect(job).toBeDefined();
  const prepared = await job.prepare();
  expect(prepared.clips).toContain(newUri);
  expect(prepared.clips).not.toContain(oldUri);
});

// ── AT-707-4 ──────────────────────────────────────────────────────────────────

it("AT-707-4: library voice tab renders DeliverySection with toneId", async () => {
  const screen = await render(<LibraryDetail />);

  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  expect(deliveryTracker.callCount).toBeGreaterThan(0);
  expect(deliveryTracker.lastProps).toMatchObject({ toneId: "calm" });
});

it("AT-707-P1-2: pressing Record sends tone with the re-record request", async () => {
  const rr = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  const screen = await render(<LibraryDetail />);

  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  await act(async () => {
    fireEvent.press(screen.getByText("Record"));
  });

  expect(rr.startRecording).toHaveBeenCalledTimes(1);
  expect(rr.startRecording.mock.calls[0][0]).toMatchObject({ tone: "calm" });
});

// ── N761 ──────────────────────────────────────────────────────────────────────

it("N761-1: edited-not-recorded banner is visible when status is saved_not_recorded", async () => {
  mockRrStatus = "saved_not_recorded";
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  expect(screen.queryByTestId("edited-not-recorded-banner")).not.toBeNull();
  expect(screen.queryByText(/Script edited/i)).not.toBeNull();
});

it("AT-899-1: Re-record opens Voice with one Record button that records the saved edits", async () => {
  mockRrStatus = "saved_not_recorded";
  const { library } = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  const { startRecording } = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  const editedLines = ["I can start again."];
  library.get.mockResolvedValue({ ...m, lines: editedLines, hasUnrecordedEdit: true });
  const screen = await render(<LibraryDetail />);

  await fireEvent.press(screen.getByRole("button", { name: "Re-record with this script" }));

  const voiceTab = screen.getByTestId("recording-tab-voice");
  const recordButton = screen.getByRole("button", { name: "Record" });
  expect(voiceTab).toContainElement(recordButton);
  expect(screen.getAllByRole("button", { name: /^(?:re-)?record\b/i })).toHaveLength(1);
  expect(screen.getByText(/Script edited/i)).toBeVisible();
  expect(startRecording).not.toHaveBeenCalled();

  await fireEvent.press(recordButton);

  expect(startRecording).toHaveBeenCalledTimes(1);
  expect(startRecording).toHaveBeenCalledWith(expect.objectContaining({ id: m.id, lines: editedLines }), undefined, m.voiceId);
});

it("N761-3: voice tab always shows replace copy for items with audio; credit info absent when paywall off", async () => {
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  // Replace line always present for items with audio — no credit info embedded.
  expect(screen.queryByTestId("replace-copy")).not.toBeNull();
  expect(screen.queryByText(/replaces your current recording/i)).not.toBeNull();
  // Credit info lines are separate elements, absent when PAYWALL_ENABLED: false.
  expect(screen.queryByTestId("uses-copy")).toBeNull();
  expect(screen.queryByTestId("unlimited-copy")).toBeNull();
});

it("N761-3b: shows 'Uses 1 recording.' when PAYWALL_ENABLED and credits still loading (null)", async () => {
  const config = jest.requireMock("../config") as { PAYWALL_ENABLED: boolean };
  config.PAYWALL_ENABLED = true;
  try {
    const screen = await render(<LibraryDetail />);
    await act(async () => {});
    await act(async () => { fireEvent.press(screen.getByTestId("voice-tab-btn")); });

    // credits is null (mocked as null globally) — safe disclosure must appear.
    expect(screen.queryByTestId("uses-copy")).not.toBeNull();
    expect(screen.queryByTestId("unlimited-copy")).toBeNull();
  } finally {
    config.PAYWALL_ENABLED = false;
  }
});

it("N761-4: hero subtitle shows Recorded not Saved when item has audio", async () => {
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  expect(screen.queryByText(/Saved/)).toBeNull();
  expect(screen.queryByText(/Recorded/)).not.toBeNull();
});

it("N761-5: DeliverySection in voice tab does not receive contained prop (page scrolls instead)", async () => {
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  expect(dsTracker.calls.length).toBeGreaterThan(0);
  const lastCall = dsTracker.calls[dsTracker.calls.length - 1];
  expect(lastCall.contained).toBeFalsy();
});

it("N761-6: initSession is called with hasUnrecordedEdit from the library item on mount", async () => {
  const { initSession } = jest.requireMock("../rerecordSession") as { initSession: jest.Mock };
  initSession.mockClear();

  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue({ ...m, hasUnrecordedEdit: true });

  await render(<LibraryDetail />);
  await act(async () => {});

  expect(initSession).toHaveBeenCalledWith("m1", true, true);
});

it("N761-7: hero subtitle uses recordedAt when present, not updatedAt", async () => {
  const recordedAt = new Date(2024, 0, 15).getTime();
  const updatedAt = new Date(2024, 5, 1).getTime();
  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue({ ...m, recordedAt, updatedAt });

  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  const recordedLabel = new Date(recordedAt).toLocaleDateString();
  const updatedLabel = new Date(updatedAt).toLocaleDateString();
  expect(screen.queryByText(new RegExp(recordedLabel))).not.toBeNull();
  expect(screen.queryByText(new RegExp(updatedLabel))).toBeNull();
});

// ── #829 (c) ──────────────────────────────────────────────────────────────────

it("#829: the detail screen has no 'Play list from here' button", async () => {
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  expect(screen.queryByTestId("library-play-transport")).not.toBeNull();
  expect(screen.queryByText("Play list from here")).toBeNull();
  expect(screen.queryByText("Play the list from here")).toBeNull();
});

it("does not record before account voice lookup succeeds and offers retry after failure", async () => {
  const api = jest.requireMock("../api").api;
  let rejectLookup!: (error: Error) => void;
  api.voices.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectLookup = reject; }));
  const { startRecording } = jest.requireMock("../rerecordSession");
  const screen = await render(<LibraryDetail />);
  await act(async () => { fireEvent.press(screen.getByTestId("voice-tab-btn")); });
  await act(async () => { fireEvent.press(screen.getByText("Record")); });
  expect(startRecording).not.toHaveBeenCalled();
  await act(async () => { rejectLookup(new Error("Offline")); });
  await act(async () => { fireEvent.press(screen.getByText("Record")); });
  expect(startRecording).not.toHaveBeenCalled();
  api.voices.mockResolvedValueOnce({ voices: [], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" } });
  await act(async () => { fireEvent.press(screen.getByText("Retry voice lookup")); });
  await act(async () => { fireEvent.press(screen.getByText("Record")); });
  expect(startRecording).toHaveBeenCalledWith(expect.objectContaining({ voiceId: m.voiceId }), undefined, m.voiceId);
});


it("keeps the picker available for a non-adult recording on an adult-enabled account", async () => {
  jest.requireMock("../api").api.voices.mockResolvedValueOnce({
    voices: [], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" },
  });
  const screen = await render(<LibraryDetail />);
  await act(async () => { fireEvent.press(screen.getByTestId("voice-tab-btn")); });
  expect(dsTracker.calls.at(-1)!.fixedVoiceName).toBeUndefined();
});
