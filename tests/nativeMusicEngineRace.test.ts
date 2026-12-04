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
