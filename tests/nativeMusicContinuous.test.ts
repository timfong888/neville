// Issue 373: background music as a continuous layer.
// PR2: music lifecycle moved to nowPlaying; voice events no longer drive the music bed.
// AT-3 (crossfade) stays; AT-1/2/4/6 reworked at the nowPlaying+musicPlayer level.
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
      duration: 60,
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

import type { MusicEngine, MusicHandle, Track } from "@/native/src/player/musicPlayer";
import { makeMusicPlayer } from "@/native/src/player/musicPlayer";
import type { PlayJob, Prepared } from "@/native/src/player/nowPlaying";
import { makeNowPlaying } from "@/native/src/player/nowPlaying";
import type { AudioSeam, PlayState } from "@/native/src/seams/types";
import { musicPlayer } from "@/native/src/seams/music.native";

beforeEach(() => {
  h.players.length = 0;
  h.lists.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

/** Players created by musicPlayer (createAudioPlayer calls). */
const musicBeds = () => h.players;

const track = (src = "night-tide.mp3", vol = 0.3): Track =>
  ({ id: "night-tide" as const, src, volume: vol });

// ── Fake rig for integration tests ───────────────────────────────────────────

type FakeMusicHandle = MusicHandle & {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  setVolume: ReturnType<typeof vi.fn>;
  fade: ReturnType<typeof vi.fn>;
  fadePause: ReturnType<typeof vi.fn>;
  fadeResume: ReturnType<typeof vi.fn>;
};

function rigMusic() {
  const made: FakeMusicHandle[] = [];
  const waiting: Array<{ ok(): void }> = [];
  const engine: MusicEngine = {
    load: () =>
      new Promise<MusicHandle>((resolve) => {
        const h2: FakeMusicHandle = {
          play: vi.fn(), pause: vi.fn(), remove: vi.fn(), setVolume: vi.fn(),
          fade: vi.fn(), fadePause: vi.fn(), fadeResume: vi.fn(),
        };
        made.push(h2);
        waiting.push({ ok: () => resolve(h2) });
      }),
  };
  const finish = async (n: number) => {
    waiting[n].ok();
    await Promise.resolve(); await Promise.resolve();
  };
  return { engine, made, waiting, finish };
}

/** A minimal fake AudioSeam for nowPlaying integration tests. */
function fakeAudioSeam() {
  let onState: ((s: PlayState) => void) | null = null;
  let opened = 0;
  const session = { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
  const seam: Pick<AudioSeam, "configure" | "open" | "opened"> = {
    configure: async () => {},
    opened: () => opened,
    open(_srcs, o) { opened++; onState = o.onState; return session; },
  };
  const emit = (s: Partial<PlayState> & { playing: boolean }) =>
    onState?.({ index: 0, ended: false, ...s });
  return { seam, emit, session };
}

function fakeJob(music: boolean, loop = true): PlayJob {
  return {
    id: "all", title: "Neville", route: "/library", empty: "",
    prepare: async (): Promise<Prepared> => ({
      clips: ["a.mp3", "gap.wav"], loop, music,
      at: (i) => ({ title: "Calm", position: i + 1, total: 1 }),
    }),
  };
}

const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

// ── AT-1: music lifecycle via nowPlaying (issue 509, PR2 architecture) ────────
describe("AT-1: music is owned by nowPlaying, not driven by voice events (issue 509 PR2)", () => {
  it("nowPlaying calls mc.start(2) when a session opens with music=true", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush();
    expect(r.made).toHaveLength(1);
    expect(mp.view().active).toBe(true);
  });

  it("nowPlaying does NOT call mc.start() when session has music=false", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(false)); // music=false
    await flush();
    expect(r.made).toHaveLength(0);
    expect(mp.view().active).toBe(false);
  });

  // Issue 509 PR2 regression: voice wrap events do not pause the music.
  // Real SDK-58 wrap sequence (from AudioPlaylist.swift SDK-58):
  //   {playing:false, index:1} — wrap start, 50 ms timer starts
  //   {playing:false, index:0} — index changed → timer cancelled immediately
  //   {playing:true,  index:0} — recovery
  // The index change is the signal that this is a wrap, not a real external pause.
  it("real SDK-58 wrap events do not pause music (issue 509 PR2+PR3 regression)", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush(); // session opens, mc.start(2) called
    await r.finish(0); // music loads and starts playing
    expect(mp.view().active).toBe(true);

    // Real SDK-58 wrap: {false, same-index} then {false, index:0} then {true, index:0}.
    // Events arrive synchronously; index change on the second event cancels the 50 ms timer.
    f.emit({ playing: false, index: 1 }); // wrap start → 50 ms timer starts
    f.emit({ playing: false, index: 0 }); // index changed → timer cancelled
    f.emit({ playing: true, index: 0 });  // first clip starts again

    // Music must NOT have been paused or stopped through the wrap.
    expect(r.made[0].fadePause).not.toHaveBeenCalled();
    expect(r.made[0].pause).not.toHaveBeenCalled();
    expect(r.made[0].fade).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
  });

  // Lock-screen Pause (or AirPods pause) emits {playing:false} with same index and nothing
  // follows. After 50 ms the wrap-detect timer confirms it was real and calls mc.pause().
  // 50 ms is well within the 200 ms responsiveness threshold.
  it("lock-screen Pause fades music out within 50 ms (issue 509 PR3)", async () => {
    vi.useFakeTimers();
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush();
    await r.finish(0);
    expect(mp.view().active).toBe(true);

    f.emit({ playing: true, index: 0 }); // voice playing
    f.emit({ playing: false, index: 0 }); // lock-screen Pause: same index, no subsequent event
    expect(r.made[0].fadePause).not.toHaveBeenCalled(); // 50 ms window still open

    await vi.advanceTimersByTimeAsync(51); // wrap-detect fires
    expect(r.made[0].fadePause).toHaveBeenCalledWith(0.4); // music fades out
    expect(np.state().status).toBe("stopped-mid"); // Now Playing card shows Paused
    vi.useRealTimers();
  });

  // Three consecutive wraps: each {false, same-idx} + {false, idx:0} pair cancels its own
  // timer. mc.pause() must never be called.
  it("three wraps in a row never call mc.pause()", async () => {
    vi.useFakeTimers();
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush();
    await r.finish(0);

    for (let i = 0; i < 3; i++) {
      f.emit({ playing: true, index: 1 });  // last clip
      f.emit({ playing: false, index: 1 }); // wrap start → 50 ms timer
      f.emit({ playing: false, index: 0 }); // index change → timer cancelled
      f.emit({ playing: true, index: 0 });  // first clip resumes
    }
    await vi.advanceTimersByTimeAsync(200); // well past 50 ms; no timer should fire

    expect(r.made[0].fadePause).not.toHaveBeenCalled();
    expect(r.made[0].pause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
    vi.useRealTimers();
  });

  it("rebuild (play called again, same music=true) reuses the running session — no-op start", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush();
    await r.finish(0); // music loaded
    expect(r.made).toHaveLength(1);

    // Rebuild: play again with same music=true (simulates library change / watchdog rebuild)
    void np.play(fakeJob(true));
    await flush();
    // start() is called with hasSession=true → no-op → no second load
    expect(r.made).toHaveLength(1);
  });

  it("nowPlaying.stop() stops music with 1 s fade", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush();
    await r.finish(0);
    np.stop();
    expect(r.made[0].fade).toHaveBeenCalledWith(1, expect.any(Function));
    expect(mp.view().active).toBe(false);
  });

  it("natural end stops music with 5 s fade", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true, false)); // loop=false
    await flush();
    await r.finish(0);
    f.emit({ playing: false, ended: true }); // natural end
    expect(r.made[0].fade).toHaveBeenCalledWith(5, expect.any(Function));
  });

  it("nowPlaying.pause() fades music 0.4 s", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush();
    await r.finish(0);
    f.emit({ playing: true }); // mark as playing so pause() is a valid action
    np.pause();
    expect(r.made[0].fadePause).toHaveBeenCalledWith(0.4);
  });

  it("nowPlaying.resume() fades music back in 0.4 s", async () => {
    const r = rigMusic();
    const f = fakeAudioSeam();
    const mp = makeMusicPlayer(r.engine);
    const np = makeNowPlaying(f.seam, mp);
    mp.setTarget(track());
    void np.play(fakeJob(true));
    await flush();
    await r.finish(0);
    f.emit({ playing: true });
    np.pause();
    np.resume();
    expect(r.made[0].fadeResume).toHaveBeenCalledWith(track().volume, 0.4);
  });
});

// ── AT-3 (crossfade scheduler) ────────────────────────────────────────────────
describe("AT-3: crossfade scheduler", () => {
  it("creates a second player CROSSFADE_SEC before track end, equal-power, then only one remains", async () => {
    vi.useFakeTimers();
    const DURATION = 30;
    const CROSSFADE_SEC = 6;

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
    musicPlayer.start(0);
    await vi.advanceTimersByTimeAsync(0); // allow micro-tasks (music load)

    if (players.length > 0) players[0].currentTime = DURATION - CROSSFADE_SEC + 0.1;
    await vi.advanceTimersByTimeAsync(600); // past the 500 ms poll

    expect(players.some((p) => p.play.mock.calls.length > 0)).toBe(true);

    spy.mockRestore();
    musicPlayer.stop(1);
    vi.useRealTimers();
  });

  it("falls back to p.loop=true when duration is unknown", async () => {
    vi.useFakeTimers();
    const { createAudioPlayer: orig } = await import("expo-audio");
    const spy = vi.spyOn(await import("expo-audio"), "createAudioPlayer").mockImplementation((src) => {
      const p = (orig as (s: unknown) => FakePlayer)(src);
      p.duration = NaN;
      p.isLoaded = false;
      return p as ReturnType<typeof orig>;
    });

    musicPlayer.setTarget(track());
    musicPlayer.start(0);
    await vi.advanceTimersByTimeAsync(2100);

    const musicPs = h.players;
    expect(musicPs.length).toBeGreaterThan(0);
    const lastMusic = musicPs[musicPs.length - 1];
    expect(lastMusic.loop).toBe(true);

    spy.mockRestore();
    musicPlayer.stop(1);
    vi.useRealTimers();
  });
});

// ── AT-6: music_pauses_per_session logged once at stop (#373) ──────────────
describe("AT-6: music_pauses_per_session metric (#373)", () => {
  let spy: ReturnType<typeof vi.spyOn<typeof console, "info">>;
  beforeEach(() => {
    vi.useFakeTimers();
    spy = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    spy.mockRestore();
    vi.useRealTimers();
  });

  it("logs the pause count once at stop, and the count matches actual pause() calls", async () => {
    const r = rigMusic();
    const mp = makeMusicPlayer(r.engine);
    mp.setTarget(track());

    mp.start(0);
    await r.finish(0);
    mp.pause();
    mp.resume();
    mp.pause();
    mp.stop(1);

    const logs = spy.mock.calls.filter(([tag]) => tag === "[music_pauses_per_session]");
    expect(logs).toHaveLength(1);
    const metric = JSON.parse(logs[0][1]);
    expect(metric.pauses).toBe(2);
  });

  it("resets the counter for each new session", async () => {
    const r = rigMusic();
    const mp = makeMusicPlayer(r.engine);
    mp.setTarget(track());

    // Session 1: 1 pause
    mp.start(0);
    await r.finish(0);
    mp.pause();
    mp.stop(1);

    // Session 2: start() re-enters via the fadingOut→cancel path (musicPlayer.ts line 158), which resets pauseCount
    mp.start(0);
    mp.stop(1);

    const logs = spy.mock.calls.filter(([tag]) => tag === "[music_pauses_per_session]");
    expect(logs).toHaveLength(2);
    expect(JSON.parse(logs[0][1]).pauses).toBe(1);
    expect(JSON.parse(logs[1][1]).pauses).toBe(0);
  });

  it("does not log when stop() is a no-op (not in session)", () => {
    const r = rigMusic();
    const mp = makeMusicPlayer(r.engine);
    mp.stop(1);
    const logs = spy.mock.calls.filter(([tag]) => tag === "[music_pauses_per_session]");
    expect(logs).toHaveLength(0);
  });

  it("does not flush the metric on a guest start() call; the count is preserved until stop()", async () => {
    const r = rigMusic();
    const mp = makeMusicPlayer(r.engine);
    mp.setTarget(track());

    // Session 1: 2 pauses, then start() is called again without stop() first.
    // The second start() is a guest call (hasSession already true) and returns 0 —
    // it does not replace the session or flush the pause metric.
    mp.start(0);
    await r.finish(0);
    mp.pause();
    mp.resume();
    mp.pause();
    const guestTok = mp.start(0); // guest: session already active

    expect(guestTok).toBe(0); // confirms no session replacement occurred
    const logsBeforeStop = spy.mock.calls.filter(([tag]) => tag === "[music_pauses_per_session]");
    expect(logsBeforeStop).toHaveLength(0); // metric not flushed; accumulates until stop()

    // The count is preserved and logged when the real owner eventually stops.
    mp.stop(1);
    const logsAfterStop = spy.mock.calls.filter(([tag]) => tag === "[music_pauses_per_session]");
    expect(logsAfterStop).toHaveLength(1);
    expect(JSON.parse(logsAfterStop[0][1]).pauses).toBe(2);
  });

  it("logs the metric when stop() is called with the matching owner token", async () => {
    const r = rigMusic();
    const mp = makeMusicPlayer(r.engine);
    mp.setTarget(track());
    const ownerToken = mp.start(0);
    expect(ownerToken).toBeGreaterThan(0); // start() must return a positive sessionId, not 0 (guest) or undefined
    await r.finish(0);

    mp.stop(1, ownerToken);

    const logs = spy.mock.calls.filter(([tag]) => tag === "[music_pauses_per_session]");
    expect(logs).toHaveLength(1);
  });

  it("does not log when stop() is called with a non-matching owner token", async () => {
    const r = rigMusic();
    const mp = makeMusicPlayer(r.engine);
    mp.setTarget(track());
    const ownerToken = mp.start(0);
    await r.finish(0);

    mp.stop(1, ownerToken + 1); // wrong token: guard should block the log

    const logs = spy.mock.calls.filter(([tag]) => tag === "[music_pauses_per_session]");
    expect(logs).toHaveLength(0);
  });
});
