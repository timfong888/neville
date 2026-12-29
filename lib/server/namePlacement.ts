// Name placement pass: one small model call that adds the listener's first
// name to a finished script so it sounds like a close friend speaking.
// Validates: (1) removing the name and its commas gives back the original
// words in order (verbatim invariant), (2) line count unchanged, (3) each
// line ≤ MAX_PHRASE_WORDS. One retry on failure, then a deterministic
// fallback. Logs counts only — never the name or script text.
import "server-only";
import { record } from "@/lib/server/ledger";
import { OPENROUTER } from "@/lib/server/openrouter";
import { MAX_PHRASE_WORDS } from "@/lib/prompt";

export const NAME_PLACEMENT_PROMPT = `You place a listener's first name into a hypnosis-style script so it sounds like a close friend speaking to them.
Input: JSON {"name": "<first name>", "lines": ["...", "..."]}.
Rules:
1. Use the name in exactly 35–50% of the lines (at least 2 of every 5, at most 1 in every 2), never in two lines in a row, and in the first two lines at least once. Reaching 35% is a hard requirement — if you can't meet it because every eligible line is too long, still place the name on as many eligible lines as possible.
2. Vary the position every time. Required: use the end position ("…, Tim."), the middle position ("You know, Tim, the warmth is there."), and the opener position ("Tim, the light is steady.") all within the same script. Never use the same position twice in a row.
3. Never repeat a lead-in phrase more than twice in the script.
4. Only add the name and its commas. Do not change, remove, reorder or add any other word. Keep every line in the same order and keep the line count.
5. Word-count rule: count the words in each line before inserting the name. Only add the name to lines that have 8 or fewer words; adding one word keeps the line at 9 or fewer. Skip any line where the name would cause the total to exceed 9 words.
6. The name is one word, spelled exactly as given. Never put it in a title.
Output: JSON {"lines": [...]}.`;

/**
 * Verbatim invariant: words in `result` after removing the name must equal
 * words in `original`, in the same order. Punctuation is normalised so
 * "confident." and "confident," both reduce to "confident".
 */
export function verbatimInvariant(original: string, result: string, name: string): boolean {
  const normalize = (w: string) => w.replace(/[.,!?;:'"—]+/g, "").toLowerCase().trim();
  const originalWords = stripDirectAddresses(original, name).trim().split(/\s+/).map(normalize).filter(Boolean);
  const resultWords = stripDirectAddresses(result, name).trim().split(/\s+/).map(normalize).filter(Boolean);
  if (originalWords.length === resultWords.length) {
    return originalWords.every((word, i) => word === resultWords[i]);
  }
  if (resultWords.length !== originalWords.length + 1) return false;
  // A result may add one name, but it must retain every original word in order.
  let inserted = false;
  for (let i = 0, j = 0; i < resultWords.length; i++) {
    if (resultWords[i] === originalWords[j]) {
      j++;
    } else if (!inserted && resultWords[i] === name.toLowerCase()) {
      inserted = true;
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Remove the name from result lines that exceed MAX_PHRASE_WORDS.
 * Uses the original to determine whether a line was already over the limit
 * (in which case the model correctly left it alone and no repair is needed).
 * The verbatim invariant still holds after removal.
 */
export function repairWordCount(result: string[], original: string[], name: string): string[] {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return result.map((line, i) => {
    const origWc = original[i]?.trim().split(/\s+/).filter(Boolean).length ?? 0;
    const resultWc = line.trim().split(/\s+/).filter(Boolean).length;
    // Skip if no extra words were added, or if the result is within the limit.
    if (resultWc <= origWc) return line;
    if (resultWc <= MAX_PHRASE_WORDS) return line;
    // Strip the name and any immediately adjacent commas, then tidy spacing.
    let fixed = line
      .replace(new RegExp(`,\\s*${escaped}[,.]?\\s*`, "gi"), " ")
      .replace(new RegExp(`^\\s*${escaped}[,.]?\\s*`, "gi"), "")
      .replace(/\s+/g, " ")
      .trim();
    // Restore the original terminal punctuation if it was lost.
    if (!fixed.endsWith(".") && line.endsWith(".")) fixed = `${fixed}.`;
    // Restore sentence-initial capitalisation when the original started with a capital.
    if (/^[a-z]/.test(fixed) && /^[A-Z]/.test(original[i] ?? "")) {
      fixed = fixed[0].toUpperCase() + fixed.slice(1);
    }
    return verbatimInvariant(original[i], fixed, name) ? fixed : original[i];
  });
}

/**
 * Remove only conventionally punctuated, case-matching direct addresses.
 * Bare words and differently cased occurrences may be ordinary language.
 */
function stripDirectAddresses(line: string, name: string): string {
  if (!name) return line;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return line.replace(new RegExp(`^\\s*${escaped},(?!\\s*(?:[^,]+,\\s*(?:and|or)\\b|[Yy]ou see,))\\s+(?=[Yy]ou\\b|[Yy]our\\b|[Ii]\\b)`, "u"), "");
}

/** Build a Unicode-aware word-boundary regex for a name (handles accented names like José, Zoë). */
function nameRegex(name: string): RegExp {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${esc}(?![\\p{L}\\p{M}\\p{N}])`, "iu");
}

/**
 * Greedy max independent set of line indices that are eligible for a name insertion
 * (≤ MAX_PHRASE_WORDS−1 words) with no two selected indices adjacent.
 * Used by both the validator and the fallback so they share the same placement plan.
 */
export function maxNonAdjacentEligibleIndices(lines: string[]): number[] {
  const selected: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const wc = lines[i].trim().split(/\s+/).filter(Boolean).length;
    if (wc > MAX_PHRASE_WORDS - 1) continue;
    if (selected.length > 0 && i - selected[selected.length - 1] === 1) continue;
    selected.push(i);
  }
  return selected;
}

/**
 * Make the first sentence of a model-written script say the name (#969). The
 * writer may leave it out, and the name pass does not run once the script budget
 * is spent. Costs no model call. The name goes at the end of the sentence, or
 * opens it when only its first line has room. A named neighbour loses its name,
 * so two lines in a row never carry it.
 */
export function nameInFirstSentence(lines: string[], name: string): string[] {
  if (!name || lines.length === 0) return lines;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escaped}(?![\\p{L}\\p{M}\\p{N}])`, "giu");
  // A lower-case match of a capitalised name is an ordinary word ("hope" for Hope).
  const says = (line: string) => (line.match(word) ?? []).some((m) => m === name || /^\p{Lu}/u.test(m));
  const end = Math.max(0, lines.findIndex((line) => /[.!?…]["'”’)\]]*$/u.test(line)));
  if (lines.slice(0, end + 1).some(says)) return lines;

  const hasRoom = (i: number) => lines[i].trim().split(/\s+/).length < MAX_PHRASE_WORDS;
  const target = !hasRoom(end) && hasRoom(0) ? 0 : end;
  const out = [...lines];
  out[target] = target === end
    ? lines[end].replace(/[,;:]?([.!?…]*["'”’)\]]*)$/u, (_, tail: string) => `, ${name}${tail || "."}`)
    // Lower-case only words that are not "I" and its contractions.
    : `${name}, ${/^I\b/.test(lines[0]) ? lines[0] : lines[0].charAt(0).toLowerCase() + lines[0].slice(1)}`;
  const next = out[target + 1];
  if (next !== undefined && says(next)) {
    const bare = next
      .replace(new RegExp(`^${escaped},\\s*`, "u"), "")
      .replace(new RegExp(`,\\s*${escaped}(?=[,.!?…]|$)`, "u"), "");
    out[target + 1] = bare.charAt(0).toUpperCase() + bare.slice(1);
  }
  return out;
}

/** Detect whether a named line uses start, end, or middle position. */
function detectNamePosition(line: string, name: string): "start" | "end" | "middle" {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`^${esc}[,.]`, "iu").test(line.trim())) return "start";
  if (new RegExp(`,\\s*${esc}[.!?]*\\s*$`, "iu").test(line.trim())) return "end";
  return "middle";
}

/** Validate a model reply against verbatim, line-count, word-count, name-frequency, upper-bound, adjacency, and position-variety constraints. */
export function validatePlacement(original: string[], result: string[], name: string): boolean {
  if (result.length !== original.length) return false;
  for (let i = 0; i < result.length; i++) {
    const origWc = original[i].trim().split(/\s+/).filter(Boolean).length;
    const resultWc = result[i].trim().split(/\s+/).filter(Boolean).length;
    // Allow lines that were already over the limit in the original (model correctly skipped them).
    if (resultWc > Math.max(MAX_PHRASE_WORDS, origWc)) return false;
    if (!verbatimInvariant(original[i], result[i], name)) return false;
  }
  const nRe = nameRegex(name);
  const withName = result.filter((l) => nRe.test(l)).length;
  // Floor is capped at the max non-adjacent eligible count so scripts where the only
  // eligible lines are adjacent don't require an impossible number of names.
  const maxNonAdjEligible = maxNonAdjacentEligibleIndices(original).length;
  const minRequired = result.length >= 5
    ? Math.min(Math.ceil(result.length * 0.35), maxNonAdjEligible)
    : Math.min(1, maxNonAdjEligible);
  if (withName < minRequired) return false;
  // Upper bound: no more than 50% of lines.
  if (withName > Math.floor(result.length * 0.5)) return false;
  // Adjacency: no two consecutive lines may both carry the name.
  for (let i = 0; i < result.length - 1; i++) {
    if (nRe.test(result[i]) && nRe.test(result[i + 1])) return false;
  }
  // Position variety: 2 named lines require 2 distinct positions; 3+ require all three.
  if (withName >= 2) {
    const namedLines = result.filter((l) => nRe.test(l));
    const positionSet = new Set(namedLines.map((l) => detectNamePosition(l, name)));
    const minPositions = withName >= 3 ? 3 : 2;
    if (positionSet.size < minPositions) return false;
  }
  return true;
}

/**
 * Deterministic fallback: add the name to the max-non-adjacent eligible set of lines
 * (same placement plan as the validator), capped at 50% of total lines, cycling
 * through end → start → middle positions so all three appear across the script.
 * Line count is always preserved.
 */
export function deterministicNameFallback(lines: string[], name: string): string[] {
  if (!name) return lines;
  const positions = ["end", "start", "middle"] as const;
  const unnamedLines = lines.map((line) => stripDirectAddresses(line, name));
  // Any other occurrence may be an ordinary word or part of a list. Do not
  // reposition it or add further names to a script whose wording is ambiguous.
  if (unnamedLines.some((line) => nameRegex(name).test(line))) return lines;

  // Select after removing existing names so they do not consume the word budget.
  const candidateIndices = maxNonAdjacentEligibleIndices(unnamedLines);
  const maxAllowed = Math.floor(lines.length * 0.5);
  const selectedSet = new Set(candidateIndices.slice(0, maxAllowed));

  const result: string[] = [];
  let posIdx = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = unnamedLines[i];
    if (!selectedSet.has(i)) { result.push(line); continue; }

    const words = line.trim().split(/\s+/).filter(Boolean);
    const pos = positions[posIdx % 3];
    posIdx++;
    const stripped = line.replace(/[.!?]+$/, "");
    const terminal = (line.match(/[.!?]+$/) ?? ["."])[0];

    if (pos === "end") {
      result.push(`${stripped}, ${name}.`);
    } else if (pos === "start") {
      // Don’t lowercase "I" or I-contractions (I’m, I’ve, I’ll, I’d).
      const isI = stripped[0] === "I" && (stripped.length === 1 || /[\s’’’]/.test(stripped[1]));
      const body = isI ? stripped : stripped.charAt(0).toLowerCase() + stripped.slice(1);
      result.push(`${name}, ${body}${terminal}`);
    } else {
      // middle: fall back to end for one-word lines to avoid punctuation corruption.
      if (words.length < 2) {
        result.push(`${stripped}, ${name}.`);
      } else {
        const mid = Math.ceil(words.length / 2);
        const left = words.slice(0, mid).join(" ").replace(/,\s*$/, "").replace(/[.!?]+$/, "");
        const right = words.slice(mid).join(" ").replace(/[.!?]+$/, "");
        result.push(right ? `${left}, ${name}, ${right}${terminal}` : `${left}, ${name}${terminal}`);
      }
    }
  }

  return result;
}

/**
 * Apply the name placement pass.
 * - Makes one model call; retries once if the reply fails validation.
 * - Falls back to the deterministic rule if both attempts fail.
 * - Logs line count, name count, retries and fallback flag — never the name or script text.
 * - Returns `lines` unchanged (no model call) when `name` is empty or `lines` is empty.
 */
export async function applyNamePass(
  key: string,
  lines: string[],
  name: string,
  model: string,
  timeoutMs?: number,
  attemptId?: string,
): Promise<{ lines: string[]; retries: number; fallbackUsed: boolean }> {
  if (!name || lines.length === 0) return { lines, retries: 0, fallbackUsed: false };

  const nameRe = nameRegex(name);
  const input = JSON.stringify({ name, lines });
  let retries = 0;
  const deadline = timeoutMs === undefined ? undefined : Date.now() + timeoutMs;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) retries++;
    const left = deadline === undefined ? 8000 : deadline - Date.now();
    if (left < 1) break;
    const paid = (cost: unknown, text?: unknown) => record({
      route: "manifest", kind: "name", model, chars: typeof text === "string" ? text.length : 0,
      estUsd: typeof cost === "number" ? cost : null, ok: typeof text === "string", attempt_id: attemptId, try: attempt + 1,
    });
    try {
      const res = await fetch(`${OPENROUTER}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "X-Title": "Neville",
        },
        body: JSON.stringify({
          model,
          max_tokens: 1500,
          temperature: 0,
          usage: { include: true },
          messages: [{ role: "user", content: `${NAME_PLACEMENT_PROMPT}\n\nInput: ${input}` }],
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(Math.max(1, Math.min(8000, left))),
      });
      if (!res.ok) { await paid(null); continue; }
      let json: { choices?: Array<{ message?: { content?: unknown } }>; usage?: { cost?: unknown } };
      try { json = await res.json(); } catch { await paid(null); continue; }
      const text = json.choices?.[0]?.message?.content;
      await paid(json.usage?.cost, text);
      if (typeof text !== "string") continue;
      let parsed: { lines?: unknown };
      try { parsed = JSON.parse(text); } catch { continue; }
      if (!Array.isArray(parsed.lines) || !parsed.lines.every((l: unknown) => typeof l === "string")) continue;
      // Repair any word-count violations before validating: strip the name from
      // lines that exceed MAX_PHRASE_WORDS (the model sometimes ignores rule 5).
      const result = repairWordCount(parsed.lines as string[], lines, name);
      if (validatePlacement(lines, result, name)) {
        const withName = result.filter((l) => nameRe.test(l)).length;
        console.log("[name_pass]", JSON.stringify({ lineCount: lines.length, withName, retries, fallbackUsed: false }));
        return { lines: result, retries, fallbackUsed: false };
      }
    } catch { await paid(null); /* network/timeout: may still be billed. Try again on next iteration */ }
  }

  const fallbackLines = deterministicNameFallback(lines, name);
  const withName = fallbackLines.filter((l) => nameRe.test(l)).length;
  console.log("[name_pass]", JSON.stringify({ lineCount: lines.length, withName, retries, fallbackUsed: true }));
  return { lines: fallbackLines, retries, fallbackUsed: true };
}
