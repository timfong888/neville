// Pure quote-cycle loop controller for the Home screen.
// No React Native imports — testable with Vitest.

export type QuoteCycleOpts = {
  /** Returns the display duration for the current quote (ms). Read from a ref, not reactive state. */
  getDuration: () => number;
  /** Starts the fade-out. Must call onDone when the animation completes; returns a stop fn. */
  fadeOut: (onDone: () => void) => () => void;
  /** Swaps the visible quote text while opacity is 0. */
  swapQuote: () => void;
  /** Defers one tick so the new text renders before the fade-in starts. */
  nextTick: (fn: () => void) => void;
  /** Starts the fade-in. Must call onDone when the animation completes; returns a stop fn. */
  fadeIn: (onDone: () => void) => () => void;
};

/**
 * Starts one quote-cycle loop that owns the full lifecycle:
 *   wait → fade-out → swap → (tick) → fade-in → repeat.
 *
 * Returns a cleanup function that fully stops the loop, including any
 * in-flight animation. Never double-ups because:
 * - deps are empty (no re-run on duration change)
 * - duration is read from a ref, not reactive state
 * - cleanup stops the animation, not just the pending timer
 */
export function startQuoteCycle(opts: QuoteCycleOpts): () => void {
  let stopped = false;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let stopCurrentAnimation: (() => void) | null = null;

  const cycle = (): void => {
    if (stopped) return;
    const durationMs = opts.getDuration();

    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      if (stopped) return;

      stopCurrentAnimation = opts.fadeOut(() => {
        stopCurrentAnimation = null;
        if (stopped) return;

        opts.swapQuote();

        opts.nextTick(() => {
          if (stopped) return;

          stopCurrentAnimation = opts.fadeIn(() => {
            stopCurrentAnimation = null;
            cycle();
          });
        });
      });
    }, durationMs + 2000);
  };

  cycle();

  return (): void => {
    stopped = true;
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (stopCurrentAnimation !== null) {
      stopCurrentAnimation();
      stopCurrentAnimation = null;
    }
  };
}
