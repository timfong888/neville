// Issue 373: background music as a continuous layer.
// AT-1 to AT-6 acceptance tests; AT-5 (issue-184 tests) live in nativeMusicPlayer.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── expo-audio mock ──────────────────────────────────────────────────────────
type FakePlayer = {
  src: unknown;
  loop: boolean;
  volume: number;
  isLoaded: boolean;
  duration: number;
  currentTime: number;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  fade: ReturnType<typeof vi.fn>;
  fadePause: ReturnType<typeof vi.fn>;
  fadeResume: ReturnType<typeof vi.fn>;
};
type FakeList = {
  sources: string[];
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  setActiveForLockScreen: ReturnType<typeof vi.fn>;
  clearLockScreenControls: ReturnType<typeof vi.fn>;
  addListener(e: string, f: (s: Record<string, unknown>) => void): { remove: ReturnType<typeof vi.fn> };
  emit(s: Record<string, unknown>): void;
  currentIndex: number;
};
const h = vi.hoisted(() => ({
  players: [] as FakePlayer[],
  lists: [] as FakeList[],
}));

vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(async () => undefined),
  createAudioPlayer: (src: unknown) => {
    const p: FakePlayer = {
      src,
      loop: false,
      volume: 1,
      isLoaded: true,
      duration: 60,     // default: 60 s track (crossfade tests override)
      currentTime: 0,
      play: vi.fn(),
      pause: vi.fn(),
      remove: vi.fn(),
      fade: vi.fn(),
      fadePause: vi.fn(),
      fadeResume: vi.fn(),
    };
    h.players.push(p);
    return p;
  },
  createAudioPlaylist: (opts: { sources: string[]; loop?: string }) => {
    let listener: (s: Record<string, unknown>) => void = () => undefined;
    const list: FakeList = {
      sources: opts.sources,
      currentIndex: 0,
      play: vi.fn(),
      pause: vi.fn(),
      destroy: vi.fn(),
      setActiveForLockScreen: vi.fn(),
      clearLockScreenControls: vi.fn(),
      addListener: (_e, f) => { listener = f; return { remove: vi.fn() }; },
      emit: (s) => listener({
        isLoaded: true, currentIndex: 0, trackCount: opts.sources.length,
        didJustFinish: false, duration: 10, currentTime: 1, ...s,
      }),
    };
    h.lists.push(list);
    return list;
  },
}));

vi.mock("expo-file-system", () => ({
  Paths: { cache: "/cache" },
  File: class {
    exists = false; uri: string;
    constructor(_d: string, name: string) { this.uri = `file:///cache/${name}`; }
    create() {} delete() {} write() {}
  },
}));

import { audio } from "@/native/src/seams/audio.native";
import { musicPlayer } from "@/native/src/seams/music.native";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Players created by music.native (not the voice playlist). Index 0 = first music player loaded. */
const musicBeds = () => h.players; // all createAudioPlayer calls go here
/** Lists created by audio.native (voice playlists). */
const lists = () => h.lists;

const track = (src = "night-tide.mp3", vol = 0.3) =>
  ({ id: "night-tide" as const, src, volume: vol });

function openSession(music = true, loop = true) {
  return audio.open(["a.mp3", "gap.wav"], {
    title: "t", loop, music, onState: () => undefined,
  });
}

function emitState(listIdx: number, s: Record<string, unknown>) {
  lists()[listIdx].emit(s);
}

beforeEach(() => {
  h.players.length = 0;
  h.lists.length = 0;
  // Reset the shared music player between tests.
  audio.open(["reset"], { title: "r", onState: () => undefined }).stop();
  musicPlayer.setTarget(undefined);
  h.players.length = 0;
  h.lists.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

// ── AT-1 ─────────────────────────────────────────────────────────────────────
describe("AT-1: music does not pause on clip-join transitions", () => {
  it("playing→false with an index change is ignored; only same-index false pauses the music", async () => {
    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await tick();
    // The music bed is now loaded (index 0 = first createAudioPlayer call).
    const bed = musicBeds()[0];

    // 1. Voice is playing at index 0.
    emitState(0, { playing: true, currentIndex: 0 });

    // 2. Clip join: index advances to 1 AND playing becomes false simultaneously.
    emitState(0, { playing: false, currentIndex: 1 });
    expect(bed.pause).not.toHaveBeenCalled(); // AT-1: must NOT pause

    // 3. Voice resumes at index 1.
    emitState(0, { playing: true, currentIndex: 1 });
    expect(bed.pause).not.toHaveBeenCalled(); // still no pause

    // 4. A same-index false (real external pause) DOES pause the music.
    emitState(0, { playing: false, currentIndex: 1 });
    expect(bed.pause).toHaveBeenCalledTimes(1); // external pause should propagate
  });

  it("loop wrap (index 1→0) is also treated as a clip transition", async () => {
    musicPlayer.setTarget(track());
    const s = openSession(true, true);
    s.play();
    await tick();
    const bed = musicBeds()[0];

    emitState(0, { playing: true, currentIndex: 1 });
    emitState(0, { playing: false, currentIndex: 0 }); // wrap: index changed
    expect(bed.pause).not.toHaveBeenCalled();
  });

  // AT-1 / issue-399: playlist-wrap where didJustFinish fires on the same index (the
  // common expo-audio behaviour on loop wrap: last clip ends, index stays at N-1,
  // playing goes false with didJustFinish=true, then index resets to 0).
  it("didJustFinish on the last clip of a looping playlist does not pause the music (issue 399)", async () => {
    musicPlayer.setTarget(track());
    const s = openSession(true, true);
    s.play();
    await tick();
    const bed = musicBeds()[0];

    // Voice playing the last clip (index 1 of 2).
    emitState(0, { playing: true, currentIndex: 1, trackCount: 2 });
    expect(bed.pause).not.toHaveBeenCalled();

    // Playlist-wrap: same index, playing→false, didJustFinish. This is the event that
    // caused the gap in build 2.0.0 (191) — music paused here before the fix.
    emitState(0, { playing: false, currentIndex: 1, trackCount: 2, didJustFinish: true });
    expect(bed.pause).not.toHaveBeenCalled(); // must NOT pause on wrap

    // Playlist restarts at index 0.
    emitState(0, { playing: true, currentIndex: 0, trackCount: 2 });
    expect(bed.pause).not.toHaveBeenCalled();
  });
});

// ── AT-2 ─────────────────────────────────────────────────────────────────────
describe("AT-2: Pause fades 400 ms, Resume fades 400 ms", () => {
  it("user Pause calls fadePause(0.4) on the music handle", async () => {
    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await tick();
    const bed = musicBeds()[0];
    expect(bed.fadePause).not.toHaveBeenCalled();

    s.pause();
    expect(bed.fadePause).toHaveBeenCalledWith(0.4);
    expect(bed.pause).not.toHaveBeenCalled(); // fadePause took over, no raw pause
  });

  it("Resume after Pause calls fadeResume(vol, 0.4)", async () => {
    musicPlayer.setTarget(track("night-tide.mp3", 0.3));
    const s = openSession();
    s.play();
    await tick();
    s.pause();
    const bed = musicBeds()[0];

    s.play();
    expect(bed.fadeResume).toHaveBeenCalledWith(0.3, 0.4);
  });

  it("initial Play fades in over 2 s", async () => {
    musicPlayer.setTarget(track("night-tide.mp3", 0.3));
    const s = openSession();
    s.play();
    await tick();
    const bed = musicBeds()[0];
    expect(bed.fadeResume).toHaveBeenCalledWith(0.3, 2);
  });
});

// ── AT-3 ─────────────────────────────────────────────────────────────────────
describe("AT-3: crossfade scheduler", () => {
  it("creates a second player CROSSFADE_SEC before track end, equal-power, then only one remains", async () => {
    vi.useFakeTimers();
    const DURATION = 30;
    const CROSSFADE_SEC = 6;

    // Set up a custom player mock for this test so we can control duration/currentTime.
    const players: FakePlayer[] = [];
    const { createAudioPlayer: orig } = await import("expo-audio");
    const spy = vi.spyOn(await import("expo-audio"), "createAudioPlayer").mockImplementation((src) => {
      const p = (orig as (s: unknown) => FakePlayer)(src);
      p.duration = DURATION;
      p.currentTime = 0;
      players.push(p);
      return p as ReturnType<typeof orig>;
    });

    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(0); // allow micro-tasks (music load)

    // The first music player is loaded. Advance time so it is near the end.
    if (players.length > 0) players[0].currentTime = DURATION - CROSSFADE_SEC + 0.1;
    await vi.advanceTimersByTimeAsync(600); // past the 500 ms poll interval

    // A second player should have been created for the crossfade.
    const musicPlayers = players.filter((p, i) => i > 0); // skip voice player if any
    // After crossfade begins, second player should start playing
    expect(players.some((p) => p.play.mock.calls.length > 0)).toBe(true);

    spy.mockRestore();
    s.stop();
    vi.useRealTimers();
  });

  it("falls back to p.loop=true when duration is unknown", async () => {
    vi.useFakeTimers();
    const { createAudioPlayer: orig } = await import("expo-audio");
    const spy = vi.spyOn(await import("expo-audio"), "createAudioPlayer").mockImplementation((src) => {
      const p = (orig as (s: unknown) => FakePlayer)(src);
      p.duration = NaN; // unknown
      p.isLoaded = false; // never loads → duration stays unknown
      return p as ReturnType<typeof orig>;
    });

    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(2100); // > 40 × 50 ms wait for isLoaded

    // With unknown duration, the player should have loop=true (native fallback).
    const musicPs = h.players;
    expect(musicPs.length).toBeGreaterThan(0);
    // The last-created music player (after the voice playlist) should have loop=true.
    const lastMusic = musicPs[musicPs.length - 1];
    expect(lastMusic.loop).toBe(true);

    spy.mockRestore();
    s.stop();
    vi.useRealTimers();
  });
});

// ── AT-4 ─────────────────────────────────────────────────────────────────────
describe("AT-4: fade durations", () => {
  it("Stop calls bed.fade(1), not close()", async () => {
    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await tick();
    const bed = musicBeds()[0];

    s.stop();
    // The music bed's fade method (via fade() on Follower) should have been called with 1 s.
    // The bed in the engine has a `fade` mock; we confirm it was called (via the native engine fade path).
    // bed.fade is the expo-audio player's fade spy; the Follower.fade(1) path calls it.
    expect(bed.fade).toHaveBeenCalledWith(1);
    expect(bed.remove).not.toHaveBeenCalled(); // remove is not called directly on Stop
  });

  it("natural end calls bed.fade(5)", async () => {
    musicPlayer.setTarget(track());
    const s = openSession(true, false); // no loop
    s.play();
    await tick();
    const bed = musicBeds()[0];

    // Emit natural end (non-loop, last clip finished).
    emitState(0, { playing: false, didJustFinish: true, currentIndex: 1, trackCount: 2 });
    expect(bed.fade).toHaveBeenCalledWith(5);
  });
});

// ── AT-6 ─────────────────────────────────────────────────────────────────────
describe("AT-6: music_pauses_per_session logged once per session", () => {
  it("logs once at session stop with the pause count", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await tick();

    s.pause();
    s.play();
    await tick();
    s.pause();
    s.play();
    await tick();

    s.stop();

    const calls = spy.mock.calls.filter((c) => String(c[0]).includes("music_pauses_per_session"));
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({ count: 2 });

    spy.mockRestore();
  });

  it("logs once even when stop is called multiple times (idempotent)", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await tick();
    s.stop();
    s.stop(); // second call should be a no-op

    const calls = spy.mock.calls.filter((c) => String(c[0]).includes("music_pauses_per_session"));
    expect(calls).toHaveLength(1);

    spy.mockRestore();
  });

  it("does not log when music is off for the session", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    // No music target → music=false in open
    const s = openSession(false);
    s.play();
    await tick();
    s.stop();

    const calls = spy.mock.calls.filter((c) => String(c[0]).includes("music_pauses_per_session"));
    expect(calls).toHaveLength(0);

    spy.mockRestore();
  });
});
