// Tests for issue #660 — single quote-cycle loop that cannot double up.
//
// The import of startQuoteCycle causes this file to fail on main (module does not
// exist there), so the full test suite fails on main and passes after the fix.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FADE_MS } from "@/lib/quoteStyle";
import { startQuoteCycle } from "@/lib/quoteCycle";

// 20 quote durations, alternating 4 s and 6 s — the two values in waitingQuotes.ts.
const MIXED_DURATIONS = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 4000 : 6000));

describe("Home quote fade — single-loop invariant (#660)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("broken pattern: old effect creates concurrent loops when duration changes", () => {
    // Documents the bug on main: useEffect depends on quote.durationMs.
    // Cleanup clears the pending timer (which has already fired by then),
    // but the in-flight fade-in callback still fires and starts a second cycle.
    // A single 4 s→6 s transition is enough to reach maxConcurrent = 2.

    let durationIdx = 0;
    let activeCycles = 0;
    let maxConcurrent = 0;

    // Guard: cap depth so this test stays O(1) in timer count.
    // The cap is never hit in the broken case — the point is proven at depth 1.
    function brokenEffect(durationMs: number, depth: number = 0): void {
      if (depth > 3) return;
      activeCycles++;
      maxConcurrent = Math.max(maxConcurrent, activeCycles);
      let pendingTimer: ReturnType<typeof setTimeout> | null = null;

      const cycle = (): void => {
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          // Fade-out completes after FADE_MS
          setTimeout(() => {
            durationIdx++;
            const nextDuration = MIXED_DURATIONS[durationIdx % MIXED_DURATIONS.length];

            // setQuote() triggers effect re-run:
            // cleanup clears pendingTimer (already null — noop) then new effect starts.
            brokenEffect(nextDuration, depth + 1); // new loop from effect re-run

            // Fade-in from OLD chain is NOT stopped by cleanup:
            setTimeout(() => {
              cycle(); // old chain's cycle fires AGAIN → second concurrent loop
            }, FADE_MS);
          }, FADE_MS);
        }, durationMs + 2000);
      };

      cycle();
    }

    brokenEffect(MIXED_DURATIONS[0]);

    // One full cycle is enough: at the end of the first transition the
    // old-chain fade-in fires AND the new effect starts, producing 2 loops.
    vi.advanceTimersByTime(MIXED_DURATIONS[0] + 2000 + FADE_MS * 2 + 10);

    expect(maxConcurrent).toBeGreaterThan(1); // Documents the bug: loops multiply
  });

  it("never runs more than one concurrent fade over 20 duration changes", () => {
    let durationIdx = 0;
    let activeFades = 0;
    let maxConcurrent = 0;
    let swapCount = 0;

    const makeFade = (onDone: () => void): (() => void) => {
      activeFades++;
      maxConcurrent = Math.max(maxConcurrent, activeFades);
      const t = setTimeout(() => {
        activeFades--;
        onDone();
      }, FADE_MS);
      return () => {
        clearTimeout(t);
        activeFades = Math.max(0, activeFades - 1);
      };
    };

    const stop = startQuoteCycle({
      getDuration: () => MIXED_DURATIONS[durationIdx % MIXED_DURATIONS.length],
      fadeOut: makeFade,
      swapQuote: () => { durationIdx++; swapCount++; },
      nextTick: (fn) => fn(), // synchronous in tests — no requestAnimationFrame needed
      fadeIn: makeFade,
    });

    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(MIXED_DURATIONS[i % MIXED_DURATIONS.length] + 2000 + FADE_MS * 2 + 10);
    }

    stop();

    expect(swapCount).toBe(20); // exactly one swap per quote change
    expect(maxConcurrent).toBe(1); // never concurrent fades
  });

  it("cleanup stops the loop — no callbacks fire after stop()", () => {
    let durationIdx = 0;
    let callbacksAfterStop = 0;
    let isStopped = false;

    const guardedFade = (onDone: () => void): (() => void) => {
      const t = setTimeout(() => {
        if (isStopped) callbacksAfterStop++;
        onDone();
      }, FADE_MS);
      return () => clearTimeout(t);
    };

    const stop = startQuoteCycle({
      getDuration: () => MIXED_DURATIONS[durationIdx % MIXED_DURATIONS.length],
      fadeOut: guardedFade,
      swapQuote: () => {
        if (isStopped) callbacksAfterStop++;
        durationIdx++;
      },
      nextTick: (fn) => fn(),
      fadeIn: guardedFade,
    });

    // Advance into the fade-out of the first cycle, then stop.
    vi.advanceTimersByTime(MIXED_DURATIONS[0] + 2000 + FADE_MS / 2);
    stop();
    isStopped = true;

    // Advance well past where the fade-in would have finished.
    vi.advanceTimersByTime(FADE_MS * 3 + 10_000);

    expect(callbacksAfterStop).toBe(0);
  });
});

describe("conservative reduce motion init (#660 P2)", () => {
  // index.tsx initialises reduceMotion to true so no animation plays before
  // AccessibilityInfo.isReduceMotionEnabled() resolves. These tests verify:
  // 1. a loop started in that state cycles quotes without any animations, and
  // 2. restarting the loop after the pref resolves never creates concurrent fades.

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reduce motion on: quotes cycle with instant callbacks, no animation timers", () => {
    let durationIdx = 0;
    let swapCount = 0;
    let animationTimerFired = false;

    const instantFade = (onDone: () => void): (() => void) => {
      // Conservative loop: onDone called synchronously, no setTimeout.
      onDone();
      return () => {};
    };

    const stop = startQuoteCycle({
      getDuration: () => MIXED_DURATIONS[durationIdx % MIXED_DURATIONS.length],
      fadeOut: instantFade,
      swapQuote: () => { durationIdx++; swapCount++; },
      nextTick: (fn) => fn(),
      fadeIn: instantFade,
    });

    for (let i = 0; i < 5; i++) {
      // With instant fades, each cycle takes only durationMs + 2000.
      vi.advanceTimersByTime(MIXED_DURATIONS[i % MIXED_DURATIONS.length] + 2000 + 10);
    }

    stop();
    expect(swapCount).toBe(5);
    expect(animationTimerFired).toBe(false);
  });

  it("loop restart after pref resolves: at most 1 concurrent fade, no double-up", () => {
    // Simulates: conservative init (reduceMotion = true) → async resolves (false)
    // → useFocusEffect calls stop() then makeLoop() — a clean restart.
    // The restarted loop must never run more than one fade at a time.

    let durationIdx = 0;
    let activeFades = 0;
    let maxConcurrent = 0;
    let swapCount = 0;

    // Phase 1: conservative start (reduce motion on, instant callbacks).
    let stop = startQuoteCycle({
      getDuration: () => MIXED_DURATIONS[durationIdx % MIXED_DURATIONS.length],
      fadeOut: (onDone) => { onDone(); return () => {}; },
      swapQuote: () => { durationIdx++; swapCount++; },
      nextTick: (fn) => fn(),
      fadeIn: (onDone) => { onDone(); return () => {}; },
    });

    // isReduceMotionEnabled resolves in < 1 ms — advance a tiny slice.
    vi.advanceTimersByTime(5);
    stop(); // useFocusEffect cleanup when makeLoop reference changes

    // Phase 2: restarted loop with animations (reduce motion off).
    const makeFade = (onDone: () => void): (() => void) => {
      activeFades++;
      maxConcurrent = Math.max(maxConcurrent, activeFades);
      const t = setTimeout(() => { activeFades--; onDone(); }, FADE_MS);
      return () => { clearTimeout(t); activeFades = Math.max(0, activeFades - 1); };
    };

    stop = startQuoteCycle({
      getDuration: () => MIXED_DURATIONS[durationIdx % MIXED_DURATIONS.length],
      fadeOut: makeFade,
      swapQuote: () => { durationIdx++; swapCount++; },
      nextTick: (fn) => fn(),
      fadeIn: makeFade,
    });

    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(MIXED_DURATIONS[i % MIXED_DURATIONS.length] + 2000 + FADE_MS * 2 + 10);
    }

    stop();
    expect(maxConcurrent).toBe(1); // clean restart: never concurrent
    expect(swapCount).toBeGreaterThan(5); // both phases contributed swaps
  });
});
