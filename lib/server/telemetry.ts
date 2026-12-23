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

// Failures also carry a uuid derived from attempt+step+try (without event name): PostHog merges
// events that share uuid+distinct_id, so both a server event and the client's attempt_failed
// fallback for the same attempt+step+try count once, and a second serverless instance cannot
// store the same failure twice.
const FAILURE_EVENTS = new Set(["script_failed", "voice_failed", "manifest_timeout", "adult_models_unavailable", "server_error", "attempt_failed"]);

function uuidFrom(key: string): string {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function failureUuidKey(p: SafeProps): string | null {
  if (!p.attempt_id) return null;
  // Excludes event name so server and client reports for the same attempt+step+try share a UUID.
  return `${p.attempt_id}\x00${p.step ?? ""}\x00${p.try ?? 0}`;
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
  // Mark as recorded before the async fetch so withAttemptHeaders can set X-Failure-Recorded
  // on the response — the trade-off is that if PostHog is unreachable the client suppression
  // still fires; the UUID dedup below prevents duplicate counting when both events arrive.
  if (properties.attempt_id && FAILURE_EVENTS.has(event)) markFailureRecorded(properties.attempt_id);
  const fuk = FAILURE_EVENTS.has(event) ? failureUuidKey(properties) : null;
  const uuid = fuk ? uuidFrom(fuk) : undefined;
  const work = Promise.resolve()
    .then(() =>
      fetch("https://us.i.posthog.com/capture/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: key, event, distinct_id: "server", properties, ...(uuid ? { uuid } : {}) }),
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
