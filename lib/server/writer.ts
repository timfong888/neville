// Writes the affirmation script with a cheap text model through OpenRouter.
// A failed writer returns an empty template; callers must not record it.
import "server-only";
import limits from "@/config/limits.json";
import { OPENROUTER } from "@/lib/server/openrouter";
import { hasModerationMarker, type OpenRouterError } from "@/lib/server/providerModeration";
import { captureEvent } from "@/lib/server/telemetry";
import { neutralScript } from "@/lib/script";
import { CLOSING, DEFAULT_REFRAIN, SYSTEM, VISUALIZATION_SYSTEM, WORD_BUDGET_TOLERANCE, cleanLines, grammarIssue, pronounTransform, rewriteWant, sexualIn, speakerFirstPersonIn, splitPhraseLines, splitRefrain, splitTitle, thankYouIn, visualizationMessage, wishMessage, wishSexualisesFamilyRole, wishSexualisesMinor, wishSexualisesMinorCategory, wishSexualisesMinorRelaxed, withheldMinorTerm } from "@/lib/prompt";
import { type VariationDuration, DURATION_WORD_BUDGET } from "@/lib/library/model";
import { scoreVividness, type NameOpts } from "@/lib/script/vividness";
import { classifyScript } from "@/lib/adult/outputGate";
import { applyNamePass, deterministicNameFallback } from "@/lib/server/namePlacement";
import { generateIAmTitle } from "@/lib/server/titleWriter";

type Catalog = { at: number; ids: Set<string> };
let catalog: Catalog | null = null;

async function available(timeoutMs = 5000): Promise<Set<string> | null> {
  if (catalog && Date.now() - catalog.at < 3_600_000) return catalog.ids;
  try {
    if (timeoutMs < 1) return null;
    const res = await fetch(`${OPENROUTER}/models`, { signal: AbortSignal.timeout(Math.min(5000, timeoutMs)) });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    catalog = { at: Date.now(), ids: new Set((json.data ?? []).map((m) => m.id ?? "")) };
    return catalog.ids;
  } catch {
    return null;
  }
}

/** The models in `configured` that OpenRouter lists, in order; all of them if the list cannot be read. */
async function listed(configured: string[], timeoutMs?: number): Promise<string[]> {
  const ids = await available(timeoutMs);
  const found = configured.filter((m) => !ids || ids.has(m));
  return found.length ? found : configured;
}

/** The script models (config/limits.json scriptModels), best first. */
export function scriptModels(timeoutMs?: number): Promise<string[]> {
  return listed(limits.scriptModels, timeoutMs);
}

/** The adult-tier script models (config/limits.json adultScriptModels), best first. */
export function adultScriptModels(timeoutMs?: number): Promise<string[]> {
  const configured = (limits as unknown as { adultScriptModels?: string[] }).adultScriptModels ?? [];
  return listed(configured, timeoutMs);
}

/** The cheap models that vet a listener's own script (config/limits.json vetModels). */
export function vetModels(timeoutMs?: number): Promise<string[]> {
  return listed(limits.vetModels, timeoutMs);
}

/** The refrain is spoken and looped too: it passes the same content guards as the script, or the default is used. */
function safeRefrain(refrain: string | null, wish: string): string {
  return refrain && !grammarIssue([refrain]) && !sexualIn([refrain], wish) && !thankYouIn([refrain]) ? refrain : DEFAULT_REFRAIN;
}

/** Extract a fulfilled present-tense belief, not a wish or future promise. */
function splitBeliefTitle(raw: string, name: string): { script: string; title: string | null } {
  const parts = splitTitle(raw, name);
  if (parts.title && /\b(?:want|wants|wish|wishes|hope|hopes|will|would|shall|should|could|might|gonna)\b|\b(?:i|we)['’]ll\b/i.test(parts.title)) {
    return { ...parts, title: null };
  }
  return parts;
}

export type Script = {
  lines: string[];
  source: "model" | "template" | "exact";
  model?: string;
  /** What OpenRouter charged for the reply, when it said. */
  costUsd?: number | null;
  /** A short phrase to repeat in programming mode (#77); the default one for the template. */
  refrain: string;
  /** Why the template was used; set when source is "template". */
  reason?: string;
  /** 2–5 word noun phrase from the model; absent when missing or invalid, absent for templates. */
  title?: string;
  /** The minor word that caused a withheld result, for use in guidance text. Never the full wish. */
  term?: string;
};

/** Why the last try did not give a script. */
type Failure = { reason: "http_status" | "timeout" | "unusable_reply" | "exception" | "no_model" | "withheld" | "output_gate" | "platform_refusal"; status?: number; error?: string };

type WriterReply = {
  error?: OpenRouterError;
  choices?: Array<{ error?: OpenRouterError; finish_reason?: string | null; message?: { content?: unknown; refusal?: unknown } }>;
  usage?: { cost?: unknown };
};

function refusedReply(json: WriterReply): boolean {
  return hasModerationMarker(json?.error) || (json?.choices?.some((choice) =>
    hasModerationMarker(choice.error) || choice.finish_reason === "content_filter" ||
    (typeof choice.message?.refusal === "string" && choice.message.refusal.trim().length > 0)
  ) ?? false);
}

/** Only explicit provider moderation signals are refusals, never a status alone. */
async function readHttpFailure(res: Response): Promise<{ refused: boolean; cost?: unknown }> {
  try {
    const json: WriterReply = await res.json();
    const error = json?.error;
    const refused = refusedReply(json) || error?.code === "content_filter" || error?.type === "content_filter" ||
      [error?.message, error?.metadata?.raw].some((value) =>
        typeof value === "string" && /\b(content[_ -]?filtered|(?:flagged|blocked|rejected).{0,80}moderation|moderation.{0,80}(?:flagged|blocked|rejected)|safety[_ -]?block)\b/i.test(value)
      );
    return { refused, cost: json?.usage?.cost };
  } catch {
    return { refused: false };
  }
}

/** A timeout or abort is a timeout; anything else is an exception, named by class only. */
function classify(e: unknown): Failure {
  const name = e instanceof Error ? e.name : "unknown";
  return name === "TimeoutError" || name === "AbortError" ? { reason: "timeout" } : { reason: "exception", error: name };
}

/** Maps internal failure reasons to public reason codes for telemetry. */
function publicReason(f: Failure): string {
  if (f.reason === "withheld") return "filter_withheld";
  if (f.reason === "timeout") return "writer_timeout";
  if (f.reason === "platform_refusal") return "writer_refused";
  return "writer_error";
}

export async function writeScript(opts: { key: string; want: string; name: string; variant: number; toneNote?: string; relaxed?: boolean; attemptId?: string; voiceId?: string; voiceModel?: string; timeoutMs?: number }): Promise<Script> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs != null ? Math.min(limits.scriptTimeoutMs, opts.timeoutMs) : limits.scriptTimeoutMs;
  const deadline = started + timeoutMs;
  // Where the last try got to, so a fallback can say why (#176).
  let attempt = 0;
  let model: string | undefined;
  let failure: Failure = { reason: "no_model" };
  // Billed so far across tries that gave no script, so the one that did reports the whole cost.
  let cost = 0;
  let priced = false;
  // The fallback never repeats the wish: see neutralScript. It logs one line
  // saying why, from numbers and names only: never the wish, the name, the
  // model's reply, an error message (some echo the body) or the key.
  const template = (extra: Record<string, unknown> = {}): Script => {
    const code = publicReason(failure);
    console.warn("[script_fallback]", JSON.stringify({ ...failure, ...extra, model: model ?? null, attempt, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
    if (failure.reason === "withheld") {
      captureEvent("script_withheld", { route: "manifest", reason: code, attempt_id: opts.attemptId });
    }
    return { lines: failure.reason === "withheld" ? neutralScript(opts.name) : [], source: "template", reason: failure.reason, costUsd: priced ? cost : null, ...(priced ? { model } : {}), refrain: DEFAULT_REFRAIN };
  };
  // Adds an "I AM..." title to a finished model script after the name pass.
  // Falls back to a built-in clause if the title call fails or returns bad output.
  const addIAmTitle = async (s: Script): Promise<Script> => {
    if (s.title) return s;
    const titleModel = (limits as unknown as { titleModel?: string }).titleModel;
    const left = deadline - Date.now();
    if (!titleModel || left < 1) return s;
    const { title, costUsd: titleCost } = await generateIAmTitle({
      key: opts.key,
      lines: s.lines,
      model: titleModel,
      attemptId: opts.attemptId,
      timeoutMs: left,
    });
    const addedCost = titleCost != null && titleCost > 0 ? titleCost : null;
    return {
      ...s,
      title,
      costUsd: s.costUsd != null
        ? (s.costUsd + (addedCost ?? 0))
        : addedCost,
    };
  };
  const finalizeScript = async (s: Script): Promise<Script> => addIAmTitle(await withNamePass(s));
  // A romantic or sexual wish about someone under 18 is never sent to a model (#170).
  // Relaxed accounts use the narrower MINOR_CLEAR list; the check is never fully off.
  const withheld = opts.relaxed ? wishSexualisesMinorRelaxed(opts.want) : (wishSexualisesMinor(opts.want) || wishSexualisesFamilyRole(opts.want));
  if (withheld) {
    failure = { reason: "withheld" };
    const category = wishSexualisesMinorCategory(opts.want);
    const term = withheldMinorTerm(opts.want, opts.relaxed ?? false);
    const s = template({ ...(category ? { category } : {}), ...(opts.relaxed ? { tier: "relaxed" } : {}) });
    return term ? { ...s, term } : s;
  }
  // Rewrite want-language to present tense before the LLM sees the wish.
  // Safety checks always use the original opts.want.
  const rewrittenWant = rewriteWant(opts.want);
  const nameOpts: NameOpts | undefined = opts.name
    ? { nameMin: limits.nameMin, nameMax: limits.nameMax, minGapWords: limits.minGapWords }
    : undefined;
  // Apply the name placement pass to a finished model script.
  const withNamePass = async (s: Script): Promise<Script> => {
    if (!opts.name) return s;
    const fallback = () => ({ ...s, lines: deterministicNameFallback(s.lines, opts.name) });
    let left = deadline - Date.now();
    if (left < 1) return fallback();
    const vet = await vetModels(left);
    const vetModel = vet[0];
    if (!vetModel) return fallback();
    left = deadline - Date.now();
    if (left < 1) return fallback();
    const { lines: named } = await applyNamePass(opts.key, s.lines, opts.name, vetModel, left);
    return { ...s, lines: named };
  };
  // Vividness retry state: first passing-content script that failed vividness.
  let vividCandidate: Script | null = null;
  let vividReasons: string[] = [];
  let vividNote: string | undefined;
  let hasRetriedFp = false;
  try {
    const models = await scriptModels(deadline - Date.now());
    // Try every configured model in order (#251, #337). A model that is
    // rate-limited, down, or returns an unusable reply hands over to the
    // next model. Per-model time slicing ensures one slow model cannot
    // starve the rest of the budget.
    let variant = opts.variant;
    for (let m = 0; m < models.length; ) {
      const left = deadline - Date.now();
      if (m > 0 && left < timeoutMs / 5) break;
      attempt = m + 1;
      model = models[m];
      const tryTimeout = Math.min(
        limits.scriptTryTimeoutMs,
        Math.floor(left / Math.max(1, models.length - m)),
      );
      let res: Response;
      try {
        res = await fetch(`${OPENROUTER}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${opts.key}`, "Content-Type": "application/json", "X-Title": "Neville" },
          body: JSON.stringify({
            model,
            max_tokens: limits.scriptMaxTokens,
            temperature: 0.8,
            reasoning: { effort: limits.scriptReasoningEffort },
            usage: { include: true },
            messages: [
              { role: "system", content: SYSTEM },
              {
                role: "user",
                content: wishMessage(rewrittenWant, opts.name, variant, vividNote ?? opts.toneNote),
              },
            ],
          }),
          signal: AbortSignal.timeout(tryTimeout),
        });
      } catch (e) {
        failure = classify(e);
        m++;
        continue;
      }
      if (!res.ok) {
        if ((await readHttpFailure(res)).refused) {
          failure = { reason: "platform_refusal", status: res.status };
          return template();
        }
        failure = { reason: "http_status", status: res.status };
        if (res.status === 429 || res.status >= 500) {
          m++;
          continue;
        }
        return vividCandidate ? finalizeScript(vividCandidate) : template();
      }
      let json: WriterReply;
      try {
        json = await res.json();
      } catch (e) {
        failure = classify(e);
        m++;
        continue;
      }
      if (typeof json?.usage?.cost === "number") { cost += json.usage.cost; priced = true; }
      if (refusedReply(json)) {
        failure = { reason: "platform_refusal", status: res.status };
        return template();
      }
      const text = json.choices?.[0]?.message?.content;
      const parts = typeof text === "string" ? splitRefrain(text, opts.want) : null;
      const titleParts = parts ? splitBeliefTitle(parts.script, opts.name) : null;
      const rawLines = titleParts ? cleanLines(titleParts.script, limits.maxScriptChars, opts.want, { lines: limits.scriptMinLines, words: limits.scriptMinWords }) : null;
      let lines = rawLines ? splitPhraseLines(rawLines) : null;
      if (lines) {
        const fpIssue = speakerFirstPersonIn(lines);
        const tyIssue = thankYouIn(lines);
        if (fpIssue || tyIssue) {
          if (m + 1 < models.length) {
            failure = { reason: "unusable_reply", status: res.status };
            m++;
            variant++;
            continue;
          }
          if (!hasRetriedFp) {
            hasRetriedFp = true;
            failure = { reason: "unusable_reply", status: res.status };
            variant++;
            continue;
          }
          const transformed = pronounTransform(lines);
          lines = transformed.filter(l => !thankYouIn([l]));
          if (!lines.length) {
            failure = { reason: "unusable_reply", status: res.status };
            break;
          }
        }
        const vr = scoreVividness(lines, opts.name, nameOpts);
        const result: Script = {
          lines,
          source: "model",
          model,
          costUsd: priced ? cost : null,
          refrain: safeRefrain(parts?.refrain ?? null, opts.want),
          ...(titleParts?.title ? { title: titleParts.title } : {}),
        };
        if (vr.pass) return finalizeScript(result);
        if (!vividCandidate) {
          vividCandidate = result;
          vividReasons = vr.reasons;
          vividNote = vr.reasons.join(",");
          console.log("[vividness_retry]", JSON.stringify({ reasons: vr.reasons }));
          failure = { reason: "unusable_reply", status: res.status };
          variant++;
          continue;
        }
        console.log("[vividness_second_fail]", JSON.stringify({ reasons: vr.reasons }));
        if (vr.reasons.length < vividReasons.length) {
          vividCandidate = result;
          vividReasons = vr.reasons;
          vividNote = vr.reasons.join(",");
        }
        failure = { reason: "unusable_reply", status: res.status };
        m++;
        variant++;
        continue;
      }
      failure = { reason: "unusable_reply", status: res.status };
      m++;
      variant++;
    }
    if (vividCandidate) return finalizeScript(vividCandidate);
    return template();
  } catch (e) {
    failure = classify(e);
    return vividCandidate ? finalizeScript(vividCandidate) : template();
  }
}

// Adult-tier system prompt addendum. Applied on top of SYSTEM when the user is on the
// adult tier. States all people as adults 21+ and permits explicit content between
// fictional consenting adults. Hard blocks (minors, real people, violence, non-consent,
// family roles, prohibited acts) are enforced by the input gate BEFORE this prompt runs.
const ADULT_ADDENDUM = `

Adult tier — additional rules (apply on top of all rules above):
- Every person in the scene is a fictional adult aged 21 or older. Never write anyone younger.
- State their age or write "adult" at least once per scene.
- You may write explicit sexual acts between consenting fictional adults.
- Enthusiastic, freely given consent is always present. Never imply otherwise.
- No real people, no likeness of a real person, no violence, no coercion.`;

const ADULT_SYSTEM = SYSTEM + ADULT_ADDENDUM;
const ADULT_VISUALIZATION_SYSTEM = VISUALIZATION_SYSTEM + ADULT_ADDENDUM;

export type AdultScriptResult =
  | { ok: true; script: Script }
  /** `called` is false only when no model was asked, so nothing was billed. */
  | { ok: false; reason: "output_gate" | "no_model" | "platform_refusal" | "timeout"; category?: string; called: boolean; model?: string; costUsd?: number | null };

/**
 * Write a script for an adult-tier wish. Applies the output gate before returning.
 * On gate refusal: logs verdict (category only, never content) and returns ok:false.
 * Falls back to ok:false/"no_model" when no adult model is configured.
 * Tries every model in adultScriptModels in order within the script time budget.
 */
export async function writeAdultScript(opts: { key: string; want: string; name: string; variant: number; attemptId?: string; timeoutMs?: number }): Promise<AdultScriptResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs == null ? limits.scriptTimeoutMs : Math.min(limits.scriptTimeoutMs, opts.timeoutMs);
  const deadline = started + timeoutMs;
  const models = await adultScriptModels(deadline - Date.now());
  if (!models.length) return { ok: false, reason: "no_model", called: false };
  let failure: Failure = { reason: "no_model" };
  let model: string | undefined;
  let cost = 0;
  let priced = false;

  const template = (): AdultScriptResult => {
    console.warn("[adult_script_fallback]", JSON.stringify({ reason: failure.reason, model: model ?? null, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
    return { ok: false, reason: failure.reason === "timeout" ? "timeout" : "no_model", called: model !== undefined, ...(priced ? { costUsd: cost, model } : {}) };
  };

  try {
    // The caller reserves a separate window for speech.  Adult fallback models
    // must never consume that window just because each one is healthy enough to
    // wait until the general script timeout.
    let variant = opts.variant;
    for (let m = 0; m < models.length; m++) {
      const left = deadline - Date.now();
      if (left < Math.min(1_000, timeoutMs / 10)) break;
      model = models[m];
      const tryStart = Date.now();
      let res: Response;
      try {
        res = await fetch(`${OPENROUTER}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${opts.key}`, "Content-Type": "application/json", "X-Title": "Neville" },
          body: JSON.stringify({
            model,
            max_tokens: limits.scriptMaxTokens,
            temperature: 0.8,
            usage: { include: true },
            messages: [
              { role: "system", content: ADULT_SYSTEM },
              { role: "user", content: wishMessage(opts.want, opts.name, variant) },
            ],
          }),
          signal: AbortSignal.timeout(Math.min(limits.scriptTryTimeoutMs, left)),
        });
      } catch (e) {
        failure = classify(e);
        const ms0 = Date.now() - tryStart;
        console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: failure.reason, ms: ms0 }));
        captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: failure.reason, elapsedMs: ms0 });
        continue;
      }
      if (!res.ok) {
        if ((await readHttpFailure(res)).refused) {
          const ms = Date.now() - tryStart;
          console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "platform_refusal", status: res.status, ms }));
          captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "platform_refusal", status: res.status, elapsedMs: ms });
          return { ok: false, reason: "platform_refusal", called: true, model, ...(priced ? { costUsd: cost } : {}) };
        }
        failure = { reason: "http_status", status: res.status };
        const ms1 = Date.now() - tryStart;
        console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "http_status", status: res.status, ms: ms1 }));
        captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "http_status", status: res.status, elapsedMs: ms1 });
        if (res.status === 429 || res.status >= 500) continue;
        return template();
      }
      let json: WriterReply;
      try { json = await res.json(); } catch (e) {
        failure = classify(e);
        const ms2 = Date.now() - tryStart;
        console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: failure.reason, ms: ms2 }));
        captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: failure.reason, elapsedMs: ms2 });
        if (failure.reason !== "timeout") return template();
        continue;
      }
      if (typeof json?.usage?.cost === "number") { cost += json.usage.cost; priced = true; }
      if (refusedReply(json)) {
        const ms = Date.now() - tryStart;
        console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "platform_refusal", ms }));
        captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "platform_refusal", elapsedMs: ms });
        return { ok: false, reason: "platform_refusal", called: true, model, ...(priced ? { costUsd: cost } : {}) };
      }
      const text = json.choices?.[0]?.message?.content;
      const parts = typeof text === "string" ? splitRefrain(text, opts.want) : null;
      const titleParts = parts ? splitBeliefTitle(parts.script, opts.name) : null;
      // Adult scripts may contain explicit content: skip the sexualIn guard but keep
      // bannedIn (stock phrases) and grammarIssue. cleanLines still enforces length.
      // The output gate (classifyScript) handles content appropriateness instead.
      const rawAdultLines = titleParts
        ? cleanLines(titleParts.script, limits.maxScriptChars, opts.want, { lines: limits.scriptMinLines, words: limits.scriptMinWords }, { skipSexual: true })
        : null;
      // One-pass phrase repair: same contract as writeScript.
      const lines = rawAdultLines ? splitPhraseLines(rawAdultLines) : null;
      if (lines) {
        // Output gate: classify before speech. Any match → refuse, log verdict only.
        // Gate order is unchanged: output gate runs on the phrase-repaired lines.
        const verdict = classifyScript(lines);
        if (verdict.verdict === "refuse") {
          const msGate = Date.now() - tryStart;
          console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: verdict.category, model, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
          console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "output_gate", ms: msGate }));
          captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "output_gate", elapsedMs: msGate });
          return { ok: false, reason: "output_gate", category: verdict.category, called: true };
        }
        const adultTitleModel = (limits as unknown as { adultTitleModel?: string; titleModel?: string }).adultTitleModel
          ?? (limits as unknown as { titleModel?: string }).titleModel;
        let titleForScript = titleParts?.title ?? undefined;
        const titleLeft = deadline - Date.now();
        if (!titleForScript && adultTitleModel && titleLeft > 0) {
          const { title: t } = await generateIAmTitle({
            key: opts.key,
            lines,
            model: adultTitleModel,
            attemptId: opts.attemptId,
            timeoutMs: titleLeft,
          });
          titleForScript = t;
        }
        // The selected title is displayed alongside the script and can itself contain
        // prohibited content, whether it came from the script or the title model.
        const finalVerdict = classifyScript(titleForScript ? [...lines, titleForScript] : lines);
        if (finalVerdict.verdict === "refuse") {
          const msGate = Date.now() - tryStart;
          console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: finalVerdict.category, model, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
          console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "output_gate", ms: msGate }));
          captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "output_gate", elapsedMs: msGate });
          return { ok: false, reason: "output_gate", category: finalVerdict.category, called: true };
        }
        const msOk = Date.now() - tryStart;
        console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "ok", ms: msOk }));
        captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "ok", elapsedMs: msOk });
        const script: Script = { lines, source: "model", model, costUsd: priced ? cost : null, refrain: DEFAULT_REFRAIN, ...(titleForScript ? { title: titleForScript } : {}) };
        return { ok: true, script };
      }
      failure = { reason: "unusable_reply", status: res.status };
      const msUn = Date.now() - tryStart;
      console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "unusable_reply", ms: msUn }));
      captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "unusable_reply", elapsedMs: msUn });
      variant++;
    }
    return template();
  } catch (e) {
    failure = classify(e);
    return template();
  }
}

// ---------------------------------------------------------------------------
// Visualization writer (issue #326)
// ---------------------------------------------------------------------------

export type VisualizationScriptResult =
  | { ok: true; script: Script }
  | { ok: false; reason: string; model?: string; detail?: string; tries?: Array<{ model: string; ms: number; outcome: string }>; costUsd?: number };

const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Keep the longest complete opening that fits, then append the canonical closing. */
function trimVisualization(lines: string[], spoken: string, minWords: number, maxWords: number, maxChars: number, minLines: number): string[] | null {
  const closingChars = CLOSING.length + 1;
  const closingWords = CLOSING.split(" ").length;
  const body = spoken.slice(0, -closingChars);
  let words = 0;
  let cut = 0;
  // Treat phrase breaks as spaces; a sentence can span several spoken lines.
  for (const { index, segment } of sentenceSegmenter.segment(body)) {
    const sentence = segment.trimEnd();
    const end = index + sentence.length;
    if (end + closingChars > maxChars) break;
    words += sentence.split(/\s+/).length;
    if (words + closingWords > maxWords) break;
    if (words >= minWords && /[.!?][\p{Pe}\p{Pf}'"]*$/u.test(sentence)) cut = end;
  }
  if (!cut) return null;

  const trimmed: string[] = [];
  let offset = 0;
  for (const line of lines) {
    if (offset >= cut) break;
    trimmed.push(line.slice(0, cut - offset));
    offset += line.length + 1;
  }
  if (trimmed.length < minLines) return null;
  trimmed.push(CLOSING);
  return trimmed;
}

/**
 * Write a guided-visualization script.
 * Uses VISUALIZATION_SYSTEM prompt; word-budget checked within ±15%.
 * Falls back to ok:false on model failure rather than a neutral template, so
 * the caller can decide (the temporary route returns a 503; the Phase 2
 * pipeline will show the failure screen).
 */
export async function writeVisualizationScript(opts: {
  key: string;
  want: string;
  /** Existing script to deepen, separate from the new wish checked below. */
  sourceScript?: string;
  focus: string;
  name: string;
  durationMinutes: VariationDuration;
  variant: number;
  toneNote?: string;
  relaxed?: boolean;
  attemptId?: string;
  voiceId?: string;
  timeoutMs?: number;
  /** True when the caller is an allowlisted adult-tier user: uses adultScriptModels. */
  isAdult?: boolean;
}): Promise<VisualizationScriptResult> {
  // Reuse the same minor/family checks as standard writer.
  const withheld = opts.relaxed
    ? wishSexualisesMinorRelaxed(opts.want)
    : (wishSexualisesMinor(opts.want) || wishSexualisesFamilyRole(opts.want));
  if (withheld) return { ok: false, reason: "withheld" };

  const wordBudget = DURATION_WORD_BUDGET[opts.durationMinutes];
  const minWords = Math.floor(wordBudget * (1 - WORD_BUDGET_TOLERANCE));
  const maxWords = Math.ceil(wordBudget * (1 + WORD_BUDGET_TOLERANCE));
  // Character ceiling for cleanLines: 8 chars/word gives enough headroom for
  // speech text (~5-char words + spaces + punctuation). The old formula
  // (maxScriptChars * wordBudget / 600) produced 480 chars for 3-min, which
  // only fits ~80 words — well below the 306-word minimum. All durations failed.
  const scaledMaxChars = wordBudget * 8;
  const scaledMinLines = Math.max(limits.scriptMinLines, Math.floor((limits.scriptMinLines * wordBudget) / 600));
  const scaledMinWords = minWords;

  const started = Date.now();
  let failure: Failure = { reason: "no_model" };
  let model: string | undefined;
  let cost = 0;
  let priced = false;
  let variant = opts.variant;
  const tries: Array<{ model: string; ms: number; outcome: string }> = [];

  const addCost = (amount: unknown) => {
    if (typeof amount === "number" && Number.isFinite(amount)) {
      cost += amount;
      priced = true;
    }
  };
  const fail = (
    reason = failure.reason === "output_gate" || failure.reason === "timeout" ? failure.reason : publicReason(failure),
    detail?: string,
  ): VisualizationScriptResult => {
    console.warn("[viz_script_fallback]", JSON.stringify({ ...failure, detail, model: model ?? null, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null, tries }));
    return { ok: false, reason, ...(model ? { model } : {}), ...(detail ? { detail } : {}), tries, ...(priced ? { costUsd: cost } : {}) };
  };

  try {
    const deadline = started + Math.min(limits.scriptTimeoutMs, opts.timeoutMs ?? limits.scriptTimeoutMs);
    const models = await (opts.isAdult ? adultScriptModels(deadline - Date.now()) : scriptModels(deadline - Date.now()));
    if (!models.length) return fail();
    let m = 0;
    let wordBudgetRetryPending: "short" | "long" | null = null;
    const modelWeight = (id: string) =>
      id.startsWith("x-ai/grok-") || id.startsWith("nousresearch/hermes-") ? 2 : 1;
    while (m < models.length) {
      // A word-budget retry keeps the current model and recalculates its share.
      const left = deadline - Date.now();
      if (left < 1) break;
      model = models[m];
      // Larger models need more time to produce a long visualization, while
      // each remaining model retains a share of the same overall deadline.
      const remainingWeight = models.slice(m).reduce((sum, id) => sum + modelWeight(id), 0);
      const tryTimeout = Math.min(
        limits.scriptTryTimeoutMs * 2,
        Math.max(1, Math.floor(left * modelWeight(model) / remainingWeight)),
      );
      const tryStart = Date.now();
      let res: Response;
      try {
        res = await fetch(`${OPENROUTER}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${opts.key}`, "Content-Type": "application/json", "X-Title": "Neville" },
          body: JSON.stringify({
            model,
            max_tokens: Math.ceil(limits.scriptMaxTokens * wordBudget / 600) + 500,
            temperature: 0.8,
            reasoning: { effort: limits.scriptReasoningEffort },
            usage: { include: true },
            messages: [
              { role: "system", content: opts.isAdult ? ADULT_VISUALIZATION_SYSTEM : VISUALIZATION_SYSTEM },
              {
                role: "user",
                content: visualizationMessage({
                  want: opts.want,
                  focus: opts.focus,
                  name: opts.name,
                  wordBudget,
                  variant,
                  toneNote: opts.toneNote,
                  ...(wordBudgetRetryPending ? { lengthNote: wordBudgetRetryPending === "short"
                    ? `Write at least ${minWords} words to reach the full ${wordBudget}-word target.`
                    : `Write no more than ${maxWords} words, aiming for ${wordBudget} words.` } : {}),
                }),
              },
              ...(opts.sourceScript ? [{
                role: "user",
                content: JSON.stringify({ instruction: "Deepen this existing script while following the system instructions and the wish and focus above.", source_script: opts.sourceScript }),
              }] : []),
            ],
          }),
          signal: AbortSignal.timeout(tryTimeout),
        });
      } catch (e) {
        failure = classify(e);
        const ms = Date.now() - tryStart;
        tries.push({ model, ms, outcome: failure.reason });
        console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: failure.reason, ms }));
        wordBudgetRetryPending = null;
        m++;
        continue;
      }
      if (!res.ok) {
        const httpFailure = await readHttpFailure(res);
        addCost(httpFailure.cost);
        if (httpFailure.refused) {
          failure = { reason: "platform_refusal", status: res.status };
          tries.push({ model, ms: Date.now() - tryStart, outcome: "platform_refusal" });
          return fail();
        }
        failure = { reason: "http_status", status: res.status };
        const ms = Date.now() - tryStart;
        tries.push({ model, ms, outcome: `http_${res.status}` });
        console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "http_status", status: res.status, ms }));
        if (res.status === 429 || res.status >= 500) { wordBudgetRetryPending = null; m++; continue; }
        return fail();
      }
      let json: WriterReply;
      try { json = await res.json(); } catch (e) {
        failure = classify(e);
        const ms = Date.now() - tryStart;
        tries.push({ model, ms, outcome: failure.reason });
        console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: failure.reason, ms }));
        if (failure.reason !== "timeout") return fail();
        wordBudgetRetryPending = null;
        m++;
        continue;
      }
      addCost(json?.usage?.cost);
      if (refusedReply(json)) {
        failure = { reason: "platform_refusal", status: res.status };
        tries.push({ model, ms: Date.now() - tryStart, outcome: "platform_refusal" });
        return fail();
      }
      const text = json.choices?.[0]?.message?.content;
      const replyLen = typeof text === "string" ? text.length : 0;
      const parts = typeof text === "string" ? splitRefrain(text, opts.want) : null;
      const titleParts = parts ? splitBeliefTitle(parts.script, opts.name) : null;
      const rawLines = titleParts
        // Validate the full reply before either length cap can discard unsafe text.
        ? cleanLines(titleParts.script, Infinity, opts.want, { lines: scaledMinLines, words: scaledMinWords }, opts.isAdult ? { skipSexual: true } : undefined)
        : null;
      let lines = rawLines ? splitPhraseLines(rawLines) : null;
      if (lines && opts.isAdult) {
        const verdict = classifyScript(lines);
        if (verdict.verdict === "refuse") {
          const ms = Date.now() - tryStart;
          console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: verdict.category, model, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
          tries.push({ model, ms, outcome: "output_gate" });
          console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "output_gate", ms }));
          failure = { reason: "output_gate" };
          wordBudgetRetryPending = null;
          if (m + 1 < models.length) { m++; variant++; continue; }
          return fail();
        }
      }
      if (lines) {
        const fpIssue = speakerFirstPersonIn(lines);
        const tyIssue = thankYouIn(lines);
        if (fpIssue || tyIssue) {
          const unusableReason = fpIssue ? "first_person" : "thank_you";
          const ms = Date.now() - tryStart;
          console.info("[viz_script_unusable]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, unusable_reason: unusableReason, length: replyLen }));
          tries.push({ model, ms, outcome: unusableReason });
          failure = { reason: "unusable_reply" };
          variant++;
          wordBudgetRetryPending = null;
          if (m + 1 < models.length) {
            // More models available: move to the next one.
            m++;
            continue;
          }
          // Last model: apply transform as final attempt.
          const transformed = pronounTransform(lines);
          const fixed = transformed.filter((l) => !thankYouIn([l]));
          if (!fixed.length) break;
          lines = fixed;
        }
        const spoken = lines.join(" ");
        const wordCount = spoken.split(/\s+/).length;
        const tooLong = wordCount > maxWords || spoken.length > scaledMaxChars;
        const trimmed = tooLong
          ? trimVisualization(lines, spoken, minWords, maxWords, scaledMaxChars, scaledMinLines)
          : null;
        if (trimmed) {
          lines = trimmed;
        } else if (wordCount < minWords || tooLong) {
          const ms = Date.now() - tryStart;
          console.info("[viz_script_unusable]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, unusable_reason: "word_budget", length: replyLen }));
          tries.push({ model, ms, outcome: "word_budget" });
          failure = { reason: "unusable_reply" };
          if (!wordBudgetRetryPending) {
            // Retry once with an instruction matching the direction of the miss.
            wordBudgetRetryPending = wordCount < minWords ? "short" : "long";
            variant++;
            continue;
          }
          // Already retried for word_budget; move to the next model.
          wordBudgetRetryPending = null;
          if (m + 1 < models.length) {
            m++;
            variant++;
            continue;
          }
          return fail("word_budget", `${wordCount} words, budget ${minWords}–${maxWords}`);
        }
        if (opts.isAdult) {
          // Speech gets exactly these lines. Recheck after the pronoun transform, thank-you
          // filter, or sentence trim, and include the title alongside the final text.
          const finalVerdict = classifyScript(titleParts?.title ? [...lines, titleParts.title] : lines);
          if (finalVerdict.verdict === "refuse") {
            const ms = Date.now() - tryStart;
            console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: finalVerdict.category, stage: "final", model, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
            tries.push({ model, ms, outcome: "output_gate_final" });
            failure = { reason: "output_gate" };
            wordBudgetRetryPending = null;
            if (m + 1 < models.length) { m++; variant++; continue; }
            return fail();
          }
        }
        const ms = Date.now() - tryStart;
        tries.push({ model, ms, outcome: "ok" });
        console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "ok", ms }));
        return {
          ok: true,
          script: {
            lines,
            source: "model",
            model,
            costUsd: priced ? cost : null,
            refrain: safeRefrain(parts?.refrain ?? null, opts.want),
            ...(titleParts?.title ? { title: titleParts.title } : {}),
          },
        };
      }
      const rawWordCount = typeof text === "string" ? text.trim().split(/\s+/).filter(Boolean).length : 0;
      const unusableReason = replyLen === 0 ? "empty" : rawWordCount < scaledMinWords ? "word_budget" : "refusal_detected";
      const ms = Date.now() - tryStart;
      console.info("[viz_script_unusable]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, unusable_reason: unusableReason, length: replyLen }));
      tries.push({ model, ms, outcome: unusableReason });
      failure = { reason: "unusable_reply" };
      if (unusableReason === "word_budget" && !wordBudgetRetryPending) {
        // First short reply on this model: retry once with a stronger length instruction.
        wordBudgetRetryPending = "short";
        variant++;
        continue;
      }
      wordBudgetRetryPending = null;
      m++;
      variant++;
    }
    return fail();
  } catch (e) {
    failure = classify(e);
    return fail();
  }
}
