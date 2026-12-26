// #801: auto-play on arrival at "Your recording" after Create.
// The recording screen should call play() on mount so playback starts
// without a manual tap. Guards: skip when gateBlock or an unsaved failed result,
// skip when silent (no recording AND canSpeak=false), skip when still generating,
// skip on web (browser autoplay policy).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

const mockRename = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

const mockPlay = vi.fn(() => ({
  stop: vi.fn(),
  active: () => false,
  resume: vi.fn(),
  foregroundOnly: false,
}));

const mockState = {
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
  tone: "default",
  made: {
    lines: ["I am calm", "I am at peace"],
    title: "My affirmation",
    note: "",
    recording: {
      audio: new ArrayBuffer(8),
      mime: "audio/mpeg",
      voiceId: "v1",
      voiceName: "Voice",
      starts: [0, 0.5],
    },
  } as Record<string, unknown> | null,
  savedId: "",
  paywallError: null as null,
  scriptMode: "enhance",
};

let mockCanSpeak = false;
const { mockPlatform } = vi.hoisted(() => ({
  mockPlatform: { OS: "ios" as string, select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: vi.fn(), push: vi.fn(), back: vi.fn(), dismissTo: vi.fn() }),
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
  Platform: mockPlatform,
  ScrollView: "ScrollView",
  Alert: { alert: () => {} },
  Switch: "Switch",
  TouchableOpacity: "TouchableOpacity",
  Share: { share: vi.fn() },
  AppState: { addEventListener: (_e: string, _h: () => void) => ({ remove: () => {} }) },
  Modal: "Modal",
}));

vi.mock("@/native/src/appearanceContext", () => ({
  useTheme: () => ({
    colors: {
      bg: "#0e1020", text: "#fff", card: "#161a30", line: "rgba(255,255,255,0.14)",
      accent: "#7c5cfc", muted: "#8e9bb5", warn: "#f08a96", border: "rgba(255,255,255,0.14)",
      violet: "#7c5cfc", nightRaised: "#161a30", accentText: "#60a5fa", accentInk: "#fff",
      overlay: "rgba(0,0,0,0.6)",
    },
    type: { h1: {}, body: {}, muted: {} },
  }),
}));

vi.mock("@/native/src/theme", () => ({
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00", border: "#333", violet: "#7c5cfc", nightRaised: "#161a30", accentText: "#60a5fa", accentInk: "#fff", overlay: "rgba(0,0,0,0.6)" },
  darkColors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.6)", accentFaint: "rgba(124,92,252,0.15)", appleBg: "#fff", appleInk: "#000" },
  lightColors: { bg: "#fff", text: "#000", card: "#fff", line: "#ccc", accent: "#00f", muted: "#888", warn: "#f00", overlay: "rgba(0,0,0,0.4)", accentFaint: "rgba(108,70,255,0.12)", appleBg: "#fff", appleInk: "#000" },
  darkGradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  lightGradients: { background: ["#fff", "#fff"], action: ["#00f", "#00f"], hero: ["#fff", "#fff"], danger: ["#fff", "#fff"] },
  gradients: { background: ["#000", "#000"], action: ["#00f", "#00f"], hero: ["#000", "#000"], danger: ["#f00", "#f00"] },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4 },
  type: { body: {}, muted: {} },
}));

vi.mock("@/native/src/create/session", () => ({
  useCreate: () => mockState,
  canSpeak: () => mockCanSpeak,
  leave: vi.fn(),
  newVariation: () => false,
  pickCadence: vi.fn().mockResolvedValue(true),
  pickSpeed: vi.fn().mockResolvedValue(true),
  pickVoice: vi.fn().mockResolvedValue(true),
  renameRecording: mockRename,
  save: vi.fn().mockResolvedValue("lib-1"),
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

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
  useMusic: () => null,
  useMusicView: () => ({ active: false, choice: "none" }),
}));

vi.mock("@/lib/music", () => ({
  musicTrack: () => null,
  MUSIC_TRACKS: [],
}));

vi.mock("@/native/src/create/playback", () => ({
  play: (...args: unknown[]) => mockPlay(...args),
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
vi.mock("@/lib/attemptId", () => ({ newAttemptId: () => "a1", codeRef: (c: string) => c }));
vi.mock("@/lib/failureRef", () => ({ failureRef: () => ({}) }));
vi.mock("@/native/src/reference", () => ({ referenceText: () => "" }));
vi.mock("@/native/src/api", () => ({ api: { rerecord: vi.fn() } }));
vi.mock("@/native/src/config", () => ({ gitSha: "dev" }));
vi.mock("@/lib/api/client", () => ({
  ApiError: class extends Error { code?: string; },
}));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/ui/VoiceSection", () => ({ VoiceSection: "VoiceSection" }));
vi.mock("@/native/src/create/WaitingPhrases", () => ({ WaitingPhrases: "WaitingPhrases" }));
vi.mock("@/native/src/ui/CopyCode", () => ({ CopyCode: "CopyCode" }));
vi.mock("@/native/src/seams/music", () => ({ musicPlayer: undefined }));

import Recording from "@/native/app/(tabs)/create/recording";
import { api } from "@/native/src/api";

describe("#801: auto-play on arrival at Your Recording", () => {
  let renderer: ReturnType<typeof create> | null = null;

  beforeEach(() => {
    mockPlay.mockClear();
    mockRename.mockClear();
    mockCanSpeak = false;
    mockPlatform.OS = "ios";
    mockState.making = false;
    mockState.savedId = "";
    mockState.made = {
      lines: ["I am calm", "I am at peace"],
      title: "My affirmation",
      note: "",
      recording: { audio: new ArrayBuffer(8), mime: "audio/mpeg", voiceId: "v1", voiceName: "Voice", starts: [0, 0.5] },
    };
  });

  afterEach(() => {
    act(() => { renderer?.unmount(); });
    renderer = null;
  });

  it("edits the title inline, saves once on return and blur, and rejects an empty title", async () => {
    act(() => { renderer = create(React.createElement(Recording)); });
    act(() => { renderer!.root.findByProps({ accessibilityLabel: "Edit title" }).props.onPress(); });
    let input = renderer!.root.findByProps({ accessibilityLabel: "Recording title" });
    expect(input.props.value).toBe("My affirmation");
    expect(input.props.selectTextOnFocus).toBe(true);
    act(() => { input.props.onChangeText("  I sleep deeply  "); });
    input = renderer!.root.findByProps({ accessibilityLabel: "Recording title" });
    await act(async () => { input.props.onSubmitEditing(); input.props.onBlur(); });
    expect(mockRename).toHaveBeenCalledTimes(1);
    expect(mockRename).toHaveBeenCalledWith("I sleep deeply");

    act(() => { renderer!.root.findByProps({ accessibilityLabel: "Edit title" }).props.onPress(); });
    input = renderer!.root.findByProps({ accessibilityLabel: "Recording title" });
    act(() => { input.props.onChangeText("   "); });
    input = renderer!.root.findByProps({ accessibilityLabel: "Recording title" });
    await act(async () => { input.props.onBlur(); });
    expect(mockRename).toHaveBeenCalledTimes(1);
  });

  it("cancels a title edit on Escape without saving", () => {
    act(() => { renderer = create(React.createElement(Recording)); });
    act(() => { renderer!.root.findByProps({ accessibilityLabel: "Edit title" }).props.onPress(); });
    const input = renderer!.root.findByProps({ accessibilityLabel: "Recording title" });
    act(() => { input.props.onChangeText("New title"); });
    act(() => { input.props.onKeyPress({ nativeEvent: { key: "Escape" } }); input.props.onBlur(); });
    expect(mockRename).not.toHaveBeenCalled();
    expect(renderer!.root.findByProps({ accessibilityLabel: "Edit title" })).toBeTruthy();
  });

  it("calls play() on mount when a recording exists", () => {
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });

  it("names the voice that spoke and offers an explicit voice retry without submitting it", () => {
    mockState.made = {
      lines: ["I am calm"],
      title: "My affirmation",
      note: "",
      recording: {
        audio: new ArrayBuffer(8), mime: "audio/mpeg", starts: [0],
        voiceId: "orpheus-tara", voiceName: "Tara", requestedVoiceId: mockState.voiceId,
      },
    };
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(renderer!.root.findAllByType("Text").some((text) => text.children.join("") === "Tara · Normal")).toBe(true);
    act(() => { renderer!.root.findByProps({ accessibilityLabel: "Voice: Voice" }).props.onPress(); });
    expect(renderer!.root.findByProps({ testID: "voice-sheet-modal" }).props.visible).toBe(true);
    expect(renderer!.root.findAllByProps({ accessibilityLabel: "Record with this voice" })).toHaveLength(1);
    expect(api.rerecord).not.toHaveBeenCalled();
  });

  it("does not auto-play when gateBlock is true", () => {
    mockState.made = {
      lines: ["Content was refused"],
      title: "Blocked",
      note: "",
      recording: { audio: new ArrayBuffer(8), mime: "audio/mpeg", voiceId: "v1", voiceName: "Voice", starts: [0, 0.5] },
      gateBlock: true,
    };
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it("does not auto-play when recording is null and canSpeak is false (silent result)", () => {
    mockState.made = {
      lines: ["I am calm"],
      title: "Silent",
      note: "",
      recording: null,
    };
    mockCanSpeak = false;
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it("does not auto-play when c.making is true (still generating)", () => {
    mockState.making = true;
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it("does not auto-play on web (browser autoplay policy)", () => {
    mockPlatform.OS = "web";
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it("does not speak an unsaved failed result even when the device can speak", () => {
    mockState.made = {
      lines: ["I am calm"],
      title: "Speech",
      note: "",
      recording: null,
    };
    mockCanSpeak = true;
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(mockPlay).not.toHaveBeenCalled();
    expect(renderer!.root.findByType("Redirect").props.href).toBe("/create/script");
  });

  it("keeps device-voice autoplay for an existing saved script", () => {
    mockState.savedId = "saved-script";
    mockState.made = {
      lines: ["I am calm"],
      title: "Saved script",
      note: "",
      recording: null,
    };
    mockCanSpeak = true;
    act(() => { renderer = create(React.createElement(Recording)); });
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });
});
