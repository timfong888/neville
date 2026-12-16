// Writes the affirmation script with a cheap text model through OpenRouter.
// If the model is unavailable, slow or returns something unusable,
// a built-in neutral script is recorded instead, so a recording never fails
// for want of a script. That script uses none of the visitor's words.
import "server-only";
import limits from "@/config/limits.json";
import { OPENROUTER } from "@/lib/server/openrouter";
import { silkEnabled, silkApiKey, callSilk, SILK_MODEL } from "@/lib/server/silk";
import { record } from "@/lib/server/ledger";
import { alertFailure } from "@/lib/server/alertFailure";
import { captureEvent } from "@/lib/server/telemetry";
import { neutralScript } from "@/lib/script";
import { DEFAULT_REFRAIN, SYSTEM, VISUALIZATION_SYSTEM, WORD_BUDGET_TOLERANCE, cleanLines, grammarIssue, pronounTransform, rewriteWant, sexualIn, speakerFirstPersonIn, splitPhraseLines, splitRefrain, splitTitle, thankYouIn, visualizationMessage, wishMessage, wishSexualisesFamilyRole, wishSexualisesMinor, wishSexualisesMinorCategory, wishSexualisesMinorRelaxed, withheldMinorTerm } from "@/lib/prompt";
import { type VariationDuration, DURATION_WORD_BUDGET } from "@/lib/library/model";
import { scoreVividness, type NameOpts } from "@/lib/script/vividness";
import { classifyScript } from "@/lib/adult/outputGate";
import { applyNamePass } from "@/lib/server/namePlacement";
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
type Failure = { reason: "http_status" | "timeout" | "unusable_reply" | "exception" | "no_model" | "withheld" | "output_gate"; status?: number; error?: string };

/** A timeout or abort is a timeout; anything else is an exception, named by class only. */
function classify(e: unknown): Failure {
  const name = e instanceof Error ? e.name : "unknown";
  return name === "TimeoutError" || name === "AbortError" ? { reason: "timeout" } : { reason: "exception", error: name };
}

/** Maps internal failure reasons to public reason codes for telemetry. */
function publicReason(f: Failure): string {
  if (f.reason === "withheld") return "filter_withheld";
  if (f.reason === "timeout") return "writer_timeout";
  if (f.reason === "http_status" && f.status === 429) return "writer_refused";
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
    if (failure.reason !== "withheld") {
      alertFailure("script_failed", { route: "manifest", reason: code, model: model ?? opts.voiceModel ?? null, ...("status" in failure ? { status: failure.status } : {}), elapsedMs: Date.now() - started, attempt_id: opts.attemptId, ...(opts.voiceId ? { voice: opts.voiceId } : {}) });
    } else {
      captureEvent("script_withheld", { route: "manifest", reason: code, attempt_id: opts.attemptId });
    }
    return { lines: neutralScript(opts.name), source: "template", reason: failure.reason, costUsd: priced ? cost : null, refrain: DEFAULT_REFRAIN };
  };
  // Adds an "I AM..." title to a finished model script after the name pass.
  // Falls back to a built-in clause if the title call fails or returns bad output.
  const addIAmTitle = async (s: Script): Promise<Script> => {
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
    let left = deadline - Date.now();
    if (left < 1) return s;
    const vet = await vetModels(left);
    const vetModel = vet[0];
    if (!vetModel) return s;
    left = deadline - Date.now();
    if (left < 1) return s;
    const { lines: named } = await applyNamePass(opts.key, s.lines, opts.name, vetModel, left);
    return { ...s, lines: named };
  };
  // Vividness retry state: first passing-content script that failed vividness.
  let vividCandidate: Script | null = null;
  let vividReasons: string[] = [];
  let vividNote: string | undefined;
  try {
    const models = await scriptModels(deadline - Date.now());
    // Up to two tries within the time box (config/limits.json scriptTimeoutMs). A model that is rate-limited or down
    // (429, 5xx) hands over to the next configured model; a reply that is
    // unusable (too thin, or a stock phrase) is asked again for fresh wording.
    // The caller may reserve a separate window for speech.
    let m = 0;
    // Bumped only after an unusable reply, so a handover after a rate limit
    // still asks for the version the listener chose.
    let variant = opts.variant;
    for (let i = 0; i < 2 && m < models.length; i++) {
      const left = deadline - Date.now();
      if (i > 0 && left < limits.scriptTimeoutMs / 5) break;
      attempt = i + 1;
      model = models[m];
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
          signal: AbortSignal.timeout(Math.min(limits.scriptTryTimeoutMs, left)),
        });
      } catch (e) {
        failure = classify(e);
        m++; // timed out or dropped: try the next model
        continue;
      }
      if (!res.ok) {
        failure = { reason: "http_status", status: res.status };
        if (res.status === 429 || res.status >= 500) {
          m++;
          continue;
        }
        return template();
      }
      let json: { choices?: Array<{ message?: { content?: unknown } }>; usage?: { cost?: unknown } };
      try {
        json = await res.json();
      } catch (e) {
        // The abort signal stays live while the body is read: a slow reply that
        // times out here hands over to the next model like one that never started.
        failure = classify(e);
        if (failure.reason !== "timeout") return template();
        m++;
        continue;
      }
      const text = json.choices?.[0]?.message?.content;
      const parts = typeof text === "string" ? splitRefrain(text, opts.want) : null;
      const titleParts = parts ? splitTitle(parts.script, opts.name) : null;
      const rawLines = titleParts ? cleanLines(titleParts.script, limits.maxScriptChars, opts.want, { lines: limits.scriptMinLines, words: limits.scriptMinWords }) : null;
      // One-pass phrase repair: split any line > MAX_PHRASE_WORDS at clause boundaries.
      let lines = rawLines ? splitPhraseLines(rawLines) : null;
      if (typeof json.usage?.cost === "number") {
        cost += json.usage.cost;
        priced = true;
      }
      if (lines) {
        // Post-check: no first-person speaker words, no thank-you phrases (#255).
        const fpIssue = speakerFirstPersonIn(lines);
        const tyIssue = thankYouIn(lines);
        if (fpIssue || tyIssue) {
          if (i === 0) {
            // First failure: regenerate once.
            failure = { reason: "unusable_reply", status: res.status };
            variant++;
            continue;
          }
          // Second failure: apply deterministic pronoun transform, strip remaining thank-you lines.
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
          // First content-valid script failed vividness; retry once with reasons.
          vividCandidate = result;
          vividReasons = vr.reasons;
          vividNote = vr.reasons.join(",");
          console.log("[vividness_retry]", JSON.stringify({ reasons: vr.reasons }));
          failure = { reason: "unusable_reply", status: res.status };
          variant++;
          continue;
        }
        // Second attempt also failed; return the script with fewer issues.
        console.log("[vividness_second_fail]", JSON.stringify({ reasons: vr.reasons }));
        return finalizeScript(vr.reasons.length <= vividReasons.length ? result : vividCandidate);
      }
      failure = { reason: "unusable_reply", status: res.status };
      variant++;
    }
    if (vividCandidate) return finalizeScript(vividCandidate);
    return template();
  } catch (e) {
    // The abort signal stays live while the body is read, so a timeout can surface here too.
    failure = classify(e);
    return template();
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
  | { ok: false; reason: "output_gate" | "no_model"; category?: string; costUsd?: number };

/** Parse raw model text through the adult pipeline. Returns phrase-repaired lines or null when unusable. */
function parseAdultText(text: string, want: string, name: string): string[] | null {
  const parts = splitRefrain(text, want);
  const titleParts = parts ? splitTitle(parts.script, name) : null;
  // Adult scripts may contain explicit content: skip the sexualIn guard but keep
  // bannedIn (stock phrases) and grammarIssue. cleanLines still enforces length.
  // The output gate (classifyScript) handles content appropriateness instead.
  const raw = titleParts
    ? cleanLines(titleParts.script, limits.maxScriptChars, want, { lines: limits.scriptMinLines, words: limits.scriptMinWords }, { skipSexual: true })
    : null;
  // One-pass phrase repair: same contract as writeScript.
  return raw ? splitPhraseLines(raw) : null;
}

/** Emit one [adult_script_try] console.info line and matching PostHog event. */
function logAdultTry(attemptId: string | undefined, model: string, attempt: number, outcome: string, ms: number, extra?: { status?: number }): void {
  console.info("[adult_script_try]", JSON.stringify({ attempt_id: attemptId ?? null, model, attempt, outcome, ...(extra?.status != null ? { status: extra.status } : {}), ms }));
  captureEvent("adult_script_try", { attempt_id: attemptId, model, try: attempt, reason: outcome, elapsedMs: ms });
}

type AdultRoute = "manifest" | "rerecord" | "share" | "deepen";

/** Fetch the adult title via adultTitleModel or titleModel, if configured and time allows. */
async function fetchAdultTitle(key: string, lines: string[], attemptId: string | undefined, deadline: number): Promise<string | undefined> {
  const adultTitleModel = (limits as unknown as { adultTitleModel?: string; titleModel?: string }).adultTitleModel
    ?? (limits as unknown as { titleModel?: string }).titleModel;
  if (!adultTitleModel) return undefined;
  const titleLeft = deadline - Date.now();
  if (titleLeft <= 0) return undefined;
  const { title: t } = await generateIAmTitle({ key, lines, model: adultTitleModel, attemptId, timeoutMs: titleLeft });
  return t;
}

/**
 * Write a script for an adult-tier wish. Applies the output gate before returning.
 * On gate refusal: logs verdict (category only, never content) and returns ok:false.
 * Falls back to ok:false/"no_model" when no adult model is configured.
 * Tries every model in adultScriptModels in order within the script time budget.
 */
export async function writeAdultScript(opts: { key: string; want: string; name: string; variant: number; attemptId?: string; timeoutMs?: number; route?: AdultRoute }): Promise<AdultScriptResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs == null ? limits.scriptTimeoutMs : Math.min(limits.scriptTimeoutMs, opts.timeoutMs);
  const deadline = started + timeoutMs;
  const models = await adultScriptModels(deadline - Date.now());
  if (!models.length && !(silkEnabled() && silkApiKey())) return { ok: false, reason: "no_model" };
  let failure: Failure = { reason: "no_model" };
  let model: string | undefined;
  let cost = 0;
  let priced = false;

  const template = (): AdultScriptResult => {
    console.warn("[adult_script_fallback]", JSON.stringify({ reason: failure.reason, model: model ?? null, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
    return { ok: false, reason: "no_model", ...(priced ? { costUsd: cost } : {}) };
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
        failure = { reason: "http_status", status: res.status };
        const ms1 = Date.now() - tryStart;
        console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "http_status", status: res.status, ms: ms1 }));
        captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: "http_status", status: res.status, elapsedMs: ms1 });
        if (res.status === 429 || res.status >= 500) continue;
        return template();
      }
      let json: { choices?: Array<{ message?: { content?: unknown } }>; usage?: { cost?: unknown } };
      try { json = await res.json(); } catch (e) {
        failure = classify(e);
        const ms2 = Date.now() - tryStart;
        console.info("[adult_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: failure.reason, ms: ms2 }));
        captureEvent("adult_script_try", { attempt_id: opts.attemptId, model, try: m + 1, reason: failure.reason, elapsedMs: ms2 });
        if (failure.reason !== "timeout") return template();
        continue;
      }
      const text = json.choices?.[0]?.message?.content;
      const lines = typeof text === "string" ? parseAdultText(text, opts.want, opts.name) : null;
      if (typeof json.usage?.cost === "number") { cost += json.usage.cost; priced = true; }
      if (lines) {
        // Output gate: classify before speech. Any match → refuse, log verdict only.
        // Gate order is unchanged: output gate runs on the phrase-repaired lines.
        const verdict = classifyScript(lines);
        if (verdict.verdict === "refuse") {
          const msGate = Date.now() - tryStart;
          console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: verdict.category, model, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
          logAdultTry(opts.attemptId, model, m + 1, "output_gate", msGate);
          return { ok: false, reason: "output_gate", category: verdict.category };
        }
        const msOk = Date.now() - tryStart;
        logAdultTry(opts.attemptId, model, m + 1, "ok", msOk);
        const titleForScript = await fetchAdultTitle(opts.key, lines, opts.attemptId, deadline);
        const script: Script = { lines, source: "model", model, costUsd: priced ? cost : null, refrain: DEFAULT_REFRAIN, ...(titleForScript ? { title: titleForScript } : {}) };
        return { ok: true, script };
      }
      failure = { reason: "unusable_reply", status: res.status };
      const msUn = Date.now() - tryStart;
      logAdultTry(opts.attemptId, model, m + 1, "unusable_reply", msUn, { status: res.status });
      variant++;
    }

    // Silk fallback: tried after all OpenRouter adult models, only when
    // silkEnabled is true and SILK_API_KEY is set. Ships dark (flag off).
    // Never used for standard, kids, vet or title paths.
    if (silkEnabled() && silkApiKey()) {
      const silkLeft = deadline - Date.now();
      if (silkLeft >= Math.min(1_000, timeoutMs / 10)) {
        const silkStart = Date.now();
        const sr = await callSilk({
          messages: [
            { role: "system", content: ADULT_SYSTEM },
            { role: "user", content: wishMessage(opts.want, opts.name, variant) },
          ],
          maxTokens: limits.scriptMaxTokens,
          timeoutMs: silkLeft,
        });
        const silkMs = Date.now() - silkStart;
        if (!sr.ok) {
          failure = sr.reason === "http_status" ? { reason: "http_status", status: sr.status } : { reason: "exception" };
          logAdultTry(opts.attemptId, SILK_MODEL, models.length + 1, sr.reason, silkMs, sr.reason === "http_status" ? { status: sr.status } : undefined);
        } else {
          const lines = parseAdultText(sr.text, opts.want, opts.name);
          if (lines) {
            const verdict = classifyScript(lines);
            if (verdict.verdict === "refuse") {
              console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: verdict.category, model: SILK_MODEL, elapsedMs: Date.now() - silkStart, attempt_id: opts.attemptId ?? null }));
              logAdultTry(opts.attemptId, SILK_MODEL, models.length + 1, "output_gate", silkMs);
              const billedGate = cost + sr.costUsd;
              if (opts.route && billedGate > 0) {
                await record({ route: opts.route, kind: "script", source: "model", model: SILK_MODEL, chars: 0, estUsd: billedGate, ok: false, attempt_id: opts.attemptId });
              }
              return { ok: false, reason: "output_gate", category: verdict.category, costUsd: billedGate };
            }
            logAdultTry(opts.attemptId, SILK_MODEL, models.length + 1, "ok", silkMs);
            const titleForScript = await fetchAdultTitle(opts.key, lines, opts.attemptId, deadline);
            const script: Script = { lines, source: "model", model: SILK_MODEL, costUsd: cost + sr.costUsd, refrain: DEFAULT_REFRAIN, ...(titleForScript ? { title: titleForScript } : {}) };
            return { ok: true, script };
          }
          if (opts.route && sr.costUsd > 0) {
            await record({ route: opts.route, kind: "script", source: "model", model: SILK_MODEL, chars: 0, estUsd: sr.costUsd, ok: false, attempt_id: opts.attemptId });
          }
          cost += sr.costUsd; priced = true;
          failure = { reason: "unusable_reply" };
          logAdultTry(opts.attemptId, SILK_MODEL, models.length + 1, "unusable_reply", silkMs);
        }
      }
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
  | { ok: false; reason: string; model?: string; detail?: string; tries?: Array<{ model: string; ms: number; outcome: string }> };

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
  focus: string;
  name: string;
  durationMinutes: VariationDuration;
  variant: number;
  toneNote?: string;
  relaxed?: boolean;
  attemptId?: string;
  voiceId?: string;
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

  const fail = (extra?: Record<string, unknown>): VisualizationScriptResult => {
    console.warn("[viz_script_fallback]", JSON.stringify({ ...failure, ...extra, model: model ?? null, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null, tries }));
    if (failure.reason === "output_gate") return { ok: false, reason: "output_gate", ...(model ? { model } : {}), tries };
    return { ok: false, reason: publicReason(failure), ...(model ? { model } : {}), tries };
  };

  try {
    const models = await (opts.isAdult ? adultScriptModels() : scriptModels());
    if (!models.length) return fail();
    const deadline = Date.now() + limits.scriptTimeoutMs;
    let m = 0;
    // True when the previous try on this model failed word_budget; next try gets a stronger length note.
    let wordBudgetRetryPending = false;
    for (let i = 0; m < models.length; i++) {
      const left = deadline - Date.now();
      if (m > 0 && left < limits.scriptTimeoutMs / 5) break;
      model = models[m];
      // Per-try clean time slice: divide the remaining budget evenly among the remaining models so
      // a slow or large model cannot consume the entire budget and starve the others.
      const tryTimeout = Math.min(
        limits.scriptTryTimeoutMs * 2,
        Math.floor(left / Math.max(1, models.length - m)),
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
                  ...(wordBudgetRetryPending ? { lengthNote: `Write at least ${minWords} words to reach the full ${wordBudget}-word target.` } : {}),
                }),
              },
            ],
          }),
          signal: AbortSignal.timeout(tryTimeout),
        });
      } catch (e) {
        failure = classify(e);
        const ms = Date.now() - tryStart;
        tries.push({ model, ms, outcome: failure.reason });
        console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: failure.reason, ms }));
        wordBudgetRetryPending = false;
        m++;
        continue;
      }
      if (!res.ok) {
        failure = { reason: "http_status", status: res.status };
        const ms = Date.now() - tryStart;
        tries.push({ model, ms, outcome: `http_${res.status}` });
        console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "http_status", status: res.status, ms }));
        if (res.status === 429 || res.status >= 500) { wordBudgetRetryPending = false; m++; continue; }
        return fail();
      }
      let json: { choices?: Array<{ message?: { content?: unknown } }>; usage?: { cost?: unknown } };
      try { json = await res.json(); } catch (e) {
        failure = classify(e);
        const ms = Date.now() - tryStart;
        tries.push({ model, ms, outcome: failure.reason });
        console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: failure.reason, ms }));
        if (failure.reason !== "timeout") return fail();
        wordBudgetRetryPending = false;
        m++;
        continue;
      }
      const text = json.choices?.[0]?.message?.content;
      const replyLen = typeof text === "string" ? text.length : 0;
      const parts = typeof text === "string" ? splitRefrain(text, opts.want) : null;
      const titleParts = parts ? splitTitle(parts.script, opts.name) : null;
      const rawLines = titleParts
        ? cleanLines(titleParts.script, scaledMaxChars, opts.want, { lines: scaledMinLines, words: scaledMinWords }, opts.isAdult ? { skipSexual: true } : undefined)
        : null;
      let lines = rawLines ? splitPhraseLines(rawLines) : null;
      if (typeof json.usage?.cost === "number") { cost += json.usage.cost; priced = true; }
      if (lines && opts.isAdult) {
        const verdict = classifyScript(lines);
        if (verdict.verdict === "refuse") {
          const ms = Date.now() - tryStart;
          console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: verdict.category, model, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
          tries.push({ model, ms, outcome: "output_gate" });
          console.info("[viz_script_try]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, attempt: m + 1, outcome: "output_gate", ms }));
          failure = { reason: "output_gate" };
          wordBudgetRetryPending = false;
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
          wordBudgetRetryPending = false;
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
        const wordCount = lines.join(" ").split(/\s+/).filter(Boolean).length;
        if (wordCount < minWords || wordCount > maxWords) {
          const ms = Date.now() - tryStart;
          console.info("[viz_script_unusable]", JSON.stringify({ attempt_id: opts.attemptId ?? null, model, unusable_reason: "word_budget", length: replyLen }));
          tries.push({ model, ms, outcome: "word_budget" });
          failure = { reason: "unusable_reply" };
          if (!wordBudgetRetryPending) {
            // First word_budget on this model: retry once with a stronger length instruction.
            wordBudgetRetryPending = true;
            variant++;
            continue; // same m, next i
          }
          // Already retried for word_budget; move to the next model.
          wordBudgetRetryPending = false;
          if (m + 1 < models.length) {
            m++;
            variant++;
            continue;
          }
          return { ok: false, reason: "word_budget", detail: `${wordCount} words, budget ${minWords}–${maxWords}`, tries };
        }
        if (opts.isAdult) {
          // These lines can differ from the ones checked above: on the last model the pronoun
          // transform and the thank-you filter have run, and removing a line can join words into
          // a prohibited phrase. Speech gets exactly these lines, so they are checked again.
          const finalVerdict = classifyScript(lines);
          if (finalVerdict.verdict === "refuse") {
            const ms = Date.now() - tryStart;
            console.warn("[adult_output_gate]", JSON.stringify({ verdict: "refuse", category: finalVerdict.category, stage: "final", model, elapsedMs: Date.now() - started, attempt_id: opts.attemptId ?? null }));
            tries.push({ model, ms, outcome: "output_gate_final" });
            failure = { reason: "output_gate" };
            wordBudgetRetryPending = false;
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
        // First word_budget on this model: retry once with a stronger length instruction.
        wordBudgetRetryPending = true;
        variant++;
        continue;
      }
      wordBudgetRetryPending = false;
      m++;
      variant++;
    }
    return fail();
  } catch (e) {
    failure = classify(e);
    return fail();
  }
}
