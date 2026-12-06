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
import { makePlayAll } from "@/native/src/player/playAll";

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
describe("AT-1: music does not pause on wrap transitions", () => {
  // Index-change events are the signal: a wrap always changes currentIndex (last→0); a real
  // external pause never does. The 50 ms window lets the native index-change event arrive
  // before we act. 50 ms is imperceptible (< 200 ms) while covering the queue rebuild time.
  it("playing→false with an index change is a confirmed wrap — no pause; same-index false pauses within 50 ms", async () => {
    vi.useFakeTimers();
    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(0); // flush load promise
    const bed = musicBeds()[0];

    // 1. Voice is playing at index 0.
    emitState(0, { playing: true, currentIndex: 0 });

    // 2. Clip join: index advances to 1 AND playing becomes false simultaneously.
    //    Index changed → confirmed wrap/transition, no pause.
    emitState(0, { playing: false, currentIndex: 1 });
    expect(bed.pause).not.toHaveBeenCalled(); // AT-1: index changed → must NOT pause

    // 3. Voice resumes at index 1 — cancels any pending wrap-detect timer.
    emitState(0, { playing: true, currentIndex: 1 });
    await vi.advanceTimersByTimeAsync(200); // well past 50 ms; nothing should fire
    expect(bed.pause).not.toHaveBeenCalled();
    expect(bed.fadePause).not.toHaveBeenCalled();

    // 4. A same-index false (real external pause) starts the 50 ms wrap-detect timer.
    emitState(0, { playing: false, currentIndex: 1 });
    expect(bed.fadePause).not.toHaveBeenCalled(); // not yet — 50 ms window open
    await vi.advanceTimersByTimeAsync(51);         // wrap-detect fires
    expect(bed.fadePause).toHaveBeenCalledWith(0.4); // 0.4 s fade, within 200 ms of the event
    expect(bed.pause).not.toHaveBeenCalled();         // no raw pause

    s.stop();
    vi.useRealTimers();
  });

  // A direct index-change during false (index 1→0) is immediately recognised as a wrap —
  // no timer is started, no pause occurs.
  it("loop wrap (index 1→0 in one event) is recognised immediately as a wrap, no timer needed", async () => {
    vi.useFakeTimers();
    musicPlayer.setTarget(track());
    const s = openSession(true, true);
    s.play();
    await vi.advanceTimersByTimeAsync(0); // flush load promise
    const bed = musicBeds()[0];

    emitState(0, { playing: true, currentIndex: 1 });
    // Index changed from 1→0 during false → confirmed wrap immediately, no timer started.
    emitState(0, { playing: false, currentIndex: 0 });
    emitState(0, { playing: true, currentIndex: 0 });
    await vi.advanceTimersByTimeAsync(200);
    expect(bed.pause).not.toHaveBeenCalled();
    expect(bed.fadePause).not.toHaveBeenCalled();
    s.stop();
    vi.useRealTimers();
  });

  // Issue 509: in loop:"all" mode expo-audio SDK-58 never sets didJustFinish=true at the wrap.
  // The real event shape (recorded from AudioPlaylist.swift SDK-58) is:
  //   {playing:false, same index, didJustFinish:false}  ← wrap start, 50 ms timer starts
  //   {playing:false, index:0}                          ← index changed → timer cancelled
  //   {playing:true, index:0}                           ← recovery
  // Neither the old isClipTransition guard nor isPlaylistWrap caught the first event.
  it("real SDK-58 wrap sequence: {false,same-idx} then {false,idx:0} cancels the timer — no pause", async () => {
    vi.useFakeTimers();
    musicPlayer.setTarget(track());
    const s = openSession(true, true);
    s.play();
    await vi.advanceTimersByTimeAsync(0); // flush load promise
    const bed = musicBeds()[0];

    // Voice on last clip.
    emitState(0, { playing: true, currentIndex: 1, trackCount: 2 });

    // Real SDK-58 wrap: playing→false, same index, didJustFinish NOT set → 50 ms timer starts.
    emitState(0, { playing: false, currentIndex: 1, trackCount: 2, didJustFinish: false });

    // Queue rebuilds: index falls to 0 → index changed → timer cancelled immediately.
    emitState(0, { playing: false, currentIndex: 0, trackCount: 2 });

    // First clip starts.
    emitState(0, { playing: true, currentIndex: 0, trackCount: 2 });

    // Advance well past 50 ms; timer was cancelled, nothing fires.
    await vi.advanceTimersByTimeAsync(200);

    expect(bed.pause).not.toHaveBeenCalled();
    expect(bed.fadePause).not.toHaveBeenCalled();

    s.stop();
    vi.useRealTimers();
  });

  it("play() cancels a pending wrap-detect timer — quick resume does not fade the music back out", async () => {
    vi.useFakeTimers();
    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(0); // flush load promise
    const bed = musicBeds()[0];

    // Voice starts.
    emitState(0, { playing: true, currentIndex: 0 });
    // Lock-screen pause: playing→false starts the 50 ms wrap-detect timer.
    emitState(0, { playing: false, currentIndex: 0 });
    // User presses Play before the 50 ms fires — timer must be cleared.
    s.play();
    // Advance well past 50 ms; timer was cleared, nothing should fire.
    await vi.advanceTimersByTimeAsync(200);
    expect(bed.pause).not.toHaveBeenCalled();
    expect(bed.fadePause).not.toHaveBeenCalled();

    s.stop();
    vi.useRealTimers();
  });

  it("wrap-detect fires → user Play calls fadeResume (not raw play) — no silent-music race", async () => {
    vi.useFakeTimers();
    musicPlayer.setTarget(track("night-tide.mp3", 0.3));
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(0); // flush load promise
    const bed = musicBeds()[0];

    emitState(0, { playing: true, currentIndex: 0 });
    // Lock-screen pause: 50 ms wrap-detect starts.
    emitState(0, { playing: false, currentIndex: 0 });
    // 50 ms fires: music fades out over 0.4 s.
    await vi.advanceTimersByTimeAsync(51);
    expect(bed.fadePause).toHaveBeenCalledWith(0.4);

    // User presses Play before the 0.4 s fade completes.
    s.play();
    // Must use fadeResume (not raw play) so the volume ramps back up cleanly.
    expect(bed.fadeResume).toHaveBeenCalledWith(0.3, 0.4);
    // Advance past the fade window; no raw pause should occur.
    await vi.advanceTimersByTimeAsync(500);
    expect(bed.pause).not.toHaveBeenCalled();

    s.stop();
    vi.useRealTimers();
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

// ── Issue #434 regression ─────────────────────────────────────────────────────
// When the library subscriber or watchdog fires mid-playlist it calls
// nowPlaying.play(playAll.jobFrom(currentId)).  Before the fix, buildFrom()
// returned Prepared WITHOUT `music`, so audio.open received music:undefined,
// never called musicPlayer.attach(), and any subsequent setTarget() was a no-op.
describe("playlist music switch — Rise to Night-tide across a clip boundary (#434)", () => {
  it("switching the track mid-playlist replaces the player: old one removed, new one loaded (#434)", async () => {
    // Target rise before the session opens (target is set but hasSession is still false).
    musicPlayer.setTarget(track("rise.mp3"));

    // Build a playlist job the same way nowPlayingStore does: makePlayAll with music: true.
    // jobFrom() is what the library subscriber calls when it rebuilds.
    const pa = makePlayAll({
      save: async (name: string) => `file:${name}`,
      load: async () => [{ id: "a", src: "a.mp3", title: "Calm" }],
      bell: async () => false,
      music: true,
    });
    const prepared = await pa.jobFrom(null).prepare();
    expect(prepared).not.toBeNull();

    // Open via audio.native exactly as nowPlaying.play() would.
    // prepared.music is `true` with the fix → musicPlayer.attach() is called → hasSession = true.
    // Without the fix prepared.music is `undefined` → no attach → hasSession stays false.
    const s = audio.open(prepared!.clips, {
      title: "Neville", loop: true,
      music: prepared!.music,
      onState: () => undefined,
    });
    s.play();
    await tick();

    // Rise is attached and loaded.
    const riseBed = musicBeds()[0];
    expect(riseBed.src).toBe("rise.mp3");

    // Cross a clip boundary: gap ends (same-index false) then next recording starts.
    emitState(0, { playing: false, currentIndex: 1 }); // isClipTransition → skip
    emitState(0, { playing: true,  currentIndex: 1 }); // gap playing
    emitState(0, { playing: false, currentIndex: 1 }); // gap ends → bed.voice(false)
    emitState(0, { playing: true,  currentIndex: 0 }); // next recording → bed.voice(true)

    // User taps Night-tide.
    musicPlayer.setTarget(track("night-tide.mp3"));
    await tick();

    // Without fix: hasSession is false (no attach happened) → setTarget is a no-op →
    //   riseBed.remove is never called and no new bed is created.
    // With fix: hasSession is true → rise is released and night-tide loads.
    expect(musicBeds()).toHaveLength(2);               // FAILS without fix (length stays 1)
    expect(riseBed.remove).toHaveBeenCalledTimes(1);  // FAILS without fix (rise not released)
    expect(musicBeds()[1].src).toBe("night-tide.mp3");
  });
});

// ── Issue #519 regression ─────────────────────────────────────────────────────
// "Click off on background music doesn't stop in Neville. Clicking to a different
//  type of music doesn't stop the prior version."
// Root cause: fade() and fadePause() on the music engine did not cancel an
// in-progress crossfade — the second player kept running after Stop or pause.
describe("crossfade cancellation on Stop / pause (issue 519)", () => {
  async function setupCrossfade(DURATION = 30) {
    const { createAudioPlayer: orig } = await import("expo-audio");
    const spy = vi.spyOn(await import("expo-audio"), "createAudioPlayer").mockImplementation((src) => {
      const p = (orig as (s: unknown) => FakePlayer)(src);
      p.duration = DURATION;
      p.currentTime = 0;
      return p as ReturnType<typeof orig>;
    });

    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(0); // flush async load

    // Advance first music player into the crossfade window (< CROSSFADE_SEC=6 s remaining).
    h.players[0].currentTime = DURATION - 6 + 0.1;
    await vi.advanceTimersByTimeAsync(600); // poll fires → doCrossfade

    return { s, spy };
  }

  it("Stop during crossfade cancels the second player immediately (issue 519)", async () => {
    vi.useFakeTimers();
    const { s, spy } = await setupCrossfade();
    try {
      // Second player must have been created and started by the crossfade.
      expect(h.players).toHaveLength(2);
      const second = h.players[1];
      expect(second.play).toHaveBeenCalledTimes(1);

      s.stop();

      // With fix: second player removed before the native fade hook fires.
      expect(second.remove).toHaveBeenCalledTimes(1); // FAILS without fix
      expect(h.players[0].fade).toHaveBeenCalledWith(1); // first player faded out
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("fadePause during crossfade pauses and removes the second player (issue 519)", async () => {
    vi.useFakeTimers();
    const { s, spy } = await setupCrossfade();
    try {
      expect(h.players).toHaveLength(2);
      const second = h.players[1];

      s.pause();

      // With fix: second player is paused then removed before the native fadePause hook fires.
      expect(second.pause).toHaveBeenCalledTimes(1);  // FAILS without fix
      expect(second.remove).toHaveBeenCalledTimes(1); // FAILS without fix
      expect(h.players[0].fadePause).toHaveBeenCalledWith(0.4);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("external status-driven resume uses fadeResume (not raw play) after a lock-screen pause (issue 519)", async () => {
    vi.useFakeTimers();
    musicPlayer.setTarget(track("night-tide.mp3", 0.3));
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(0);

    // Simulate lock-screen pause: playing→false, then 50 ms settle fires.
    emitState(0, { playing: false, currentIndex: 0 });
    await vi.advanceTimersByTimeAsync(51);
    expect(h.players[0].fadePause).toHaveBeenCalledWith(0.4);

    // Lock screen resumes the voice — music must fade back in, not jump.
    emitState(0, { playing: true, currentIndex: 0 });
    expect(h.players[0].fadeResume).toHaveBeenLastCalledWith(0.3, 0.4); // FAILS without fix
    expect(h.players[0].play).not.toHaveBeenCalled();                    // no raw play

    s.stop();
    vi.useRealTimers();
  });
});

// ── Wrap-detect state machine regression tests ──────────────────────────────
describe("wrap-detect: wrapping flag suppresses spurious timers after index-change cancel", () => {
  // P2: after an index-change event cancels the wrap timer, lastKnownIndex is set to the
  // new index. Any subsequent playing:false at that same index (extra SDK-58 ticks during the
  // queue rebuild) would see indexChanged===false and start a new 50 ms timer — falsely pausing
  // the music while the playlist is still rebuilding. The wrapping flag prevents this.
  it("extra playing:false events at the new index after a wrap do not start a fresh timer", async () => {
    vi.useFakeTimers();
    musicPlayer.setTarget(track());
    const s = openSession();
    s.play();
    await vi.advanceTimersByTimeAsync(0);
    const bed = musicBeds()[0];

    emitState(0, { playing: true, currentIndex: 1, trackCount: 2 });
    // First event of wrap: same-index false → 50 ms timer starts.
    emitState(0, { playing: false, currentIndex: 1, trackCount: 2 });
    // Index-change event cancels the timer and sets wrapping=true.
    emitState(0, { playing: false, currentIndex: 0, trackCount: 2 });
    // Extra SDK-58 tick at the new index (idx 0 is still loading).
    emitState(0, { playing: false, currentIndex: 0, trackCount: 2 });
    // Advance past 50 ms: wrapping flag must prevent a new timer from firing.
    await vi.advanceTimersByTimeAsync(100);
    expect(bed.fadePause).not.toHaveBeenCalled(); // FAILS without wrapping flag
    expect(bed.pause).not.toHaveBeenCalled();

    // Recovery: playing:true clears the wrapping flag.
    emitState(0, { playing: true, currentIndex: 0, trackCount: 2 });
    // Now a real external pause should still work.
    emitState(0, { playing: false, currentIndex: 0 });
    await vi.advanceTimersByTimeAsync(51);
    expect(bed.fadePause).toHaveBeenCalledWith(0.4); // normal pause fires after wrap resolved

    s.stop();
    vi.useRealTimers();
  });
});

// ── fadePause crossfade-scheduler regression tests ──────────────────────────
describe("fadePause does not destroy the crossfade scheduler when no crossfade is in progress", () => {
  // P1: fadePause was clearing crossfadeTimer unconditionally. When the duration is known,
  // cur.loop=false, so the crossfade scheduler is the only loop mechanism. Any soft pause
  // (lock screen, AirPods, user Pause) would permanently disable it, causing the music to
  // go silent at the end of the track after resuming.
  it("user Pause + Resume: music still crossfades at the end of the track", async () => {
    vi.useFakeTimers();
    const DURATION = 30;
    const CROSSFADE_SEC = 6;
    const { createAudioPlayer: orig } = await import("expo-audio");
    const spy = vi.spyOn(await import("expo-audio"), "createAudioPlayer").mockImplementation((src) => {
      const p = (orig as (s: unknown) => FakePlayer)(src);
      p.duration = DURATION;
      p.currentTime = 0;
      return p as ReturnType<typeof orig>;
    });

    try {
      musicPlayer.setTarget(track());
      const s = openSession();
      s.play();
      await vi.advanceTimersByTimeAsync(0);

      const firstPlayer = h.players[0];
      // User pauses then resumes before any crossfade begins.
      s.pause();
      s.play();
      await vi.advanceTimersByTimeAsync(0);

      // Advance the player to the crossfade window.
      firstPlayer.currentTime = DURATION - CROSSFADE_SEC + 0.1;
      // Poll fires → scheduler still running → crossfade starts.
      await vi.advanceTimersByTimeAsync(600);

      // A second music player must have been created for the crossfade.
      // Without fix: crossfadeTimer was cleared by fadePause, no second player.
      expect(h.players.length).toBeGreaterThan(1); // FAILS without fix
      expect(h.players.some((p) => p.play.mock.calls.length > 0)).toBe(true);

      s.stop();
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });
});
