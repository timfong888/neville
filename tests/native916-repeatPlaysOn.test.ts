// #916: with the loop control highlighted, playback stopped after the recording being heard.
// Real HomeScreen, controller, queue builder and session store; only the engine and device are fake.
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
        srcs, o, stops: 0, at: 0, queue: [...srcs], loop: Boolean(o.loop),
        play: () => {}, pause: () => {},
        stop: () => { s.stops++; },
        requeue: (plan: (current: number) => string[] | null, loop: boolean) => {
          const upcoming = plan(s.at);
          if (!upcoming) return;
          s.queue = [...s.queue.slice(0, s.at + 1), ...upcoming];
          s.loop = loop;
          return true as const;
        },
      };
      opens.push(s);
      return s;
    },
    save: async (name: string, _b?: unknown, _m?: unknown) => `gap:${name}`,
    keep: async (_name: string, src: string) => src,
    duration: async (_src?: unknown) => 240,
  };
  const music = { start: vi.fn(() => 1), stop: vi.fn(), pause: vi.fn(), resume: vi.fn() };
  const kv = new Map<string, string>();
  const libSubs = new Set<() => void>();
  const state = {
    manifestations: [] as Manifestation[],
    uris: {} as Record<string, string | null>,
    /** While set, audio lookups wait for it: a job stays in preparation. */
    gate: null as Promise<void> | null,
  };
  return { opens, audio, music, kv, libSubs, state, resetCount: () => { count = 0; } };
});

vi.mock("@/native/src/seams/audio", () => ({ audio: h.audio }));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    load: async () => ({ manifestations: h.state.manifestations }),
    audioUri: async (id: string) => { await h.state.gate; return h.state.uris[id] ?? null; },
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
  const nowPlaying = makeNowPlaying(h.audio, h.music);
  const playAll = makePlayAll({
    save: (n, b, m) => h.audio.save(n, b, m),
    load: (gone) => libraryRecordings(gone),
    bell: async () => false,
    duration: (src) => h.audio.duration(src),
    music: true,
  });
  return { nowPlaying, playAll, useNowPlaying: () => useSyncExternalStore(nowPlaying.subscribe, nowPlaying.state) };
});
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
vi.mock("@/native/src/player/musicStore", () => ({ MUSIC_ENABLED: true }));
vi.mock("@/native/src/ui/Button", () => ({ Button: "Button" }));
vi.mock("@/native/src/ui/DragHandle", () => ({ DragHandle: "View" }));
vi.mock("@/native/src/ui/PlayOptions", () => ({ PlayOptions: "PlayOptions" }));
vi.mock("@/native/src/ui/Screen", () => ({ Screen: "View" }));
vi.mock("@/native/src/ui/SortableList", () => ({ SortableList: "SortableList" }));
vi.mock("@/native/src/ui/LibraryRow", () => ({ LibraryRow: "LibraryRow" }));
vi.mock("@/native/src/ui/CurrentLinePanel", async () => (await import("./helpers/native-screen-mocks")).currentLinePanelMock);

import HomeScreen from "@/native/app/(tabs)/index";
import { nowPlaying, playAll } from "@/native/src/player/nowPlayingStore";
import { selectHome } from "@/native/src/player/homeSelection";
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
beforeEach(() => {
  h.opens.length = 0;
  h.resetCount();
  h.kv.clear();
  h.libSubs.clear();
  h.state.gate = null;
  nowPlaying.stop();
  selectHome(""); // Home remembers its recording for as long as the app runs
  playAll.reset();
});
afterEach(() => { mounted?.unmount(); mounted = null; });

/** Every clip the engine plays after the current one with no help from JS, up to `count`. */
const following = (count: number) => {
  const { queue, loop, at } = session() as unknown as { queue: string[]; loop: boolean; at: number };
  return Array.from({ length: count }, (_, k) => at + 1 + k)
    .filter((i) => loop || i < queue.length)
    .map((i) => queue[i % queue.length]);
};
const recordings = (clips: string[]) => clips.filter((s) => !s.startsWith("gap:"));

/** What a build with session length controls left on the phone. No screen can change it now. */
function storedSession(mode: "time" | "loops", target: number) {
  h.kv.set("nvn_session_mode", mode);
  h.kv.set("nvn_session_target", String(target));
}

/** Home with the loop control off, playing a three recording list from the top. */
async function playingOff() {
  seedLibrary(["a", "b", "c"]);
  h.kv.set(LOOP_KEY, "off");
  const r = await mountHome();
  await press(r, "Play");
  return r;
}

describe("#916: the loop control decides what follows, not a session length stored by an older build", () => {
  it("Repeat All plays each recording in order and wraps from the last to the first with no extra gap", async () => {
    storedSession("time", 5); // each recording is 4 minutes, so the old limit ends after one
    const r = await playingOff();
    await press(r, "Repeat: off");

    const clips = following(16);
    expect(recordings(clips)).toEqual(["b", "c", "a", "b", "c", "a", "b", "c"].map((id) => `uri-${id}`));
    // One pause between recordings, the same one at the wrap.
    expect(clips.map((s) => s.startsWith("gap:"))).toEqual(clips.map((_, i) => i % 2 === 0));
    expect(h.opens).toHaveLength(1);
  });

  it("Repeat One repeats the active recording", async () => {
    storedSession("time", 5);
    const r = await playingOff();
    await reach(2);
    await press(r, "Repeat: off");
    await press(r, "Repeat: all");

    const heard = recordings(following(40));
    expect(heard).toHaveLength(20);
    expect(new Set(heard)).toEqual(new Set(["uri-b"]));
  });

  it("Repeat off stops after the last recording", async () => {
    storedSession("loops", 3);
    await playingOff();

    expect(recordings([session().queue[0], ...following(40)])).toEqual(["uri-a", "uri-b", "uri-c"]);
  });
});
