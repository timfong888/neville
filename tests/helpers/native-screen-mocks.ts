// Shared mock objects for native tests that render LibraryScreen or LibraryRow.
// Import via async vi.mock factory: `vi.mock("...", async () => (await import("./helpers/native-screen-mocks")).xMock)`
// Each test file gets a fresh copy (Vitest isolates modules per file).
import { vi } from "vitest";

export const reactNativeMock = {
  Animated: {
    Value: class { setValue(_n: number) {} },
    createAnimatedComponent: <T>(C: T): T => C,
    View: "AnimatedView",
    timing: () => ({ start: (_cb?: () => void) => { _cb?.(); } }),
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({ start: () => {}, stop: () => {} }),
    parallel: () => ({ start: () => {}, stop: () => {} }),
  },
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  View: "View",
  Pressable: "Pressable",
  Text: "Text",
  StyleSheet: { create: <T>(s: T): T => s },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Platform: { OS: "ios", select: (m: { ios?: unknown; default: unknown }) => m.ios ?? m.default },
  Alert: { alert: () => {} },
  ScrollView: "ScrollView",
  Modal: "Modal",
  Image: "Image",
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 375, height: 812, scale: 2, fontScale: 1 }),
  Easing: {
    in: (fn: unknown) => fn,
    out: (fn: unknown) => fn,
    inOut: (fn: unknown) => fn,
    ease: (t: number) => t,
    linear: (t: number) => t,
    quad: (t: number) => t * t,
    cubic: (t: number) => t * t * t,
  },
};

export const libScriptMock = {
  displayTitle: (t: string) => t ?? "Untitled",
  neutralScript: () => [""],
  scriptLines: () => [],
  toYouStatement: (s: string) => s,
  linesFromText: (t: string) => t.split("\n"),
};

export const sessionStoreMock = {
  DEFAULT_SESSION_MODE: "until-stopped" as const,
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
  makeSessionStore: () => ({
    readMode: async () => "until-stopped" as const,
    readTarget: async () => 10 as number,
    writeMode: vi.fn(),
    writeTarget: vi.fn(),
  }),
};

export const nowPlayingStoreMock = {
  useNowPlaying: () => ({
    id: null as null, status: "idle" as const, note: "", title: "",
    position: 0, total: 0, loop: false, route: "/library", itemId: "",
  }),
  nowPlaying: { play: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), atIndex: () => null, subscribe: () => () => {} },
  playAll: {
    job: { prepare: async () => null, at: (i: number) => ({ title: "", position: i, total: 0, itemId: "" }) },
    jobFixed: () => ({ prepare: async () => null as null }),
    jobStartingAt: () => ({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => null as null }),
    prepare: async () => {},
    subscribe: () => () => {},
    reset: vi.fn(),
  },
};

const _c = { bg: "#000", night: "#000", nightRaised: "#111", text: "#fff", card: "#111", line: "#222", accent: "#00f", accentInk: "#fff", accentText: "#0af", muted: "#888", warn: "#f00", danger: "#f00", good: "#0f0", slate: "#444", border: "#222", violet: "#70f", blue: "#00f", overlay: "rgba(0,0,0,0.6)", accentFaint: "rgba(0,0,255,0.1)", appleBg: "#fff", appleInk: "#000" };
const _lc = { bg: "#fff", night: "#fff", nightRaised: "#eee", text: "#000", card: "#fff", line: "#ccc", accent: "#00f", accentInk: "#fff", accentText: "#00a", muted: "#888", warn: "#f00", danger: "#f00", good: "#0f0", slate: "#aaa", border: "#ccc", violet: "#70f", blue: "#00f", overlay: "rgba(0,0,0,0.4)", accentFaint: "rgba(108,70,255,0.12)", appleBg: "#fff", appleInk: "#000" };
const _g = { background: ["#000", "#000"] as [string, string], action: ["#00f", "#00f"] as [string, string], hero: ["#000", "#000"] as [string, string], danger: ["#f00", "#f00"] as [string, string] };
const _lg = { background: ["#fff", "#fff"] as [string, string], action: ["#00f", "#00f"] as [string, string], hero: ["#fff", "#fff"] as [string, string], danger: ["#fff", "#fff"] as [string, string] };
const _t = { h1: {}, h2: {}, body: {}, muted: {}, label: {} };
export const themeMock = {
  colors: _c,
  darkColors: _c,
  lightColors: _lc,
  gradients: _g,
  darkGradients: _g,
  lightGradients: _lg,
  radius: { md: 8, sm: 4, lg: 16, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
  type: _t,
};

// Home-screen seam mocks — shared by the four retargeted native tests that render HomeScreen.
// Using `vi.mock("...", async () => (await import("./helpers/native-screen-mocks")).xxxMock)`
// keeps each test file's mock registration short while the objects live here once.

export const safeAreaContextMock = { SafeAreaView: "SafeAreaView" };

export const audioSeamMock = {
  audio: {
    configure: vi.fn(() => Promise.resolve()),
    duration: vi.fn(() => Promise.resolve(0)),
    save: vi.fn(() => Promise.resolve("")),
  },
};

export const librarySeamMock = {
  library: { audioUri: vi.fn(() => Promise.resolve(null)) },
};

export const homePlaybackMock = { selectHomeJob: vi.fn(() => null) };

export const loopMock = {
  LOOP_GAP_MS: 4000,
  LOOP_KEY: "nvn_loop",
  parseLoop: (v: unknown) => v ?? "off",
  homeLoop: (v: unknown) => (v === "off" ? "off" : "all"),
  makeLoopStore: () => ({ read: vi.fn(() => Promise.resolve("off")), write: vi.fn() }),
  loopQueue: vi.fn(() => ({ clips: [] as never[] })),
  playerGapName: vi.fn(() => "gap.wav"),
};

export const streakStoreMock = {
  streakStore: { read: vi.fn(() => Promise.resolve({ days: 0, todayDone: false })) },
};

export const homeHeroMock = { selectHeroItem: (ms: unknown[]) => ms[0] ?? null };

export const waitingQuotesMock = {
  QUOTES: [{ text: "Q", durationMs: 5000 }],
  nextQuote: (s: unknown) => ({ quote: { text: "Q2", durationMs: 5000 }, nextState: s }),
  emptyQuoteState: () => ({}),
};

export const quoteStyleMock = { FADE_MS: 300, QUOTE_WRAP_HEIGHT: 80, QUOTE_LINE_HEIGHT: 20 };

export const quoteCycleMock = { startQuoteCycle: vi.fn(() => () => {}) };

export const playerQueueMock = { gapClip: vi.fn(() => new Uint8Array()) };

export const playingItemIdMock = { playingItemId: () => null };

export const currentLinePanelMock = { CurrentLinePanel: "CurrentLinePanel" };

// Create / Review-screen seam mocks — shared by tests that render script.tsx.
// Use as: vi.mock("...", async () => (await import("./helpers/native-screen-mocks")).xxxMock)

export const createScriptAppearanceContextMock = {
  useTheme: () => ({
    scheme: "dark",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    colors: new Proxy({} as any, { get: () => "#000" }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type: new Proxy({} as any, { get: () => ({}) }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    gradients: new Proxy({} as any, { get: () => ["#000", "#000"] }),
  }),
};

export const createScriptNowPlayingStoreMock = {
  nowPlaying: { stop: () => {}, state: () => ({ status: "idle" }) },
  useNowPlaying: () => ({ status: "idle", id: "", title: "", route: "", index: 0, position: 0, total: 0, loop: false, note: "", progress: 0, itemId: "" }),
};

export const createScriptCreditsStoreMock = {
  useCredits: () => null,
  fetchCredits: () => Promise.resolve(null),
  settleCreditsAfterPurchase: () => {},
};

export const createScriptPurchaseClientMock = { purchaseClient: {} };
export const createScriptPaywallSheetMock = { PaywallSheet: "PaywallSheet" };
export const createScriptApiMock = { api: {} };
export const createScriptReferenceMock = { referenceText: () => "" };
export const createScriptUIMock = {
  Button: "Button",
  Gate: "Gate",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useCreateStyles: () => new Proxy({} as any, { get: () => ({}) }),
};
export const createScriptDeliverySectionMock = { DeliverySection: "DeliverySection" };
export const createScriptPlaybackBarMock = { PlaybackBar: "PlaybackBar" };
export const createScriptWaitingPhrasesMock = { WaitingPhrases: "WaitingPhrases" };
export const createScriptGeneratingScreenMock = { GeneratingScreen: "GeneratingScreen" };
export const createScriptCopyCodeMock = { CopyCode: "CopyCode" };
