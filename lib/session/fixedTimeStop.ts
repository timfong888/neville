// Fixed-time stop rule for Play All (issue 398).
//
// Rule (Tim, 2026-12-01): play a recording only if the cumulative time
// INCLUDING that recording is strictly less than the fixed time limit.
// Never start a run that would end at or after the limit; never cut a recording.
//
// Edge cases (recorded 2026-12-01):
// - Exactly equal (cumulative == limit): does NOT start the next recording.
// - First recording >= limit: plays it anyway (warn: true); at least one recording always plays.
// - Gap between recordings counts toward cumulative; the gap after the LAST recording is not
//   played (the clip list ends on a recording, so music fades out naturally).
// - Cumulative counts across playlist wraps: `durations[i % durations.length]`.
// - If durations is empty: returns count=0.

export type FixedTimeResult = {
  /** Number of recordings to play. Always >= 1 when durations is non-empty. */
  count: number;
  /** True when the first recording alone exceeds the limit. Play it, but surface a warning. */
  warn: boolean;
};

/**
 * @param durations   Recording durations in seconds (repeats as the playlist wraps).
 * @param gapSec      Gap between recordings in seconds (not appended after the last recording).
 * @param limitSec    Fixed time limit in seconds.
 */
export function fixedTimeStop(
  durations: number[],
  gapSec: number,
  limitSec: number,
): FixedTimeResult {
  if (durations.length === 0) return { count: 0, warn: false };

  const dur = (i: number) => Math.max(0, durations[i % durations.length]);
  const firstDur = dur(0);

  // The first recording must always play, even if it exceeds the limit.
  if (firstDur >= limitSec) return { count: 1, warn: true };

  let cumulative = firstDur;
  let count = 1;

  // Derive a safe upper bound. Use clamped durations so negatives don't produce
  // a ≤0 cap. Use the smallest *positive* clamped duration (not absolute minimum)
  // so zero-duration entries don't shrink the cap below what the loop needs.
  // Multiply by durations.length to account for cycles that contain zero-duration
  // recordings. If there are no positive durations and no gap, every step is free
  // (all-zero / all-gap=0); fall back to durations.length + 1 to bound the run.
  const clampedDurs = durations.map((d) => Math.max(0, d));
  const posDurs = clampedDurs.filter((d) => d > 0);
  const minPosDur = posDurs.length > 0 ? Math.min(...posDurs) : 0;
  const minStep = minPosDur + Math.max(0, gapSec);
  const safeCap = minStep > 0
    ? Math.ceil(limitSec / minStep) * durations.length + 1
    : durations.length + 1;

  for (let i = 1; i <= safeCap; i++) {
    // The next candidate: gap before it + its own duration
    const next = cumulative + gapSec + dur(i);
    // Strictly less than: equal means "would end exactly at the limit" → do not start.
    if (next >= limitSec) break;
    cumulative = next;
    count++;
  }

  return { count, warn: false };
}
