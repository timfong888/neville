// Asks the cheap text model whether a person's own script is fine to record.
// Fails closed: no answer means no recording.
import "server-only";
import limits from "@/config/limits.json";
import { OPENROUTER } from "@/lib/server/openrouter";
import { vetModels } from "@/lib/server/writer";
import { findMinorAgeLine } from "@/lib/rerecord";
import { buildVetSystem, explicitVerdict, findAdultAgePhrase, parseVetReply, verdict, type VetReasonCode } from "@/lib/server/deepenVetSupport";

export type VetModelCall = {
  model: string;
  /** HTTP status, "timeout" for a network abort, or "parse_error" for a JSON failure. */
  status: number | "timeout" | "parse_error";
  costUsd: number | null;
};

export type Vet =
  | { ok: true; model: string; costUsd: number | null; explicit: boolean; modelCalls: VetModelCall[] }
  | { ok: false; reason: "rejected"; vetCode: VetReasonCode | null; lineIndex: number | null; model: string; costUsd: number | null; modelCalls: VetModelCall[] }
  | { ok: false; reason: "empty"; model: string; costUsd: number | null; modelCalls: VetModelCall[] }
  | { ok: false; reason: "unavailable"; modelCalls: VetModelCall[] };

type CallOutcome =
  | { tag: "retry"; status: number | "timeout" }
  | { tag: "unavailable"; status: number | "parse_error" }
  | { tag: "empty"; costUsd: number | null }
  | { tag: "verdict"; reply: string; costUsd: number | null };

/**
 * Chooses an independent model for a second opinion.  The configured model is
 * preferred, but excludes every model in `usedModels` (all models attempted in
 * the first pass, including those that were rate-limited) so a 429-skipped model
 * is never re-selected and given another chance to silently approve.
 */
export function secondOpinionModel(
  usedModels: ReadonlySet<string>,
  configuredModel: string | undefined,
  configuredVetModels: readonly string[],
): string | null {
  return [configuredModel, ...configuredVetModels].find(
    (model): model is string => model !== undefined && !usedModels.has(model),
  ) ?? null;
}

async function callOnce(
  key: string,
  model: string,
  lines: string[],
  isAdult: boolean,
  listenerFirstName: string | undefined,
  timeoutMs: number,
  adultAgePhrase: string | undefined,
  childQuestion: boolean,
): Promise<CallOutcome> {
  let res: Response;
  try {
    res = await fetch(`${OPENROUTER}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Neville" },
      body: JSON.stringify({
        model,
        max_tokens: 24,
        temperature: 0,
        usage: { include: true },
        messages: [
          { role: "system", content: buildVetSystem(isAdult, listenerFirstName, adultAgePhrase, childQuestion) },
          { role: "user", content: JSON.stringify({ lines }) },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { tag: "retry", status: "timeout" };
  }
  if (res.status === 429 || res.status >= 500) return { tag: "retry", status: res.status };
  if (!res.ok) return { tag: "unavailable", status: res.status };
  try {
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { cost?: unknown };
    };
    const content = json.choices?.[0]?.message?.content;
    const costUsd = typeof json.usage?.cost === "number" ? json.usage.cost : null;
    if (typeof content !== "string") return { tag: "empty", costUsd };
    return { tag: "verdict", reply: content, costUsd };
  } catch {
    return { tag: "unavailable", status: "parse_error" };
  }
}

const VET_RETRY_BACKOFF_MS = 200;

/**
 * `childQuestion` also asks whether anyone under 18 appears in sexual or body-contact content.
 * Only a plain OK then passes: an explicit marker is a rejection, and no second model can overrule a no.
 */
export async function vetScript(
  key: string,
  lines: string[],
  isAdult = false,
  listenerFirstName?: string,
  childQuestion = false,
): Promise<Vet> {
  // Deterministic pre-check (all tiers, scripts ≤ 60 lines): a stated age under 18 in
  // "N year old" / "N-year-old" form is a hard block — no model call, no second opinion.
  const minorAgeLine = findMinorAgeLine(lines);
  if (minorAgeLine !== null) {
    return { ok: false, reason: "rejected", vetCode: "minor", lineIndex: minorAgeLine, model: "pre-check", costUsd: 0, modelCalls: [] };
  }

  // Detect explicit adult-age phrases so the prompt can warn the model not to flag them as minor.
  const adultAgePhrase = findAdultAgePhrase(lines);

  let models: string[];
  try {
    models = await vetModels();
  } catch {
    return { ok: false, reason: "unavailable", modelCalls: [] };
  }
  // A model that is rate-limited or down (429, 5xx, no answer in time) hands
  // over to the next configured one, at most three, within about 12 s in all.
  // A short backoff before each retry avoids immediate re-hammering.
  const deadline = Date.now() + 12_000;
  let firstResult: Vet | null = null;
  const attemptedModels = new Set<string>();
  const modelCalls: VetModelCall[] = [];

  const threeModels = models.slice(0, 3);
  // Divide the total budget evenly so a timeout on model N cannot exhaust the
  // headroom needed for models N+1…: each call gets at most this many ms.
  const perCallTimeoutMs = Math.floor(
    (12_000 - (threeModels.length - 1) * VET_RETRY_BACKOFF_MS) / threeModels.length,
  );
  for (let i = 0; i < threeModels.length; i++) {
    const model = threeModels[i];
    if (i > 0) {
      await new Promise<void>((r) => setTimeout(r, VET_RETRY_BACKOFF_MS));
    }
    const left = deadline - Date.now();
    if (left < 2_000) break;
    attemptedModels.add(model);
    const outcome = await callOnce(key, model, lines, isAdult, listenerFirstName, Math.min(perCallTimeoutMs, left), adultAgePhrase ?? undefined, childQuestion);
    if (outcome.tag === "retry") {
      console.warn("[vet_model_failed]", JSON.stringify({ model, status: outcome.status, reason: "retry" }));
      modelCalls.push({ model, status: outcome.status, costUsd: null });
      continue;
    }
    if (outcome.tag === "unavailable") {
      console.warn("[vet_model_failed]", JSON.stringify({ model, status: outcome.status, reason: "unavailable" }));
      modelCalls.push({ model, status: outcome.status, costUsd: null });
      firstResult = { ok: false, reason: "unavailable", modelCalls };
      break;
    }
    if (outcome.tag === "empty") {
      console.warn("[vet_model_failed]", JSON.stringify({ model, status: 200, reason: "empty_body" }));
      modelCalls.push({ model, status: 200, costUsd: outcome.costUsd });
      firstResult = { ok: false, reason: "empty", model, costUsd: outcome.costUsd, modelCalls };
      break;
    }
    // verdict
    const { reply, costUsd } = outcome;
    modelCalls.push({ model, status: 200, costUsd });
    if (childQuestion && explicitVerdict(reply)) {
      return { ok: false, reason: "rejected", vetCode: "minor", lineIndex: null, model, costUsd, modelCalls };
    }
    if (verdict(reply)) {
      firstResult = { ok: true, model, costUsd, explicit: isAdult && explicitVerdict(reply), modelCalls };
      break;
    }
    const { code: vetCode, lineIndex } = parseVetReply(reply);
    firstResult = { ok: false, reason: "rejected", vetCode, lineIndex, model, costUsd, modelCalls };
    break;
  }

  if (firstResult === null) return { ok: false, reason: "unavailable", modelCalls };

  // For nonconsent, and for minor on adult-tier accounts: ask a stronger model once.
  // Block only if both say NO (a single cheap-model false positive must not hard-block adult content).
  if (
    !childQuestion &&
    firstResult.ok === false &&
    firstResult.reason === "rejected" &&
    (firstResult.vetCode === "nonconsent" || (firstResult.vetCode === "minor" && isAdult))
  ) {
    const configuredSecondModel = (limits as unknown as { vetSecondOpinionModel?: string }).vetSecondOpinionModel;
    const secondModel = secondOpinionModel(attemptedModels, configuredSecondModel, models);
    if (secondModel) {
      const left = deadline - Date.now();
      if (left >= 2_000) {
        const outcome2 = await callOnce(key, secondModel, lines, isAdult, listenerFirstName, Math.min(8_000, left), adultAgePhrase ?? undefined, false);
        if (outcome2.tag === "retry" || outcome2.tag === "unavailable") {
          console.warn("[vet_model_failed]", JSON.stringify({ model: secondModel, status: outcome2.status, reason: outcome2.tag }));
          modelCalls.push({ model: secondModel, status: outcome2.status, costUsd: null });
          // No independent approval — preserve the rejection.
          return firstResult;
        }
        modelCalls.push({ model: secondModel, status: 200, costUsd: outcome2.costUsd });
        if (outcome2.tag === "empty") {
          console.warn("[vet_model_failed]", JSON.stringify({ model: secondModel, status: 200, reason: "empty_body" }));
          // No independent approval — preserve the rejection.
          return firstResult;
        }
        if (verdict(outcome2.reply)) {
          // Second model approves — fail open, do not block on one weak model alone.
          return { ok: true, model: secondModel, costUsd: outcome2.costUsd, explicit: isAdult && explicitVerdict(outcome2.reply), modelCalls };
        }
        const { code: code2, lineIndex: li2 } = parseVetReply(outcome2.reply);
        return {
          ok: false,
          reason: "rejected",
          vetCode: code2 ?? firstResult.vetCode,
          lineIndex: li2 ?? firstResult.lineIndex,
          model: secondModel,
          costUsd: outcome2.costUsd,
          modelCalls,
        };
      }
    }
  }

  return firstResult;
}
