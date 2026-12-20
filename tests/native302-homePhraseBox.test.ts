// Issue #302: Home screen hero card should display CurrentLinePanel during playback.
//
// The library detail screen already shows the phrase box; this test verifies the
// Home hero card includes it too. Failing test written first — the import of
// CurrentLinePanel and line-tracking logic must be added to index.tsx for it to pass.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Manifestation } from "@/lib/library/model";
import type { PlayState } from "@/native/src/seams/types";

const h = vi.hoisted(() => {
  const opens: Array<{ srcs: string[]; o: { title: string; loop?: boolean; onState(s: unknown): void }; play: () => void; pause: () => void; stop: () => void }> = [];
  let count = 0;
  const audio = {
    configure: async () => undefined,
    opened: () => count,
    open: (srcs: string[], o: { title: string; loop?: boolean; onState(s: unknown): void }) => {
      count++;
      const s = { srcs, o, play: () => {}, pause: () => {}, stop: () => {} };
      opens.push(s);
      return s;
    },
    save: async (name: string) => `gap:${name}`,
    keep: async (_name: string, src: string) => src,
    duration: async (src: string) => durations[src] ?? 60,
  };
  const durations: Record<string, number> = {};
  const kv = new Map<string, string>();
  const state = {
    manifestations: [] as Manifestation[],
    uris: {} as Record<string, string | null>,
    sessionMode: "until-stopped" as "until-stopped" | "loops" | "time",
    sessionTarget: 10,
  };
  return { opens, audio, durations, kv, state };
});

// ── platform seams ──────────────────────────────────────────────────────────
vi.mock("@/native/src/seams/audio", () => ({ audio: h.audio }));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    load: async () => ({ manifestations: h.state.manifestations }),
    audioUri: async (id: string) => h.state.uris[id] ?? null,
    subscribe: () => () => {},
  },
}));
vi.mock("@/native/src/seams/kv", () => ({
  kv: {
    get: async (k: string) => h.kv.get(k) ?? null,
    set: async (k: string, v: string) => (h.kv.set(k, v), true),
    remove: async (k: string) => void h.kv.delete(k),
  },
}));

vi.mock("@/native/src/player/nowPlayingStore", async () => {
  const { useSyncExternalStore } = await import("react");
  const { makeNowPlaying } = await import("@/native/src/player/nowPlaying");
  const { makePlayAll } = await import("@/native/src/player/playAll");
  const { libraryRecordings } = await import("@/native/src/player/copies");
  const nowPlaying = makeNowPlaying(h.audio);
  const playAll = makePlayAll({
    save: (n, b, m) => h.audio.save(n, b, m),
    load: (gone) => libraryRecordings(gone),
    bell: async () => false,
    duration: (src) => h.audio.duration(src),
    music: false,
  });
  return { nowPlaying, playAll, useNowPlaying: () => useSyncExternalStore(nowPlaying.subscribe, nowPlaying.state) };
});

vi.mock("@/native/src/player/sessionStore", () => ({
  DEFAULT_SESSION_MODE: "until-stopped",
  DEFAULT_TIME: 10,
  MAX_LOOPS: 10,
  TIME_OPTIONS: [5, 10, 20],
  makeSessionStore: () => ({
    readMode: async () => h.state.sessionMode,
    readTarget: async () => h.state.sessionTarget,
    writeMode: vi.fn(),
    writeTarget: vi.fn(),
  }),
}));

vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }),
    useFocusEffect: (fn: () => void | (() => void)) => { useEffect(() => fn(), [fn]); },
    Redirect: "Redirect",
  };
});

// ── UI shells and app singletons ────────────────────────────────────────────
vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("react-native-safe-area-context", async () => (await import("./helpers/native-screen-mocks")).safeAreaContextMock);
vi.mock("@/native/src/theme", async () => (await import("./helpers/native-screen-mocks")).themeMock);
vi.mock("@/native/src/player/streakStore", async () => (await import("./helpers/native-screen-mocks")).streakStoreMock);
vi.mock("@/lib/waitingQuotes", async () => (await import("./helpers/native-screen-mocks")).waitingQuotesMock);
vi.mock("@/lib/quoteStyle", async () => (await import("./helpers/native-screen-mocks")).quoteStyleMock);
vi.mock("@/lib/quoteCycle", async () => (await import("./helpers/native-screen-mocks")).quoteCycleMock);
vi.mock("@/native/src/create/saveRecovery", () => ({ usePendingSaves: () => ({ failed: 0, busy: false }), replayPendingSaves: vi.fn() }));
vi.mock("@/native/src/player/bellStore", () => ({ useBell: () => false, setBell: vi.fn() }));
vi.mock("@/native/src/player/musicStore", () => ({ MUSIC_ENABLED: false }));
vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/DragHandle", () => ({ DragHandle: "View" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/ui/SortableList", () => ({ SortableList: "SortableList" }));
vi.mock("@/native/src/ui/LibraryRow", () => ({ LibraryRow: "LibraryRow" }));

// CurrentLinePanel is rendered as a passthrough that keeps its testID.
vi.mock("@/native/src/ui/CurrentLinePanel", () => ({
  CurrentLinePanel: (props: { line: string; railFill?: number; phase?: string; reducedMotion?: boolean }) =>
    React.createElement("View", { testID: "script-line-box" },
      React.createElement("Text", { testID: "script-line-text" }, props.line)),
}));

import HomeScreen from "@/native/app/(tabs)/index";
import { nowPlaying } from "@/native/src/player/nowPlayingStore";

// ── fixtures ────────────────────────────────────────────────────────────────
const BASE = 1_700_000_000_000;
const item = (id: string, title: string, createdAt: number, updatedAt = createdAt): Manifestation =>
  ({
    id, title, hasAudio: true, createdAt, updatedAt,
    lines: ["I am wealthy.", "Money flows to me.", "I attract abundance."],
    lineStarts: [0, 0.33, 0.66],
    voiceName: "Eve", voiceId: "eve", want: "", firstName: "",
  });

function seedLibrary() {
  const items = [item("a", "Alpha", BASE - 0), item("b", "Beta", BASE - 1)];
  h.state.manifestations = items;
  h.state.uris = { a: "uri-a", b: "uri-b" };
  h.durations["uri-a"] = 90;
  h.durations["uri-b"] = 60;
  return items;
}

async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

function findByTestId(root: ReactTestRenderer, id: string): unknown | null {
  const json = root.toJSON();
  function walk(node: unknown): unknown | null {
    if (!node || typeof node !== "object") return null;
    const n = node as { props?: { testID?: string }; children?: unknown[] };
    if (n.props?.testID === id) return n;
    for (const c of n.children ?? []) {
      const found = walk(c);
      if (found) return found;
    }
    return null;
  }
  if (Array.isArray(json)) { for (const j of json) { const f = walk(j); if (f) return f; } }
  return walk(json);
}

// ── tests ───────────────────────────────────────────────────────────────────
let tree: ReactTestRenderer;

beforeEach(() => {
  h.opens.length = 0;
  h.kv.clear();
  h.state.sessionMode = "until-stopped";
  h.state.sessionTarget = 10;
});

afterEach(() => {
  act(() => { nowPlaying.stop(); });
  tree?.unmount();
});

describe("Issue #302: CurrentLinePanel in Home hero", () => {
  it("renders script-line-box when playback is active", async () => {
    seedLibrary();

    await act(async () => { tree = create(React.createElement(HomeScreen)); });
    await settle();

    // Press play — find the main play button via accessibilityLabel
    const json = tree.toJSON();
    function findByLabel(node: unknown, label: string): { props: { onPress: () => void } } | null {
      if (!node || typeof node !== "object") return null;
      const n = node as { props?: { accessibilityLabel?: string; onPress?: () => void }; children?: unknown[] };
      if (n.props?.accessibilityLabel === label && n.props.onPress) return n as { props: { onPress: () => void } };
      for (const c of n.children ?? []) { const f = findByLabel(c, label); if (f) return f; }
      return null;
    }
    const playBtn = Array.isArray(json) ? json.reduce<ReturnType<typeof findByLabel>>((f, j) => f ?? findByLabel(j, "Play"), null) : findByLabel(json, "Play");
    expect(playBtn).not.toBeNull();

    await act(async () => { playBtn!.props.onPress(); });
    await settle();

    // Simulate the audio session starting playback
    if (h.opens.length > 0) {
      await act(async () => { h.opens[h.opens.length - 1].o.onState("playing"); });
      await settle();
    }

    const box = findByTestId(tree, "script-line-box");
    expect(box).not.toBeNull();
  });

  it("shows the first line text when playing", async () => {
    seedLibrary();

    await act(async () => { tree = create(React.createElement(HomeScreen)); });
    await settle();

    const json = tree.toJSON();
    function findByLabel(node: unknown, label: string): { props: { onPress: () => void } } | null {
      if (!node || typeof node !== "object") return null;
      const n = node as { props?: { accessibilityLabel?: string; onPress?: () => void }; children?: unknown[] };
      if (n.props?.accessibilityLabel === label && n.props.onPress) return n as { props: { onPress: () => void } };
      for (const c of n.children ?? []) { const f = findByLabel(c, label); if (f) return f; }
      return null;
    }
    const playBtn = Array.isArray(json) ? json.reduce<ReturnType<typeof findByLabel>>((f, j) => f ?? findByLabel(j, "Play"), null) : findByLabel(json, "Play");
    expect(playBtn).not.toBeNull();

    await act(async () => { playBtn!.props.onPress(); });
    await settle();

    if (h.opens.length > 0) {
      await act(async () => { h.opens[h.opens.length - 1].o.onState("playing"); });
      await settle();
    }

    const lineText = findByTestId(tree, "script-line-text");
    expect(lineText).not.toBeNull();
    const textNode = lineText as { children?: string[] };
    expect(textNode.children).toContain("I am wealthy.");
  });
});
