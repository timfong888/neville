// Pure logic for the script focus frame (phrase box) — no React, no native deps.
// Visual rendering is in native/src/ui/CurrentLinePanel.tsx.

/** Visual phase of the script focus frame for a single line. */
export type LinePhase = "speaking" | "done" | "next";

/**
 * True when the phrase box should be visible.
 * Shows during active playback (playing or paused mid-session), not during
 * idle, preparing, or finished states. AT-6.
 */
export function shouldShowPhraseBox(npStatus: string): boolean {
  return npStatus === "playing" || npStatus === "stopped-mid";
}

/**
 * Compute the visual phase and rail fill for the focus frame.
 *
 * @param progress - overall clip progress (0–1) from nowPlaying
 * @param lineIndex - the current line index (from lineForProgress)
 * @param prevLineIndex - the line index from the previous render (phase transition detection)
 * @param lineStarts - fractional start positions from Manifestation.lineStarts (optional)
 * @param lineEnds - fractional end positions from Manifestation.lineEnds (optional, issue #340)
 * @returns phase and railFill (0–1) for rendering. AT-7.
 */
export function computeLinePhase(
  progress: number,
  lineIndex: number,
  prevLineIndex: number,
  lineStarts: number[] | undefined,
  lineEnds: number[] | undefined,
): { phase: LinePhase; railFill: number } {
  if (lineIndex !== prevLineIndex) {
    return { phase: "next", railFill: 0 };
  }

  const starts = lineStarts ?? [];
  const start = starts[lineIndex] ?? 0;
  // If lineEnds is present, the done window runs from lineEnd to nextLineStart.
  // If absent, the fill runs all the way to the next line's start.
  const nextStart = starts[lineIndex + 1] ?? 1;
  const lineEnd = lineEnds?.[lineIndex] ?? nextStart;
  const span = lineEnd - start;
  const fill = span > 0 ? Math.min(1, Math.max(0, (progress - start) / span)) : 0;

  if (lineEnds && progress >= lineEnd) {
    return { phase: "done", railFill: 1 };
  }

  return { phase: "speaking", railFill: fill };
}
