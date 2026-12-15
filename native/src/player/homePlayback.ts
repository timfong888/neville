import type { PlayJob } from "./nowPlaying";
import type { LoopMode } from "./loop";

/** Returns the PlayJob for Home play/next/prev when mode is "off" or "all".
 *  Returns null for "one" (the caller handles single-item loop). */
export function selectHomeJob(
  mode: LoopMode,
  heroIdx: number,
  items: Array<{ id: string }>,
  allJob: PlayJob,
  jobFrom: (prevId: string | null) => PlayJob,
): PlayJob | null {
  if (mode === "off" || mode === "all") {
    const baseJob = heroIdx <= 0 ? allJob : jobFrom(items[heroIdx - 1].id);
    if (mode === "off") {
      // Play the full queue once — same clips and start position as "all", but loop: false.
      return {
        ...baseJob,
        prepare: async () => {
          const p = await baseJob.prepare();
          return p ? { ...p, loop: false } : null;
        },
      };
    }
    return baseJob;
  }
  return null;
}
