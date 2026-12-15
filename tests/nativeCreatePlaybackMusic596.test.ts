// Regression tests for issue 596 — Create recording screen: music must start
// when Play is pressed and stop when the voice ends, errors, or is stopped.
//
// Before the fix, `playFile` ignored `opts.mc` entirely; `mc.start()` was never
// called so `musicPlayer.hasSession` stayed false and no music loaded.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicController } from "@/native/src/player/musicPlayer";
import { audio } from "@/native/src/seams/audio";

type OnStateFn = (st: Partial<{ playing: boolean; ended: boolean; failed: boolean; progress: number; index: number }>) => void;

const h = vi.hoisted(() => ({
  onState: null as OnStateFn | null,
}));

vi.mock("@/native/src/seams/audio", () => ({
  audio: {
    configure: vi.fn(async () => undefined),
    save: vi.fn(async (name: string) => `file:${name}`),
    open: vi.fn((_srcs: string[], opts: { onState: OnStateFn }) => {
      h.onState = opts.onState;
      return { play: vi.fn(), stop: vi.fn() };
    }),
  },
}));

import { play } from "@/native/src/create/playback";
import type { Made } from "@/lib/create";

function makeMc(): MusicController & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    start: vi.fn((s = 2) => calls.push(`start(${s})`)),
    pause: vi.fn(() => calls.push("pause")),
    resume: vi.fn(() => calls.push("resume")),
    stop: vi.fn((s: number) => calls.push(`stop(${s})`)),
  };
}

const made: Made = {
  lines: ["I am at peace.", "I attract."],
  title: "My wish",
  note: "",
  recording: { audio: new ArrayBuffer(8), mime: "audio/mpeg", voiceId: "v", voiceName: "Voice", starts: [0, 0.5] },
};

const events = () => ({ onLine: vi.fn(), onEnd: vi.fn(), onError: vi.fn(), onPlaying: vi.fn() });
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  h.onState = null;
});

describe("Create recording music (issue 596)", () => {
  it("mc.start(2) is called when Play is pressed with music enabled", async () => {
    const mc = makeMc();
    play(made, events(), { mc });
    await tick();
    expect(mc.calls).toContain("start(2)");
  });

  it("no mc calls when mc is not provided", async () => {
    const mc = makeMc();
    play(made, events(), {});
    await tick();
    expect(mc.calls).toHaveLength(0);
  });

  it("mc.stop(1) is called on manual stop", async () => {
    const mc = makeMc();
    const p = play(made, events(), { mc });
    await tick();
    mc.calls.length = 0;
    p.stop();
    expect(mc.calls).toContain("stop(1)");
  });

  it("mc.stop(5) is called when voice ends naturally", async () => {
    const mc = makeMc();
    const ev = events();
    play(made, ev, { mc });
    await tick();
    mc.calls.length = 0;
    h.onState?.({ ended: true });
    expect(mc.calls).toContain("stop(5)");
    expect(ev.onEnd).toHaveBeenCalled();
  });

  it("mc.stop(1) is called when voice fails", async () => {
    const mc = makeMc();
    const ev = events();
    play(made, ev, { mc });
    await tick();
    mc.calls.length = 0;
    h.onState?.({ failed: true });
    expect(mc.calls).toContain("stop(1)");
    expect(ev.onError).toHaveBeenCalled();
  });

  it("mc.stop(1) on natural end is a no-op after mc.stop(5) already fired", async () => {
    // stop(5) fires in onState.ended → then guard.onEnd calls playFile.stop() → stop(1)
    // The second stop must be a no-op (musicPlayer.stop checks !hasSession).
    // Verified here via call order: stop(5) first, stop(1) second.
    const mc = makeMc();
    play(made, events(), { mc });
    await tick();
    mc.calls.length = 0;
    h.onState?.({ ended: true });
    expect(mc.calls[0]).toBe("stop(5)");
    expect(mc.calls[1]).toBe("stop(1)");
    // Both calls happen; the music player itself guards the second (hasSession check).
    expect(mc.calls).toHaveLength(2);
  });
});

// ── P1 regression: synchronous session.play() failure must not start music ──

describe("Create recording music — P1 regression (Blocks review)", () => {
  it("FAILS without fix: mc.start() is not called when session.play() fails synchronously", async () => {
    const mc = makeMc();
    // Override open once: return a session whose play() fires onState(failed) synchronously.
    vi.mocked(audio.open).mockImplementationOnce((_srcs, opts) => {
      h.onState = opts.onState as OnStateFn;
      return {
        play: vi.fn(() => opts.onState({ playing: false, index: 0, ended: false, failed: true })),
        stop: vi.fn(),
        pause: vi.fn(),
      };
    });
    play(made, events(), { mc });
    await tick();
    // dead=true before mc.start(2) → no music started
    expect(mc.calls.filter((c) => c.startsWith("start"))).toHaveLength(0);
  });
});

// ── P2 regression: external pause/resume must mirror to mc ───────────────────

// flush the IIFE's microtask chain (save + configure + open + play + mc.start)
const drain = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe("Create recording music — P2 regression: external pause mirrors to mc", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("FAILS without fix: mc.pause() fires 50 ms after voice pauses externally", async () => {
    const mc = makeMc();
    play(made, events(), { mc });
    await drain();
    mc.calls.length = 0;

    h.onState?.({ playing: true, index: 0, ended: false });
    h.onState?.({ playing: false, index: 0, ended: false }); // lock screen / AirPods

    expect(mc.calls).not.toContain("pause"); // debounce has not fired yet
    vi.advanceTimersByTime(50);
    expect(mc.calls).toContain("pause"); // FAILS without fix
  });

  it("FAILS without fix: mc.resume() fires when voice resumes after external pause", async () => {
    const mc = makeMc();
    play(made, events(), { mc });
    await drain();

    h.onState?.({ playing: true, index: 0, ended: false });
    h.onState?.({ playing: false, index: 0, ended: false });
    vi.advanceTimersByTime(50); // mc.pause() fires
    mc.calls.length = 0;

    h.onState?.({ playing: true, index: 0, ended: false }); // voice resumes
    expect(mc.calls).toContain("resume"); // FAILS without fix
  });

  it("mc.pause() is NOT called during loop clip-wrap (index changes during pause)", async () => {
    const mc = makeMc();
    play(made, events(), { mc, loop: true });
    await drain(); await Promise.resolve(); // extra hop for second save() in loop path

    h.onState?.({ playing: true, index: 0, ended: false });
    // Clip transition: playing=false with index change (loop wrap, not real pause)
    h.onState?.({ playing: false, index: 0, ended: false });
    h.onState?.({ playing: false, index: 1, ended: false }); // index changed → wrap detected
    vi.advanceTimersByTime(50);

    expect(mc.calls.filter((c) => c === "pause")).toHaveLength(0);
  });

  it("mc.pause() is not called after stop() clears the debounce timer", async () => {
    const mc = makeMc();
    const p = play(made, events(), { mc });
    await drain();

    h.onState?.({ playing: true, index: 0, ended: false });
    h.onState?.({ playing: false, index: 0, ended: false }); // starts debounce
    mc.calls.length = 0;

    p.stop(); // clears wrapPending
    vi.advanceTimersByTime(50); // timer was cleared — mc.pause() must NOT fire

    expect(mc.calls.filter((c) => c === "pause")).toHaveLength(0);
  });
});
