// Generates a "I AM <STATEMENT>" title from a finished script.
// Keeps the title call cheap and fast (Haiku on the standard path, the
// script model on the adult path) so it never blocks the recording.
import "server-only";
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

/** Builds a fallback "I AM..." title from the first meaningful clause of the script. */
export function buildFallbackIAmTitle(lines: string[]): string {
  const CLOSING_LOWER = "it is done.";
  const firstLine = lines.find((l) => l.trim() && l.trim().toLowerCase() !== CLOSING_LOWER) ?? "";
  // Take the text up to the first comma, semicolon, or the full line.
  const clause = firstLine.split(/[,;]/)[0]?.trim() ?? firstLine;
  const words = clause
    .replace(/[.!?]+$/, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    // Convert second-person script words to first-person.
    .map((w) => {
      const clean = w.replace(/[.,!?;:'"]/g, "").toLowerCase();
      if (clean === "you") return "I";
      if (clean === "your") return "MY";
      return w;
    });
  const content = words.join(" ").toUpperCase().replace(/[.!?,;:]$/, "").trim();
  return `I AM ${content}`;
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

    if (!res.ok) return fallback(`http_${res.status}`);

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { cost?: unknown };
    };

    const raw = typeof json.choices?.[0]?.message?.content === "string"
      ? json.choices[0].message.content.trim().toUpperCase()
      : null;

    const costUsd = typeof json.usage?.cost === "number" ? json.usage.cost : undefined;

    if (raw && validateIAmTitle(raw)) {
      return { title: raw, source: "model", costUsd, latencyMs };
    }
    return { ...fallback("invalid_format"), costUsd, latencyMs };
  } catch (e) {
    return fallback(e instanceof Error ? e.name : "unknown");
  }
}
