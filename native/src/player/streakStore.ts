// Device-local daily listen streak (#729). Idempotent: multiple listens on
// the same calendar day count as one. Uses device-local calendar day (not UTC).
import type { KV } from "../seams/kv.types";
import { kv } from "../seams/kv";

export const STREAK_KEY = "nvn_streak";

export type StreakData = { days: number; lastDay: string };
export type StreakState = { days: number; todayDone: boolean };

function toLocalDay(now: number): string {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Decrement the calendar date rather than subtracting 86 400 s — DST transitions can otherwise
// land on the wrong local day (e.g. spring-forward: now−24 h can land two days back).
function localYesterday(now: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  return toLocalDay(d.getTime());
}

function parseStored(raw: string | null): StreakData | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (
      v &&
      typeof v === "object" &&
      typeof (v as StreakData).days === "number" &&
      typeof (v as StreakData).lastDay === "string"
    ) {
      return v as StreakData;
    }
  } catch {}
  return null;
}

export function makeStreakStore(kvImpl: KV) {
  return {
    async read(now = Date.now()): Promise<StreakState> {
      const raw = await kvImpl.get(STREAK_KEY);
      const stored = parseStored(raw);
      if (!stored) return { days: 0, todayDone: false };
      const today = toLocalDay(now);
      const yesterday = localYesterday(now);
      // Streak is live only if the last listen was today or yesterday.
      // Anything older means the streak broke; show 0 so the badge is accurate.
      if (stored.lastDay !== today && stored.lastDay !== yesterday) return { days: 0, todayDone: false };
      return { days: stored.days, todayDone: stored.lastDay === today };
    },
    async recordListen(now = Date.now()): Promise<void> {
      const raw = await kvImpl.get(STREAK_KEY);
      const stored = parseStored(raw);
      const today = toLocalDay(now);
      if (stored?.lastDay === today) return; // idempotent — same local calendar day
      const yesterday = localYesterday(now);
      const newDays = stored?.lastDay === yesterday ? stored.days + 1 : 1;
      await kvImpl.set(STREAK_KEY, JSON.stringify({ days: newDays, lastDay: today }));
    },
  };
}

export const streakStore = makeStreakStore(kv);
