// #163: background music under a loop. The choice and its levels come from the web app (lib/music.ts);
// the seam plays the music as a second looping player that follows the voice session.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Made } from "@/lib/create";
import { DEFAULT_MUSIC_VOLUME, DUCK_GAIN, musicGain } from "@/lib/music";
import { MUSIC_KEY, MUSIC_VOLUME_KEY, bindMusic, makeMusicStore, musicEnabled, musicFor, parseMusic, parseVolume } from "@/native/src/player/music";
import type { KV } from "@/native/src/seams/kv.types";
import type { PlayState } from "@/native/src/seams/types";

type Fn = ReturnType<typeof vi.fn>;
const h = vi.hoisted(() => ({
  lists: [] as Array<{ sources: string[]; opts: { loop?: string }; emit(s: Record<string, unknown>): void; play: Fn; pause: Fn; destroy: Fn; setActiveForLockScreen: Fn }>,
  beds: [] as Array<{ src: unknown; loop: boolean; volume: number; play: Fn; pause: Fn; remove: Fn; fade: Fn; fadePause: Fn; fadeResume: Fn }>,
}));
vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(async () => undefined),
  createAudioPlayer: (src: unknown) => {
    const bed = { src, loop: false, volume: 1, play: vi.fn(), pause: vi.fn(), remove: vi.fn(), fade: vi.fn(), fadePause: vi.fn(), fadeResume: vi.fn() };
    h.beds.push(bed);
    return bed;
  },
  createAudioPlaylist: (opts: { sources: string[]; loop?: string }) => {
    let l: (s: Record<string, unknown>) => void = () => undefined;
    const list = {
      sources: opts.sources, opts, currentIndex: 0, play: vi.fn(), pause: vi.fn(), destroy: vi.fn(), setActiveForLockScreen: vi.fn(), clearLockScreenControls: vi.fn(),
      addListener: (_e: string, f: typeof l) => ((l = f), { remove: vi.fn() }),
      emit: (s: Record<string, unknown>) => l({ isLoaded: true, currentIndex: 0, trackCount: opts.sources.length, didJustFinish: false, duration: 10, currentTime: 1, ...s }),
    };
    h.lists.push(list);
    return list;
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "/cache" },
  File: class {
    exists = false;
    uri: string;
    constructor(_d: string, name: string) {
      this.uri = `file:///cache/${name}`;
    }
    create() {}
    delete() {}
    write() {}
  },
}));
import { play as playCreate } from "@/native/src/create/playback";
import { audio } from "@/native/src/seams/audio.native";
import { musicPlayer } from "@/native/src/seams/music.native";

const memory = (seed: Record<string, string> = {}, refuse = false): KV & { data: Record<string, string> } => {
  const data = { ...seed };
  return { data, get: async (k) => data[k] ?? null, set: async (k, v) => (refuse ? false : ((data[k] = v), true)), remove: async (k) => void delete data[k] };
};
const state = (index: number, over: Partial<PlayState> = {}): Record<string, unknown> => ({ currentIndex: index, ...over });

const tick = () => new Promise((r) => setTimeout(r, 0));
const track = (id: "night-tide" | "morning-light" | "rise", volume = 0.3) => ({ id, src: `${id}.mp3`, volume });

beforeEach(() => {
  // The music player is shared, as in the app: end any session left open and clear its choice.
  audio.open(["reset"], { title: "reset", onState: () => undefined }).stop();
  musicPlayer.setTarget(undefined);
  h.lists.length = 0;
  h.beds.length = 0;
});

describe("the music choice (acceptance 4)", () => {
  it("is Off at the web's default volume when nothing is stored", async () => {
    expect(await makeMusicStore(memory()).read()).toEqual({ choice: "none", volume: DEFAULT_MUSIC_VOLUME });
  });

  it("reads back a track and a volume, under the web's storage keys", async () => {
    const kv = memory();
    const store = makeMusicStore(kv);
    expect(await store.write({ choice: "night-tide", volume: 0.3 })).toBe(true);
    expect([MUSIC_KEY, MUSIC_VOLUME_KEY]).toEqual(["nv_music", "nv_music_volume"]);
    expect(kv.data).toEqual({ nv_music: "night-tide", nv_music_volume: "0.3" });
    expect(await makeMusicStore(kv).read()).toEqual({ choice: "night-tide", volume: 0.3 });
  });

  it("reads anything unknown as Off and an out-of-range volume as the default or the nearest end, and a refused write is false", async () => {
    expect([parseMusic("jazz"), parseMusic(null), parseMusic("rise"), parseMusic("none")]).toEqual(["none", "none", "rise", "none"]);
    expect([parseVolume("abc"), parseVolume(null), parseVolume("2"), parseVolume("-1"), parseVolume("0.25")]).toEqual([DEFAULT_MUSIC_VOLUME, DEFAULT_MUSIC_VOLUME, 1, 0, 0.25]);
    expect(await makeMusicStore(memory({}, true)).write({ choice: "rise" })).toBe(false);
  });

  it("tells subscribers after a write", async () => {
    const store = makeMusicStore(memory());
    const seen = vi.fn();
    store.subscribe(seen);
    await store.write({ volume: 0.5 });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("reads back the last choice made, however fast the taps came (#184)", async () => {
    const store = makeMusicStore(memory());
    const writes = [store.write({ choice: "night-tide" }), store.write({ choice: "rise" }), store.write({ choice: "none" })];
    expect(await store.read()).toEqual({ choice: "none", volume: DEFAULT_MUSIC_VOLUME });
    await Promise.all(writes);
    expect((await store.read()).choice).toBe("none");
  });

  it("keeps the other half when one is written", async () => {
    const store = makeMusicStore(memory({ nv_music: "rise", nv_music_volume: "0.2" }));
    await store.write({ volume: 0.4 });
    expect(await store.read()).toEqual({ choice: "rise", volume: 0.4 });
  });
});

describe("the music for a session (acceptance 1)", () => {
  const src = (id: string) => `${id}.mp3`;
  it("is nothing when the feature is off, or the choice is Off", () => {
    expect(musicFor({ choice: "rise", volume: 0.6 }, false, src)).toBeUndefined();
    expect(musicFor({ choice: "none", volume: 0.6 }, true, src)).toBeUndefined();
  });
  it("is the track at the web's level under the voice: the slider's gain at the dip under speech", () => {
    expect(musicFor({ choice: "rise", volume: 0.6 }, true, src)).toEqual({ id: "rise", src: "rise.mp3", volume: musicGain(0.6) * DUCK_GAIN });
    expect(musicFor({ choice: "rise", volume: 0 }, true, src)).toBeUndefined();
  });
  it("is on only when the build says so, and not by default", () => {
    expect([musicEnabled("1"), musicEnabled(undefined), musicEnabled("0"), musicEnabled("true")]).toEqual([true, false, false, false]);
  });
});

// "the phone seam" tests (acceptance 2, 3, 5) have been removed in PR2.
// Music is no longer driven by voice session events; nowPlaying owns the lifecycle.
// Equivalent coverage is in nativeMusicContinuous.test.ts (AT-1 describe block).

describe("the choice reaches the player at once, through the store (#184)", () => {
  it("bindMusic connects store to setTarget and unsubscribes on off()", async () => {
    const store = makeMusicStore(memory());
    const spy = vi.fn();
    const off = bindMusic(store, spy, true, (id) => `${id}.mp3`);
    await store.write({ choice: "night-tide", volume: 0.5 });
    expect(spy).toHaveBeenCalled();
    const n = spy.mock.calls.length;
    off();
    await store.write({ choice: "rise" });
    expect(spy.mock.calls.length).toBe(n); // unsubscribed
  });

  it("does not call setTarget when the build has music off", async () => {
    const store = makeMusicStore(memory({ nv_music: "rise" }));
    const spy = vi.fn();
    const off = bindMusic(store, spy, false, (id) => `${id}.mp3`);
    await store.write({ choice: "rise" });
    expect(spy).not.toHaveBeenCalled();
    off();
  });
});

describe("the web seam", () => {
  class FakeAudio {
    static all: FakeAudio[] = [];
    src = ""; loop = false; volume = 1; currentTime = 0; duration = Number.NaN; ended = false;
    onplay: (() => void) | null = null; onpause: (() => void) | null = null;
    onended: (() => void) | null = null; onerror: (() => void) | null = null;
    ontimeupdate: (() => void) | null = null; onloadeddata: (() => void) | null = null;
    oncanplay: (() => void) | null = null; onplaying: (() => void) | null = null;
    play = vi.fn(async () => this.onplay?.());
    pause = vi.fn(); removeAttribute = vi.fn();
    constructor() { FakeAudio.all.push(this); }
  }
  beforeEach(() => {
    FakeAudio.all.length = 0;
    (globalThis as { Audio?: unknown }).Audio = FakeAudio;
  });

  // After PR2, audio.web.ts creates one element (the voice) and no music element.
  it("creates one element for the voice — music bed removed from web seam (PR2)", async () => {
    vi.resetModules();
    const { audio: web } = await import("@/native/src/seams/audio.web");
    web.open(["a"], { title: "t", onState: () => undefined });
    await tick();
    expect(FakeAudio.all).toHaveLength(1);
  });
});

describe("the Create recording step loops and carries music (acceptance 2)", () => {
  const rec = { audio: new ArrayBuffer(8), mime: "audio/mpeg", voiceId: "v", voiceName: "Voice", starts: [0, 0.5] };
  const made: Made = { lines: ["a", "b"], title: "Calm", note: "", recording: rec };
  const events = () => ({ onLine: vi.fn(), onEnd: vi.fn(), onError: vi.fn(), onPlaying: vi.fn() });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("without loop is as before: one clip, no loop", async () => {
    playCreate(made, events());
    await tick();
    expect(h.lists[0].sources).toHaveLength(1);
    expect(h.lists[0].opts.loop).toBe("none");
  });

  it("with loop plays the recording then a pause, on repeat, and never ends; the lines follow only the recording", async () => {
    const ev = events();
    playCreate(made, ev, { loop: true });
    await tick();
    expect(h.lists[0].sources).toHaveLength(2);
    expect(h.lists[0].opts.loop).toBe("all");
    h.lists[0].emit(state(0, { playing: true, currentTime: 5, duration: 10 }));
    expect(ev.onLine).toHaveBeenCalledTimes(1);
    h.lists[0].emit(state(1, { playing: true, currentTime: 0.5, duration: 1.8, didJustFinish: false }));
    h.lists[0].emit(state(1, { playing: true, didJustFinish: true }));
    expect(ev.onLine).toHaveBeenCalledTimes(1);
    expect(ev.onEnd).not.toHaveBeenCalled();
  });

  // Create flow music (opts.music=true) is deferred to a future PR; playback.ts no longer passes
  // music to audio.open(). These tests have been removed in PR2.
});

describe("the TestFlight build turns music on (#163)", () => {
  it("sets EXPO_PUBLIC_MUSIC=1 in the production profile, which musicEnabled reads as on", async () => {
    const { readFileSync } = await import("node:fs");
    const eas = JSON.parse(readFileSync("native/eas.json", "utf8")) as { build: { production: { env?: Record<string, string> } } };
    expect(musicEnabled(eas.build.production.env?.EXPO_PUBLIC_MUSIC)).toBe(true);
  });
});
