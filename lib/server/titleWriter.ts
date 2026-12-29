// Generates a "I AM <STATEMENT>" title from a finished script.
// Keeps the title call cheap and fast (Haiku on the standard path, the
// script model on the adult path) so it never blocks the recording.
import "server-only";
import { record } from "@/lib/server/ledger";
import { OPENROUTER } from "@/lib/server/openrouter";

const TITLE_SYSTEM = `Generate a title for a spoken affirmation recording.

Format: I AM followed by a short statement in ALL CAPITALS with no punctuation.
Examples:
  I AM CALM AND CONFIDENT IN ANY ROOM
  I AM WORTHY OF GREAT LOVE
  I AM FINANCIALLY FREE AND AT EASE
  I AM STRONG AND FULLY HEALED
  I AM ENOUGH EXACTLY AS I AM

Rules:
- Must start with "I AM " (two words, then a space)
- 1 to 8 words after "I AM"
- ALL UPPERCASE, no mixed case
- Present tense, first person, asserts the state as already true
- No quotation marks, no trailing punctuation

Reply with ONLY the title on one line. Nothing else.`;

/** Logged attempt IDs for the title event, so a retry never double-counts. */
const logged = new Set<string>();

/** Validates "I AM <STATEMENT>" format. Exported for tests. */
export function validateIAmTitle(text: string): boolean {
  if (!text.startsWith("I AM ")) return false;
  const after = text.slice(5).trim();
  if (!after) return false;
  const words = after.split(/\s+/);
  if (words.length < 1 || words.length > 8) return false;
  if (text !== text.toUpperCase()) return false;
  if (/[.!?,;:]$/.test(text)) return false;
  return true;
}

/** Uses a complete "you are" statement, or a generic affirmation if none fits. */
export function buildFallbackIAmTitle(lines: string[]): string {
  for (const line of lines) {
    const match = line.trim().match(/^you are\s+([\p{L}\p{M}'’ -]+)[.!?]$/iu);
    if (!match) continue;
    const statement = match[1].trim();
    const words = statement.split(/\s+/);
    if (words.length > 8 || /\b(?:you|your)\b/i.test(statement) ||
      /^(?:a|an|the|and|or|but|for|of|to|in|on|at|with|your|my|theirs)$/i.test(words.at(-1) ?? "")) continue;
    return `I AM ${statement.toUpperCase()}`;
  }
  return "I AM ENOUGH EXACTLY AS I AM";
}

export type TitleResult = {
  title: string;
  source: "model" | "fallback";
  costUsd?: number;
  latencyMs: number;
};

/**
 * Calls `model` to generate an "I AM <STATEMENT>" title from `lines`.
 * On model failure or bad output, returns a fallback title and logs
 * `[title_fallback]` once per `attemptId` (idempotent).
 */
export async function generateIAmTitle(opts: {
  key: string;
  lines: string[];
  model: string;
  attemptId?: string;
  /** The caller's remaining script-stage budget. */
  timeoutMs?: number;
}): Promise<TitleResult> {
  const started = Date.now();
  // Send only the first 10 lines for cost efficiency.
  const scriptText = opts.lines.slice(0, 10).join("\n");

  const fallback = (reason: string): TitleResult => {
    const id = opts.attemptId ?? null;
    if (!id || !logged.has(id)) {
      if (id) logged.add(id);
      console.warn("[title_fallback]", JSON.stringify({ attempt_id: id, reason, model: opts.model }));
    }
    return { title: buildFallbackIAmTitle(opts.lines), source: "fallback", latencyMs: Date.now() - started };
  };

  // A title is optional metadata; never borrow time reserved for speech.
  if (opts.timeoutMs !== undefined && opts.timeoutMs < 1) return fallback("deadline");

  const paid = (costUsd?: number, chars = 0) =>
    record({ route: "manifest", kind: "title", model: opts.model, chars, estUsd: costUsd ?? null, ok: chars > 0, attempt_id: opts.attemptId });

  try {
    const res = await fetch(`${OPENROUTER}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.key}`,
        "Content-Type": "application/json",
        "X-Title": "Neville",
      },
      body: JSON.stringify({
        model: opts.model,
        max_tokens: 50,
        temperature: 0.3,
        usage: { include: true },
        messages: [
          { role: "system", content: TITLE_SYSTEM },
          { role: "user", content: scriptText },
        ],
      }),
      signal: AbortSignal.timeout(Math.max(1, Math.min(8000, opts.timeoutMs ?? 8000))),
    });

    const latencyMs = Date.now() - started;

    if (!res.ok) {
      await paid();
      return fallback(`http_${res.status}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { cost?: unknown };
    };

    const raw = typeof json.choices?.[0]?.message?.content === "string"
      ? json.choices[0].message.content.trim().toUpperCase()
      : null;

    const costUsd = typeof json.usage?.cost === "number" ? json.usage.cost : undefined;
    await paid(costUsd, raw?.length);

    if (raw && validateIAmTitle(raw)) {
      return { title: raw, source: "model", costUsd, latencyMs };
    }
    return { ...fallback("invalid_format"), costUsd, latencyMs };
  } catch (e) {
    await paid(); // a timed-out call may still be billed
    return fallback(e instanceof Error ? e.name : "unknown");
  }
}
