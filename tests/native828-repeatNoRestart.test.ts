// #828: the Home repeat button changes the mode without touching what is playing.
//
// Same harness as native767-loopOne.test.ts: real HomeScreen, controller and queue builder; the fake
// engine session records stops and queue changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Manifestation } from "@/lib/library/model";
import type { PlayState } from "@/native/src/seams/types";

type Opts = { title: string; loop?: boolean; onState(s: PlayState): void };
type FakeSession = { srcs: string[]; o: Opts; play: () => void; pause: () => void; stop: () => void };

const h = vi.hoisted(() => {
  const opens: Array<{ srcs: string[]; o: { title: string; loop?: boolean; onState(s: unknown): void }; stops: number; at: number; queue: string[] }> = [];
  let count = 0;
  const audio = {
    configure: async () => undefined,
    opened: () => count,
    open: (srcs: string[], o: { title: string; loop?: boolean; onState(s: unknown): void }) => {
      count++;
      const s = {
        srcs, o, stops: 0, at: 0, queue: [...srcs],
        play: () => {}, pause: () => {},
        stop: () => { s.stops++; },
        index: () => s.at,
        requeue: (after: number, upcoming: string[]) => { s.queue = [...s.queue.slice(0, after + 1), ...upcoming]; },
      };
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
const item = (id: string, createdAt: number): Manifestation =>
  ({ id, title: id.toUpperCase(), hasAudio: true, createdAt, updatedAt: createdAt, lines: ["a line"], voiceName: "", voiceId: "", want: "", firstName: "" });

function seedLibrary(ids: string[]) {
  h.state.manifestations = ids.map((id, i) => item(id, BASE - i));
  h.state.uris = Object.fromEntries(ids.map((id) => [id, `uri-${id}`]));
}
async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}
let mounted: ReactTestRenderer | null = null;
async function mountHome(): Promise<ReactTestRenderer> {
  await act(async () => { mounted = create(React.createElement(HomeScreen)); });
  await settle();
  return mounted!;
}
const press = async (r: ReactTestRenderer, label: string) => {
  const node = r.root.find((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === "function");
  await act(async () => { node.props.onPress(); });
  await settle();
};
const session = () => h.opens[h.opens.length - 1];
/** The engine reaches clip `index` of the queue. */
const reach = async (index: number) => {
  session().at = index;
  await act(async () => { session().o.onState({ playing: true, index, ended: false }); });
  await settle(2);
};
const upcoming = () => session().queue.slice(session().at + 1).filter((s) => !s.startsWith("gap:"));
const loopButton = (r: ReactTestRenderer) =>
  r.root.find((n) => typeof n.props.onPress === "function" && String(n.props.accessibilityLabel).startsWith("Repeat:"));
const glyphStyle = (r: ReactTestRenderer) =>
  Object.assign({}, ...[r.root.find((n) => n.props.testID === "loop-glyph").props.style].flat(3));
const panels = (r: ReactTestRenderer) => r.root.findAll((n) => (n.type as unknown) === "CurrentLinePanel");

/** Play from "all", one recording into the list (b). */
async function playingSecond() {
  seedLibrary(["a", "b", "c"]);
  const r = await mountHome();
  await press(r, "Play");
  await reach(2);
  expect(nowPlaying.state().itemId).toBe("b");
  return r;
}

beforeEach(() => {
  h.opens.length = 0;
  h.resetCount();
  h.kv.clear();
  h.libSubs.clear();
  nowPlaying.stop();
  playAll.reset();
});
afterEach(() => { mounted?.unmount(); mounted = null; });

describe("#828 (a) repeat never interrupts or restarts audio", () => {
  it("cycling while playing keeps one session, never stopped", async () => {
    const r = await playingSecond();
    for (const label of ["Repeat: all", "Repeat: one", "Repeat: off"]) await press(r, label);
    expect(h.opens).toHaveLength(1);
    expect(session().stops).toBe(0);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "b", index: 2 });
  });

  it("one: only the current recording follows, for as long as it plays", async () => {
    const r = await playingSecond();
    await press(r, "Repeat: all");
    expect(new Set(upcoming())).toEqual(new Set(["uri-b"]));
    for (let i = 3; i < 40; i++) await reach(i);
    expect(upcoming().length).toBeGreaterThan(0);
    expect(new Set(upcoming())).toEqual(new Set(["uri-b"]));
    expect(nowPlaying.state()).toMatchObject({ itemId: "b", position: 1, total: 1 });
    expect(h.opens).toHaveLength(1);
  });

  it("off: the list plays once from the current recording, then ends", async () => {
    const r = await playingSecond();
    await press(r, "Repeat: all");
    await press(r, "Repeat: one");
    expect(upcoming()).toEqual(["uri-c", "uri-a"]);
  });

  it("all again after one: the list carries on from the current recording", async () => {
    const r = await playingSecond();
    for (const label of ["Repeat: all", "Repeat: one", "Repeat: off"]) await press(r, label);
    expect(upcoming().slice(0, 4)).toEqual(["uri-c", "uri-a", "uri-b", "uri-c"]);
    await reach(4);
    expect(nowPlaying.state().itemId).toBe("c");
  });

  it("a change made in the gap still repeats the recording just heard", async () => {
    const r = await playingSecond();
    await reach(3);
    await press(r, "Repeat: all");
    expect(upcoming()[0]).toBe("uri-b");
    expect(session().queue[4]).toBe("uri-b");
  });

  it("cycling while paused does not resume, and Resume continues the same session", async () => {
    const r = await playingSecond();
    await act(async () => { nowPlaying.pause(); });
    await press(r, "Repeat: all");
    expect(nowPlaying.state().status).toBe("stopped-mid");
    await press(r, "Resume");
    expect(h.opens).toHaveLength(1);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "b" });
  });
});

describe("#828 (b) repeat never collapses the current-line panel", () => {
  it("the panel stays through the whole cycle", async () => {
    const r = await playingSecond();
    expect(panels(r)).toHaveLength(1);
    for (const label of ["Repeat: all", "Repeat: one", "Repeat: off"]) {
      await press(r, label);
      expect(panels(r)).toHaveLength(1);
    }
  });
});

describe("#828 (c) off, all, one look different", () => {
  it("all is bright, one is bright with a 1 badge, off is dimmed", async () => {
    seedLibrary(["a", "b"]);
    const r = await mountHome();
    const badge = () => r.root.findAll((n) => n.props.testID === "loop-one-badge" && (n.type as unknown) === "Text");
    const all = glyphStyle(r);
    expect(all.opacity ?? 1).toBe(1);
    expect(badge()).toHaveLength(0);
    await press(r, "Repeat: all");
    expect(glyphStyle(r)).toMatchObject({ color: all.color });
    expect(glyphStyle(r).opacity ?? 1).toBe(1);
    expect(badge()).toHaveLength(1);
    await press(r, "Repeat: one");
    expect(glyphStyle(r).color).not.toBe(all.color);
    expect(glyphStyle(r).opacity).toBeLessThan(1);
    expect(badge()).toHaveLength(0);
  });
});

describe("#828 (d) no text label", () => {
  it("shows no 'Repeat: …' text in any mode", async () => {
    seedLibrary(["a", "b"]);
    const r = await mountHome();
    const texts = () => r.root.findAll((n) => (n.type as unknown) === "Text" && [n.props.children].flat().join("").startsWith("Repeat"));
    for (const label of ["Repeat: all", "Repeat: one", "Repeat: off"]) {
      expect(texts()).toHaveLength(0);
      await press(r, label);
    }
  });
});

describe("#828 (e) the icon states its mode to VoiceOver", () => {
  it("label follows off → all → one", async () => {
    seedLibrary(["a", "b"]);
    h.kv.set(LOOP_KEY, "off");
    const r = await mountHome();
    for (const mode of ["off", "all", "one"]) {
      expect(loopButton(r).props.accessibilityLabel).toBe(`Repeat: ${mode}`);
      await press(r, `Repeat: ${mode}`);
    }
  });
});
