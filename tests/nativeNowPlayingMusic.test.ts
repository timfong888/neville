// nowPlaying.ts music-lifecycle regression tests (issue 519 / 509 PR2).
// Tests for three P1s:
//   1. Music not resumed when voice goes back to playing after mc.pause() (lock screen)
//   2. Session replaced (by Create playback) leaves music playing
//   3. Quick user Pause → Resume re-pauses because wrap timer still fires
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicController } from "@/native/src/player/musicPlayer";
import { makeNowPlaying, type PlayJob, type Prepared } from "@/native/src/player/nowPlaying";

// ── minimal audio seam mock ───────────────────────────────────────────────────
type FakeSession = { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
type OnStateArg = Parameters<Parameters<ReturnType<typeof makeAudio>["open"]>[1]["onState"]>[0];

function makeAudio() {
  let onState: ((st: OnStateArg) => void) | null = null;
  let openCount = 0;
  const session: FakeSession = { play: vi.fn(), pause: vi.fn(), stop: vi.fn() };
  return {
    configure: vi.fn(async () => {}),
    opened: vi.fn(() => openCount),
    release() {},
    open: vi.fn(((_clips: string[], opts: { onState: (st: OnStateArg) => void }) => {
      openCount++;
      onState = opts.onState;
      return session;
    }) as ReturnType<typeof makeAudio>["open"]),
    get session() { return session; },
    emit: (st: Partial<OnStateArg> & { playing?: boolean }) =>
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

function makeJob(music = true): PlayJob {
  const p: Prepared = {
    clips: ["a.mp3"], loop: true, music,
    at: (i) => ({ title: `Rec ${i}`, position: i + 1, total: 1 }),
  };
  return { id: "j", title: "T", route: "/", empty: "none", prepare: async () => p };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// ── P1 `4811974260`: lock-screen resume calls mc.resume() ────────────────────
describe("lock-screen resume restores music (issue 519 / P1 nowPlaying)", () => {
  it("FAILS without fix: mc.resume() called when voice resumes after external pause", async () => {
    const audio = makeAudio();
    const mc = makeMc();
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mc);

    await np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);
    mc.calls.length = 0;

    // Voice confirmed playing.
    audio.emit({ playing: true });

    // Lock-screen pause: playing→false → 50 ms timer starts.
    audio.emit({ playing: false });
    expect(mc.calls).not.toContain("pause"); // timer not fired yet

    await vi.advanceTimersByTimeAsync(51); // timer fires → mc.pause()
    expect(mc.calls).toContain("pause");
    mc.calls.length = 0;

    // Voice resumes from lock screen: playing→true.
    audio.emit({ playing: true });

    // With fix: mc.resume() must be called to fade music back in.
    expect(mc.calls).toContain("resume"); // FAILS without fix
  });

  it("user Resume button does not double-call mc.resume()", async () => {
    const audio = makeAudio();
    const mc = makeMc();
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mc);

    await np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);

    audio.emit({ playing: true });
    audio.emit({ playing: false });
    await vi.advanceTimersByTimeAsync(51); // timer fires → mc.pause()

    const resumeCalls = mc.resume.mock.calls.length;
    np.resume(); // user presses Resume → calls mc.resume() once
    audio.emit({ playing: true }); // voice confirms playing

    // mc.resume should be called exactly once (by np.resume()), not again from onState.
    expect(mc.resume.mock.calls.length).toBe(resumeCalls + 1);
  });
});

// ── P1 `4811974266`: session replaced also stops music ───────────────────────
describe("session replaced stops music (issue 519 / P1 nowPlaying)", () => {
  it("FAILS without fix: mc.stop() called when session is replaced", async () => {
    const audio = makeAudio();
    const mc = makeMc();
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mc);

    await np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);
    mc.calls.length = 0;

    // Another audio.open() replaces the session.
    audio.emit({ ended: true, replaced: true });

    // With fix: mc.stop(1) must be called even on replacement.
    expect(mc.calls.some((c) => c.startsWith("stop"))).toBe(true); // FAILS without fix
  });
});

// ── Finding `4812023249`: resume() clears wrap timer ─────────────────────────
describe("resume() clears the wrap-detect timer (issue 519 / nowPlaying finding)", () => {
  it("FAILS without fix: user Pause → Resume within 50 ms does not re-pause music via stale timer", async () => {
    const audio = makeAudio();
    const mc = makeMc();
    const np = makeNowPlaying(audio as Parameters<typeof makeNowPlaying>[0], mc);

    await np.play(makeJob());
    await vi.advanceTimersByTimeAsync(0);

    audio.emit({ playing: true }); // voice confirmed

    // User presses in-app Pause: np.pause() sets stopped-mid and calls mc.pause().
    np.pause();
    expect(np.state().status).toBe("stopped-mid");

    // Native playing→false arrives (from the session.pause() call above).
    // This arms the 50 ms wrap-detect timer since !wrapPending.
    audio.emit({ playing: false });

    // User immediately presses Resume (within 50 ms of the timer being armed).
    np.resume(); // with fix: clears wrapPending
    expect(np.state().status).toBe("playing");

    // Advance past the 50 ms window; stale timer must NOT fire mc.pause() again.
    const pausesBefore = mc.pause.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(mc.pause.mock.calls.length).toBe(pausesBefore); // FAILS without fix
  });
});
