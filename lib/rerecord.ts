// Re-recording request parsing and deterministic safety checks. Framework-free:
// no Next, React or browser APIs.

/**
 * Seed list of unambiguous single-name public figures. The deterministic
 * adult input gate uses it; it is not a recording model-vet list.
 */
export const PUBLIC_FIGURE_SEEDS: readonly string[] = [
  "Beyoncé", "Beyonce", "Madonna", "Adele", "Rihanna", "Shakira",
  "Björk", "Bjork", "Lizzo", "Zendaya", "Eminem", "Pitbull",
  "Bono", "Oprah", "Liberace", "Fabio", "Cher",
];

export type RerecordInput = { originalVoiceId?: string; lines: string[]; originalLines: string[] | null; hadRecording: boolean; hasUnrecordedEdit?: boolean; voiceId: string | null; speedStep: string | null; cadenceStep: string | null; tone: string | null; listenerName: string | null };

export type Parsed = { ok: true; value: RerecordInput } | { ok: false; error: string };

/** Sent by a client that can fetch a recording too long for one answer from a link. Without it the answer is always audio. */
export const RECORDING_LINK_HEADERS = { "X-Neville-Recording-Link": "link-v1" };

export function acceptsRecordingLink(headers: Headers): boolean {
  return headers.get("X-Neville-Recording-Link") === RECORDING_LINK_HEADERS["X-Neville-Recording-Link"];
}

const MAX_LINES = 40;

/** Validates the browser's request. `maxChars` is config/limits.json's maxScriptChars. */
export function parseRerecord(body: unknown, maxChars: number): Parsed {
  if (!body || typeof body !== "object") return { ok: false, error: "Send JSON." };
  const b = body as { originalVoiceId?: unknown; lines?: unknown; originalLines?: unknown; hadRecording?: unknown; hasUnrecordedEdit?: unknown; voiceId?: unknown; speedStep?: unknown; cadenceStep?: unknown; tone?: unknown; listenerName?: unknown };
  if (!Array.isArray(b.lines) || !b.lines.every((l) => typeof l === "string")) {
    return { ok: false, error: "Send the script as a list of lines." };
  }
  const lines = (b.lines as string[]).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!lines.length) return { ok: false, error: "The script is empty." };
  if (lines.length > MAX_LINES) return { ok: false, error: `Keep the script to ${MAX_LINES} lines or fewer.` };
  const chars = lines.join(" ").length;
  if (chars > maxChars) {
    return { ok: false, error: `This script is ${chars} characters. Recording takes up to ${maxChars}; shorten it a little.` };
  }
  // Sanitise and cap: strip control chars, limit to 40 chars. Never logged.
  const rawName = typeof b.listenerName === "string" ? b.listenerName : null;
  const listenerName = rawName
    ? rawName.replace(/["\\\n\r]/g, " ").slice(0, 40).trim() || null
    : null;
  return {
    ok: true,
    value: {
      lines,
      originalLines: Array.isArray(b.originalLines) && b.originalLines.every((l) => typeof l === "string")
        ? (b.originalLines as string[]).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean) : null,
      hadRecording: b.hadRecording !== false,
      ...(typeof b.hasUnrecordedEdit === "boolean" ? { hasUnrecordedEdit: b.hasUnrecordedEdit } : {}),
      ...(typeof b.originalVoiceId === "string" ? { originalVoiceId: b.originalVoiceId } : {}),
      voiceId: typeof b.voiceId === "string" ? b.voiceId : null,
      speedStep: typeof b.speedStep === "string" ? b.speedStep : null,
      cadenceStep: typeof b.cadenceStep === "string" ? b.cadenceStep : null,
      tone: typeof b.tone === "string" ? b.tone : null,
      listenerName,
    },
  };
}

// Digits 0–17 or word equivalents followed by "year old" / "year-old" in any spacing.
// Words one–nine require a negative lookbehind so "twenty two year old" (age 22) is not matched.
const _DECADE = "(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\\s*[-–]?\\s*";
const MINOR_AGE_RE = new RegExp(
  // digits 0–17
  "\\b(?:[0-9]|1[0-7])\\s*[-–]?\\s*year\\s*[-–]?\\s*old\\b" +
  // word numbers 10–17 (can never be a compound like "twenty-ten")
  "|\\b(?:ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)\\s*[-–]?\\s*year\\s*[-–]?\\s*old\\b" +
  // word numbers 0–9 only when NOT preceded by a decade word ("twenty two" = 22, not 2)
  `|(?<!${_DECADE})\\b(?:zero|one|two|three|four|five|six|seven|eight|nine)\\s*[-–]?\\s*year\\s*[-–]?\\s*old\\b`,
  "i",
);


// Normalises plural forms that MINOR_AGE_RE does not cover ("years old" → "year old",
// "year-olds" → "year-old"). Applied after joining so a phrase split across adjacent
// lines ("sixteen years" / "old …") is caught by the joined-text path.
function normalizeYears(s: string): string {
  return s.replace(/\byears(?=\s*[-–]?\s*old)/gi, "year").replace(/\bolds\b/gi, "old");
}

/**
 * Returns the 0-based index of the first line with a stated minor age (< 18) in
 * "N year old" / "N-year-old" form (words or digits). Only runs for ≤ 60-line scripts.
 * Also checks the space-joined text so a phrase split across adjacent lines is caught,
 * including plural forms like "sixteen years old" split across two lines.
 * Returns null when no minor-age phrase is found.
 */
export function findMinorAgeLine(lines: string[]): number | null {
  if (lines.length > 60) return null;
  if (lines.length > 1) {
    // Normalize AFTER joining so "sixteen years\nold" collapses to "sixteen year old".
    const normalizedJoined = normalizeYears(lines.join(" "));
    if (MINOR_AGE_RE.test(normalizedJoined)) {
      const match = MINOR_AGE_RE.exec(normalizedJoined);
      if (match) {
        const matchStart = match.index;
        // Use normalized line lengths for position tracking since normalization can shorten strings.
        const normalizedLines = lines.map(normalizeYears);
        let pos = 0;
        for (let i = 0; i < normalizedLines.length; i++) {
          pos += normalizedLines[i]!.length + 1;
          if (pos > matchStart) return i;
        }
      }
      return 0;
    }
  }
  for (let i = 0; i < lines.length; i++) {
    if (!MINOR_AGE_RE.test(normalizeYears(lines[i]!))) continue;
    if (i > 0) {
      const window = normalizeYears(lines[i - 1] + " " + lines[i]);
      if (!MINOR_AGE_RE.test(window)) continue;
    }
    return i;
  }
  return null;
}

/**
 * The stated-age check for a generated script, run before any of it is spoken
 * or returned to the client. Same age patterns as findMinorAgeLine, but it also
 * reads the plural forms ("sixteen years old", "16-year-olds"), and it checks a
 * script of any length (findMinorAgeLine gives up above 60 lines).
 */
export function scriptStatesMinorAge(lines: string[]): boolean {
  const singular = lines.map((l) => l.replace(/\byears(?=\s*[-–]?\s*old)/gi, "year").replace(/\bolds\b/gi, "old"));
  // Windows of 60 advance by 59 (one-line overlap) so a phrase spanning a boundary is still matched.
  for (let i = 0; i < singular.length; i += 59) {
    if (findMinorAgeLine(singular.slice(i, i + 60)) !== null) return true;
  }
  return false;
}

export function minorAgeResponse(lineIndex: number) {
  return {
    code: "not_recordable",
    error: "This script mentions someone under 18.",
    hint: `Line ${lineIndex + 1} has a stated age under 18. Remove it and try again.`,
  };
}

