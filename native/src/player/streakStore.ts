// Device-local daily listen streak (#729). Idempotent: multiple listens on
// the same calendar day count as one. UTC dates prevent timezone edge cases.
import type { KV } from "../seams/kv.types";
import { kv } from "../seams/kv";

export const STREAK_KEY = "nvn_streak";

export type StreakData = { days: number; lastDay: string };
export type StreakState = { days: number; todayDone: boolean };

function toUTCDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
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
      const today = toUTCDay(now);
      const yesterday = toUTCDay(now - 86_400_000);
      // Streak is live only if the last listen was today or yesterday.
      // Anything older means the streak broke; show 0 so the badge is accurate.
      if (stored.lastDay !== today && stored.lastDay !== yesterday) return { days: 0, todayDone: false };
      return { days: stored.days, todayDone: stored.lastDay === today };
    },
    async recordListen(now = Date.now()): Promise<void> {
      const raw = await kvImpl.get(STREAK_KEY);
      const stored = parseStored(raw);
      const today = toUTCDay(now);
      if (stored?.lastDay === today) return; // idempotent — same calendar day
      const yesterday = toUTCDay(now - 86_400_000);
      const newDays = stored?.lastDay === yesterday ? stored.days + 1 : 1;
      await kvImpl.set(STREAK_KEY, JSON.stringify({ days: newDays, lastDay: today }));
    },
  };
}

export const streakStore = makeStreakStore(kv);
