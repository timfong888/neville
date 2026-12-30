// Issue #767: "Home Play does not play the full list" (reported again 2026-12-19).
//
// One test per entry point. Each renders the real HomeScreen over the real app-level
// controller (makeNowPlaying), the real queue builder (makePlayAll + libraryRecordings),
// the real selectHomeJob and the real loop store, with only the platform seams faked
// (audio, library files, kv). Each test presses a control and asserts that the session
// handed to the audio engine carries EVERY recording with audio, not one.
//
// Entry points on main (2adedd7):
//   - Home Play            until-stopped, loop toggle "off" and "all"; hero first and mid-list
//   - Home Next / Previous full queue from the neighbouring recording
//   - Library Play all     the Library list merged into Home (#763): /library redirects to
//                          Home and its Play all button is the Home Play button under the
//                          stored session mode
//   - Session "loops"      every recording, N passes
//   - Session "time"       every recording within the fixed time, loop: false
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Manifestation } from "@/lib/library/model";
import type { PlayState } from "@/native/src/seams/types";

type Opts = { title: string; loop?: boolean; onState(s: PlayState): void };
type FakeSession = { srcs: string[]; o: Opts; play: () => void; pause: () => void; stop: () => void };

// Everything the mock factories reach for lives in vi.hoisted so it exists before they run.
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
    // A recording on the phone is the file itself (audio.native.ts).
    keep: async (_name: string, src: string) => src,
    duration: async (src: string) => durations[src] ?? 60,
  };
  const durations: Record<string, number> = {};
  const kv = new Map<string, string>();
  const state = {
    manifestations: [] as Manifestation[],
    uris: {} as Record<string, string | null>,
  };
  return { opens, audio, durations, kv, state };
});

// ── platform seams ───────────────────────────────────────────────────────────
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

// The real controller and queue builder, wired exactly as nowPlayingStore.ts wires them,
// minus the app singletons (streak, watchdog, music) that need a device.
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

// Model the tab being covered by recording details without unmounting Home.
const focus = vi.hoisted(() => ({ home: true }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }),
    useFocusEffect: (fn: () => void | (() => void)) => {
      const focused = focus.home;
      useEffect(() => focused ? fn() : undefined, [fn, focused]);
    },
    Redirect: "Redirect",
  };
});

// ── UI shells and app singletons the screen touches but the test does not ────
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
import LibraryRedirect from "@/native/app/(tabs)/library/index";
import { nowPlaying } from "@/native/src/player/nowPlayingStore";
import { selectHome } from "@/native/src/player/homeSelection";
import { LOOP_KEY } from "@/native/src/player/loop";
import { kv } from "@/native/src/seams/kv";
import { makeSessionStore, SESSION_MODE_KEY, SESSION_TARGET_KEY } from "@/native/src/player/sessionStore";

// ── fixtures ─────────────────────────────────────────────────────────────────
const BASE = 1_700_000_000_000;
const item = (id: string, title: string, createdAt: number, updatedAt = createdAt): Manifestation =>
  ({ id, title, hasAudio: true, createdAt, updatedAt, lines: [], voiceName: "", voiceId: "", want: "", firstName: "" });

/** Three recordings, newest first: a, b, c. Hero (most recently updated) is a unless overridden. */
function seedLibrary(opts: { heroId?: string } = {}) {
  const items = [item("a", "Alpha", BASE - 0), item("b", "Beta", BASE - 1), item("c", "Gamma", BASE - 2)];
  if (opts.heroId) items.forEach((m) => { if (m.id === opts.heroId) m.updatedAt = BASE + 10; });
  h.state.manifestations = items;
  h.state.uris = { a: "uri-a", b: "uri-b", c: "uri-c" };
  return items;
}

const ALL_URIS = ["uri-a", "uri-b", "uri-c"];
const recordingsIn = (srcs: string[]) => srcs.filter((s) => !s.startsWith("gap:"));
const distinct = (xs: string[]) => [...new Set(xs)].sort();

/** Let the pending promise chains (library load, audioUri, duration, prepare) settle. */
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

const press = async (r: ReactTestRenderer, label: string) => {
  const node = r.root.find((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === "function");
  expect(node.props.disabled, `"${label}" should be enabled`).not.toBe(true);
  await act(async () => { node.props.onPress(); });
  await settle();
};

const lastOpen = (): FakeSession => {
  expect(h.opens.length, "the audio engine was never asked to open a session").toBeGreaterThan(0);
  return h.opens[h.opens.length - 1] as FakeSession;
};

beforeEach(() => {
  h.opens.length = 0;
  h.kv.clear();
  focus.home = true;
  for (const k of Object.keys(h.durations)) delete h.durations[k];
  nowPlaying.stop();
  selectHome(""); // Home remembers its recording for as long as the app runs
});

let mounted: ReactTestRenderer | null = null;
afterEach(() => { mounted?.unmount(); mounted = null; });

// ── Home Play ────────────────────────────────────────────────────────────────
describe("#767 Home Play plays the full list", () => {
  it("until-stopped, loop toggle off: every recording once, from the hero, loop: false", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    expect(recordingsIn(s.srcs)[0]).toBe("uri-a");
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(s.o.loop).toBe(false);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", id: "all", itemId: "a", position: 1, total: 3 });
  });

  it("until-stopped, loop toggle all: every recording, looping", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "all");
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(s.o.loop).toBe(true);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", id: "all", total: 3 });
    expect(await finishPass(s)).toEqual(["a", "b", "c", "a"]);
  });

  it("no stored loop preference with several recordings: every recording (smart default)", async () => {
    seedLibrary();
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(nowPlaying.state().total).toBe(3);
  });

  it("hero mid-list: starts at the hero and still carries every recording", async () => {
    seedLibrary({ heroId: "b" });
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    expect(recordingsIn(s.srcs)[0]).toBe("uri-b");
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(nowPlaying.state()).toMatchObject({ itemId: "b", position: 1, total: 3 });
  });

  it("after the queue finished, Play starts the full list again (not a one-item resume)", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    await press(mounted, "Play");
    const first = lastOpen();
    await act(async () => { first.o.onState({ playing: false, index: first.srcs.length - 1, ended: true }); });
    await settle();
    expect(nowPlaying.state().status).toBe("idle");

    await press(mounted, "Play");
    const again = lastOpen();
    expect(again).not.toBe(first);
    expect(distinct(recordingsIn(again.srcs))).toEqual(ALL_URIS);
    expect(nowPlaying.state().total).toBe(3);
  });
});

// Drive the queue at the platform seam: finish each clip, then let the requested loop
// setting determine whether the engine plays the next clip, wraps to zero, or ends.
async function finishPass(s: FakeSession) {
  const heard = [nowPlaying.state().itemId];
  for (let index = 1; index <= s.srcs.length; index++) {
    await act(async () => {
      const atEnd = index === s.srcs.length;
      s.o.onState(atEnd && !s.o.loop
        ? { playing: false, index: index - 1, ended: true }
        : { playing: true, index: atEnd ? 0 : index, ended: false });
    });
    if (index % 2 === 0 && nowPlaying.state().status === "playing") {
      heard.push(nowPlaying.state().itemId);
    }
  }
  return heard;
}

async function remountWithRepeat(mode: "all" | "off") {
  await act(async () => { mounted?.unmount(); });
  h.kv.set(LOOP_KEY, mode);
  mounted = await mountHome();
  expect(mounted.root.findAllByProps({ testID: "loop-one-badge" })).toHaveLength(0);
  return mounted;
}

describe("#897 Home Play honors the displayed repeat mode after returning to Home", () => {
  it("Repeat All replaces the paused single-recording loop, skips unavailable audio and wraps in order", async () => {
    seedLibrary({ heroId: "b" });
    h.state.manifestations.splice(2, 0, item("missing", "Missing audio", BASE - 1.5));
    h.kv.set(LOOP_KEY, "one");
    mounted = await mountHome();
    await press(mounted, "Play");
    await press(mounted, "Pause");

    const home = await remountWithRepeat("all");
    await press(home, "Resume");
    expect(await finishPass(lastOpen())).toEqual(["b", "c", "a", "b"]);
  });

  it("Repeat One repeats the active recording with a 1 badge; Repeat Off then plays once and finishes", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "one");
    mounted = await mountHome();
    await press(mounted, "Play");
    expect(mounted.root.findAllByProps({ testID: "loop-one-badge" })[0]?.props.children).toBe("1");
    expect(await finishPass(lastOpen())).toEqual(["a", "a"]);
    await press(mounted, "Pause");

    const home = await remountWithRepeat("off");
    await press(home, "Resume");
    expect(await finishPass(lastOpen())).toEqual(["a", "b", "c"]);
    expect(nowPlaying.state()).toMatchObject({ status: "idle", note: "Finished." });
  });

  it("Home transport starts a looping pass when Repeat All replaces a paused one-pass playlist", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    await press(mounted, "Play");
    await press(mounted, "Pause");

    const home = await remountWithRepeat("all");
    await press(home, "Resume");
    expect(await finishPass(lastOpen())).toEqual(["a", "b", "c", "a"]);
    expect(nowPlaying.state().status).toBe("playing");
  });
});

it.each([
  { repeat: "all", final: false },
  { repeat: "all", final: true },
  { repeat: "one", final: false },
])("resumes $repeat after recording details saves Until stopped (final recording: $final)", async ({ repeat, final }) => {
  seedLibrary();
  h.kv.set(LOOP_KEY, repeat);
  h.kv.set(SESSION_MODE_KEY, "loops");
  h.kv.set(SESSION_TARGET_KEY, "2");
  const home = mounted = await mountHome();
  await press(home, "Play");
  const bounded = lastOpen();
  expect(bounded.o.loop).toBe(false);
  const index = final ? bounded.srcs.length - 1 : 0;
  await act(async () => bounded.o.onState({ playing: true, index, ended: false, progress: 0.5 }));
  await press(home, "Pause");

  const setHomeFocus = async (focused: boolean) => {
    focus.home = focused;
    await act(async () => home.update(React.createElement(HomeScreen)));
  };
  await setHomeFocus(false);
  // Recording details' Session tab saves through this same store, without starting playback.
  await makeSessionStore(kv).writeMode("until-stopped");
  await setHomeFocus(true);
  await settle();
  await press(home, "Resume");

  expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: final ? "c" : "a", progress: 0.5, loop: false });
  expect(lastOpen()).toBe(bounded);
  if (final) {
    await act(async () => bounded.o.onState({ playing: false, index, ended: true }));
  } else {
    await act(async () => bounded.o.onState({ playing: true, index: 1, ended: false }));
    expect(lastOpen()).toBe(bounded);
    await act(async () => bounded.o.onState({ playing: true, index: 2, ended: false }));
  }
  await settle();
  const infinite = lastOpen();
  expect(infinite.o.loop).toBe(true);
  expect(await finishPass(infinite)).toEqual(repeat === "one" ? ["a", "a"] :
    final ? ["a", "b", "c", "a"] : ["b", "c", "a", "b"]);
});

// ── Home Next / Previous ─────────────────────────────────────────────────────
describe("#767 Home Next and Previous play the full list", () => {
  it("Next: full queue starting at the recording after the hero", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    await press(mounted, "Next");

    const s = lastOpen();
    expect(recordingsIn(s.srcs)[0]).toBe("uri-b");
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "b", total: 3 });
  });

  it("Previous: full queue starting at the recording before the hero (wraps to the last)", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "all");
    mounted = await mountHome();
    await press(mounted, "Previous");

    const s = lastOpen();
    expect(recordingsIn(s.srcs)[0]).toBe("uri-c");
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(s.o.loop).toBe(true);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "c", total: 3 });
  });

  it("Next while playing replaces the session with another full queue", async () => {
    seedLibrary();
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    await press(mounted, "Play");
    const first = lastOpen();
    await press(mounted, "Next");

    const s = lastOpen();
    expect(s).not.toBe(first);
    expect(h.opens).toHaveLength(2);
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(nowPlaying.state().total).toBe(3);
  });
});

// ── Library Play all ─────────────────────────────────────────────────────────
describe("#767 Library Play all plays the full list", () => {
  it("/library now lands on Home (#763)", () => {
    let r!: ReactTestRenderer;
    act(() => { r = create(React.createElement(LibraryRedirect)); });
    expect(r.root.findByType("Redirect" as never).props.href).toBe("/");
    r.unmount();
  });

  it("stored session mode until-stopped: Home Play carries every recording, looping", async () => {
    seedLibrary();
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    expect(distinct(recordingsIn(s.srcs))).toEqual(ALL_URIS);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", id: "all", total: 3 });
  });
});

// ── Session modes: loops and fixed time ──────────────────────────────────────
describe("#767 session modes play the full list", () => {
  it("loops ×2: every recording in each pass, total 6, loop: false", async () => {
    seedLibrary();
    h.kv.set(SESSION_MODE_KEY, "loops");
    h.kv.set(SESSION_TARGET_KEY, "2");
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    const recs = recordingsIn(s.srcs);
    expect(recs).toEqual(["uri-a", "uri-b", "uri-c", "uri-a", "uri-b", "uri-c"]);
    expect(s.o.loop).toBe(false);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", id: "all", position: 1, total: 6 });
  });

  it("time 10 min with 60 s recordings: every recording, repeated while under the limit, loop: false", async () => {
    seedLibrary();
    h.durations["uri-a"] = 60; h.durations["uri-b"] = 60; h.durations["uri-c"] = 60;
    h.kv.set(SESSION_MODE_KEY, "time");
    h.kv.set(SESSION_TARGET_KEY, "10");
    mounted = await mountHome();
    await press(mounted, "Play");

    const s = lastOpen();
    const recs = recordingsIn(s.srcs);
    // 60 s + 4 s gap per step: 9 recordings end at 572 s < 600 s; a 10th would end at 636 s.
    expect(recs).toHaveLength(9);
    expect(distinct(recs)).toEqual(ALL_URIS);
    expect(s.o.loop).toBe(false);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", id: "all", total: 9 });
  });
});
