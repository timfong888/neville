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

    // Track which occurrence (pass) of capturedItemId we are on. Multi-pass fixed-time
    // queues repeat the same itemId every pass; without this, the new-queue search would
    // always match pass 1 and restart playback from the beginning.
    let capturedOccurrence = 0;
    if (capturedItemId) {
      for (let i = 0; i <= capturedIndex; i++) {
        if (np.atIndex(i)?.itemId === capturedItemId) capturedOccurrence++;
      }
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
          for (let i = 0; i < p.clips.length; i++) {
            if (p.at(i).itemId === capturedItemId) {
              occ++;
              lastFound = i;
              if (occ === capturedOccurrence) { found = i; break; }
            }
          }
          // found: exact same occurrence (pass) in the new queue — use it.
          // lastFound ≥ 0: new queue has fewer passes (limit shortened) — resume from the
          //   last available occurrence rather than restarting from recording 1.
          // neither: itemId absent entirely (e.g. fixed-time limit too short) — start over.
          safeIndex = found >= 0 ? found : (lastFound >= 0 ? lastFound : 0);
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
