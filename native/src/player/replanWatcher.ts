// AT-4: replan logic extracted from library.tsx so it can be unit-tested directly.
import type { PlayJob } from "./nowPlaying";
import { makeNowPlaying } from "./nowPlaying";

/**
 * Watches a nowPlaying instance and, when a pending job has been set and position
 * advances to a new recording boundary, replays from the current recording with
 * the pending job's settings.
 *
 * Usage: call setPending() when session settings change while a session is active.
 * The replan fires at the next recording boundary — it never fires on status-only
 * transitions (play start, pause, resume), only on actual position advances.
 */
export function makeReplanWatcher(np: ReturnType<typeof makeNowPlaying>) {
  let pendingJob: PlayJob | null = null;
  let prevPosition = -1;

  const unsub = np.subscribe(() => {
    const { id, status, position, index, itemId } = np.state();
    if (id !== "all") { prevPosition = -1; pendingJob = null; return; }
    // stopped-mid: preserve state so a resume followed by a boundary can still replan.
    if (status !== "playing" && status !== "stopped-mid") { prevPosition = -1; pendingJob = null; return; }
    if (status !== "playing") return;
    if (prevPosition === -1) { prevPosition = position; return; } // first position — ignore
    if (position === prevPosition) return;
    prevPosition = position;
    if (!pendingJob) return;

    const job = pendingJob;
    const capturedIndex = index;
    const capturedItemId = itemId; // stable id across queue rebuilds — used for cross-mode lookup
    pendingJob = null;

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
        // Resolve the start index: prefer itemId lookup so cross-mode replans find the
        // right recording even when old-queue and new-queue orderings differ. Fall back
        // to the raw capturedIndex (clamped) when itemId is absent or not in new queue.
        let safeIndex = capturedIndex;
        if (capturedItemId) {
          let found = -1;
          for (let i = 0; i < p.clips.length; i++) {
            if (p.at(i).itemId === capturedItemId) { found = i; break; }
          }
          // When itemId is known but absent from the new queue (e.g. a fixed-time limit
          // too short to reach the current recording), start from the top of the new queue
          // rather than mapping the stale old-queue index onto a different queue shape.
          safeIndex = found >= 0 ? found : 0;
        }
        safeIndex = Math.min(safeIndex, p.clips.length - 1);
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
    setPending(job: PlayJob) { pendingJob = job; },
    dispose: unsub,
  };
}
