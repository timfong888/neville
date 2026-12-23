import "server-only";
import { createHash } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { markFailureRecorded, resetFailureMarks } from "@/lib/server/failureMarker";

export type SafeProps = {
  source?: string;
  reason_code?: string;
  route?: string;
  reason?: string;
  model?: string | null;
  provider?: string;
  voice?: string;
  chunkIndex?: number;
  status?: number;
  elapsedMs?: number;
  audioElapsedMs?: number;
  requestId?: string;
  build?: string;
  attempt_id?: string;
  step?: string;
  try?: number;
  /** Estimated voice/speech cost in USD. */
  estUsd?: number | null;
  /** Characters synthesized (upper-bound billing estimate). */
  chars?: number;
  /** Intended recording duration in minutes. */
  durationMinutes?: number;
  /** Output audio file size in bytes. */
  audioBytes?: number;
  /** Number of script lines. */
  lines?: number;
  /** Whether audio was stored out-of-band rather than inlined in the response. */
  stored?: boolean;
};

// Dedup: skip if the same attempt+step+try+event was already sent in this process instance.
const sentKeys = new Set<string>();

function dedupKey(event: string, p: SafeProps): string | null {
  if (!p.attempt_id) return null;
  return `${p.attempt_id}\x00${p.step ?? ""}\x00${p.try ?? 0}\x00${event}`;
}

// Failures also carry a uuid derived from the same key: PostHog merges events that share uuid, name,
// distinct_id and UTC day, so a second serverless instance cannot store the same failure twice.
const FAILURE_EVENTS = new Set(["script_failed", "voice_failed", "manifest_timeout", "adult_models_unavailable", "server_error", "attempt_failed"]);

function uuidFrom(key: string): string {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Clears dedup state between tests. */
export function resetSentKeys(): void { sentKeys.clear(); resetFailureMarks(); }

export function captureEvent(event: string, properties: SafeProps): void {
  const dk = dedupKey(event, properties);
  if (dk) {
    if (sentKeys.has(dk)) return;
    sentKeys.add(dk);
  }
  const key = process.env.POSTHOG_KEY;
  if (!key) return;
  // Only mark as recorded when the event will actually be queued — avoids suppressing the
  // client's attempt_failed in staging/misconfigured previews where no event is ever sent.
  if (properties.attempt_id && FAILURE_EVENTS.has(event)) markFailureRecorded(properties.attempt_id);
  const work = Promise.resolve()
    .then(() =>
      fetch("https://us.i.posthog.com/capture/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: key, event, distinct_id: "server", properties, ...(dk && FAILURE_EVENTS.has(event) ? { uuid: uuidFrom(dk) } : {}) }),
        signal: AbortSignal.timeout(2000),
      }),
    )
    .catch(() => {});
  try {
    waitUntil(work);
  } catch {
    // waitUntil unavailable outside a Vercel request context; work is already fire-and-forget
  }
}
