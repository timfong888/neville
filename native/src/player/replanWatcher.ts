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
    const { id, status, position, index } = np.state();
    if (id !== "all") { prevPosition = -1; pendingJob = null; return; }
    // stopped-mid: preserve state so a resume followed by a boundary can still replan.
    if (status !== "playing" && status !== "stopped-mid") { prevPosition = -1; pendingJob = null; return; }
    if (status !== "playing") return;
    if (prevPosition === -1) { prevPosition = position; return; } // first position — ignore
    if (position === prevPosition) return;
    prevPosition = position;
    if (!pendingJob) return;

    const job = pendingJob;
    const capturedIndex = index; // clip index of the recording that just started
    pendingJob = null;

    // Build a job whose prepare() slices clips to start from the current recording,
    // so playback continues from recording N rather than restarting at recording 1.
    const replanJob: PlayJob = {
      ...job,
      prepare: async () => {
        const p = await job.prepare();
        if (!p || capturedIndex <= 0) return p;
        const safeIndex = Math.min(capturedIndex, p.clips.length - 1);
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
