/**
 * N761: After saving an edited script, show edited-not-recorded banner.
 * Fix Voice tab scroll. Show "Recorded" date unambiguously.
 *
 * Tests are written against the DESIRED behaviour. Run them first to confirm
 * they all FAIL, then implement the feature, then confirm they all PASS.
 */
import React from "react";
import { render, act, fireEvent } from "@testing-library/react-native";

// ── Mocks (same seams as LibraryDelivery707.test.tsx) ─────────────────────────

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
jest.mock("@/lib/rerecordState", () => ({
  computeFailMessage: () => "",
}));
jest.mock("@/lib/voices", () => ({
  resolveVoice: () => ({ id: "v1", name: "Sample Voice" }),
}));
jest.mock("@/lib/voice/options", () => ({
  DEFAULT_CADENCE_STEP: "natural",
  DEFAULT_SPEED_STEP: "slower",
  resolveCadence: (id: string) => ({ id, label: id }),
  resolveSpeed: (id: string) => ({ id, label: id }),
}));
jest.mock("@/lib/delivery", () => ({ DEFAULT_TONE_ID: "calm" }));

jest.mock("../seams/library", () => ({
  library: {
    get: jest.fn(() => Promise.resolve(null)),
    subscribe: jest.fn(() => () => {}),
    save: jest.fn(),
    remove: jest.fn(),
    audioUri: jest.fn(() => Promise.resolve(null)),
  },
}));
jest.mock("../seams/audio", () => ({
  audio: {
    configure: jest.fn(() => Promise.resolve()),
    duration: jest.fn(() => Promise.resolve(10)),
    save: jest.fn(),
    keep: jest.fn(),
  },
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
    return <Pressable testID={`btn-${label}`} onPress={onPress}><T>{label}</T></Pressable>;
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
    colors: {
      text: "#fff", card: "#222", line: "#333", muted: "#aaa", accentText: "#0af",
      warn: "#f00", bg: "#000", overlay: "#0008", nightRaised: "#111", border: "#444", violet: "#a0a",
    },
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
jest.mock("../api", () => ({ api: { library: { notifyScriptEdit: jest.fn() } } }));
jest.mock("../ui/RerecordFailureFeedback", () => ({ RerecordFailureFeedback: () => null }));
jest.mock("../image/Gallery", () => ({ ImageGallery: () => null }));

// ── DeliverySection tracker ───────────────────────────────────────────────────

type DSProps = { contained?: boolean; [key: string]: unknown };
const dsTracker: { calls: DSProps[] } = { calls: [] };
jest.mock("../ui/DeliverySection", () => ({
  DeliverySection: (props: DSProps) => {
    dsTracker.calls.push({ ...props });
    return null;
  },
}));

// ── Rerecord state control ────────────────────────────────────────────────────

let mockRrStatus: string = "idle";
jest.mock("../rerecordSession", () => ({
  editSaved: jest.fn(),
  initSession: jest.fn(),
  startRecording: jest.fn(),
  useRerecordState: () => ({
    status: mockRrStatus,
    balance: null,
    failReason: null,
    failHint: null,
    failCode: null,
    supportCode: null,
    attemptId: null,
    build: null,
    creditReturned: false,
  }),
}));

// ── Fixtures ──────────────────────────────────────────────────────────────────

const BASE_MANIFESTATION = {
  id: "m1",
  title: "My recording",
  want: "I am calm",
  firstName: "User",
  lines: ["I am calm."],
  voiceId: "v1",
  voiceName: "Sample Voice",
  hasAudio: true,
  createdAt: 1000000000000, // 2001-09-09
  updatedAt: 1000000000000,
  tone: "calm" as const,
};

import LibraryDetail from "../../app/(tabs)/library/[id]";

beforeEach(() => {
  dsTracker.calls = [];
  mockRrStatus = "idle";
  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue({ ...BASE_MANIFESTATION });
});

// ── Test 1: banner is visible after save without re-record ────────────────────

it("N761-1: edited-not-recorded banner is visible when status is saved_not_recorded", async () => {
  mockRrStatus = "saved_not_recorded";
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  // Banner must be visible at top level — user should not need to open a tab.
  expect(screen.queryByTestId("edited-not-recorded-banner")).not.toBeNull();
  expect(screen.queryByText(/Script edited/i)).not.toBeNull();
});

// ── Test 2: banner button takes user to Voice tab ─────────────────────────────

it("N761-2: tapping Re-record with this script opens voice tab with DeliverySection", async () => {
  mockRrStatus = "saved_not_recorded";
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  // Tap the banner button — no other interactions needed.
  await act(async () => {
    fireEvent.press(screen.getByText(/Re-record with this script/i));
  });

  // DeliverySection must now be visible (voice tab is active).
  expect(dsTracker.calls.length).toBeGreaterThan(0);
});

// ── Test 3: voice tab shows replace-and-counts copy ──────────────────────────

it("N761-3: voice tab shows 'replaces' copy when item has audio", async () => {
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  // The copy must be in the voice tab.
  expect(screen.queryByText(/replaces your current recording/i)).not.toBeNull();
  // "uses 1 recording" is gated on PAYWALL_ENABLED — absent in this test (PAYWALL_ENABLED: false).
  expect(screen.queryByText(/uses 1 recording/i)).toBeNull();
});

// ── Test 4: date subtitle shows "Recorded" not "Saved" ───────────────────────

it("N761-4: hero subtitle shows Recorded not Saved when item has audio", async () => {
  mockRrStatus = "idle";
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  // "Saved" label must be absent; "Recorded" must be present.
  expect(screen.queryByText(/Saved/)).toBeNull();
  expect(screen.queryByText(/Recorded/)).not.toBeNull();
});

// ── Test 5: voice tab DeliverySection is not contained (page scroll fix) ─────

it("N761-5: DeliverySection in voice tab does not receive contained prop (page scrolls instead)", async () => {
  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-btn"));
  });

  expect(dsTracker.calls.length).toBeGreaterThan(0);
  const lastCall = dsTracker.calls[dsTracker.calls.length - 1];
  // contained must be falsy — page scroll handles voice options on small phones.
  expect(lastCall.contained).toBeFalsy();
});

// ── Test 6: initSession called with hasUnrecordedEdit ─────────────────────────

it("N761-6: initSession is called with hasUnrecordedEdit from the library item on mount", async () => {
  const { initSession } = jest.requireMock("../rerecordSession") as { initSession: jest.Mock };
  initSession.mockClear();

  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue({ ...BASE_MANIFESTATION, hasUnrecordedEdit: true });

  await render(<LibraryDetail />);
  await act(async () => {});

  expect(initSession).toHaveBeenCalledWith("m1", true, true);
});

// ── Test 7: Recorded date does not use updatedAt ───────────────────────────────

it("N761-7: hero subtitle uses recordedAt when present, not updatedAt", async () => {
  const recordedAt = new Date(2024, 0, 15).getTime();
  const updatedAt = new Date(2024, 5, 1).getTime();
  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue({ ...BASE_MANIFESTATION, recordedAt, updatedAt });

  const screen = await render(<LibraryDetail />);
  await act(async () => {});

  // Should show the recordedAt date, not the updatedAt date.
  const recordedLabel = new Date(recordedAt).toLocaleDateString();
  const updatedLabel = new Date(updatedAt).toLocaleDateString();
  expect(screen.queryByText(new RegExp(recordedLabel))).not.toBeNull();
  expect(screen.queryByText(new RegExp(updatedLabel))).toBeNull();
});
