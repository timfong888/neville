import "server-only";
import { createHash } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { safeAttemptId } from "@/lib/attemptIdCheck";
import { telemetryIdentity } from "@/lib/server/telemetryIdentity";

export type SafeProps = {
  source?: string;
  route?: string;
  reason?: string;
  /** The kind of error the app saw: a code from the events route's list, never the message. */
  error_class?: string;
  /** Which content rule refused a script: a code, never the matched text. */
  category?: string;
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
  /** False when a paid call failed; it may still have been billed in part. */
  ok?: boolean;
  /** Length of the recording a paid call produced, in seconds. */
  audioSec?: number;
  /** OpenRouter's ids for the requests behind a paid call, comma separated. */
  generation_ids?: string;
  /** Whether audio was stored out-of-band rather than inlined in the response. */
  stored?: boolean;
};

// Dedup: skip if the same attempt+step+try+event was already sent in this process instance.
const sentKeys = new Set<string>();

function dedupKey(event: string, p: SafeProps): string | null {
  if (!p.attempt_id) return null;
  return `${p.attempt_id}\x00${p.step ?? ""}\x00${p.try ?? 0}\x00${event}`;
}

// Failures also carry a uuid derived from attempt+step+try, so a second serverless instance cannot
// store the same failure twice. The app reports failures too; group by attempt_id to count attempts.
const FAILURE_EVENTS = new Set(["script_failed", "voice_failed", "manifest_timeout", "adult_models_unavailable", "server_error", "attempt_failed"]);

function uuidFrom(key: string): string {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function failureUuidKey(p: SafeProps): string | null {
  if (!p.attempt_id || p.attempt_id === "unknown") return null;
  return `${p.attempt_id}\x00${p.step ?? ""}\x00${p.try ?? 0}`;
}

/** Clears dedup state between tests. */
export function resetSentKeys(): void { sentKeys.clear(); }

/** `onceKey` names one real occurrence. It replaces the attempt+step+try key, here and in the stored uuid. */
export function captureEvent(event: string, properties: SafeProps, onceKey?: string): void {
  const distinctId = telemetryIdentity();
  if (!distinctId) return;
  const once = onceKey && `${event}\x00${onceKey}`;
  const dk = once || dedupKey(event, properties);
  if (dk) {
    if (sentKeys.has(dk)) return;
    sentKeys.add(dk);
  }
  const key = process.env.POSTHOG_KEY;
  if (!key) return;
  // Sanitized after the dedup key, so two bad ids in one process do not swallow each other.
  const sent = properties.attempt_id ? { ...properties, attempt_id: safeAttemptId(properties.attempt_id) } : properties;
  const fuk = once || (FAILURE_EVENTS.has(event) ? failureUuidKey(sent) : null);
  const uuid = fuk ? uuidFrom(fuk) : undefined;
  const work = Promise.resolve()
    .then(() =>
      fetch("https://us.i.posthog.com/capture/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: key, event, distinct_id: distinctId, properties: sent, ...(uuid ? { uuid } : {}) }),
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
