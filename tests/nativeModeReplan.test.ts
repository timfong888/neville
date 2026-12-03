// AT-4: changing session mode during play takes effect at the next recording boundary.
//
// The fix (library.tsx): when session settings change while playing, a replan is marked
// pending.  When position advances (new recording starts), nowPlaying.play() is called
// with the updated job so the new mode governs the remaining session.
//
// This file tests the subscriber-driven replan logic that mirrors the useEffect logic
// in library.tsx, exercising it through the same makeNowPlaying contract.
import { describe, expect, it, vi } from "vitest";
import { makeNowPlaying } from "@/native/src/player/nowPlaying";
import type { PlayJob, Prepared } from "@/native/src/player/nowPlaying";
import type { PlayState } from "@/native/src/seams/types";

// ─── fake audio seam ────────────────────────────────────────────────────────

type FakeOpts = { title: string; loop?: boolean; onState(s: PlayState): void };
function fakeAudio() {
  const onStates: Array<FakeOpts["onState"]> = [];
  let count = 0;
  const audio = {
    configure: async () => undefined,
    opened: () => count,
    open(_srcs: string[], o: FakeOpts) {
      count++;
      onStates.push(o.onState);
      return { play: () => undefined as void, pause: () => undefined as void, stop: () => undefined as void };
    },
  };
  return { audio, onStates };
}

// ─── replan helper (mirrors library.tsx AT-4 useEffect logic) ───────────────

/**
 * Attaches the AT-4 replan subscriber to a nowPlaying instance.
 * When a pending replan job is set and position advances, the new job plays.
 */
function attachModeReplan(np: ReturnType<typeof makeNowPlaying>) {
  let pendingJob: PlayJob | null = null;
  let prevPosition = -1;

  np.subscribe(() => {
    const { id, status, position } = np.state();
    if (id !== "all" || status !== "playing") {
      prevPosition = -1;
      pendingJob = null;
      return;
    }
    if (prevPosition === -1) { prevPosition = position; return; } // first position — ignore
    if (position !== prevPosition) {
      prevPosition = position;
      if (pendingJob) {
        const job = pendingJob;
        pendingJob = null;
        void np.play(job);
      }
    }
  });

  return { setPending(job: PlayJob) { pendingJob = job; } };
}

// ─── helpers ────────────────────────────────────────────────────────────────

const prepared = (clips: string[]): Prepared => ({
  clips,
  loop: false,
  at: (i) => ({ title: `item-${i}`, position: i + 1, total: clips.length }),
});

const baseJob = (clips = ["a.wav", "gap.wav", "b.wav"]): PlayJob => ({
  id: "all", title: "Neville", route: "/library", empty: "",
  prepare: async () => prepared(clips),
});

// ─── tests ──────────────────────────────────────────────────────────────────

describe("AT-4: mode change during play takes effect at next recording boundary", () => {
  it("replans with new job on position advance when pending replan is set", async () => {
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    const replan = attachModeReplan(np);

    await np.play(baseJob());
    onStates[0]({ playing: true, index: 0, ended: false }); // position 1
    expect(np.state().status).toBe("playing");
    expect(onStates).toHaveLength(1);

    // User changes mode → register pending replan with new job
    const newPrepare = vi.fn(async () => prepared(["x.wav"]));
    replan.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: newPrepare });

    // Position advances → should trigger replan
    onStates[0]({ playing: true, index: 2, ended: false }); // position 2
    await new Promise((r) => setTimeout(r, 0));

    expect(newPrepare).toHaveBeenCalled();
    expect(onStates.length).toBeGreaterThan(1);
  });

  it("does not replan when no pending job is set", async () => {
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    attachModeReplan(np);

    await np.play(baseJob());
    onStates[0]({ playing: true, index: 0, ended: false });

    // No pending job — position advance must not trigger replan
    onStates[0]({ playing: true, index: 2, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(onStates).toHaveLength(1);
  });

  it("cancels pending replan when session ends before position advances", async () => {
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    const replan = attachModeReplan(np);

    await np.play(baseJob());
    onStates[0]({ playing: true, index: 0, ended: false });

    const newPrepare = vi.fn(async () => prepared(["x.wav"]));
    replan.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: newPrepare });

    // Session ends before position advances
    np.stop();
    expect(np.state().status).toBe("idle");

    // New session starts and position advances — should NOT use the cancelled pending job
    await np.play(baseJob());
    onStates[1]({ playing: true, index: 0, ended: false });
    onStates[1]({ playing: true, index: 2, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(newPrepare).not.toHaveBeenCalled();
    expect(onStates).toHaveLength(2); // no third session from the stale pending
  });
});
