import { newId } from "@/lib/library/model";
import { isValidAttemptId } from "@/lib/attemptIdCheck";

const KEY = "neville:anonymous-telemetry-id";
let cached: string | undefined;

/** Stable device identifier for anonymous telemetry; never contains user-entered data. */
export function anonymousTelemetryId(): string {
  if (cached) return cached;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && isValidAttemptId(saved)) return (cached = saved);
    cached = newId();
    localStorage.setItem(KEY, cached);
  } catch {
    cached ??= newId();
  }
  return cached;
}
