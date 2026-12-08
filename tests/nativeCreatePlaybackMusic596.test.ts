// Regression tests for issue 596 — Create recording screen: music must start
// when Play is pressed and stop when the voice ends, errors, or is stopped.
//
// Before the fix, `playFile` ignored `opts.mc` entirely; `mc.start()` was never
// called so `musicPlayer.hasSession` stayed false and no music loaded.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicController } from "@/native/src/player/musicPlayer";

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
