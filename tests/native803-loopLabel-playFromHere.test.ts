// Issue #803: Home loop label + "Play the list from here" on the recording screen.
//
// Part 1 — The loop icon on Home has no visible label. A new user does not know what ↺ does
// or what state it is in. After this change, a text label reads "Repeat: off" or "Repeat: all"
// next to the glyph.
//
// Part 2 — playAll.jobStartingAt(itemId) starts the full playlist from a specific recording,
// so the library detail screen can offer a "Play the list from here" button.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Manifestation } from "@/lib/library/model";

// ── Home screen test harness (same as native767-loopOne) ──────────────────────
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
  return { opens, audio, kv, libSubs, state };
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
import { makePlayAll } from "@/native/src/player/playAll";

const BASE = 1_700_000_000_000;
const item = (id: string, title: string, createdAt: number): Manifestation =>
  ({ id, title, hasAudio: true, createdAt, updatedAt: createdAt, lines: [], voiceName: "", voiceId: "", want: "", firstName: "" });

function seedLibrary(ids: string[]) {
  h.state.manifestations = ids.map((id, i) => item(id, id.toUpperCase(), BASE - i));
  h.state.uris = Object.fromEntries(ids.map((id) => [id, `uri-${id}`]));
}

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
const findByTestID = (r: ReactTestRenderer, id: string) =>
  r.root.findAll((n) => n.props.testID === id);
const findByLabel = (r: ReactTestRenderer, label: string) =>
  r.root.find((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === "function");
const press = async (r: ReactTestRenderer, label: string) => {
  const node = findByLabel(r, label);
  expect(node.props.disabled, `"${label}" should be enabled`).not.toBe(true);
  await act(async () => { node.props.onPress(); });
  await settle();
};

beforeEach(() => {
  h.opens.length = 0;
  h.kv.clear();
  h.libSubs.clear();
  nowPlaying.stop();
  playAll.reset();
});
let mounted: ReactTestRenderer | null = null;
afterEach(() => { mounted?.unmount(); mounted = null; });

// ── Part 1: Home loop label ─────────────────────────────────────────────────

describe("#803 Home loop label is visible", () => {
  it("shows 'Repeat: all' when loop mode is all (default)", async () => {
    seedLibrary(["a", "b", "c"]);
    mounted = await mountHome();
    const labels = findByTestID(mounted, "loop-label");
    expect(labels.length).toBeGreaterThan(0);
    expect(labels[0].props.children).toBe("Repeat: all");
  });

  it("shows 'Repeat: one' after cycling from all → one (#812)", async () => {
    seedLibrary(["a", "b", "c"]);
    mounted = await mountHome();
    // Default is "all"; press once to go to "one" (off → all → one cycle)
    await press(mounted, "Repeat: all");
    const labels = findByTestID(mounted, "loop-label");
    expect(labels.length).toBeGreaterThan(0);
    expect(labels[0].props.children).toBe("Repeat: one");
  });

  it("cycles back to 'Repeat: all' after off → all", async () => {
    seedLibrary(["a", "b"]);
    h.kv.set(LOOP_KEY, "off");
    mounted = await mountHome();
    const labelsBefore = findByTestID(mounted, "loop-label");
    expect(labelsBefore[0].props.children).toBe("Repeat: off");

    await press(mounted, "Repeat: off");
    const labelsAfter = findByTestID(mounted, "loop-label");
    expect(labelsAfter[0].props.children).toBe("Repeat: all");
  });
});

// ── Part 2: playAll.jobStartingAt ───────────────────────────────────────────

const items3 = [
  { id: "r1", src: "r1.wav", title: "R1" },
  { id: "r2", src: "r2.wav", title: "R2" },
  { id: "r3", src: "r3.wav", title: "R3" },
];

function makePA(items: typeof items3) {
  return makePlayAll({
    save: async (name) => `gap:${name}`,
    load: async () => items,
    bell: async () => false,
    duration: async () => 60,
    music: false,
  });
}

describe("#803 playAll.jobStartingAt starts the playlist from a specific recording", () => {
  it("starts at the named item, not the one after it", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("r2").prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).itemId).toBe("r2");
    expect(p!.at(0).total).toBe(3);
  });

  it("starts at the first item when id is the first in the list", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("r1").prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).itemId).toBe("r1");
  });

  it("falls back to the first item when id is not found", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("nonexistent").prepare();
    expect(p).not.toBeNull();
    expect(p!.at(0).itemId).toBe("r1");
  });

  it("sets loop: true so the playlist repeats", async () => {
    const pa = makePA(items3);
    const p = await pa.jobStartingAt("r2").prepare();
    expect(p!.loop).toBe(true);
  });

  it("evicts stale Home cache when a per-item build completes", async () => {
    const saves: string[] = [];
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => items3,
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Warm the Home cache.
    await pa.prepare();

    // Per-item build rewrites shared blobs; Home cache must be evicted.
    await pa.jobStartingAt("r2").prepare();

    // Re-preparing Home must trigger a fresh d.save (stale blob URLs must not be reused).
    saves.length = 0;
    await pa.prepare();
    expect(saves.length).toBeGreaterThan(0);
  });

  it("evicts per-item cache when Home rebuild completes", async () => {
    const saves: string[] = [];
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => items3,
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Warm the per-item cache.
    await pa.jobStartingAt("r2").prepare();

    // Home rebuild rewrites shared blobs; per-item cache must be evicted.
    await pa.prepare();

    // Re-preparing r2 must trigger a fresh d.save (stale blob URLs must not be reused).
    saves.length = 0;
    await pa.jobStartingAt("r2").prepare();
    expect(saves.length).toBeGreaterThan(0);
  });

  it("evicts stale per-item cache when a second recording is prepared", async () => {
    const saves: string[] = [];
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => items3,
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Prepare r2 — warms the cache for r2.
    await pa.jobStartingAt("r2").prepare();

    // Prepare r3 — buildFrom overwrites shared blob names; r2's cache must be evicted.
    await pa.jobStartingAt("r3").prepare();

    // Re-preparing r2 must trigger a fresh d.save (not reuse the now-stale entry).
    saves.length = 0;
    await pa.jobStartingAt("r2").prepare();
    expect(saves.length).toBeGreaterThan(0);
  });

  it("preserves an in-flight prepareFrom entry when a concurrent entry resolves first", async () => {
    const saves: string[] = [];
    let loadCount = 0;
    let resolveR2: ((items: typeof items3) => void) | null = null;
    const pa = makePlayAll({
      save: async (name) => { saves.push(name); return `blob:${name}`; },
      load: async () => {
        loadCount++;
        if (loadCount === 1) {
          // First call (r2) — block until released.
          return new Promise<typeof items3>((resolve) => { resolveR2 = resolve; });
        }
        return items3;
      },
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Start r2 preparation (blocks on d.load).
    const r2Promise = pa.jobStartingAt("r2").prepare();

    // Start r3 preparation (d.load resolves immediately) and let it complete.
    await pa.jobStartingAt("r3").prepare();

    // r3 is done; r2 is still in-flight. The in-flight r2 entry must not have been evicted.
    // Release r2's d.load.
    resolveR2!(items3);
    const r2Result = await r2Promise;
    expect(r2Result).not.toBeNull();

    // r2 resolved and its cache entry is still in readyFrom (not evicted by r3).
    // Re-preparing r2 must use the cache — no new d.save calls.
    saves.length = 0;
    await pa.jobStartingAt("r2").prepare();
    expect(saves.length).toBe(0);
  });

  it("returns null when reset fires while d.load is in flight", async () => {
    let resolveLoad: ((items: typeof items3) => void) | null = null;
    const pa = makePlayAll({
      save: async (name) => `blob:${name}`,
      load: async () => new Promise<typeof items3>((resolve) => { resolveLoad = resolve; }),
      bell: async () => false,
      duration: async () => 60,
      music: false,
    });

    // Start prepare (blocks on d.load).
    const p = pa.jobStartingAt("r2").prepare();

    // Reset while d.load is in flight — simulates a library change mid-load.
    pa.reset();

    // Resolve d.load with valid items (mine !== gen after reset, so result must be null).
    resolveLoad!(items3);
    expect(await p).toBeNull();
  });

  it("prepare() fires subscribers after clearing the per-item cache", async () => {
    const pa = makePA(items3);

    // Warm the per-item cache for r2.
    await pa.jobStartingAt("r2").prepare();

    let notified = 0;
    pa.subscribe(() => { notified++; });

    // Home rebuild clears readyFrom and must notify subscribers so detail screens re-arm.
    await pa.prepare();

    expect(notified).toBeGreaterThan(0);
  });
});
