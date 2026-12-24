// Translates the user's first-person wish into second-person present-tense
// statements for the "Your words" mode.
//
// The model receives the original sentences as a JSON array and returns a
// JSON object {"lines": [...], "title": "2-5 words"}.
// A fallback applies when the model is unavailable or its output fails
// the post-checks. Unsafe or unavailable translations retain the input.
import "server-only";
import { OPENROUTER } from "@/lib/server/openrouter";

export const TRANSLATE_VERSION = "translate-v1";

// The model that runs this step. Chosen from eval-translate.mjs: cheapest
// model that scores ≥95% on the 57-wish corpus.
export const TRANSLATE_MODEL = "meta-llama/llama-3.1-8b-instruct";

// Helper line shown under the "Your words" toggle in the UI.
export const YOUR_WORDS_HELPER = "Your words, spoken to you.";

// Only accept a verbatim predicate after an unambiguous first-person opening.
// In particular, do not infer intended meaning from wants, spelling, or omissions.
function plainTranslation(sentence: string): string | undefined {
  const match = /^\s*I\s+(am|feel|have)\s+(.+?)\s*$/i.exec(sentence);
  if (!match) return undefined;
  const predicate = match[2];
  if (/[,:;!?](?=\s*\S)/.test(predicate) ||
      /\b(?:i|me|my|mine|myself|we|us|our|ours|ourselves|you|your|yours|yourself|and|or|but|because|if|when|that|who|which)\b/i.test(predicate)) {
    return undefined;
  }
  const verb = match[1].toLowerCase() === "am" ? "are" : match[1].toLowerCase();
  return `You ${verb} ${predicate}`;
}

/** Accept only a one-to-one, verbatim transformation of plain statements. */
export function checkTranslation(
  inputSentences: string[],
  outputSentences: string[],
): { ok: boolean; reason?: string } {
  if (!Array.isArray(outputSentences) || outputSentences.some((s) => typeof s !== "string")) {
    return { ok: false, reason: "not_array" };
  }
  if (inputSentences.length !== outputSentences.length) {
    return { ok: false, reason: "sentence_count" };
  }
  for (let i = 0; i < inputSentences.length; i++) {
    const expected = plainTranslation(inputSentences[i]);
    if (!expected || expected !== outputSentences[i].trim()) {
      return { ok: false, reason: "unsafe_translation" };
    }
  }
  return { ok: true };
}

/** Preserve input when a safe, mechanical translation is not available. */
export function regexFallback(sentences: string[]): string[] {
  return sentences.map((sentence) => plainTranslation(sentence) ?? sentence);
}

function validateTitle(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const t = raw.replace(/^["'`*_]+|["'`*_]+$/g, "").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  const words = t.split(" ").filter(Boolean);
  if (words.length < 2 || words.length > 5) return undefined;
  if (/[…]/.test(t) || /\.{2,}/.test(t)) return undefined;
  if (/^you\s+(are|have)\b/i.test(t)) return undefined;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function splitWish(want: string): string[] {
  const raw = want.trim();
  const parts = raw
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [raw];
}

const SYSTEM_PROMPT = `Translate each first-person statement into second person.
Return JSON {"lines": ["..."], "title": "2 to 5 word title"}.
Keep every sentence, word, claim, and negation intact. For plain statements,
change only "I am" to "You are", "I feel" to "You feel", or "I have" to
"You have". Do not infer or add anything.`;

type ParsedOutput = { lines: string[]; title?: string };

function parseModelOutput(content: string): ParsedOutput | null {
  const tryParse = (text: string): ParsedOutput | null => {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.every((s): s is string => typeof s === "string") ? { lines: parsed } : null;
      }
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.lines) && obj.lines.every((s): s is string => typeof s === "string")) {
          return {
            lines: obj.lines,
            title: typeof obj.title === "string" ? obj.title : undefined,
          };
        }
      }
      return null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(content);
  if (direct) return direct;

  // Try JSON inside code fences
  const fenceMatch = /```(?:json)?\s*(\{[\s\S]*?\}|\[[\s\S]*?\])\s*```/.exec(content);
  if (fenceMatch) {
    const r = tryParse(fenceMatch[1]);
    if (r) return r;
  }

  // Try bare JSON object or array in the content
  const objMatch = /(\{[\s\S]*"lines"[\s\S]*?\})/.exec(content);
  if (objMatch) {
    const r = tryParse(objMatch[1]);
    if (r) return r;
  }
  const arrMatch = /(\[[\s\S]*?\])/.exec(content);
  if (arrMatch) {
    const r = tryParse(arrMatch[1]);
    if (r) return r;
  }

  return null;
}

/**
 * Translates `want` from first-person to second-person present-tense lines,
 * and returns a 2–5 word title for the script.
 *
 * Returns `source: "model"` when the LLM succeeded and all post-checks passed;
 * `source: "fallback"` when the model was unavailable or the output failed a
 * check. The request never fails because translation failed.
 *
 * Time budget: 4 seconds (matches the design in issue 284).
 */
export async function translateWish(
  want: string,
  options: { key: string; model?: string; timeoutMs?: number },
): Promise<{ lines: string[]; source: "model" | "fallback"; title?: string }> {
  const { key, model = TRANSLATE_MODEL, timeoutMs = 4000 } = options;
  const sentences = splitWish(want);

  try {
    const res = await fetch(`${OPENROUTER}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://neville.app",
        "X-Title": "Neville Translate",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify(sentences) },
        ],
        temperature: 0,
        max_tokens: 400,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      return { lines: regexFallback(sentences), source: "fallback" };
    }

    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = json.choices?.[0]?.message?.content ?? "";

    const parsed = parseModelOutput(content);
    if (!parsed) {
      return { lines: regexFallback(sentences), source: "fallback" };
    }

    const outputStrings = parsed.lines;
    if (outputStrings.length === 0) {
      return { lines: regexFallback(sentences), source: "fallback" };
    }

    const check = checkTranslation(sentences, outputStrings);
    if (!check.ok) {
      return { lines: regexFallback(sentences), source: "fallback" };
    }

    const title = validateTitle(parsed.title);
    return { lines: outputStrings, source: "model", ...(title ? { title } : {}) };
  } catch {
    return { lines: regexFallback(sentences), source: "fallback" };
  }
}
