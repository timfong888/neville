"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { emptyQuoteState, nextQuote, type Quote, type QuoteState } from "@/lib/waitingQuotes";

const REDUCED_MOTION_MS = 4000;

/**
 * Home-page Neville quote carousel — no progress bar, calm and prominent.
 * Cycles through the full quote list (round-robin, no repeats per cycle) with
 * a 400 ms cross-fade. Respects prefers-reduced-motion.
 */
export function NevilleQuotesFade() {
  const stateRef = useRef<QuoteState>(emptyQuoteState());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const reduceMotionRef = useRef(false);
  const currentQuoteRef = useRef<Quote | null>(null);
  const [currentQuote, setCurrentQuote] = useState<Quote | null>(null);
  const [visible, setVisible] = useState(true);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => () => { mountedRef.current = false; }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduceMotion(mq.matches);
    reduceMotionRef.current = mq.matches;
    const handler = (e: MediaQueryListEvent) => {
      setReduceMotion(e.matches);
      reduceMotionRef.current = e.matches;
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const advance = useCallback(() => {
    const rm = reduceMotionRef.current;

    const show = (q: Quote) => {
      if (!mountedRef.current) return;
      setCurrentQuote(q);
      currentQuoteRef.current = q;
      setVisible(true);
      timerRef.current = setTimeout(advance, rm ? REDUCED_MOTION_MS : q.durationMs);
    };

    const { quote: q, nextState } = nextQuote(stateRef.current, Math.random);
    stateRef.current = nextState;

    if (rm) {
      show(q);
    } else {
      setVisible(false);
      fadeTimerRef.current = setTimeout(() => show(q), 400);
    }
  }, []);

  useEffect(() => {
    const q = currentQuoteRef.current;
    if (!q) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    timerRef.current = setTimeout(advance, reduceMotion ? REDUCED_MOTION_MS : q.durationMs);
  }, [reduceMotion, advance]);

  useEffect(() => {
    const { quote: q, nextState } = nextQuote(stateRef.current, Math.random);
    stateRef.current = nextState;
    setCurrentQuote(q);
    currentQuoteRef.current = q;
    timerRef.current = setTimeout(advance, reduceMotionRef.current ? REDUCED_MOTION_MS : q.durationMs);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    };
  }, [advance]);

  if (!currentQuote) return null;

  return (
    <div
      style={{
        textAlign: "center",
        padding: "2rem 0 1.5rem",
        minHeight: "6rem",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        aria-live="polite"
        style={{
          transition: reduceMotion ? undefined : "opacity 0.4s ease-in-out",
          opacity: visible ? 1 : 0,
          maxWidth: "540px",
        }}
      >
        <p
          style={{
            margin: 0,
            fontFamily: "var(--serif)",
            fontSize: "clamp(18px, 4vw, 26px)",
            fontWeight: 500,
            lineHeight: 1.35,
            color: "var(--accent-text)",
            textWrap: "balance",
          } as React.CSSProperties}
        >
          &ldquo;{currentQuote.text}&rdquo;
        </p>
        {currentQuote.source && (
          <p
            style={{
              margin: "10px 0 0",
              fontSize: "13px",
              color: "var(--muted)",
              fontStyle: "italic",
              letterSpacing: "0.03em",
            }}
          >
            — Neville Goddard
          </p>
        )}
      </div>
    </div>
  );
}
