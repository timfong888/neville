// Regression tests for issue 596: music stops while voice plays (endless loop).
// Three confirmed paths — each test FAILS on main and PASSES after the fix.
//
//   Path 1 — load failure kills hasSession, so picking another sound does nothing.
//   Path 2 — wrap-detect double-fire: a second playing=false re-arms wrapPending while
//             state is "stopped-mid"; the subsequent playing=true clears the timer but
//             the original `else if` skipped mc.resume(), leaving music silently paused.
//   Path 4 — after a crossfade swap, scheduleCrossfade(NaN) never fires and
//             next.loop=false → track ends silently.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicController, MusicEngine, MusicHandle } from "@/native/src/player/musicPlayer";
import { makeMusicPlayer } from "@/native/src/player/musicPlayer";
import { makeNowPlaying, type PlayJob, type Prepared } from "@/native/src/player/nowPlaying";

// ── fake engine helpers ──────────────────────────────────────────────────────

function makeHandle(): MusicHandle & { plays: number; pauses: number } {
  const h = {
    plays: 0, pauses: 0,
    play: vi.fn(() => { h.plays++; }),
    pause: vi.fn(() => { h.pauses++; }),
    setVolume: vi.fn(),
    remove: vi.fn(),
  };
  return h;
}

function makeEngine(opts?: { fail?: boolean }): MusicEngine & { handles: ReturnType<typeof makeHandle>[]; fail: boolean } {
  const handles: ReturnType<typeof makeHandle>[] = [];
  const eng = {
    handles,
    fail: opts?.fail ?? false,
    async load(): Promise<MusicHandle> {
      if (eng.fail) throw new Error("load rejected");
      const h = makeHandle();
      handles.push(h);
      return h;
    },
  };
  return eng;
}

const TRACK_A = { id: "rise" as const, src: 1, volume: 0.3 };
const TRACK_B = { id: "rain" as const, src: 2, volume: 0.3 };

// ── fake nowPlaying helpers ──────────────────────────────────────────────────

type OnStateArg = { playing?: boolean; index?: number; ended?: boolean; replaced?: boolean; failed?: boolean; progress?: number };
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

function makeMc(): MusicController & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    start: vi.fn((s: number) => calls.push(`start(${s})`)),
    pause: vi.fn(() => calls.push("pause")),
    resume: vi.fn(() => calls.push("resume")),
    stop: vi.fn((s: number) => calls.push(`stop(${s})`)),
  };
}

function makeJob(): PlayJob {
  const p: Prepared = { clips: ["a.mp3"], loop: true, music: true, at: (i) => ({ title: `Rec ${i}`, position: 1, total: 1 }) };
  return { id: "j", title: "T", route: "/", empty: "none", prepare: async () => p };
}

// ── PATH 1: load failure must NOT kill hasSession ────────────────────────────

describe("PATH 1 — load failure preserves session (issue 596)", () => {
  it("FAILS without fix: picking another sound after a failed load does nothing", async () => {
    const engine = makeEngine({ fail: true });
    const mp = makeMusicPlayer(engine);
    mp.start();
    mp.setTarget(TRACK_A);
    await Promise.resolve(); // flush load rejection microtask

    // With the bug: hasSession=false after failure → setTarget(B) → sync → want=undefined → active=false.
    // With the fix: hasSession=true → setTarget(B) → sync → want=B → retries load.
    mp.setTarget(TRACK_B);
    await Promise.resolve(); // flush next rejection

    // view.active reflects hasSession. With the bug it becomes false after the first failure.
    expect(mp.view().active).toBe(true); // FAILS without fix (hasSession=false → active=false)
  });
});

// ── PATH 2: wrap-detect double-fire skips mc.resume() ───────────────────────

describe("PATH 2 — wrap-detect: mc.resume() called even when wrapPending is active (issue 596)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("FAILS without fix: second playing=false + playing=true during wrapPending should resume music", async () => {
    const audio = makeAudio();
    const mc = makeMc();
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mc);

    await np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);
    mc.calls.length = 0;

    // Voice confirmed playing.
    audio.emit({ playing: true });

    // First playing=false: wrap-detect timer starts (50ms).
    audio.emit({ playing: false });

    // Timer fires → mc.pause(), status = "stopped-mid", wrapPending = null.
    await vi.advanceTimersByTimeAsync(55);
    expect(mc.calls).toContain("pause");
    mc.calls.length = 0;

    // Second playing=false arrives (another status update at the wrap point): re-arms wrapPending.
    audio.emit({ playing: false });

    // playing=true arrives while wrapPending is STILL ACTIVE.
    // Bug (main): else if skips mc.resume() when wrapPending was set → music stays paused.
    // Fix: separate if → mc.resume() fires regardless of wrapPending.
    audio.emit({ playing: true });

    expect(mc.calls).toContain("resume"); // FAILS without fix
  });

  it("does NOT double-call mc.resume() when wrap clears within the 50ms window", async () => {
    const audio = makeAudio();
    const mc = makeMc();
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mc);

    await np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);
    mc.calls.length = 0;

    audio.emit({ playing: true }); // voice confirmed

    // Wrap: playing=false then quickly playing=true (within 50ms window, no mc.pause() yet).
    audio.emit({ playing: false });
    audio.emit({ playing: true }); // cancels the timer; state was "playing" → no mc.resume()

    // mc.resume should NOT be called (mc.pause was never called).
    expect(mc.calls).not.toContain("resume");
    // Timer was cancelled, so mc.pause also not called.
    await vi.advanceTimersByTimeAsync(100);
    expect(mc.calls).not.toContain("pause");
  });
});

// ── PATH 4 combined: pick new sound while stopped-mid → plays after mc.resume ──

describe("PATH 4 combined — pick new track while music paused, then mc.resume fires (issue 596)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("FAILS without fix: new track plays after mc.resume() fires following wrap-detect pause", async () => {
    const audio = makeAudio();
    const mc = makeMc();
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mc);

    // Start a session with music.
    const engine = makeEngine();
    const mp = makeMusicPlayer(engine);
    mc.start = vi.fn((s) => { mc.calls.push(`start(${s})`); mp.start(s); });
    mc.pause = vi.fn(() => { mc.calls.push("pause"); mp.pause(); });
    mc.resume = vi.fn(() => { mc.calls.push("resume"); mp.resume(); });
    mc.stop = vi.fn((s) => { mc.calls.push(`stop(${s})`); mp.stop(s); });

    mp.setTarget(TRACK_A);
    await np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0); // mc.start(2) called, mp.start(2) called

    // Track A loads.
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.handles).toHaveLength(1);

    audio.emit({ playing: true });
    mc.calls.length = 0;

    // Wrap-detect: playing=false → 50ms timer → mc.pause().
    audio.emit({ playing: false });
    await vi.advanceTimersByTimeAsync(55);
    expect(mc.calls).toContain("pause");
    // shouldPlay is now false in mp.

    // User picks track B while music is paused.
    mp.setTarget(TRACK_B);
    await vi.advanceTimersByTimeAsync(0); // track B starts loading

    // Track B finishes loading.
    await vi.advanceTimersByTimeAsync(0);
    // With shouldPlay=false, follow() does not call play() — track B is loaded but silent.

    // Second playing=false re-arms wrapPending.
    audio.emit({ playing: false });

    // playing=true arrives: with the fix, mc.resume() fires, shouldPlay=true, follow() plays B.
    audio.emit({ playing: true });

    // After fix: B's handle should have had play() called.
    const handleB = engine.handles[1];
    expect(handleB).toBeDefined();
    expect(handleB.plays).toBeGreaterThan(0); // FAILS without fix (shouldPlay stays false)
  });
});
