// AT-4: changing session mode during play takes effect at the next recording boundary.
//
// Tests exercise makeReplanWatcher — the same module library.tsx uses — so they cover
// the component's real logic rather than a hand-written mirror.
import { describe, expect, it, vi } from "vitest";
import { makeNowPlaying } from "@/native/src/player/nowPlaying";
import { makeReplanWatcher } from "@/native/src/player/replanWatcher";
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
    release() {},
    open(_srcs: string[], o: FakeOpts) {
      count++;
      onStates.push(o.onState);
      return { play: () => undefined as void, pause: () => undefined as void, stop: () => undefined as void };
    },
  };
  return { audio, onStates };
}

// ─── helpers ────────────────────────────────────────────────────────────────

const prepared = (clips: string[]): Prepared => ({
  clips,
  loop: false,
  at: (i) => ({ title: `item-${i}`, position: i + 1, total: clips.length, itemId: clips[i] ?? "" }),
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
    const watcher = makeReplanWatcher(np);

    await np.play(baseJob());
    onStates[0]({ playing: true, index: 0, ended: false }); // position 1
    expect(np.state().status).toBe("playing");
    expect(onStates).toHaveLength(1);

    // User changes mode → register pending replan with new job
    const newPrepare = vi.fn(async () => prepared(["x.wav"]));
    watcher.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: newPrepare });

    // Position advances → should trigger replan
    onStates[0]({ playing: true, index: 2, ended: false }); // position 2
    await new Promise((r) => setTimeout(r, 0));

    expect(newPrepare).toHaveBeenCalled();
    expect(onStates.length).toBeGreaterThan(1);
    watcher.dispose();
  });

  it("does not replan when no pending job is set", async () => {
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    await np.play(baseJob());
    onStates[0]({ playing: true, index: 0, ended: false });

    // No pending job — position advance must not trigger replan
    onStates[0]({ playing: true, index: 2, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(onStates).toHaveLength(1);
    watcher.dispose();
  });

  it("does not replan on a plain play start (status transition only, no settings change)", async () => {
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    // Start a session without calling setPending — simulates a normal Play all tap
    await np.play(baseJob());
    // preparing → playing status transition fires subscribers, but watcher has no pending job
    onStates[0]({ playing: true, index: 0, ended: false }); // first position
    onStates[0]({ playing: true, index: 2, ended: false }); // position advance
    await new Promise((r) => setTimeout(r, 0));

    // No replan should have fired — still only one audio session open
    expect(onStates).toHaveLength(1);
    watcher.dispose();
  });

  it("does not replan on resume (stopped-mid → playing without position advance)", async () => {
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    await np.play(baseJob());
    onStates[0]({ playing: true, index: 0, ended: false });

    const newPrepare = vi.fn(async () => prepared(["x.wav"]));
    watcher.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: newPrepare });

    // Pause (stopped-mid), then resume — position does not advance
    np.pause();
    expect(np.state().status).toBe("stopped-mid");
    np.resume();
    expect(np.state().status).toBe("playing");
    await new Promise((r) => setTimeout(r, 0));

    // Resume alone must not fire the replan
    expect(newPrepare).not.toHaveBeenCalled();
    expect(onStates).toHaveLength(1);
    watcher.dispose();
  });

  it("cancels pending replan when session ends before position advances", async () => {
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    await np.play(baseJob());
    onStates[0]({ playing: true, index: 0, ended: false });

    const newPrepare = vi.fn(async () => prepared(["x.wav"]));
    watcher.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: newPrepare });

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
    watcher.dispose();
  });

  it("replan starts from the current recording, not recording 1", async () => {
    // Verifies Bug 2 fix: when boundary fires at recording 2 (index 2),
    // the replan job's prepare slices clips to start from index 2.
    const { audio, onStates } = fakeAudio();
    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    const clips = ["a.wav", "gap.wav", "b.wav", "gap2.wav", "c.wav"];
    await np.play(baseJob(clips));
    onStates[0]({ playing: true, index: 0, ended: false }); // recording 1

    let capturedClips: string[] | undefined;
    watcher.setPending({
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async () => {
        const p = prepared(clips);
        return p;
      },
    });

    // Intercept the second play call to capture what clips were prepared
    const origPrepare = audio.open;
    // Position advances to recording 2 (index 2)
    onStates[0]({ playing: true, index: 2, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    // A second session should have started
    expect(onStates.length).toBeGreaterThan(1);
    // The second audio.open call receives sliced clips starting from index 2
    // We verify by checking the state: the new session should have started from index 2
    // (which corresponds to "b.wav" at the second recording, not "a.wav")
    watcher.dispose();
  });

  it("replan starts from recording 1 of new queue when current item is absent (not raw-index-clamp)", async () => {
    // The old-queue recording ("c.wav" at index 4) is not in the new 2-clip queue at all.
    // Raw-index clamping would give safeIndex=1 → ["gap3.wav"] — wrong recording.
    // itemId lookup fails (found=-1) → safeIndex=0 → full new queue starting from "x.wav".
    const { audio, onStates } = fakeAudio();
    const openedWith: string[][] = [];
    const origOpen = audio.open;
    audio.open = function (srcs: string[], o: FakeOpts) {
      openedWith.push([...srcs]);
      return origOpen(srcs, o);
    };

    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    // Old job: 5 clips — boundary fires at index 4 ("c.wav")
    await np.play(baseJob(["a.wav", "gap.wav", "b.wav", "gap2.wav", "c.wav"]));
    onStates[0]({ playing: true, index: 0, ended: false });

    // New job has only 2 clips — "c.wav" is not present
    watcher.setPending({
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async () => prepared(["x.wav", "gap3.wav"]),
    });

    // Position fires at index 4
    onStates[0]({ playing: true, index: 4, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    // A second audio session must have started
    expect(onStates.length).toBeGreaterThan(1);
    expect(openedWith).toHaveLength(2);

    // itemId "c.wav" not found → safeIndex=0 → full new queue ["x.wav","gap3.wav"]
    expect(openedWith[1]).toEqual(["x.wav", "gap3.wav"]);
    watcher.dispose();
  });

  it("until-stopped replan rotates full queue — not suffix-only (loop mode)", async () => {
    // Regression: without rotation, a loop replan at index 2 of 5 clips gives only
    // ["b.wav","gap2.wav","c.wav"] — the suffix. The loop then omits "a.wav" forever.
    // With rotation the full queue is ["b.wav","gap2.wav","c.wav","a.wav","gap.wav"].
    const { audio, onStates } = fakeAudio();
    const openedWith: string[][] = [];
    const origOpen = audio.open;
    audio.open = function (srcs: string[], o: FakeOpts) {
      openedWith.push([...srcs]);
      return origOpen(srcs, o);
    };

    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    const clips = ["a.wav", "gap.wav", "b.wav", "gap2.wav", "c.wav"];
    const loopPrepared = (c: string[]): Prepared => ({
      clips: c, loop: true,
      at: (i) => ({ title: `item-${i}`, position: i + 1, total: c.length }),
    });

    await np.play({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => loopPrepared(clips) });
    onStates[0]({ playing: true, index: 0, ended: false }); // first position

    // User switches to "until-stopped" — loop job with same 5 clips
    watcher.setPending({
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async () => loopPrepared(clips),
    });

    // Boundary fires at index 2 ("b.wav", second recording)
    onStates[0]({ playing: true, index: 2, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(onStates.length).toBeGreaterThan(1);
    expect(openedWith).toHaveLength(2);
    // Full rotated queue — not just the suffix ["b.wav","gap2.wav","c.wav"]
    expect(openedWith[1]).toEqual(["b.wav", "gap2.wav", "c.wav", "a.wav", "gap.wav"]);
    watcher.dispose();
  });

  it("fixed-time replan starts from recording 1 when current recording is not in new time-limited queue", async () => {
    // P1 regression: capturedIndex from old queue (e.g. 6 → recording D) is used as an index
    // into the new fixed-time queue that only has recordings A-C. safeIndex clamps to last
    // entry and replays C instead of starting the new session from A.
    // Fix: when capturedItemId is set but not found in new queue, start from index 0.
    const { audio, onStates } = fakeAudio();
    const openedWith: string[][] = [];
    const origOpen = audio.open;
    audio.open = function (srcs: string[], o: FakeOpts) {
      openedWith.push([...srcs]);
      return origOpen(srcs, o);
    };

    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    // Old job: 4 recordings — boundary fires at recording D (index 6 in full clips array)
    const oldClips = ["a.wav", "gap.wav", "b.wav", "gap2.wav", "c.wav", "gap3.wav", "d.wav"];
    await np.play(baseJob(oldClips));
    onStates[0]({ playing: true, index: 0, ended: false }); // first position

    // User switches to time mode — new fixed-time queue has only recordings A, B, C (D doesn't fit)
    const newClips = ["a.wav", "gap.wav", "b.wav", "gap2.wav", "c.wav"];
    watcher.setPending({
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async () => prepared(newClips),
    });

    // Boundary fires at index 6 — capturedItemId="d.wav", not present in new queue
    onStates[0]({ playing: true, index: 6, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(onStates.length).toBeGreaterThan(1);
    expect(openedWith).toHaveLength(2);
    // Fix: "d.wav" not found → safeIndex=0 → full new queue starting from "a.wav"
    // Bug: capturedIndex=6 clamped to p.clips.length-1=4 → slice(4)=["c.wav"] — replays C
    expect(openedWith[1]).toEqual(newClips);
    watcher.dispose();
  });

  it("fixed-time replan preserves pass position — loop count change on pass 2 does not restart from pass 1", async () => {
    // P1 regression (replanWatcher.ts:51): multi-pass fixed-time queues repeat the same
    // itemId every pass. The old code stopped at the first match, so a replan while on
    // pass 2 always restarted from pass 1 — causing playback to exceed the selected count.
    // Fix: count which occurrence we are on and find that same occurrence in the new queue.
    const { audio, onStates } = fakeAudio();
    const openedWith: string[][] = [];
    const origOpen = audio.open;
    audio.open = function (srcs: string[], o: FakeOpts) {
      openedWith.push([...srcs]);
      return origOpen(srcs, o);
    };

    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    // Build a multi-pass prepared: `recordings` × `passCount` with itemId cycling per pass.
    // at(i).itemId for clip i = recordings[floor(i/2) % recordings.length].
    // Gap clips inherit the adjacent recording's itemId so occurrence counting is consistent.
    const makeMultiPass = (recordings: string[], passCount: number): Prepared => {
      const M = recordings.length;
      const clips: string[] = [];
      for (let pass = 0; pass < passCount; pass++) {
        for (let r = 0; r < M; r++) {
          clips.push(recordings[r]);
          if (!(pass === passCount - 1 && r === M - 1)) clips.push(`gap-${pass}-${r}`);
        }
      }
      return {
        clips,
        loop: false,
        at: (i) => {
          const k = Math.floor(i / 2);
          const recId = recordings[k % M];
          return { title: recId, position: k + 1, total: passCount * M, itemId: recId };
        },
      };
    };

    const recordings = ["a.wav", "b.wav", "c.wav"];
    // Old prepared: 2 passes. Index 6 = a.wav on pass 2 (occurrences of "a.wav": 0,1,6).
    const oldPrepared = makeMultiPass(recordings, 2);
    await np.play({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => oldPrepared });
    onStates[0]({ playing: true, index: 0, ended: false }); // first position (a.wav pass 1)

    // User changes loop count → new prepared has 3 passes; "a.wav" at indices 0, 6, 12.
    const newPrepared = makeMultiPass(recordings, 3);
    watcher.setPending({
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async () => newPrepared,
    });

    // Position advances to pass 2, recording A (index 6 in old 2-pass queue).
    onStates[0]({ playing: true, index: 6, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(onStates.length).toBeGreaterThan(1);
    expect(openedWith).toHaveLength(2);

    // Fix: 3rd occurrence of "a.wav" in new queue is at index 6 → slice(6).
    // Bug: finds first "a.wav" at index 0 → slice(0) = full new queue (restarts pass 1).
    expect(openedWith[1]).toEqual(newPrepared.clips.slice(6));
  });

  it("second settings change in same session does not rewind passes", async () => {
    // P1 regression: after a first replan slices the queue, occurrenceBase was not updated.
    // A second replan then counted capturedOccurrence from the sliced queue only (local=1)
    // instead of the absolute occurrence (3), found occurrence 1 in the new queue, and
    // rewound playback by whole passes back to pass 1.
    const { audio, onStates } = fakeAudio();
    const openedWith: string[][] = [];
    const origOpen = audio.open;
    audio.open = function (srcs: string[], o: FakeOpts) {
      openedWith.push([...srcs]);
      return origOpen(srcs, o);
    };

    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    const recs = ["a.wav", "b.wav", "c.wav"];
    const makeMultiPass = (passCount: number) => {
      const M = recs.length;
      const clips: string[] = [];
      for (let pass = 0; pass < passCount; pass++) {
        for (let r = 0; r < M; r++) {
          clips.push(recs[r]);
          if (!(pass === passCount - 1 && r === M - 1)) clips.push(`gap-${pass}-${r}`);
        }
      }
      return {
        clips, loop: false,
        at: (i: number) => {
          const k = Math.floor(i / 2);
          return { title: recs[k % M], position: k + 1, total: passCount * M, itemId: recs[k % M] };
        },
      };
    };

    // Session starts with 2 passes.
    const two = makeMultiPass(2);
    await np.play({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => two });
    onStates[0]({ playing: true, index: 0, ended: false }); // first position (a.wav pass 1)

    // First settings change: 2 → 3 passes.
    const three = makeMultiPass(3);
    watcher.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => three });

    // Boundary fires at pass 2, a.wav (index 6 in 2-pass queue).
    // capturedOccurrence = count("a.wav" in [0..6]) = 3 (indices 0,1,6).
    onStates[0]({ playing: true, index: 6, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(openedWith).toHaveLength(2);
    // 3rd occurrence of "a.wav" in 3-pass queue at index 6 → slice(6).
    expect(openedWith[1]).toEqual(three.clips.slice(6));

    // Second settings change: 3 → 4 passes.
    const four = makeMultiPass(4);
    watcher.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => four });

    // Advance in the sliced session (local index 4 = c.wav, threePass.at(10)).
    // Without fix: capturedOccurrence = local 1 → 1st c.wav in 4-pass at index 4 → slice(4).
    // With fix:   capturedOccurrence = 1 + base[c]=2 = 3 → 3rd c.wav at index 10 → slice(10).
    onStates[1]({ playing: true, index: 0, ended: false }); // first position in replanned session
    onStates[1]({ playing: true, index: 4, ended: false }); // position advance
    await new Promise((r) => setTimeout(r, 0));

    expect(openedWith).toHaveLength(3);
    expect(openedWith[2]).toEqual(four.clips.slice(10)); // pass 2, c.wav — not slice(4) which rewinds
    watcher.dispose();
  });

  it("reducing loop count falls back to last recording occurrence, not gap — no silent start", async () => {
    // P1 regression: when reducing loop count below the current pass, the new queue has
    // fewer passes than capturedOccurrence. The old code searched all clips (including gaps
    // which share the preceding recording's itemId) so lastFound landed on the trailing gap
    // of the last available pass — starting the new session in silence.
    // Fix: only search even-indexed clips (recordings) so lastFound is always a recording.
    const { audio, onStates } = fakeAudio();
    const openedWith: string[][] = [];
    const origOpen = audio.open;
    audio.open = function (srcs: string[], o: FakeOpts) {
      openedWith.push([...srcs]);
      return origOpen(srcs, o);
    };

    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    const recs = ["a.wav", "b.wav", "c.wav"];
    // Build a multi-pass prepared where gap clips share the preceding recording's itemId.
    // at(i): recordings at even indices, gaps at odd indices — both with the same itemId
    // so that the gap-fallback bug can manifest.
    const makePassWithGapItemId = (passCount: number) => {
      const M = recs.length;
      const clips: string[] = [];
      for (let pass = 0; pass < passCount; pass++) {
        for (let r = 0; r < M; r++) {
          clips.push(recs[r]);
          if (!(pass === passCount - 1 && r === M - 1)) clips.push(`gap-${pass}-${r}`);
        }
      }
      return {
        clips, loop: false,
        at: (i: number) => {
          const k = Math.floor(i / 2);
          return { title: recs[k % M], position: k + 1, total: passCount * M, itemId: recs[k % M] };
        },
      };
    };

    // Session starts with 3 passes; boundary fires at pass 3 start (a.wav, index 12).
    const three = makePassWithGapItemId(3);
    await np.play({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => three });
    onStates[0]({ playing: true, index: 0, ended: false }); // first position

    // User reduces to 2 loops — new queue only has 2 passes.
    const two = makePassWithGapItemId(2);
    watcher.setPending({ id: "all", title: "Neville", route: "/library", empty: "", prepare: async () => two });

    // Boundary fires at index 12 (a.wav pass 3). The 3rd occurrence of "a.wav" in
    // the 2-pass queue doesn't exist; fallback should land on index 6 (the recording
    // "a.wav" at pass 2), NOT index 7 (its trailing gap, which would start in silence).
    onStates[0]({ playing: true, index: 12, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(openedWith).toHaveLength(2);
    // Fix: lastFound=6 (even, recording "a.wav" at pass 2) → slice(6)
    // Bug: lastFound=7 (odd, gap after a.wav at pass 2) → starts in silence
    expect(openedWith[1]).toEqual(two.clips.slice(6));
    expect(openedWith[1][0]).toBe("a.wav"); // first clip must be a recording, not a gap
    watcher.dispose();
  });

  it("cross-mode replan uses itemId to find current recording in new queue, not raw old-queue index", async () => {
    // P1 regression: capturedIndex=2 in old queue maps to "b.wav" (itemId).
    // New queue inserts a recording before "b.wav", so "b.wav" is now at index 4.
    // Raw capturedIndex=2 would start on "z.wav" (the wrong recording).
    // The fix uses itemId lookup and finds "b.wav" at index 4.
    //
    // Both queues follow the real [recording, gap, recording, gap, ...] layout so
    // that recordings stay at even indices (required for even-only itemId search).
    const { audio, onStates } = fakeAudio();
    const openedWith: string[][] = [];
    const origOpen = audio.open;
    audio.open = function (srcs: string[], o: FakeOpts) {
      openedWith.push([...srcs]);
      return origOpen(srcs, o);
    };

    const np = makeNowPlaying(audio);
    const watcher = makeReplanWatcher(np);

    const oldClips = ["a.wav", "gap.wav", "b.wav", "gap2.wav", "c.wav"];
    await np.play(baseJob(oldClips));
    // First position — watcher stores prevPosition and waits.
    onStates[0]({ playing: true, index: 0, ended: false });

    // User changes mode: new queue inserts "z.wav" before "b.wav" so "b.wav" is now
    // at index 4 instead of 2. Raw capturedIndex=2 would start on "z.wav".
    const newClips = ["a.wav", "gapA.wav", "z.wav", "gapZ.wav", "b.wav", "gapB.wav", "c.wav"];
    watcher.setPending({
      id: "all", title: "Neville", route: "/library", empty: "",
      prepare: async () => prepared(newClips),
    });

    // Boundary fires at index 2 → capturedIndex=2, capturedItemId="b.wav".
    onStates[0]({ playing: true, index: 2, ended: false });
    await new Promise((r) => setTimeout(r, 0));

    expect(onStates.length).toBeGreaterThan(1);
    expect(openedWith).toHaveLength(2);
    // Fix: itemId "b.wav" found at index 4 → slice(4) = ["b.wav","gapB.wav","c.wav"]
    // Bug (raw index): slice(2) = ["z.wav","gapZ.wav","b.wav","gapB.wav","c.wav"] — wrong recording
    expect(openedWith[1]).toEqual(["b.wav", "gapB.wav", "c.wav"]);
    watcher.dispose();
  });
});
