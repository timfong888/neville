// Persistent session-length preference (#236). Framework-free.
import type { KV } from "../seams/kv.types";
import { watchSettingsChanged } from "./watchSettingsEvents";
import {
  DEFAULT_LOOPS,
  DEFAULT_SESSION_MODE,
  DEFAULT_TIME,
  MAX_LOOPS,
  SESSION_MODES,
  TIME_OPTIONS,
  type SessionMode,
} from "@/lib/session/planSession";

export type { SessionMode };
export { SESSION_MODES, TIME_OPTIONS, MAX_LOOPS, DEFAULT_LOOPS, DEFAULT_TIME, DEFAULT_SESSION_MODE };

export const SESSION_TARGET_KEY = "nvn_session_target";

export function parseSessionTarget(v: string | null | undefined, mode: SessionMode): number {
  const n = Number(v ?? "");
  if (!Number.isFinite(n) || n <= 0) return mode === "loops" ? DEFAULT_LOOPS : DEFAULT_TIME;
  if (mode === "loops") return Math.max(1, Math.min(MAX_LOOPS, Math.round(n)));
  return n;
}

export function makeSessionStore(kv: KV) {
  return {
    /** No screen sets a session length since #914 and #915. One stored by an older build would end
     *  playback at its limit whatever the loop control shows, so it is not read (#916). */
    async readMode(): Promise<SessionMode> {
      return DEFAULT_SESSION_MODE;
    },
    async readTarget(mode: SessionMode): Promise<number> {
      return parseSessionTarget(await kv.get(SESSION_TARGET_KEY), mode);
    },
    async writeTarget(target: number): Promise<boolean> {
      const saved = await kv.set(SESSION_TARGET_KEY, String(target));
      if (saved) watchSettingsChanged();
      return saved;
    },
  };
}
