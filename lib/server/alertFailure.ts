import "server-only";
import { waitUntil } from "@vercel/functions";
import { captureEvent } from "@/lib/server/telemetry";
import { recordFailureDurable, todayUTC, type DaySummary } from "@/lib/server/failureStore";

export type AlertKind = "script_failed" | "voice_failed" | "manifest_timeout" | "adult_models_unavailable";

type SafeFields = {
  route: string;
  reason?: string;
  model?: string | null;
  provider?: string;
  voice?: string;
  chunkIndex?: number;
  status?: number;
  elapsedMs?: number;
  attempt_id?: string;
  step?: string;
  try?: number;
};

function providerOf(model: string | null | undefined): string | undefined {
  if (!model) return undefined;
  const slash = model.indexOf("/");
  return slash > 0 ? model.slice(0, slash) : undefined;
}

const BUILD = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);

// When FAILURE_ALERT_THRESHOLD failures of the same kind are recorded in one day,
// auto-triage opens a GitHub issue without waiting for the daily orchestrator check.
const ALERT_THRESHOLD = Number(process.env.FAILURE_ALERT_THRESHOLD ?? "5");

// Record a failure durably and trigger auto-triage when the daily threshold is crossed.
// Does not capture a PostHog event — call captureEvent separately when needed.
export function accountFailureThreshold(kind: string, fields: { reason?: string; attempt_id?: string }): void {
  const reasonKey = `${kind}:${fields.reason ?? "unknown"}`;
  const work = recordFailureDurable(reasonKey, fields.attempt_id ?? "unknown")
    .then((count) => {
      if (count >= ALERT_THRESHOLD) {
        const day = todayUTC();
        const summary: DaySummary = { [reasonKey]: { count, sampleIds: fields.attempt_id ? [fields.attempt_id] : [] } };
        return import("@/lib/server/triage")
          .then(({ runTriage }) => runTriage(summary, day))
          .catch(() => {});
      }
    })
    .catch(() => {});
  try {
    waitUntil(work);
  } catch { /* outside request context — fire-and-forget is already in-flight */ }
}

export function alertFailure(kind: AlertKind, fields: SafeFields): void {
  const provider = fields.provider ?? providerOf(fields.model);
  const enriched = {
    ...fields,
    ...(provider ? { provider } : {}),
    ...(BUILD ? { build: BUILD } : {}),
  };
  console.error("[ALERT]", kind, JSON.stringify(enriched));
  captureEvent(kind, enriched);
  accountFailureThreshold(kind, { reason: fields.reason, attempt_id: fields.attempt_id });
}
