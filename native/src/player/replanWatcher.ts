// AT-4: replan logic extracted from library.tsx so it can be unit-tested directly.
import type { makeNowPlaying, PlayJob } from "./nowPlaying";

export type ReplanWatcher = {
  setPending(job: PlayJob, onFinish?: PlayJob): void;
  clearPending(): void;
  dispose(): void;
};

/**
 * Watches a nowPlaying instance and, when a pending job has been set and position
 * advances to a new recording boundary, replays from the current recording with
 * the pending job's settings.
 *
 * Usage: call setPending() when session settings change while a session is active.
 * The replan fires on a new recording, or on natural completion if a successor
 * job was supplied. Pause and resume alone never trigger it.
 */
export function makeReplanWatcher(np: ReturnType<typeof makeNowPlaying>): ReplanWatcher {
  let pendingJob: PlayJob | null = null;
  let finishJob: PlayJob | undefined;
  let prevPosition = -1;
  let prevIndex = -1;
  // Per-itemId count of how many occurrences were in the prefix that was sliced off by the
  // most recent replan.  A second replan adds this to its local occurrence count so that it
  // finds the correct absolute occurrence in the new queue, not just the first occurrence.
  let occurrenceBase = new Map<string, number>();
  const clearPending = () => { pendingJob = null; finishJob = undefined; };
  const reset = () => { prevPosition = prevIndex = -1; clearPending(); occurrenceBase.clear(); };

  const unsub = np.subscribe(() => {
    const snapshot = np.state();
    const { id, status, position, index, itemId, note } = snapshot;
    if (status === "idle") {
      const job = finishJob;
      reset();
      // A finite queue can finish without ever emitting another recording index.
      if (job && note === "Finished.") queueMicrotask(() => {
        if (np.state() === snapshot) void np.play(job);
      });
      return;
    }
    if (id !== "all" && id !== pendingJob?.id) { reset(); return; }
    if (status !== "playing" && status !== "stopped-mid") { reset(); return; }
    if (status !== "playing") return;
    const boundary = prevPosition !== -1 && (position !== prevPosition || index < prevIndex);
    prevPosition = position;
    prevIndex = index;
    if (!boundary || !pendingJob) return;

    const job = pendingJob;
    const capturedIndex = index;
    const capturedItemId = itemId; // stable id across queue rebuilds — used for cross-mode lookup
    clearPending();

    // Track which occurrence (pass) of capturedItemId we are on. Multi-pass fixed-time
    // queues repeat the same itemId every pass; without this, the new-queue search would
    // always match pass 1 and restart playback from the beginning.
    // Add occurrenceBase so that a second replan in the same session (where the current
    // queue is already a sliced portion) counts occurrences from the original queue start,
    // not just from the slice point.
    //
    // Count only even-indexed clips (recordings). Gap clips share the preceding recording's
    // itemId; counting them inflates the occurrence and can cause the lastFound fallback
    // to land on a gap clip (starting the new session in silence).
    let capturedOccurrence = 0;
    if (capturedItemId) {
      for (let i = 0; i <= capturedIndex; i += 2) {
        if (np.atIndex(i)?.itemId === capturedItemId) capturedOccurrence++;
      }
      capturedOccurrence += occurrenceBase.get(capturedItemId) ?? 0;
    }

    // Build a job whose prepare() starts from the current recording.
    // - Non-loop mode: slice from safeIndex (plays suffix, then stops).
    // - Loop mode ("Until stopped"): rotate the full clips array so the loop covers
    //   all recordings. Without rotation the loop would only replay the suffix,
    //   omitting recordings that came before the current one.
    const replanJob: PlayJob = {
      ...job,
      prepare: async () => {
        const p = await job.prepare();
        if (!p) return p;
        // Resolve the start index: prefer itemId + occurrence lookup so cross-mode and
        // multi-pass replans find the right recording. Fall back to the raw capturedIndex
        // (clamped) when itemId is absent.
        let safeIndex = capturedIndex;
        if (capturedItemId) {
          let occ = 0;
          let found = -1;
          let lastFound = -1;
          // Search only even-indexed clips (recordings). Gaps share the preceding recording's
          // itemId; including them would let lastFound land on a gap and start in silence.
          for (let i = 0; i < p.clips.length; i += 2) {
            if (p.at(i).itemId === capturedItemId) {
              occ++;
              lastFound = i;
              if (occ === capturedOccurrence) { found = i; break; }
            }
          }
          // found: exact same occurrence (pass) in the new queue — use it.
          // lastFound ≥ 0: new queue has fewer passes (limit shortened) — resume from the
          //   last available recording occurrence rather than restarting from recording 1.
          // neither: itemId absent entirely (e.g. fixed-time limit too short) — start over.
          safeIndex = found >= 0 ? found : (lastFound >= 0 ? lastFound : 0);
        }
        safeIndex = Math.min(safeIndex, p.clips.length - 1);

        // Record the skipped-prefix occurrence counts so that a future replan in this
        // new (sliced) session can compute absolute occurrences correctly.  For loop
        // (rotation) mode the queue is not shortened, so the base stays empty.
        if (!p.loop && safeIndex > 0) {
          const newBase = new Map<string, number>();
          // Count only even-indexed clips (recordings) to stay consistent with the
          // even-only occurrence counting used when capturedOccurrence is computed.
          for (let i = 0; i < safeIndex; i += 2) {
            const id = p.at(i).itemId;
            if (id) newBase.set(id, (newBase.get(id) ?? 0) + 1);
          }
          occurrenceBase = newBase;
        } else {
          occurrenceBase = new Map();
        }

        if (safeIndex <= 0) return p;
        if (p.loop) {
          // Rotate: [safeIndex..end, 0..safeIndex-1] — full library, starting now.
          const rotatedClips = [...p.clips.slice(safeIndex), ...p.clips.slice(0, safeIndex)];
          if (!rotatedClips.length) return p;
          return {
            ...p,
            clips: rotatedClips,
            at: (i: number) => p.at((i + safeIndex) % p.clips.length),
          };
        }
        const slicedClips = p.clips.slice(safeIndex);
        if (!slicedClips.length) return p;
        return {
          ...p,
          clips: slicedClips,
          at: (i: number) => p.at(i + safeIndex),
        };
      },
    };
    void np.play(replanJob);
  });

  return {
    /** Mark a replan pending with the given job. Called when session settings change. */
    setPending(job: PlayJob, onFinish?: PlayJob) {
      const { position, index } = np.state();
      prevPosition = position;
      prevIndex = index;
      pendingJob = job;
      finishJob = onFinish;
    },
    clearPending,
    dispose: unsub,
  };
}
