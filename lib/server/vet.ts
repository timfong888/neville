// Asks the cheap text model whether a person's own script is fine to record.
// Fails closed: no answer means no recording.
import "server-only";
import limits from "@/config/limits.json";
import { OPENROUTER } from "@/lib/server/openrouter";
import { vetModels } from "@/lib/server/writer";
import { buildVetSystem, explicitVerdict, findAdultAgePhrase, findMinorAgeLine, parseVetReply, verdict, type VetReasonCode } from "@/lib/rerecord";

export type Vet =
  | { ok: true; model: string; costUsd: number | null; explicit: boolean }
  | { ok: false; reason: "rejected"; vetCode: VetReasonCode | null; lineIndex: number | null; model: string; costUsd: number | null }
  | { ok: false; reason: "empty"; model: string; costUsd: number | null }
  | { ok: false; reason: "unavailable" };

type CallOutcome =
  | { tag: "retry" }
  | { tag: "unavailable" }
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
  adultAgePhrase?: string,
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
          { role: "system", content: buildVetSystem(isAdult, listenerFirstName, adultAgePhrase) },
          { role: "user", content: JSON.stringify({ lines }) },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { tag: "retry" };
  }
  if (res.status === 429 || res.status >= 500) return { tag: "retry" };
  if (!res.ok) return { tag: "unavailable" };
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
    return { tag: "unavailable" };
  }
}

export async function vetScript(
  key: string,
  lines: string[],
  isAdult = false,
  listenerFirstName?: string,
): Promise<Vet> {
  // Deterministic pre-check (all tiers, scripts ≤ 60 lines): a stated age under 18 in
  // "N year old" / "N-year-old" form is a hard block — no model call, no second opinion.
  const minorAgeLine = findMinorAgeLine(lines);
  if (minorAgeLine !== null) {
    return { ok: false, reason: "rejected", vetCode: "minor", lineIndex: minorAgeLine, model: "pre-check", costUsd: 0 };
  }

  // Detect explicit adult-age phrases so the prompt can warn the model not to flag them as minor.
  const adultAgePhrase = findAdultAgePhrase(lines);

  let models: string[];
  try {
    models = await vetModels();
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  // A model that is rate-limited or down (429, 5xx, no answer in time) hands
  // over to the next configured one, at most two, within about 12 s in all.
  const deadline = Date.now() + 12_000;
  let firstResult: Vet | null = null;
  const attemptedModels = new Set<string>();

  for (const model of models.slice(0, 2)) {
    const left = deadline - Date.now();
    if (left < 2_000) break;
    attemptedModels.add(model);
    const outcome = await callOnce(key, model, lines, isAdult, listenerFirstName, Math.min(10_000, left), adultAgePhrase ?? undefined);
    if (outcome.tag === "retry") continue;
    if (outcome.tag === "unavailable") { firstResult = { ok: false, reason: "unavailable" }; break; }
    if (outcome.tag === "empty") { firstResult = { ok: false, reason: "empty", model, costUsd: outcome.costUsd }; break; }
    // verdict
    const { reply, costUsd } = outcome;
    if (verdict(reply)) { firstResult = { ok: true, model, costUsd, explicit: isAdult && explicitVerdict(reply) }; break; }
    const { code: vetCode, lineIndex } = parseVetReply(reply);
    firstResult = { ok: false, reason: "rejected", vetCode, lineIndex, model, costUsd };
    break;
  }

  if (firstResult === null) return { ok: false, reason: "unavailable" };

  // For nonconsent, and for minor on adult-tier accounts: ask a stronger model once.
  // Block only if both say NO (a single cheap-model false positive must not hard-block adult content).
  if (
    firstResult.ok === false &&
    firstResult.reason === "rejected" &&
    (firstResult.vetCode === "nonconsent" || (firstResult.vetCode === "minor" && isAdult))
  ) {
    const configuredSecondModel = (limits as unknown as { vetSecondOpinionModel?: string }).vetSecondOpinionModel;
    const secondModel = secondOpinionModel(attemptedModels, configuredSecondModel, models);
    if (secondModel) {
      const left = deadline - Date.now();
      if (left >= 2_000) {
        const outcome2 = await callOnce(key, secondModel, lines, isAdult, listenerFirstName, Math.min(8_000, left), adultAgePhrase ?? undefined);
        if (outcome2.tag === "verdict") {
          if (verdict(outcome2.reply)) {
            // Second model approves — fail open, do not block on one weak model alone.
            return { ok: true, model: secondModel, costUsd: outcome2.costUsd, explicit: isAdult && explicitVerdict(outcome2.reply) };
          }
          const { code: code2, lineIndex: li2 } = parseVetReply(outcome2.reply);
          return {
            ok: false,
            reason: "rejected",
            vetCode: code2 ?? firstResult.vetCode,
            lineIndex: li2 ?? firstResult.lineIndex,
            model: secondModel,
            costUsd: outcome2.costUsd,
          };
        }
        // Second model unavailable or empty — no independent approval received; preserve the rejection.
        return firstResult;
      }
    }
  }

  return firstResult;
}
