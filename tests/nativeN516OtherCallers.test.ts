// N516 regression — other entry points that also use router.navigate (not router.push)
// for navigating inside the Tabs layout. These tests verify each changed caller
// routes with navigate so the tab navigator can handle the action.
//
// RT-5b: PlaybackBar "Now playing" navigates to the Home player, not the Recording editor.
// RT-5c: recording.tsx keep() calls router.navigate('/library/<id>') when savedId exists
//
// Note on navigator-mount tests: mounting the full expo-router context in vitest
// requires expo-router/testing-library which is not available in this environment.
// RT-5b and RT-5c pin call sites only — they verify the argument passed to a mocked
// router, not where the route resolves at runtime. Both tests pass on main (before the
// fix) because keep() and PlaybackBar already used router.navigate before N516.
// Route-tree verification lives in nativeHiddenTabRoutes.test.ts and AT-341-1.test.ts; end-to-end
// resolution is covered by TestFlight / manual testing.

import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const { mockNavigate, mockPush } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockPush: vi.fn(),
}));

// RT-5c: create state with savedId set — used by the Recording component mock.
const { recordingMockCreate } = vi.hoisted(() => ({
  recordingMockCreate: {
    want: "Be at peace",
    used: 0,
    variant: 0,
    gate: false,
    making: false,
    picked: null as null,
    voiceId: "v1",
    voiceName: "Voice",
    speedStep: "normal",
    cadenceStep: "natural",
    made: {
      lines: ["I am at peace"],
      title: "My affirmation",
      note: "",
      recording: {
        audio: new ArrayBuffer(0),
        mime: "audio/mpeg",
        voiceId: "v1",
        voiceName: "Voice",
        starts: [0],
      },
    },
    savedId: "lib-saved-1",
    paywallError: null as null,
    scriptMode: "enhance",
  },
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mockNavigate, push: mockPush, back: vi.fn(), dismissTo: vi.fn() }),
  useFocusEffect: (_fn: unknown) => {},
  Redirect: "Redirect",
  Stack: { Screen: "Screen" },
  Link: "Link",
}));

vi.mock("react-native", () => ({
  Animated: {
    Value: class { setValue(_n: number) {} },
    createAnimatedComponent: <T>(C: T): T => C,
    View: "AnimatedView",
    timing: () => ({ start: (_cb?: () => void) => { _cb?.(); } }),
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({}),
  },
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  View: "View",
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  StyleSheet: { create: <T>(s: T): T => s },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
  ScrollView: "ScrollView",
  Alert: { alert: () => {} },
  Switch: "Switch",
  TouchableOpacity: "TouchableOpacity",
  Share: { share: vi.fn() },
  AppState: { addEventListener: (_e: string, _h: () => void) => ({ remove: () => {} }) },
  Modal: "Modal",
}));

// ─── PlaybackBar ──────────────────────────────────────────────────────────────

vi.mock("@/native/src/player/nowPlayingStore", () => ({
  useNowPlaying: () => ({
    id: "m1", status: "playing", title: "My wish",
    route: "/library/m1", position: 1, total: 1,
    loop: false, note: "", progress: 0.5, index: 0, itemId: "m1",
  }),
  nowPlaying: { play: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), atIndex: () => null },
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0, itemId: "" }) },
    jobFixed: () => ({ prepare: async () => null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
  },
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
  useMusic: () => null,
  useMusicView: () => ({ active: false, choice: "none" }),
}));

vi.mock("@/lib/music", () => ({
  musicTrack: () => null,
}));

vi.mock("@/native/src/theme", () => ({
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00" },
  darkColors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.6)", accentFaint: "rgba(124,92,252,0.15)", appleBg: "#fff", appleInk: "#000" },
  lightColors: { bg: "#fff", text: "#000", card: "#fff", line: "#ccc", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.4)", accentFaint: "rgba(108,70,255,0.12)", appleBg: "#fff", appleInk: "#000" },
  darkGradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  lightGradients: { background: ["#fff", "#fff"], action: ["#00f", "#00f"], hero: ["#fff", "#fff"], danger: ["#fff", "#fff"] },
  gradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4 },
  type: { body: {}, muted: {} },
}));

// ─── RT-5c mocks (Recording component dependencies) ──────────────────────────

vi.mock("@/native/src/create/session", () => ({
  useCreate: () => recordingMockCreate,
  canSpeak: () => false,
  leave: vi.fn(),
  newVariation: () => false,
  pickCadence: vi.fn().mockResolvedValue(true),
  pickSpeed: vi.fn().mockResolvedValue(true),
  pickVoice: vi.fn().mockResolvedValue(true),
  save: vi.fn().mockResolvedValue("lib-saved-1"),
  updateMade: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/native/src/accountStore", () => ({
  useAccount: () => ({ account: { id: "u1", name: "Test" }, checked: true }),
}));

vi.mock("@/lib/createGate", () => ({
  isSignedIn: () => true,
  canCreate: () => true,
  gateCard: () => null,
}));

vi.mock("@/native/src/player/bellStore", () => ({
  useBell: () => false,
  setBell: vi.fn(),
}));

vi.mock("@/native/src/create/playback", () => ({
  play: () => ({ stop: vi.fn(), active: () => false, resume: vi.fn(), foregroundOnly: false }),
}));

vi.mock("@/native/src/create/pauseWatch", () => ({
  pauseWatch: () => ({ reset: vi.fn(), appState: vi.fn(), playing: vi.fn() }),
}));

vi.mock("@/lib/create", () => ({
  FALLBACK_TITLE: "A moment of calm",
  LIBRARY_TAB_ROUTE: "/library",
  playlistLabel: (id: string) => (id ? "Open playlist" : "Add to playlist"),
}));

vi.mock("@/lib/scriptEdit", () => ({
  charOverage: () => 0,
  editEnablesRerecord: () => false,
  linesFromText: (t: string) => t.split("\n").filter(Boolean),
  rrButtonLabel: () => "Re-record",
  rrErrorMessage: () => "Error",
}));

vi.mock("@/lib/prompt", () => ({ CLOSING: "And so it is." }));

vi.mock("@/lib/voice/options", () => ({
  resolveSpeed: () => ({ label: "Normal" }),
  resolveCadence: () => ({ label: "Natural" }),
}));

vi.mock("@/native/src/api", () => ({
  api: { rerecord: vi.fn() },
}));
vi.mock("@/native/src/config", () => ({ gitSha: "dev" }));

vi.mock("@/lib/api/client", () => ({
  ApiError: class ApiError extends Error {
    code?: string;
    data?: Record<string, string>;
    constructor(msg: string, code?: string) { super(msg); this.code = code; }
  },
}));

vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/ui/VoiceSection", () => ({ VoiceSection: "VoiceSection" }));
vi.mock("@/native/src/create/WaitingPhrases", () => ({ WaitingPhrases: "WaitingPhrases" }));
vi.mock("@/native/src/ui/CopyCode", () => ({ CopyCode: "CopyCode" }));

import { PlaybackBar } from "@/native/src/ui/PlaybackBar";
import Recording from "@/native/app/(tabs)/create/recording";
import { ApiError } from "@/lib/api/client";
import { api } from "@/native/src/api";

describe("N516: PlaybackBar navigation (RT-5b)", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockPush.mockReset();
  });

  it("navigates to Home from Now playing even when the playback job points to Recording", () => {
    const np = {
      id: "m1", status: "playing" as const, title: "My wish",
      route: "/library/m1", position: 1, total: 1,
      loop: false, note: "", progress: 0.5, index: 0,
    };

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(PlaybackBar, { np }));
    });

    const link = renderer.root.find(
      (n) => n.type === "Pressable" && n.props.accessibilityRole === "link",
    );
    expect(link).toBeTruthy();

    act(() => {
      link.props.onPress();
    });

    expect(mockNavigate).toHaveBeenCalledWith("/", { withAnchor: true });
    expect(mockPush).not.toHaveBeenCalled();
  });
});

// ─── Recording.tsx save path (RT-5c) ─────────────────────────────────────────

describe("N516: recording.tsx — save path (RT-5c)", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockPush.mockReset();
  });

  it("RT-5c: pressing Save/Open with savedId set calls router.navigate('/library/<savedId>')", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(Recording));
    });

    // The Save/Open button (Pressable with accessibilityRole="button") has
    // label "✓ Saved · Open" when c.savedId is set. Find it by its text child.
    const allButtons = renderer.root.findAll(
      (n) => n.type === "Pressable" && n.props.accessibilityRole === "button" && typeof n.props.onPress === "function",
    );
    const saveBtn = allButtons.find((btn) => {
      const texts = btn.findAll((n) => n.type === "Text");
      return texts.some((t) => typeof t.props.children === "string" && t.props.children.includes("Saved"));
    });
    expect(saveBtn).toBeDefined();

    act(() => {
      saveBtn!.props.onPress();
    });

    // keep() with savedId: calls router.navigate — not router.push.
    expect(mockNavigate).toHaveBeenCalledWith("/library/lib-saved-1", { withAnchor: true });
    expect(mockPush).not.toHaveBeenCalled();
  });
});

// ─── Recording.tsx re-record failure (issue #715) ────────────────────────────

describe("#715: recording.tsx — a failed re-record shows one CopyCode with the full reference", () => {
  it("renders CopyCode under the error with attempt id and the server's build; fails before the fix", async () => {
    // A voice change makes the sheet offer "Record with this voice"; the Modal is a plain string here, so it renders.
    recordingMockCreate.voiceId = "v2";
    const failure = Object.assign(new ApiError("The voice had a problem recording.", "voice_failed"), {
      data: { attemptId: "f4ed7135-5b44-42b3-8f92-d29db7a12577", supportCode: "f4ed7135", build: "1a2b3c4d" },
    });
    vi.mocked(api.rerecord).mockRejectedValueOnce(failure);

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(Recording));
    });
    const recordBtn = renderer.root.find((n) => n.type === "Pressable" && n.props.accessibilityLabel === "Record with this voice");
    await act(async () => {
      recordBtn.props.onPress();
      await new Promise<void>((r) => setTimeout(r, 0));
    });

    const copies = renderer.root.findAll((n) => n.type === "CopyCode");
    expect(copies).toHaveLength(1);
    expect(copies[0].props.code).toBe("f4ed7135");
    expect(copies[0].props.text).toMatch(/^Neville ref f4ed7135-5b44-42b3-8f92-d29db7a12577 \S+ 1a2b3c4d$/);
    recordingMockCreate.voiceId = "v1";
  });

  it("no answer at all (network failure): the row still copies this re-record's own attempt id and the app build", async () => {
    recordingMockCreate.voiceId = "v2";
    vi.mocked(api.rerecord).mockRejectedValueOnce(new Error("Network request failed"));

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(Recording));
    });
    await act(async () => {
      renderer.root.find((n) => n.type === "Pressable" && n.props.accessibilityLabel === "Record with this voice").props.onPress();
      await new Promise<void>((r) => setTimeout(r, 0));
    });

    // The id sent with the request is the one on the clipboard, so the failed attempt can be found in the logs.
    const sent = vi.mocked(api.rerecord).mock.calls.at(-1)?.[2] as { attemptId?: string };
    expect(sent.attemptId).toMatch(/^[0-9a-f-]{36}$/);
    const copies = renderer.root.findAll((n) => n.type === "CopyCode");
    expect(copies).toHaveLength(1);
    expect(copies[0].props.text).toMatch(new RegExp(`^Neville ref ${sent.attemptId} \\S+ dev$`));
    recordingMockCreate.voiceId = "v1";
  });
});
