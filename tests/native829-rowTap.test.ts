// #829: a tap on a Home row plays the list from there; a chevron beside it opens the recording.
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
    session: "until-stopped",
    /** Audio lookups for these ids wait for their promise. */
    held: {} as Record<string, Promise<void> | undefined>,
  };
  const navigate = vi.fn();
  // The web seam frees the address a name held when the name is saved again.
  const names = new Map<string, string>();
  const revoked = new Set<string>();
  let copies = 0;
  const revokingKeep = async (name: string, src: string) => {
    const old = names.get(name);
    if (old) revoked.add(old);
    const url = `${src}#${++copies}`;
    names.set(name, url);
    return url;
  };
  return { revoked, revokingKeep, navigate, opens, audio, kv, libSubs, state, resetCount: () => { count = 0; } };
});

vi.mock("@/native/src/seams/audio", () => ({ audio: h.audio }));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    load: async () => ({ manifestations: h.state.manifestations }),
    audioUri: async (id: string) => { await h.state.held[id]; return h.state.uris[id] ?? null; },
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
    readMode: async () => h.state.session,
    readTarget: async () => 10,
    writeMode: vi.fn(),
    writeTarget: vi.fn(),
  }),
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    useRouter: () => ({ navigate: h.navigate, push: vi.fn() }),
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
// The real LibraryRow, drawn through a stand-in list that keeps the drag-end handler reachable.
vi.mock("@/native/src/ui/SortableList", async () => {
  const React = await import("react");
  return {
    SortableList: (p: { items: Array<{ id: string }>; renderRow: (m: unknown, i: number) => unknown; onDragEnd: unknown }) =>
      React.createElement("SortableList", { onDragEnd: p.onDragEnd }, ...p.items.map((m, i) => React.createElement(React.Fragment, { key: m.id }, p.renderRow(m, i) as never))),
  };
});
vi.mock("@/native/src/ui/CurrentLinePanel", async () => (await import("./helpers/native-screen-mocks")).currentLinePanelMock);

import HomeScreen from "@/native/app/(tabs)/index";
import { nowPlaying, playAll } from "@/native/src/player/nowPlayingStore";
import { LOOP_KEY } from "@/native/src/player/loop";
import { ORDER_KEY } from "@/native/src/player/playlistOrder";

const BASE = 1_700_000_000_000;
const item = (id: string, createdAt: number): Manifestation =>
  ({ id, title: id.toUpperCase(), hasAudio: true, createdAt, updatedAt: createdAt, lines: [], voiceName: "", voiceId: "", want: "", firstName: "" });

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
const control = (r: ReactTestRenderer, label: string) =>
  r.root.find((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === "function");
const press = async (r: ReactTestRenderer, label: string) => {
  await act(async () => { control(r, label).props.onPress(); });
  await settle();
};
const lastOpen = () => h.opens[h.opens.length - 1];
const recordings = () => lastOpen().srcs.filter((s) => !s.startsWith("gap:"));

beforeEach(() => {
  h.opens.length = 0;
  h.resetCount();
  h.kv.clear();
  h.libSubs.clear();
  h.navigate.mockReset();
  h.state.session = "until-stopped";
  h.state.held = {};
  h.revoked.clear();
  h.audio.keep = async (_name: string, src: string) => src;
  nowPlaying.stop();
  playAll.reset();
});
afterEach(() => { mounted?.unmount(); mounted = null; });

describe("#829 (a) tapping a row plays the list from that recording", () => {
  it("all: starts at the tapped row and loops the whole list", async () => {
    seedLibrary(["a", "b", "c"]);
    const r = await mountHome();
    await press(r, "B");
    expect(recordings()).toEqual(["uri-b", "uri-c", "uri-a"]);
    expect(lastOpen().o.loop).toBe(true);
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "b" });
    expect(h.navigate).not.toHaveBeenCalled();

    const session = lastOpen();
    await act(async () => {
      session.o.onState({ playing: true, index: session.srcs.indexOf("uri-c"), ended: false });
    });
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "c" });
    expect(control(r, "C, Playing")).toBeDefined();
    expect(h.opens).toHaveLength(1);
  });

  it("off: starts at the tapped row and stops after one pass", async () => {
    seedLibrary(["a", "b", "c"]);
    h.kv.set(LOOP_KEY, "off");
    const r = await mountHome();
    await press(r, "C");
    expect(recordings()).toEqual(["uri-c", "uri-a", "uri-b"]);
    expect(lastOpen().o.loop).toBe(false);
  });

  it("one: repeats the tapped recording", async () => {
    seedLibrary(["a", "b", "c"]);
    h.kv.set(LOOP_KEY, "one");
    const r = await mountHome();
    await press(r, "B");
    expect(recordings()).toEqual(["uri-b"]);
    expect(lastOpen().o.loop).toBe(true);
  });

  it("tapping the row already playing does not restart it; a paused one resumes", async () => {
    seedLibrary(["a", "b"]);
    const r = await mountHome();
    await press(r, "B");
    await press(r, "B, Playing");
    await act(async () => { nowPlaying.pause(); });
    await press(r, "B, Paused");
    expect(h.opens).toHaveLength(1);
    expect(nowPlaying.state().status).toBe("playing");
  });

  it("a row with no audio opens its details, since there is nothing to play", async () => {
    seedLibrary(["a", "b"]);
    h.state.manifestations[1] = { ...h.state.manifestations[1], hasAudio: false };
    const r = await mountHome();
    await press(r, "B");
    expect(h.opens).toHaveLength(0);
    expect(h.navigate).toHaveBeenCalledWith("/library/b");

    h.navigate.mockClear();
    const chevrons = r.root.findAll((n) => n.props.accessibilityLabel === "Open details" && typeof n.props.onPress === "function");
    expect(chevrons).toHaveLength(2);
    expect(chevrons[1].props.accessibilityHint).toBe("Opens B");
    await act(async () => { chevrons[1].props.onPress(); });
    expect(h.navigate).toHaveBeenCalledWith("/library/b");
    expect(h.opens).toHaveLength(0);
  });
});

describe("#829 (b) a separate chevron opens the recording", () => {
  it("navigates to that recording and plays nothing", async () => {
    seedLibrary(["a", "b"]);
    const r = await mountHome();
    const chevrons = r.root.findAll((n) => n.props.accessibilityLabel === "Open details" && typeof n.props.onPress === "function");
    expect(chevrons).toHaveLength(2);
    await act(async () => { chevrons[1].props.onPress(); });
    expect(h.navigate).toHaveBeenCalledWith("/library/b");
    expect(h.opens).toHaveLength(0);
  });
});

describe("#829 (d) reorder and swipe still work", () => {
  it("a tap follows the dragged order", async () => {
    seedLibrary(["a", "b", "c"]);
    const r = await mountHome();
    const list = r.root.find((n) => (n.type as unknown) === "SortableList");
    await act(async () => {
      list.props.onDragEnd({ order: (arr: Manifestation[]) => [arr[2], arr[0], arr[1]] });
    });
    await settle();
    // After reorder [c,a,b], A is at index 1 (prev=c) so the playlist must start
    // from A, not from C. itemId alone cannot distinguish the two orderings.
    await press(r, "A");
    expect(recordings()).toEqual(["uri-a", "uri-b", "uri-c"]);
    expect(h.kv.size).toBeGreaterThan(0);
  });

  it("swiping the player card still moves to the next recording", async () => {
    seedLibrary(["a", "b"]);
    const r = await mountHome();
    const card = r.root.find((n) => typeof n.props.onPanResponderRelease === "function");
    await act(async () => { card.props.onPanResponderRelease({}, { dx: -100, dy: 0 }); });
    await settle();
    expect(nowPlaying.state().status).toBe("playing");
  });
});

describe("#829 (e) both controls are labelled", () => {
  it("row and chevron are separate buttons with their own words", async () => {
    seedLibrary(["a"]);
    const r = await mountHome();
    expect(control(r, "A").props).toMatchObject({ accessibilityRole: "button", accessibilityHint: "Plays the list from this recording" });
    expect(control(r, "Open details").props.accessibilityRole).toBe("button");
  });
});

describe("#831 review: session-limited row playback", () => {
  for (const mode of ["loops", "time"]) {
    for (const loop of ["all", "off"]) {
      it(`${mode} / ${loop}: a later row, then the first, plays each from its own row`, async () => {
        seedLibrary(["a", "b", "c"]);
        h.state.session = mode;
        h.kv.set(LOOP_KEY, loop);
        h.audio.keep = h.revokingKeep;
        const r = await mountHome();
        for (const [row, first] of [["B", "uri-b"], ["A", "uri-a"], ["C", "uri-c"]]) {
          await press(r, row);
          expect(recordings()[0].split("#")[0]).toBe(first);
          expect(lastOpen().srcs.filter((u) => h.revoked.has(u)), `${row} plays freed audio`).toEqual([]);
        }
      });
    }
  }
});

describe("#831 review: the latest tap wins", () => {
  it("a slow lookup for an earlier row does not replace a later one", async () => {
    seedLibrary(["a", "b"]);
    h.kv.set(LOOP_KEY, "one");
    const r = await mountHome();
    let release!: () => void;
    h.state.held.a = new Promise<void>((res) => (release = res));
    await press(r, "A");
    await press(r, "B");
    await act(async () => { release(); });
    await settle();
    expect(nowPlaying.state().itemId).toBe("b");
    expect(recordings()).toEqual(["uri-b"]);
  });
});

describe("#831 review: the start comes from the saved order", () => {
  for (const mode of ["until-stopped", "loops", "time"]) {
    it(`${mode}: a saved order newer than the screen still starts at the tapped row`, async () => {
      seedLibrary(["a", "b", "c"]);
      h.state.session = mode;
      const r = await mountHome();
      h.kv.set(ORDER_KEY, JSON.stringify(["a", "c", "b"]));
      await press(r, "C");
      expect(recordings()[0]).toBe("uri-c");
    });
  }

  it("a tapped recording that has left the library does not start the list from the top", async () => {
    seedLibrary(["a", "b"]);
    const r = await mountHome();
    h.state.manifestations = h.state.manifestations.slice(0, 1);
    await press(r, "B");
    expect(h.opens).toHaveLength(0);
    expect(nowPlaying.state().status).toBe("idle");
  });
});

describe("#831 review: a paused row", () => {
  it("resumes when no settings changed while paused", async () => {
    seedLibrary(["a", "b"]);
    h.kv.set(LOOP_KEY, "one");
    const r = await mountHome();
    await press(r, "B");
    await act(async () => { nowPlaying.pause(); });
    await press(r, "B, Paused");
    expect(h.opens).toHaveLength(1);
    expect(nowPlaying.state().status).toBe("playing");
  });

  it("applies new loop mode when cycleLoop ran while paused and retarget did not apply", async () => {
    seedLibrary(["a", "b"]);
    h.kv.set(LOOP_KEY, "one");
    const r = await mountHome();
    await press(r, "B");
    await act(async () => { nowPlaying.pause(); });
    // Cycle "one" → "off"; fake session has no requeue so retarget returns false,
    // setting shouldRebuildOnResumeRef. Tapping the row must rebuild, not resume stale.
    await act(async () => { control(r, "Loops").props.onPress(); });
    await settle();
    await press(r, "B, Paused");
    expect(h.opens).toHaveLength(2);
    expect(nowPlaying.state().status).toBe("playing");
    expect(recordings()[0]).toBe("uri-b");
    expect(lastOpen().o.loop).toBe(false);
  });
});

describe("#831 review: the chevron is an icon", () => {
  it("draws no text character", async () => {
    seedLibrary(["a"]);
    const r = await mountHome();
    const chevron = control(r, "Open details");
    expect(chevron.findAll((n) => (n.type as unknown) === "Text")).toHaveLength(0);
  });
});

describe("#831 review: buildSessionJob path (non-until-stopped sessions)", () => {
  it("loops session: tapping a mid-list row starts the playlist from that recording", async () => {
    seedLibrary(["a", "b", "c"]);
    h.state.session = "loops";
    const r = await mountHome();
    await press(r, "B");
    expect(recordings()[0]).toBe("uri-b");
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "b" });
  });

  it("loops session, off mode: tapping a row starts the playlist from that recording without looping", async () => {
    seedLibrary(["a", "b", "c"]);
    h.state.session = "loops";
    h.kv.set(LOOP_KEY, "off");
    const r = await mountHome();
    await press(r, "B");
    expect(recordings()[0]).toBe("uri-b");
    expect(lastOpen().o.loop).toBe(false);
  });

  it("time session: tapping a mid-list row starts the playlist from that recording", async () => {
    seedLibrary(["a", "b", "c"]);
    h.state.session = "time";
    const r = await mountHome();
    await press(r, "C");
    expect(recordings()[0]).toBe("uri-c");
    expect(nowPlaying.state()).toMatchObject({ status: "playing", itemId: "c" });
  });

  it("loops session: tapping a recording not in the list does nothing", async () => {
    seedLibrary(["a", "b"]);
    h.state.session = "loops";
    const r = await mountHome();
    h.state.manifestations = h.state.manifestations.slice(0, 1);
    await press(r, "B");
    expect(h.opens).toHaveLength(0);
    expect(nowPlaying.state().status).toBe("idle");
  });
});
