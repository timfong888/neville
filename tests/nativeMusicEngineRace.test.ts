// Issue 509 PR2: rampSteps cancellation in music.native.ts.
// Uses an expo-audio mock WITHOUT native fade/fadePause/fadeResume hooks so that
// music.native.ts falls through to its own rampSteps implementation.  With fake
// timers we can verify that fadeResume() cancels a pending fade or fadePause done
// callback before it fires.
//
// These tests FAIL without the cancelRamp fix.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── expo-audio mock (no native fade hooks) ───────────────────────────────────
// createAudioPlayer returns a minimal object WITHOUT fade/fadePause/fadeResume so
// music.native.ts uses its own rampSteps path — that is the path under test.
type BasicPlayer = {
  src: unknown; volume: number; loop: boolean; duration: number; currentTime: number;
  play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>;
};
const created: BasicPlayer[] = [];
vi.mock("expo-audio", () => ({
  setAudioModeAsync: vi.fn(async () => undefined),
  createAudioPlayer: (src: unknown) => {
    const p: BasicPlayer = {
      src, volume: 1, loop: false, duration: 60, currentTime: 0,
      play: vi.fn(), pause: vi.fn(), remove: vi.fn(),
      // No fade / fadePause / fadeResume — forces rampSteps path in music.native.ts
    };
    created.push(p);
    return p;
  },
  createAudioPlaylist: vi.fn(() => ({
    sources: [], play: vi.fn(), pause: vi.fn(), destroy: vi.fn(),
    setActiveForLockScreen: vi.fn(), clearLockScreenControls: vi.fn(),
    addListener: () => ({ remove: vi.fn() }),
  })),
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "/cache" },
  File: class {
    exists = false; uri = "";
    constructor(_d: unknown, n: string) { this.uri = `file:///cache/${n}`; }
    create() {} delete() {} write() {}
  },
}));

import { musicPlayer } from "@/native/src/seams/music.native";

const A = { id: "rise" as const, src: "rise.mp3", volume: 0.3 };

beforeEach(() => {
  created.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  // Reset player state: stop any active session, clear target.
  musicPlayer.stop(0);
  musicPlayer.setTarget(undefined);
  vi.useRealTimers();
});

/** Start a session and wait for the async load() to resolve. */
async function startPlayer() {
  musicPlayer.setTarget(A);
  musicPlayer.start(0);
  await vi.advanceTimersByTimeAsync(0); // let the async engine.load() promise resolve
  await vi.advanceTimersByTimeAsync(0); // let the musicPlayer .then() callback run
  return created[created.length - 1];
}

describe("rampSteps cancellation — issue 509 PR2 regression", () => {
  // ── Regression test for PR2 Blocks finding 1 ──────────────────────────────
  // stop(fadeSec) → start() within the fade window: the fade's done callback
  // (which calls cur.remove()) must be cancelled when start() calls fadeResume().
  // Before the fix: rampSteps done callback was not cancellable, so remove() fired
  // at fadeSec + step_buffer seconds and silently killed the music.
  it("FAILS without fix: stop(1) → start(2) — cur.remove() not called after fade window (issue 509 PR2)", async () => {
    const p = await startPlayer();
    expect(p.remove).not.toHaveBeenCalled();

    musicPlayer.stop(1); // fade(1) → rampSteps schedules done at ~1100 ms
    musicPlayer.start(2); // should cancel the fade's done via fadeResume → cancelRamp

    // Advance past the original fade(1) + 0.5 s cleanup window (1500 ms total).
    await vi.advanceTimersByTimeAsync(2000);

    // Without the fix: p.remove() would have been called at ~1100 ms.
    expect(p.remove).not.toHaveBeenCalled(); // FAILS without cancelRamp fix
    expect(musicPlayer.view().active).toBe(true);
  });

  // ── Regression test for PR2 Blocks finding 2 ──────────────────────────────
  // pause() → resume() within the fadePause window: the fadePause done callback
  // (which calls cur.pause()) must be cancelled when resume() calls fadeResume().
  // Before the fix: cur.pause() fired after the fade duration even though the
  // user had already resumed, leaving music silently paused for the session.
  it("FAILS without fix: pause() → resume() — cur.pause() not called after fadePause done (issue 509 PR2)", async () => {
    const p = await startPlayer();

    musicPlayer.pause(); // fadePause(0.4) → rampSteps schedules done (cur.pause) at ~500 ms
    musicPlayer.resume(); // should cancel via fadeResume → cancelRamp

    // Advance well past the fadePause done timer.
    await vi.advanceTimersByTimeAsync(1000);

    // Without the fix: p.pause() would have been called at ~500 ms.
    expect(p.pause).not.toHaveBeenCalled(); // FAILS without cancelRamp fix
  });
});

// ── Issue 509 P1: fading handle cleared when engine completes (issue 509 P1) ──
// ── Issue 509 P1: crossfade next handle stopped on fadePause/fade ─────────────
describe("fading and crossfade fixes — issue 509 P1 regressions", () => {
  // ── Regression test for issue 509 P1 (fading cleanup) ────────────────────────
  // stop(1) → wait past fade completion → start() must load a fresh player.
  // Before the fix: fading was cleared by a cleanup timer at fadeSec+0.5 s (1500 ms);
  // between ~1100 ms (fade done, cur.remove() called) and 1500 ms, start() would call
  // fadeResume() on the already-removed handle — music stuck silent.
  // After the fix: the done callback clears fading immediately when rampSteps completes,
  // so start() after 1200 ms finds fading=null and loads a fresh player.
  it("FAILS without fix: stop(1) → wait past fade → start() loads a fresh player (issue 509 P1)", async () => {
    const p = await startPlayer();
    const countBefore = created.length;

    musicPlayer.stop(1); // rampSteps schedules done at ~1100 ms

    // Advance past the rampSteps done (~1100 ms) but before the old cleanup timer (1500 ms).
    await vi.advanceTimersByTimeAsync(1200);

    // fading must be cleared (done callback fired); start() must load a new player.
    musicPlayer.start(2);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0); // let async load() promise resolve

    expect(created.length).toBeGreaterThan(countBefore); // new player created
    expect(musicPlayer.view().active).toBe(true);
    expect(p.remove).toHaveBeenCalled(); // old player was removed by the fade
  });

  // ── Regression test for crossfade-in-progress fadePause ──────────────────────
  // fadePause while a crossfade is active must stop next from playing.
  // Before the fix: fadePause only faded cur; next kept playing at rising volume.
  it("FAILS without fix: fadePause during crossfade — next player is stopped (issue 509 P1)", async () => {
    const p = await startPlayer();

    // Set currentTime near end to trigger the crossfade scheduler poll.
    // duration=60, CROSSFADE_SEC=6; set currentTime=56 → remaining=4 ≤ 6.
    p.currentTime = 56;
    await vi.advanceTimersByTimeAsync(500); // past the 500 ms poll interval

    // A second player (next) should have been created by doCrossfade.
    expect(created.length).toBe(2);
    const nextP = created[1];
    expect(nextP.play).toHaveBeenCalled();

    // fadePause must cancel the crossfade and stop next.
    musicPlayer.pause();
    expect(nextP.pause).toHaveBeenCalled();
    expect(nextP.remove).toHaveBeenCalled();
  });

  // ── Regression test for crossfade-in-progress fade (stop) ────────────────────
  // fade (stop) while a crossfade is active must remove next.
  // Before the fix: fade only faded cur; next kept playing.
  it("FAILS without fix: fade (stop) during crossfade — next player is removed (issue 509 P1)", async () => {
    const p = await startPlayer();

    p.currentTime = 56;
    await vi.advanceTimersByTimeAsync(500); // trigger crossfade

    expect(created.length).toBe(2);
    const nextP = created[1];

    musicPlayer.stop(1); // calls fade(1, done)

    expect(nextP.remove).toHaveBeenCalled(); // next removed immediately
    void p; // p.remove() is called by rampSteps done, not synchronously
  });

  // ── Regression test for stale crossfade canceller (issue 509 P1) ─────────────
  // A completed crossfade must NOT clear a newer crossfade's canceller.
  // Without the identity check, A's completion callback overwrote cancelCrossfade=null
  // even though B's crossfade had already installed its own canceller — meaning B
  // could no longer be cancelled by fade() or fadePause() on the next stop/pause.
  it("FAILS without fix: completed crossfade does not clobber a newer crossfade canceller", async () => {
    const p = await startPlayer();

    // Start crossfade A.
    p.currentTime = 56; // 4 s remaining → doCrossfade(4)
    await vi.advanceTimersByTimeAsync(500); // poll fires → crossfade A starts
    expect(created.length).toBe(2);

    // Cancel A via fadePause — sets A's xfadeCancelled, removes next, sets cancelCrossfade=null.
    musicPlayer.pause();
    expect(created[1].remove).toHaveBeenCalled(); // A's next removed

    // Resume → new crossfade B will be scheduled when the new player nears end.
    musicPlayer.resume();

    // The new player (created on resume → start() → engine.load()) gets a crossfade.
    const newPlayer = created[created.length - 1];
    newPlayer.duration = 60;
    newPlayer.currentTime = 56;
    await vi.advanceTimersByTimeAsync(500); // poll fires → crossfade B starts

    // B's canceller is now installed. Advance just past A's original completion time
    // (A's fadeSec ≈ 4 s; stepMs = 200 ms; completion = 4200 ms from A's start, now past).
    // We want A's completion callback to fire (it was already past its timeout, so it
    // may not fire — but the key is B's canceller must still be valid after this point).
    await vi.advanceTimersByTimeAsync(500);

    // Now stop: with identity check, B's cancelCrossfade is still intact.
    // Without fix: A's completion callback cleared cancelCrossfade=null → B can't be cancelled.
    musicPlayer.stop(1);
    const bNext = created[created.length - 1];
    expect(bNext.remove).toHaveBeenCalled(); // B's next IS removed (canceller was not clobbered)
  });
});

describe("start() with no target — P1 4813188561 regression", () => {
  // If the session starts with music Off (target undefined), start() must still record the
  // session intent so that setTarget() arriving later (user picks a track) loads music at once.
  // Without the fix, start() returned early, hasSession stayed false, and sync() produced
  // `want = hasSession ? target : undefined = undefined` — music never loaded.
  it("FAILS without fix: start() with no target, then setTarget() starts music (P1 4813188561)", async () => {
    // Session starts with music Off.
    musicPlayer.start(2);
    expect(created.length).toBe(0); // no player yet — no target

    // User picks a track during playback.
    musicPlayer.setTarget(A);
    await vi.advanceTimersByTimeAsync(0); // let engine.load() resolve
    await vi.advanceTimersByTimeAsync(0);

    // A player should now be created and playing.
    expect(created.length).toBeGreaterThan(0);
    expect(created[0].play).toHaveBeenCalled();
  });
});
