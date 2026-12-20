// Regression guard for issues 434, 543, 596: background music must behave as one player.
//
// Uses a truthful expo-audio mock where only pause() stops the sound (like iOS).
// Every test FAILS when a named fix is reverted. Run: npx vitest run tests/nativeMusicGuard543.test.ts
//
// Behaviors guarded:
//   1. Switching track stops the old player — only the new track sounds.
//   2. Off stops all players — zero sounding.
//   3. Only one active music player at a time (except during the ≤6 s crossfade window).
//   4. Music keeps running when the voice plays and when a recording changes.
//   5. Create playback does not kill Library-owned music.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── Truthful expo-audio mock (iOS: remove() does NOT stop the sound) ────────
type Bed = {
  src: unknown; loop: boolean; volume: number; duration: number; currentTime: number;
  sounding: boolean; removed: boolean;
  play(): void; pause(): void; remove(): void; seekTo(t: number): Promise<void>;
};
const h = vi.hoisted(() => ({ beds: [] as Bed[], duration: 60 }));
vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(async () => undefined),
  createAudioPlayer: (src: unknown) => {
    const bed: Bed = {
      src, loop: false, volume: 1, duration: h.duration, currentTime: 0,
      sounding: false, removed: false,
      play() { this.sounding = true; },
      pause() { this.sounding = false; },
      remove() { this.removed = true; },
      async seekTo(t: number) { this.currentTime = t; },
    };
    h.beds.push(bed);
    return bed;
  },
}));

import { musicPlayer } from "@/native/src/seams/music.native";
import { makeMusicPlayer, type MusicEngine, type MusicHandle } from "@/native/src/player/musicPlayer";
import { makeNowPlaying, type PlayJob, type Prepared } from "@/native/src/player/nowPlaying";

const track = (id: "night-tide" | "morning-light" | "rise") =>
  ({ id, src: `${id}.mp3`, volume: 0.3 });

const sounding = () => h.beds.filter((b) => b.sounding);
const alive = () => h.beds.filter((b) => !b.removed);
const flush = async () => { await vi.advanceTimersByTimeAsync(0); };

// ── 1. Switching track stops the old player ─────────────────────────────────
describe("GUARD 1: switching track stops the old player (#434, #519)", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    h.beds.length = 0;
    h.duration = 60;
    musicPlayer.setTarget(track("rise"));
    musicPlayer.start(0);
    await flush();
    expect(sounding().map((b) => b.src)).toEqual(["rise.mp3"]);
  });
  afterEach(() => {
    musicPlayer.stop(0);
    musicPlayer.setTarget(undefined);
    vi.useRealTimers();
  });

  it("switching to Night Tide stops Rise — only Night Tide sounds", async () => {
    musicPlayer.setTarget(track("night-tide"));
    await flush();
    const s = sounding();
    expect(s).toHaveLength(1);
    expect(s[0].src).toBe("night-tide.mp3");
  });

  it("three rapid switches leave exactly one player sounding", async () => {
    musicPlayer.setTarget(track("night-tide"));
    musicPlayer.setTarget(track("morning-light"));
    musicPlayer.setTarget(track("rise"));
    await flush();
    expect(sounding()).toHaveLength(1);
  });

  it("switching during a crossfade stops both old players", async () => {
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(600);
    expect(sounding()).toHaveLength(2); // crossfade in progress
    musicPlayer.setTarget(track("night-tide"));
    await vi.advanceTimersByTimeAsync(10_000);
    const s = sounding();
    expect(s).toHaveLength(1);
    expect(s[0].src).toBe("night-tide.mp3");
  });
});

// ── 2. Off stops all players ────────────────────────────────────────────────
describe("GUARD 2: Off stops all players (#519)", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    h.beds.length = 0;
    h.duration = 60;
    musicPlayer.setTarget(track("rise"));
    musicPlayer.start(0);
    await flush();
  });
  afterEach(() => {
    musicPlayer.stop(0);
    musicPlayer.setTarget(undefined);
    vi.useRealTimers();
  });

  it("setting target to undefined stops the player at once", async () => {
    musicPlayer.setTarget(undefined);
    await flush();
    expect(sounding()).toEqual([]);
  });

  it("stop(0) stops the player at once", async () => {
    musicPlayer.stop(0);
    await flush();
    expect(sounding()).toEqual([]);
  });

  it("Off during crossfade stops both players", async () => {
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(600);
    expect(sounding()).toHaveLength(2);
    musicPlayer.setTarget(undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sounding()).toEqual([]);
  });

  it("fade-out leaves nothing sounding after the fade completes", async () => {
    musicPlayer.stop(5);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(sounding()).toEqual([]);
  });
});

// ── 3. Only one active music player (crossfade window excepted) ─────────────
describe("GUARD 3: only one active music player at a time (#543)", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    h.beds.length = 0;
    h.duration = 60;
    musicPlayer.setTarget(track("rise"));
    musicPlayer.start(0);
    await flush();
  });
  afterEach(() => {
    musicPlayer.stop(0);
    musicPlayer.setTarget(undefined);
    vi.useRealTimers();
  });

  it("exactly 1 player sounds after start", () => {
    expect(sounding()).toHaveLength(1);
  });

  it("crossfade: at most 2 during the window, then 1 after swap", async () => {
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(600);
    expect(sounding().length).toBeLessThanOrEqual(2);
    // After crossfade completes
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sounding()).toHaveLength(1);
    expect(h.beds[0].sounding).toBe(false); // old player stopped
  });

  it("pause never starts a crossfade player", async () => {
    musicPlayer.pause();
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.beds).toHaveLength(1);
    expect(sounding()).toEqual([]);
  });

  it("resume after pause: exactly 1 player, loop scheduler active", async () => {
    musicPlayer.pause();
    await vi.advanceTimersByTimeAsync(5_000);
    musicPlayer.resume();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sounding()).toHaveLength(1);
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(600);
    expect(sounding()).toHaveLength(2); // crossfade started: scheduler active
  });
});

// ── 4. Music keeps running when voice plays and recording changes ───────────
describe("GUARD 4: music survives voice events (#596)", () => {
  // Use a fake engine so we can test at the musicPlayer + nowPlaying level
  function makeHandle(): MusicHandle & { plays: number; pauses: number; removed: boolean } {
    const hh = {
      plays: 0, pauses: 0, removed: false,
      play: vi.fn(() => { hh.plays++; }),
      pause: vi.fn(() => { hh.pauses++; }),
      setVolume: vi.fn(),
      remove: vi.fn(() => { hh.removed = true; }),
      fade: vi.fn(),
      fadePause: vi.fn(),
      fadeResume: vi.fn(),
    };
    return hh;
  }
  function makeEngine(): MusicEngine & { handles: ReturnType<typeof makeHandle>[] } {
    const handles: ReturnType<typeof makeHandle>[] = [];
    return {
      handles,
      async load(): Promise<MusicHandle> {
        const hh = makeHandle();
        handles.push(hh);
        return hh;
      },
    };
  }

  type OnStateArg = { playing?: boolean; index?: number; ended?: boolean; replaced?: boolean; failed?: boolean; progress?: number; loopWrap?: boolean };
  function makeAudio() {
    let onState: ((st: OnStateArg) => void) | null = null;
    let openCount = 0;
    const session = { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
    return {
      configure: vi.fn(async () => {}),
      opened: vi.fn(() => openCount),
      release() {},
      open: vi.fn((_clips: string[], opts: { onState: (st: OnStateArg) => void }) => {
        openCount++;
        onState = opts.onState;
        return session;
      }),
      get session() { return session; },
      emit: (st: OnStateArg) =>
        onState?.({ playing: false, index: 0, ended: false, replaced: false, failed: false, progress: 0, ...st }),
    };
  }
  function makeJob(music = true, clips = ["a.mp3", "b.mp3"]): PlayJob {
    const p: Prepared = {
      clips, loop: true, music,
      at: (i) => ({ title: `Rec ${i}`, position: i + 1, total: clips.length, itemId: `item-${i}` }),
    };
    return { id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => p };
  }

  const TRACK = { id: "rise" as const, src: 1, volume: 0.3 };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("voice wrap (SDK-58 sequence) does not pause music", async () => {
    const engine = makeEngine();
    const audio = makeAudio();
    const mp = makeMusicPlayer(engine);
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mp);
    mp.setTarget(TRACK);
    void np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.handles).toHaveLength(1);

    // Voice confirmed playing
    audio.emit({ playing: true, index: 0 });

    // SDK-58 wrap: {false, same-index} then {false, new-index} then {true, new-index}
    audio.emit({ playing: false, index: 0 }); // wrap start → 50ms timer
    audio.emit({ playing: false, index: 1 }); // index changed → timer cancelled
    audio.emit({ playing: true, index: 1 });  // next clip starts

    expect(engine.handles[0].fadePause).not.toHaveBeenCalled();
    expect(engine.handles[0].pause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
  });

  it("recording changes (index 1→0 in Library loop) does not stop music", async () => {
    const engine = makeEngine();
    const audio = makeAudio();
    const mp = makeMusicPlayer(engine);
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mp);
    mp.setTarget(TRACK);
    void np.play(makeJob(true, ["rec1.mp3", "rec2.mp3"]));
    await vi.advanceTimersByTimeAsync(0);

    // Playing rec2 (index 1)
    audio.emit({ playing: true, index: 1 });

    // Wrap back to rec1 (index 0) — recording changes
    audio.emit({ playing: false, index: 1 });
    audio.emit({ playing: false, index: 0 }); // index changed → timer cancelled
    audio.emit({ playing: true, index: 0 });

    expect(engine.handles[0].fadePause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
  });

  it("three consecutive wraps never pause music", async () => {
    const engine = makeEngine();
    const audio = makeAudio();
    const mp = makeMusicPlayer(engine);
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mp);
    mp.setTarget(TRACK);
    void np.play(makeJob(true, ["a.mp3", "b.mp3"]));
    await vi.advanceTimersByTimeAsync(0);

    for (let i = 0; i < 3; i++) {
      audio.emit({ playing: true, index: 1 });
      audio.emit({ playing: false, index: 1 });
      audio.emit({ playing: false, index: 0 });
      audio.emit({ playing: true, index: 0 });
    }
    await vi.advanceTimersByTimeAsync(200);

    expect(engine.handles[0].fadePause).not.toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
  });

  it("lock-screen pause→resume: music resumes with the voice", async () => {
    const engine = makeEngine();
    const audio = makeAudio();
    const mp = makeMusicPlayer(engine);
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mp);
    mp.setTarget(TRACK);
    void np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);

    audio.emit({ playing: true, index: 0 });

    // Lock screen pause
    audio.emit({ playing: false, index: 0 });
    await vi.advanceTimersByTimeAsync(55);
    expect(engine.handles[0].fadePause).toHaveBeenCalled();

    // Lock screen resume
    audio.emit({ playing: true, index: 0 });
    expect(engine.handles[0].fadeResume).toHaveBeenCalled();
    expect(mp.view().active).toBe(true);
  });

  it("nowPlaying rebuild (watchdog / library change) keeps music alive", async () => {
    const engine = makeEngine();
    const audio = makeAudio();
    const mp = makeMusicPlayer(engine);
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mp);
    mp.setTarget(TRACK);
    void np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);
    expect(mp.view().active).toBe(true);

    // Rebuild: play() called again (simulates watchdog or library change)
    void np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);

    // Music must still be active — no stop, no reload
    expect(mp.view().active).toBe(true);
    expect(engine.handles).toHaveLength(1); // same handle, no reload
  });

  it("load failure preserves session — picking another sound retries", async () => {
    let fail = true;
    const engine: MusicEngine = {
      async load(): Promise<MusicHandle> {
        if (fail) throw new Error("load rejected");
        return makeHandle();
      },
    };
    const mp = makeMusicPlayer(engine);
    mp.start();
    mp.setTarget(TRACK);
    await Promise.resolve();

    // Session must stay alive after failure
    expect(mp.view().active).toBe(true);

    // Pick another track — should retry
    fail = false;
    mp.setTarget({ id: "night-tide", src: 2, volume: 0.3 });
    await Promise.resolve();
    await Promise.resolve();

    expect(mp.view().active).toBe(true);
    expect(mp.view().choice).toBe("night-tide");
  });
});

// ── 5. Create playback does not kill Library-owned music ────────────────────
describe("GUARD 5: Create playback respects Library music ownership (#596)", () => {
  function makeHandle(): MusicHandle & { removed: boolean } {
    const hh = {
      removed: false,
      play: vi.fn(), pause: vi.fn(), setVolume: vi.fn(),
      remove: vi.fn(() => { hh.removed = true; }),
      fade: vi.fn(), fadePause: vi.fn(), fadeResume: vi.fn(),
    };
    return hh;
  }
  function makeEngine(): MusicEngine & { handles: ReturnType<typeof makeHandle>[] } {
    const handles: ReturnType<typeof makeHandle>[] = [];
    return {
      handles,
      async load(): Promise<MusicHandle> {
        const hh = makeHandle();
        handles.push(hh);
        return hh;
      },
    };
  }

  const TRACK = { id: "rise" as const, src: 1, volume: 0.3 };

  it("Create start() after Library start() returns 0 (guest), Library still owns", async () => {
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mp.setTarget(TRACK);
    const libraryToken = mp.start(2);
    await Promise.resolve(); await Promise.resolve();
    expect(libraryToken).toBeGreaterThan(0);

    // Create tries to start — gets guest token
    const createToken = mp.start(2);
    expect(createToken).toBe(0);

    // Music is still active
    expect(mp.view().active).toBe(true);
    expect(engine.handles).toHaveLength(1);
  });

  it("Create stop with wrong token does NOT stop Library music", async () => {
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mp.setTarget(TRACK);
    const libraryToken = mp.start(2);
    await Promise.resolve(); await Promise.resolve();

    const createToken = mp.start(2); // guest
    expect(createToken).toBe(0);

    // Create tries to stop with token 999 (wrong)
    mp.stop(1, 999);
    expect(mp.view().active).toBe(true);
    expect(engine.handles[0].removed).toBe(false);
  });

  it("Library stop with correct token DOES stop music", async () => {
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mp.setTarget(TRACK);
    const libraryToken = mp.start(2);
    await Promise.resolve(); await Promise.resolve();

    mp.stop(1, libraryToken);
    expect(mp.view().active).toBe(false);
  });

  it("Create owns music when Library is not playing; Create stop works", async () => {
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mp.setTarget(TRACK);

    // Create starts music (no Library session)
    const createToken = mp.start(2);
    await Promise.resolve(); await Promise.resolve();
    expect(createToken).toBeGreaterThan(0);

    // Create stops with its token
    mp.stop(1, createToken);
    expect(mp.view().active).toBe(false);
  });
});

// ── 6. Active-player count (dev diagnostic from 543 P0) ────────────────────
describe("GUARD 6: dev active-player count tracks correctly (#543)", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    h.beds.length = 0;
    h.duration = 60;
  });
  afterEach(() => {
    musicPlayer.stop(0);
    musicPlayer.setTarget(undefined);
    vi.useRealTimers();
  });

  it("count is 0 before start, 1 after start", async () => {
    expect(alive()).toHaveLength(0);
    musicPlayer.setTarget(track("rise"));
    musicPlayer.start(0);
    await flush();
    expect(alive()).toHaveLength(1);
  });

  it("count is 2 during crossfade, 1 after", async () => {
    musicPlayer.setTarget(track("rise"));
    musicPlayer.start(0);
    await flush();
    h.beds[0].currentTime = 57;
    await vi.advanceTimersByTimeAsync(600);
    expect(alive().length).toBeLessThanOrEqual(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(alive()).toHaveLength(1);
  });

  it("count is 0 after stop", async () => {
    musicPlayer.setTarget(track("rise"));
    musicPlayer.start(0);
    await flush();
    musicPlayer.stop(0);
    await flush();
    expect(sounding()).toEqual([]);
  });

  it("track switch: old removed, new created — count stays at 1", async () => {
    musicPlayer.setTarget(track("rise"));
    musicPlayer.start(0);
    await flush();
    expect(alive()).toHaveLength(1);
    musicPlayer.setTarget(track("night-tide"));
    await flush();
    expect(alive()).toHaveLength(1);
    expect(alive()[0].src).toBe("night-tide.mp3");
  });
});
