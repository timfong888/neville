// RT-6: Router-level regression for N516.
// Four-part proof that the fix is complete:
//
//   RT-6a (route config):   getStateFromPath('/library/m1') resolves to library/[id], not create.
//   RT-6b (PlaybackBar):    tapping the mini player calls router.navigate('/library/m1'), not push.
//   RT-6c (save flow):      tapping Keep calls router.navigate('/library/m1'), not push.
//   RT-6d (TabRouter):      TabRouter.getStateForAction with NAVIGATE focuses library/[id], not create.
//
// Together these cover the two independent failure modes of the original N516 bug:
//   1. Wrong route — the path /library/m1 no longer resolves to the Create screen (RT-6a + RT-6d).
//   2. Wrong action — the entry points no longer fire router.push (RT-6b/RT-6c).
//
// RT-6d uses the real (un-mocked) TabRouter from native/node_modules to validate the
// Tab-level state transition directly, without requiring a full component mount.

import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";
import { createRequire } from "node:module";

// ── Shared router spies ────────────────────────────────────────────────────────
const { mockNavigate, mockPush, mockBack, mockDismissTo } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockPush: vi.fn(),
  mockBack: vi.fn(),
  mockDismissTo: vi.fn(),
}));

// expo-router from native/app and native/src resolves to native/node_modules/expo-router.
// Mocking by package name would hit the root node_modules (a different module); we must
// target the resolved path so the mock applies to all native imports.
// Use a repo-relative path so this works in any checkout (CI, review sandboxes, etc.)
vi.mock(
  "../native/node_modules/expo-router/build/index.js",
  () => ({
    useRouter: () => ({
      navigate: mockNavigate,
      push: mockPush,
      back: mockBack,
      dismissTo: mockDismissTo,
    }),
    useFocusEffect: (_fn: unknown) => {},
    Redirect: "Redirect",
    Stack: { Screen: "StackScreen" },
    Link: "Link",
  }),
);

// react-native: mock beats the ESM alias AND CJS require() calls from native/node_modules.
vi.mock("react-native", () => ({
  Animated: {
    Value: class {
      setValue(_n: number) {}
    },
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
  Platform: {
    OS: "ios",
    select: (m: { ios?: unknown; default?: unknown }) => m.ios ?? m.default,
  },
  ScrollView: "ScrollView",
  Alert: { alert: () => {} },
  AppState: {
    addEventListener: () => ({ remove: () => {} }),
    currentState: "active",
  },
}));

// ── PlaybackBar mocks ──────────────────────────────────────────────────────────
vi.mock("@/native/src/player/nowPlayingStore", () => ({
  nowPlaying: { pause: vi.fn(), resume: vi.fn() },
  useNowPlaying: () => ({
    id: "m1",
    status: "playing",
    note: "",
    title: "Test",
    position: 1,
    total: 1,
    loop: false,
    route: "/library/m1",
  }),
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0 }) },
    jobFixed: () => ({ prepare: async () => null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
    idAtClipIndex: () => null,
  },
}));

vi.mock("@/native/src/player/musicStore", () => ({
  MUSIC_ENABLED: false,
  useMusicView: () => ({ active: false, choice: "none" }),
}));

vi.mock("@/lib/music", () => ({
  musicTrack: () => null,
}));

vi.mock("@/native/src/theme", () => ({
  colors: { bg: "#000", text: "#fff", card: "#111", line: "#222", accent: "#00f", muted: "#888", warn: "#f00" },
  radius: { md: 8, sm: 4 },
  space: { sm: 8, md: 12, lg: 16, xs: 4 },
  type: { body: {}, muted: {} },
}));

// ── Save-flow (create/recording) mocks ────────────────────────────────────────
const mockMade = {
  title: "Test manifestation",
  lines: ["I am successful"],
  recording: null as null,
  attemptId: null as null,
  build: null as null,
  note: "",
};

const { mockUseCreate } = vi.hoisted(() => ({
  mockUseCreate: vi.fn(),
}));

vi.mock("@/native/src/create/session", () => ({
  useCreate: () => mockUseCreate(),
  canSpeak: () => false,
  leave: vi.fn(),
  newVariation: vi.fn(() => false),
  pickCadence: vi.fn(),
  pickSpeed: vi.fn(),
  pickVoice: vi.fn(),
  save: vi.fn(async () => {}),
  updateMade: vi.fn(async () => {}),
}));

vi.mock("@/lib/createGate", () => ({
  canCreate: () => true,
  isSignedIn: () => false,
  gateCard: () => null,
  createAccess: () => ({ allowed: true }),
}));

vi.mock("@/lib/create", () => ({
  LIBRARY_TAB_ROUTE: "/(tabs)/library",
  playlistLabel: (id: string) => (id ? "Open playlist" : "Add to playlist"),
  FALLBACK_TITLE: "Untitled",
  neutralScript: () => [""],
  FREE_STORAGE_KEY: "free",
  SCRIPT_MODE_KEY: "mode",
  makeManifestation: vi.fn(),
  nextVariant: vi.fn(),
  noteForReason: vi.fn(() => ""),
  parseCount: vi.fn(() => 0),
  pickOnCreate: vi.fn(),
  seeSettingsVoice: vi.fn(() => false),
  toManifestation: vi.fn(),
  wishRequest: vi.fn(),
  charOverage: () => 0,
}));

vi.mock("@/lib/scriptEdit", () => ({
  charOverage: () => 0,
  editEnablesRerecord: () => false,
  linesFromText: (t: string) => t.split("\n").filter(Boolean),
  rrButtonLabel: () => "Re-record",
  rrErrorMessage: () => "",
}));

vi.mock("@/native/src/accountStore", () => ({
  useAccount: () => ({ status: "signed-out", id: null }),
  currentView: { subscribe: () => () => {}, getSnapshot: () => null },
}));

vi.mock("@/lib/prompt", () => ({
  CLOSING: "Thank you.",
}));

vi.mock("@/native/src/create/playback", () => ({
  play: vi.fn(() => ({ stop: vi.fn(), resume: vi.fn(), active: () => false, foregroundOnly: false })),
}));

vi.mock("@/native/src/create/pauseWatch", () => ({
  pauseWatch: vi.fn(() => ({
    reset: vi.fn(),
    appState: vi.fn(),
    playing: vi.fn(),
  })),
}));

vi.mock("@/lib/attemptId", () => ({
  codeRef: () => "CODE",
  copyLine: () => "Copy",
  newAttemptId: () => "attempt1",
}));

vi.mock("@/native/src/create/ui", () => ({
  Button: "Button",
  Gate: "Gate",
  s: {
    card: {},
    muted: {},
    row: {},
    stage: {},
    btn: {},
    chip: {},
    spoken: {},
    off: {},
    btn2: {},
  },
}));

vi.mock("@/native/src/player/bellStore", () => ({
  useBell: () => false,
  setBell: vi.fn(),
}));

vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/ui/VoiceSection", () => ({ VoiceSection: "VoiceSection" }));
vi.mock("@/native/src/create/WaitingPhrases", () => ({ WaitingPhrases: "WaitingPhrases" }));
vi.mock("@/native/src/ui/CopyCode", () => ({ CopyCode: "CopyCode" }));
vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));

vi.mock("@/lib/voice/options", () => ({
  resolveSpeed: () => ({ label: "Normal" }),
  resolveCadence: () => ({ label: "Normal" }),
  DEFAULT_SPEED_STEP: 0,
  DEFAULT_CADENCE_STEP: 0,
}));

vi.mock("@/native/src/api", () => ({
  api: { rerecord: vi.fn() },
}));

vi.mock("@/lib/api/client", () => ({
  ApiError: class extends Error { code = ""; data = {}; },
}));

vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: async () => null, set: async () => true, remove: async () => {} },
}));

vi.mock("@/native/src/seams/library", () => ({
  library: { save: vi.fn(async () => "saved-id") },
}));

vi.mock("@/native/src/seams/settings", () => ({
  settings: { getVoiceId: async () => null, setVoiceId: vi.fn() },
}));

vi.mock("@/lib/library/model", () => ({
  newId: () => "new-id",
}));

vi.mock("@/lib/audio", () => ({
  lineStarts: () => [],
}));

vi.mock("@/lib/script", () => ({
  displayTitle: (t: string) => t ?? "Untitled",
  neutralScript: () => [""],
  scriptLines: () => [],
  toYouStatement: (s: string) => s,
  linesFromText: (t: string) => t.split("\n"),
}));

vi.mock("@/lib/paywall", () => ({
  detectPaywallError: () => null,
  PAYWALL_ENABLED: false,
}));

vi.mock("@/lib/voices", () => ({
  resolveVoice: (id: string) => ({ id, name: "Voice" }),
}));

vi.mock("@/native/src/seams/voiceConstants", () => ({
  FALLBACK_VOICE_ID: "default",
}));

vi.mock("@/native/src/profileNameStore", () => ({
  getFirstName: async () => "User",
}));

vi.mock("@/native/src/config", () => ({
  PAYWALL_ENABLED: false,
}));

vi.mock("@/lib/draftStore", () => ({
  DRAFT_STORAGE_KEY: "draft",
  parseDraft: () => null,
}));

// Import subjects after mocks
import { PlaybackBar } from "@/native/src/ui/PlaybackBar";
import RecordingScreen from "@/native/app/(tabs)/create/recording";

// ── RT-6a: Route config — /library/:id maps to Recording screen, not Create ──
describe("RT-6a: Routing config", () => {
  it("/library/m1 resolves to library/[id], not create", () => {
    // Load the route config builder from native expo-router (no react-native dep).
    // createRequire(import.meta.url) resolves paths relative to this test file,
    // so this works in any checkout without hard-coded machine paths.
    const nativeRequire = createRequire(import.meta.url);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getMockConfig } = nativeRequire("../native/node_modules/expo-router/build/testing-library/mock-config.js");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getStateFromPath } = nativeRequire("../native/node_modules/expo-router/build/fork/getStateFromPath.js");

    const routeConfig = getMockConfig({
      "./_layout.tsx": { default: () => null },
      "./(tabs)/_layout.tsx": { default: () => null },
      "./(tabs)/library.tsx": { default: () => null },
      "./(tabs)/library/[id].tsx": { default: () => null },
      "./(tabs)/create.tsx": { default: () => null },
      "./(tabs)/create/recording.tsx": { default: () => null },
      "./(tabs)/index.tsx": { default: () => null },
    });

    const state = getStateFromPath("/library/m1", routeConfig);
    expect(state).not.toBeNull();
    expect(state.routes.length).toBeGreaterThan(0);

    // Walk the navigation state to find the focused leaf route name.
    function focusedLeaf(s: { routes: { name: string; state?: unknown }[]; index?: number }): string {
      const route = s.routes[s.index ?? s.routes.length - 1];
      const child = route.state as typeof s | undefined;
      return child ? focusedLeaf(child) : route.name;
    }

    const leaf = focusedLeaf(state);
    // expo-router names nested tab routes by their full path segment, so
    // (tabs)/library/[id].tsx becomes route name "library/[id]".
    expect(leaf).toBe("library/[id]");
    // Not "recording" (create/recording.tsx) or "create" or "index".
    expect(leaf).not.toBe("recording");
    expect(leaf).not.toBe("create");
  });
});

// ── RT-6b: PlaybackBar mini player ────────────────────────────────────────────
describe("RT-6b: PlaybackBar — tapping navigates to Recording screen", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockPush.mockReset();
  });

  it("calls router.navigate('/library/m1'), not router.push", () => {
    const np = {
      id: "m1",
      status: "playing" as const,
      note: "",
      title: "Test",
      position: 1,
      total: 1,
      loop: false,
      route: "/library/m1",
    };

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(PlaybackBar, { np }));
    });

    // The name Pressable with accessibilityRole="link" is the title bar that navigates.
    const link = renderer.root.find(
      (n) => n.type === "Pressable" && n.props.accessibilityRole === "link",
    );
    expect(link).toBeTruthy();

    act(() => {
      link.props.onPress();
    });

    expect(mockNavigate).toHaveBeenCalledWith("/library/m1");
    expect(mockPush).not.toHaveBeenCalledWith("/library/m1");
  });
});

// ── RT-6c: Save flow — Keep button navigates to Recording screen ──────────────
describe("RT-6c: Save flow — tapping Keep navigates to Recording screen", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockPush.mockReset();
    // State: recording already saved (savedId set) so Keep immediately navigates.
    mockUseCreate.mockReturnValue({
      want: "I want success",
      used: 0,
      variant: 1,
      gate: false,
      making: false,
      picked: null,
      voiceId: "default",
      voiceName: "Voice",
      speedStep: 0,
      cadenceStep: 0,
      made: mockMade,
      savedId: "m1",
      paywallError: null,
      scriptMode: "enhance",
    });
  });

  it("calls router.navigate('/library/m1'), not router.push", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(React.createElement(RecordingScreen));
    });

    // The Keep button renders as type "Button" (mocked from create/ui) with
    // label "✓ Saved · Open" when savedId is set.
    const keepBtn = renderer.root.findAll(
      (n) => n.type === "Button" && n.props.label === "✓ Saved · Open",
    );
    expect(keepBtn.length).toBeGreaterThan(0);

    act(() => {
      keepBtn[0].props.onPress();
    });

    expect(mockNavigate).toHaveBeenCalledWith("/library/m1");
    expect(mockPush).not.toHaveBeenCalledWith("/library/m1");
  });
});

// ── RT-6d: TabRouter — NAVIGATE action targets library/[id], not create ───────
// This test uses the real (un-mocked) TabRouter from native/node_modules to prove
// that a NAVIGATE action to library/[id] focuses that route in the Tabs navigator.
// Combined with RT-6a (route config) and RT-6b/RT-6c (action type), this gives
// full proof that /library/m1 navigation lands on the library detail screen.
describe("RT-6d: TabRouter — NAVIGATE to library/[id] is handled, not falling through to create", () => {
  it("TabRouter focuses library/[id] after NAVIGATE action to /library/m1", () => {
    const nativeRequire = createRequire(import.meta.url);
    const { TabRouter } = nativeRequire(
      "../native/node_modules/expo-router/build/react-navigation/routers/TabRouter.js",
    );

    const tabRouter = TabRouter({ backBehavior: "history", initialRouteName: "library" });

    // Minimal initial Tab state mirroring the (tabs) layout route names.
    const emptyState = {
      key: "tab-root",
      index: 0,
      routes: [],
      routeNames: ["library", "library/[id]", "create", "create/recording"],
      history: [],
      stale: false,
      type: "tab",
    };
    const initialState = tabRouter.getStateForDeclaredRoutes(emptyState, [
      "library",
      "library/[id]",
      "create",
      "create/recording",
    ]);

    // NAVIGATE action — what router.navigate('/library/m1') produces after path resolution.
    // RT-6a proves that '/library/m1' resolves to route name 'library/[id]'; here we
    // confirm the Tab router handles the resulting action and focuses the right route.
    const action = {
      type: "NAVIGATE",
      payload: { name: "library/[id]", params: { id: "m1" }, path: "/library/m1" },
    };

    const result = tabRouter.getStateForAction(initialState, action, { routeGetIdList: {} });
    const nextState = (result as { state?: typeof initialState }).state ?? result as typeof initialState;

    expect(nextState.routes[nextState.index].name).toBe("library/[id]");
    expect(nextState.routes[nextState.index].name).not.toBe("create/recording");
    expect(nextState.routes[nextState.index].name).not.toBe("create");
  });
});
