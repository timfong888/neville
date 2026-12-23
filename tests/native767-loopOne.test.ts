// Issue #767: "I am still unable to play the full list" (Tim, 2026-12-19, second report).
//
// Home Play respected a third loop state, "one", which plays the hero alone forever. That
// state is stored on the device (nvn_loop) and was also the smart default for a library with
// a single recording, so a listener could be left with a Home Play button that never plays
// the list and no labelled control to get it back (the Library "Play all" button went away
// with #763). Home's goal (#767) is that Play on every screen plays the whole playlist from
// the current recording, so Home now has two loop states: off (once) and all (repeat).
//
// Same harness as native767-fullQueue.test.ts: real HomeScreen, real controller, real queue
// builder and loop store; only the platform seams are faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Manifestation } from "@/lib/library/model";
import type { PlayState } from "@/native/src/seams/types";

type Opts = { title: string; loop?: boolean; onState(s: PlayState): void };
type FakeSession = { srcs: string[]; o: Opts; play: () => void; pause: () => void; stop: () => void };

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
    save: async (name: string, _b?: unknown, _m?: unknown) => `gap:${name}`,
    keep: async (_name: string, src: string) => src,
    duration: async (_src?: unknown) => 60,
  };
  const kv = new Map<string, string>();
  const libSubs = new Set<() => void>();
  const state = {
    manifestations: [] as Manifestation[],
    uris: {} as Record<string, string | null>,
  };
  return { opens, audio, kv, libSubs, state, resetCount: () => { count = 0; } };
});

vi.mock("@/native/src/seams/audio", () => ({ audio: h.audio }));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    load: async () => ({ manifestations: h.state.manifestations }),
    audioUri: async (id: string) => h.state.uris[id] ?? null,
    subscribe: (fn: () => void) => { h.libSubs.add(fn); return () => void h.libSubs.delete(fn); },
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
    readMode: async () => "until-stopped",
    readTarget: async () => 10,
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
vi.mock("@/native/src/ui/CurrentLinePanel", async () => (await import("./helpers/native-screen-mocks")).currentLinePanelMock);

import HomeScreen from "@/native/app/(tabs)/index";
import { nowPlaying, playAll } from "@/native/src/player/nowPlayingStore";
import { LOOP_KEY } from "@/native/src/player/loop";

const BASE = 1_700_000_000_000;
const item = (id: string, title: string, createdAt: number): Manifestation =>
  ({ id, title, hasAudio: true, createdAt, updatedAt: createdAt, lines: [], voiceName: "", voiceId: "", want: "", firstName: "" });

function seedLibrary(ids: string[]) {
  h.state.manifestations = ids.map((id, i) => item(id, id.toUpperCase(), BASE - i));
  h.state.uris = Object.fromEntries(ids.map((id) => [id, `uri-${id}`]));
}
const recordingsIn = (srcs: string[]) => srcs.filter((s) => !s.startsWith("gap:"));
const distinct = (xs: string[]) => [...new Set(xs)].sort();

async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}
async function mountHome(): Promise<ReactTestRenderer> {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(React.createElement(HomeScreen)); });
  await settle();
  return r;
}
const findByLabel = (r: ReactTestRenderer, label: string) =>
  r.root.find((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === "function");
const press = async (r: ReactTestRenderer, label: string) => {
  const node = findByLabel(r, label);
  expect(node.props.disabled, `"${label}" should be enabled`).not.toBe(true);
  await act(async () => { node.props.onPress(); });
  await settle();
};
const loopLabel = (r: ReactTestRenderer) => {
  const matches = r.root.findAll((n) => typeof n.props.onPress === "function" && String(n.props.accessibilityLabel).startsWith("Repeat:"));
  expect(matches).toHaveLength(1);
  return matches[0].props.accessibilityLabel as string;
};
const lastOpen = (): FakeSession => {
  expect(h.opens.length, "the audio engine was never asked to open a session").toBeGreaterThan(0);
  return h.opens[h.opens.length - 1] as FakeSession;
};

beforeEach(() => {
  h.opens.length = 0;
  h.resetCount();
  h.kv.clear();
  h.libSubs.clear();
  h.state.manifestations = [];
  h.state.uris = {};
  nowPlaying.stop();
  playAll.reset();
});
let mounted: ReactTestRenderer | null = null;
afterEach(() => { mounted?.unmount(); mounted = null; });

describe("#812 Home repeat cycles off → all → one", () => {
  it("a stored loop preference of 'one' repeats only the current recording", async () => {
    seedLibrary(["a", "b", "c"]);
    h.kv.set(LOOP_KEY, "one");
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    expect(distinct(recordingsIn(s.srcs))).toEqual(["uri-a"]);
    expect(s.o.loop).toBe(true);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", id: "a", itemId: "a", total: 1 });
  });

  it("the loop control cycles off → all → one → off", async () => {
    seedLibrary(["a", "b", "c"]);
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    expect(loopLabel(mounted)).toBe("Repeat: off");

    await press(mounted, "Repeat: off");
    expect(loopLabel(mounted)).toBe("Repeat: all");
    expect(h.kv.get(LOOP_KEY)).toBe("all");

    await press(mounted, "Repeat: all");
    expect(loopLabel(mounted)).toBe("Repeat: one");
    expect(h.kv.get(LOOP_KEY)).toBe("one");

    await press(mounted, "Repeat: one");
    expect(loopLabel(mounted)).toBe("Repeat: off");
    expect(h.kv.get(LOOP_KEY)).toBe("off");
  });

  it("first use: one recording at launch, a second saved in the same session, Play carries both", async () => {
    seedLibrary(["a"]);
    mounted = await mountHome();

    // The listener saves a second recording without leaving the app. The library seam reports the
    // change to the screen, and nowPlayingStore's own subscription rebuilds the queue (onLibraryChange).
    seedLibrary(["a", "b"]);
    playAll.reset();
    await act(async () => { h.libSubs.forEach((fn) => fn()); });
    await settle();

    await press(mounted, "Play");
    const s = lastOpen();
    expect(distinct(recordingsIn(s.srcs))).toEqual(["uri-a", "uri-b"]);
    expect(nowPlaying.state().total).toBe(2);
  });
});
