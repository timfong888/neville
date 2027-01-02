/**
 * AT-909: Recording delivery settings.
 * N761: edited-not-recorded banner, voice-tab scroll fix, Recorded date.
 * AT-953 (NEV-79): Edit Recording title, Re-Record button, no replace/Unlimited text.
 */
import React from "react";
import { render, act, fireEvent } from "@testing-library/react-native";

// ── Mocks ─────────────────────────────────────────────────────────────────────

let mockHeaderTitle: string | undefined;
jest.mock("expo-router", () => ({
  Stack: { Screen: ({ options }: { options: { title?: string } }) => { mockHeaderTitle = options.title; return null; } },
  useFocusEffect: () => {},
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: "m1" }),
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn(), back: jest.fn() }),
}));

jest.mock("@/lib/library/model", () => ({
  MAX_TITLE: 100,
  applyRename: jest.fn(),
  cleanTitle: (s: string) => s,
  doneMessage: () => "Done.",
  linesFromText: (s: string) => s.split("\n"),
  sameLines: (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => line === b[i]),
}));

jest.mock("@/lib/script", () => ({ displayTitle: (s: string) => s }));
jest.mock("@/lib/paywall", () => ({
  isEditScriptGated: () => false,
  shouldShowPaywall: () => false,
}));
jest.mock("@/lib/createGate", () => ({
  createDisabledWhileCreditsLoading: () => false,
  isSignedIn: () => false,
  shouldGateDeepenPanel: () => false,
}));
jest.mock("@/lib/create", () => ({ FALLBACK_TITLE: "Neville" }));
jest.mock("@/lib/library/editCountSync", () => ({
  queueAndReplayEditCount: jest.fn(),
  replayPendingEditCount: jest.fn(),
}));
jest.mock("@/lib/rerecordState", () => ({ computeFailMessage: () => "" }));
jest.mock("@/lib/voices", () => ({
  ...jest.requireActual("@/lib/voices"),
  describeVoice: (id: string) => id === "v1"
    ? { id, name: "Sample Voice" }
    : jest.requireActual("@/lib/voices").describeVoice(id),
}));
jest.mock("../seams/voiceList", () => ({
  useVoices: () => ({
    voices: [
      { id: "v1", name: "Sample Voice", generate: true, language: "en", gender: "female", pitch: "Low" },
      { id: "v2", name: "Bright Voice", generate: true, language: "en", gender: "male", pitch: "High" },
    ],
    defaultId: "v1",
    ready: true,
    error: false,
  }),
  resolveVoiceId: (id: string) => id,
}));
jest.mock("../seams/settings", () => ({ useSettings: () => ({ settings: { language: "en" } }) }));
jest.mock("../create/useSample", () => ({
  useSample: () => ({ playing: null, toggle: jest.fn(), stop: jest.fn() }),
}));

jest.mock("../seams/library", () => ({
  library: { get: jest.fn(() => Promise.resolve(null)), subscribe: jest.fn(() => () => {}), save: jest.fn(), remove: jest.fn() },
}));
jest.mock("../seams/kv", () => ({
  kv: { get: jest.fn(() => Promise.resolve(null)), set: jest.fn(), remove: jest.fn() },
}));
let mockPlaybackStatus = "idle";
jest.mock("../player/nowPlayingStore", () => ({
  nowPlaying: { play: jest.fn(), pause: jest.fn(), resume: jest.fn(), stop: jest.fn(), atIndex: jest.fn() },
  playAll: { jobFrom: jest.fn(), jobStartingAt: jest.fn(() => ({ prepare: jest.fn(() => Promise.resolve(null)) })), subscribe: jest.fn(() => () => {}) },
  useNowPlaying: () => ({ id: "m1", status: mockPlaybackStatus, progress: 0, index: 0, loop: false, total: 0 }),
}));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: false }));
jest.mock("../ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress?: () => void }) => {
    const { Pressable, Text: T } = require("react-native");
    return <Pressable accessibilityRole="button" onPress={onPress}><T>{label}</T></Pressable>;
  },
}));
jest.mock("../components/DeepenPanel", () => ({ DeepenPanel: () => null }));
jest.mock("../create/GeneratingScreen", () => ({ GeneratingScreen: () => null }));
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
let mockCredits: { paywallEnabled: boolean; unlimited: boolean; balance: number } | null = null;
jest.mock("../creditsStore", () => ({
  fetchCredits: jest.fn(() => Promise.resolve()),
  settleCreditsAfterPurchase: jest.fn(),
  useCredits: () => mockCredits,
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

// ── Rerecord state control (N761) ─────────────────────────────────────────────

let mockRrStatus: string = "idle";
jest.mock("../rerecordSession", () => ({
  editSaved: jest.fn(),
  initSession: jest.fn(),
  startRecording: jest.fn(),
  useAnotherInFlight: () => false,
  useRerecordState: () => ({
    status: mockRrStatus,
    balance: null, failReason: null, failHint: null, failCode: null,
    supportCode: null, attemptId: null, build: null, creditReturned: false,
  }),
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
  mockRrStatus = "idle";
  mockPlaybackStatus = "idle";
  mockCredits = null;
  const lib = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  lib.library.get.mockResolvedValue({ ...m });
  const rr = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  rr.startRecording.mockReset();
});

it("AT-943-2: a re-record refused for no credits says so on the screen, sheet or no sheet", async () => {
  mockRrStatus = "no_credits";
  const screen = await render(<LibraryDetail />);
  expect(screen.getByText("You have no recordings left. Get more to keep going.")).toBeTruthy();
  await screen.unmount();
});

it("AT-908-1: recording has no player, even during Home playback, and can record without audio", async () => {
  const screen = await render(<LibraryDetail />);
  for (const status of ["idle", "playing", "stopped-mid"]) {
    mockPlaybackStatus = status;
    await screen.rerender(<LibraryDetail />);
    for (const label of ["Play", "Stop", "Resume", "Start over", "Previous", "Next"]) {
      expect(screen.queryByText(label) ?? screen.queryByLabelText(label)).toBeNull();
    }
  }
  await screen.unmount();
  jest.requireMock("../seams/library").library.get.mockResolvedValue({ ...m, hasAudio: false });
  const withoutAudio = await render(<LibraryDetail />);
  await fireEvent.press(withoutAudio.getByText("Re-Record"));
  expect(jest.requireMock("../rerecordSession").startRecording).toHaveBeenCalledWith(
    expect.objectContaining({ id: m.id, hasAudio: false }), undefined, m.voiceId,
  );
});

it("AT-908-2: recording has no Session or loop settings", async () => {
  const screen = await render(<LibraryDetail />);
  expect(screen.queryByRole("tab", { name: "Session" })).toBeNull();
  expect(screen.queryByLabelText("Session length")).toBeNull();
  expect(screen.queryByLabelText("A soft bell between plays")).toBeNull();
});

it("AT-908-3: recording has no Music option with music enabled or disabled", async () => {
  const music = jest.requireMock("../player/musicStore");
  try {
    for (const enabled of [false, true]) {
      music.MUSIC_ENABLED = enabled;
      const screen = await render(<LibraryDetail />);
      expect(screen.queryByRole("tab", { name: "Music" })).toBeNull();
      await screen.unmount();
    }
  } finally {
    music.MUSIC_ENABLED = false;
  }
});

it("AT-908-4: script edits stay in Recording, support Cancel, and preserve audio on Save", async () => {
  const { library } = jest.requireMock("../seams/library");
  library.save.mockClear();
  const screen = await render(<LibraryDetail />);
  await fireEvent.press(screen.getByRole("tab", { name: "Edit" }));
  await fireEvent.press(screen.getByText("Edit full script"));
  expect(screen.getByText(m.title, { exact: true })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Script"), "Discard this.");
  await fireEvent.press(screen.getByText("Cancel"));
  expect(library.save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText("Edit full script"));
  expect(screen.getByDisplayValue(m.lines[0])).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Script"), "Keep this.");
  await fireEvent.press(screen.getByText("Save"));
  expect(library.save).toHaveBeenCalledWith(expect.objectContaining({
    lines: ["Keep this."], hasAudio: true, hasUnrecordedEdit: true,
  }), undefined);
  expect(screen.queryByLabelText("Script")).toBeNull();
  expect(screen.getByText(m.title, { exact: true })).toBeTruthy();
});

it("AT-909-1: shows Voice, Speed and Pauses collapsed and opens them independently", async () => {
  const screen = await render(<LibraryDetail />);
  const headers = screen.getAllByRole("button", { name: /^(Voice|Speed|Pauses): /, expanded: false });
  expect(headers.map((header) => header.props.accessibilityLabel.split(":")[0])).toEqual(["Voice", "Speed", "Pauses"]);
  expect(screen.queryAllByRole("radio")).toHaveLength(0);

  await fireEvent.press(headers[0]);
  await fireEvent.press(headers[1]);
  expect(screen.getByRole("button", { name: /^Voice: /, expanded: true })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Faster" })).toBeTruthy();
  await fireEvent.press(headers[0]);
  expect(screen.queryByLabelText("Gender filter")).toBeNull();
  expect(screen.getByRole("radio", { name: "Faster" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "Long" })).toBeNull();
});

it("NEV-88: Pauses offers the short names, so the choices fit one line", async () => {
  const screen = await render(<LibraryDetail />);
  await fireEvent.press(screen.getByRole("button", { name: "Pauses: Natural" }));
  for (const name of ["Short", "Natural", "Long"]) expect(screen.getByRole("radio", { name })).toBeTruthy();
  expect(screen.queryByText(/ pauses$/)).toBeNull();
});

it("keeps unsupported Speed off a fixed-voice recording and offers Tone", async () => {
  jest.requireMock("../seams/library").library.get.mockResolvedValue({ ...m, voiceId: "orpheus-tara", voiceName: "Tara" });
  jest.requireMock("../api").api.voices.mockResolvedValueOnce({
    voices: [], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" },
  });
  const screen = await render(<LibraryDetail />);
  expect(screen.queryByRole("button", { name: /^Speed: / })).toBeNull();
  expect(screen.getByRole("button", { name: /^Pauses: /, expanded: false })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Voice: Tara", expanded: false }));
  expect(screen.getByText("This recording was made with Adult voice, so it keeps Tara.")).toBeTruthy();
  expect(screen.queryByRole("radiogroup", { name: "Voice" })).toBeNull();
  expect(screen.getByLabelText("Tone")).toBeTruthy();
});

it("AT-909-2: Voice has no prompt and combines gender and pitch filters", async () => {
  const screen = await render(<LibraryDetail />);
  await fireEvent.press(screen.getByRole("button", { name: /^Voice: /, expanded: false }));
  expect(screen.queryByText(/Choose a voice/i)).toBeNull();
  expect(screen.getByLabelText("Tone")).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "Female" }));
  expect(screen.queryByRole("radio", { name: "Bright Voice" })).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: "High" }));
  expect(screen.getByText(/No voices match/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "All" }));
  expect(screen.getByRole("radio", { name: "Bright Voice" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "Sample Voice" })).toBeNull();
});

it("AT-909-3: changed Speed and Pauses survive collapse and apply to Record", async () => {
  const { startRecording } = jest.requireMock("../rerecordSession");
  const screen = await render(<LibraryDetail />);
  await fireEvent.press(screen.getByRole("button", { name: "Speed: Slower" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Faster" }));
  await fireEvent.press(screen.getByRole("button", { name: "Speed: Faster", expanded: true }));
  await fireEvent.press(screen.getByRole("button", { name: "Pauses: Natural" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Long" }));
  await fireEvent.press(screen.getByRole("button", { name: "Pauses: Long", expanded: true }));
  expect(screen.getByRole("button", { name: "Speed: Faster", expanded: false })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Pauses: Long", expanded: false })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Re-Record" }));
  expect(startRecording).toHaveBeenCalledWith(expect.objectContaining({ speedStep: "faster", cadenceStep: "long" }), undefined, m.voiceId);
});

it("AT-707-P1-2: pressing Record sends tone with the re-record request", async () => {
  const rr = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  const screen = await render(<LibraryDetail />);

  await act(async () => {
    fireEvent.press(screen.getByText("Re-Record"));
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

it("AT-899-1: Re-record opens Voice with one Re-Record button that records the saved edits", async () => {
  mockRrStatus = "saved_not_recorded";
  const { library } = jest.requireMock("../seams/library") as { library: { get: jest.Mock } };
  const { startRecording } = jest.requireMock("../rerecordSession") as { startRecording: jest.Mock };
  const editedLines = ["I can start again."];
  library.get.mockResolvedValue({ ...m, lines: editedLines, hasUnrecordedEdit: true });
  const screen = await render(<LibraryDetail />);

  expect(screen.getAllByRole("button", { name: /^(?:re-)?record\b/i })).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Re-Record" })).toBeVisible();

  await fireEvent.press(screen.getByRole("tab", { name: "Edit" }));
  await fireEvent.press(screen.getByRole("button", { name: "Review Voice Options" }));

  const voiceTab = screen.getByTestId("recording-tab-voice");
  const recordButton = screen.getByRole("button", { name: "Re-Record" });
  expect(voiceTab).toContainElement(recordButton);
  expect(screen.getAllByRole("button", { name: /^(?:re-)?record\b/i })).toHaveLength(1);
  expect(screen.getByText(/Script edited/i)).toBeVisible();
  expect(startRecording).not.toHaveBeenCalled();

  await fireEvent.press(recordButton);

  expect(startRecording).toHaveBeenCalledTimes(1);
  expect(startRecording).toHaveBeenCalledWith(expect.objectContaining({ id: m.id, lines: editedLines }), undefined, m.voiceId);
});

it("AT-953-1: the page title reads Edit Recording", async () => {
  const screen = await render(<LibraryDetail />);
  await screen.findByRole("tab", { name: "Edit" });

  expect(mockHeaderTitle).toBe("Edit Recording");
});

it("AT-953-2: the record button reads Re-Record", async () => {
  const screen = await render(<LibraryDetail />);

  expect(await screen.findByRole("button", { name: "Re-Record" })).toBeTruthy();
});

it("AT-953-3: no This replaces or Unlimited text, with or without the paywall", async () => {
  const config = jest.requireMock("../config") as { PAYWALL_ENABLED: boolean };
  try {
    for (const paywall of [false, true]) {
      config.PAYWALL_ENABLED = paywall;
      mockCredits = { paywallEnabled: paywall, unlimited: true, balance: 0 };
      const screen = await render(<LibraryDetail />);
      await act(async () => {});
      expect(screen.queryByText(/This replaces/i)).toBeNull();
      expect(screen.queryByText(/Unlimited/i)).toBeNull();
      expect(screen.queryByText("Uses 1 recording.")).toBeNull();
      await screen.unmount();
    }
  } finally {
    config.PAYWALL_ENABLED = false;
  }
});

it("N761-3b: shows 'Uses 1 recording.' when PAYWALL_ENABLED and credits still loading (null)", async () => {
  const config = jest.requireMock("../config") as { PAYWALL_ENABLED: boolean };
  config.PAYWALL_ENABLED = true;
  try {
    const screen = await render(<LibraryDetail />);
    await act(async () => {});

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

it("does not record before account voice lookup succeeds and offers retry after failure", async () => {
  const api = jest.requireMock("../api").api;
  let rejectLookup!: (error: Error) => void;
  api.voices.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectLookup = reject; }));
  const { startRecording } = jest.requireMock("../rerecordSession");
  const screen = await render(<LibraryDetail />);
  await act(async () => { fireEvent.press(screen.getByText("Re-Record")); });
  expect(startRecording).not.toHaveBeenCalled();
  await act(async () => { rejectLookup(new Error("Offline")); });
  await act(async () => { fireEvent.press(screen.getByText("Re-Record")); });
  expect(startRecording).not.toHaveBeenCalled();
  api.voices.mockResolvedValueOnce({ voices: [], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" } });
  await act(async () => { fireEvent.press(screen.getByText("Retry voice lookup")); });
  await act(async () => { fireEvent.press(screen.getByText("Re-Record")); });
  expect(startRecording).toHaveBeenCalledWith(expect.objectContaining({ voiceId: m.voiceId }), undefined, m.voiceId);
});


it("keeps the picker available for a non-adult recording on an adult-enabled account", async () => {
  jest.requireMock("../api").api.voices.mockResolvedValueOnce({
    voices: [], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" },
  });
  const screen = await render(<LibraryDetail />);
  await fireEvent.press(screen.getByRole("button", { name: /^Voice: /, expanded: false }));
  expect(screen.getByLabelText("Gender filter")).toBeTruthy();
});
