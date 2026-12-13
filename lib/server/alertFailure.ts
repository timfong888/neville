import "server-only";
import { waitUntil } from "@vercel/functions";
import { captureEvent } from "@/lib/server/telemetry";
import { recordFailure, todayUTC, type DaySummary } from "@/lib/server/failureStore";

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

function triggerAutoTriage(reasonKey: string, count: number, attemptId: string | undefined): void {
  const day = todayUTC();
  const summary: DaySummary = { [reasonKey]: { count, sampleIds: attemptId ? [attemptId] : [] } };
  const work = import("@/lib/server/triage")
    .then(({ runTriage }) => runTriage(summary, day))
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
  const reasonKey = `${kind}:${fields.reason ?? "unknown"}`;
  const count = recordFailure(reasonKey, fields.attempt_id ?? "unknown");
  if (count >= ALERT_THRESHOLD) {
    triggerAutoTriage(reasonKey, count, fields.attempt_id);
  }
}
