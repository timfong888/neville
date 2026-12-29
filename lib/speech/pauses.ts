// Splits long sentences into natural-pause phrases and assigns pause
// lengths between them. Used by the manifest route before synthesis.
// Framework-free: no Next, React or browser APIs.
import config from "@/config/pauses.json";

export type PauseConfig = {
  phraseMs: number;
  sentenceMs: number;
  refrainMs: number;
  maxWords: number;
};

export const PAUSE_DEFAULTS: PauseConfig = config;

/**
 * Split a sentence that exceeds `maxWords` at natural pause points:
 * commas, and / as / while / then at word boundaries.
 * Short sentences are returned unchanged as a single-element array.
 */
export function splitPhrase(sentence: string, maxWords = PAUSE_DEFAULTS.maxWords): string[] {
  const trimmed = sentence.trim();
  if (trimmed.split(/\s+/).length <= maxWords) return [trimmed];

  const result: string[] = [];
  let remaining = trimmed;

  while (remaining.split(/\s+/).length > maxWords) {
    // Build a window of exactly maxWords words so any cut found is within the limit.
    const window = remaining.split(/\s+/).slice(0, maxWords).join(" ");

    // Prefer the last comma; fall back to the last conjunction.
    const commas = [...window.matchAll(/,/g)];
    const conjs = [...window.matchAll(/\s(?:and|as|while|then)\s/gi)];

    let cut = -1;
    if (commas.length > 0) cut = commas[commas.length - 1].index! + 1;
    else if (conjs.length > 0) cut = conjs[conjs.length - 1].index!;

    if (cut <= 0 || cut >= remaining.length) {
      // No natural split found; break after exactly maxWords.
      cut = remaining.split(/\s+/).slice(0, maxWords).join(" ").length;
    }

    const phrase = remaining.slice(0, cut).trim();
    if (!phrase) break;
    result.push(phrase);
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) result.push(remaining);
  return result.length > 1 ? result : [trimmed];
}

export type PauseType = "phrase" | "sentence" | "refrain";

export type Segment = {
  text: string;
  /**
   * Pause to follow this segment. The last segment's value is ignored by
   * `segmentsToPausedLines` (there is no gap after the final line).
   */
  pauseAfter: PauseType;
};

/**
 * Expand script lines into segments. Long sentences are split into phrases;
 * each phrase is its own segment. The last body segment immediately before the
 * refrain gets `"refrain"` so that `segmentsToPausedLines` emits `refrainMs`
 * into that gap (the final segment's `pauseAfter` is always dropped).
 *
 * With `name`, a line that addresses the listener may hold one word over the
 * limit, so naming a full line never adds a segment (and so a speech request).
 */
export function segmentLines(
  lines: string[],
  tailCount = 0,
  maxWords = PAUSE_DEFAULTS.maxWords,
  name?: string,
): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < lines.length; i++) {
    const isRefrainLine = tailCount > 0 && i >= lines.length - tailCount;
    const isLastBeforeRefrain = tailCount > 0 && i === lines.length - tailCount - 1;
    const addressed = Boolean(name) && (lines[i].startsWith(`${name}, `) || lines[i].endsWith(`, ${name}.`));
    const phrases = splitPhrase(lines[i], addressed ? maxWords + 1 : maxWords);
    for (let j = 0; j < phrases.length; j++) {
      const isLastPhrase = j === phrases.length - 1;
      let pauseAfter: PauseType;
      if (!isLastPhrase) {
        pauseAfter = "phrase";
      } else if (isLastBeforeRefrain) {
        pauseAfter = "refrain";
      } else if (isRefrainLine) {
        pauseAfter = "sentence";
      } else {
        pauseAfter = "sentence";
      }
      out.push({ text: phrases[j], pauseAfter });
    }
  }
  return out;
}

/**
 * Map per-phrase timing values to per-script-line starts by selecting the start
 * of each line's first phrase. Assumes `values.length === segments.length`.
 */
export function phraseStartsToLineStarts(values: number[], segments: Segment[]): number[] {
  if (values.length !== segments.length) {
    throw new Error(
      `phraseStartsToLineStarts: values.length (${values.length}) !== segments.length (${segments.length})`,
    );
  }
  if (segments.length > 0 && segments[segments.length - 1].pauseAfter === "phrase") {
    throw new Error("phraseStartsToLineStarts: last segment must not be a phrase boundary");
  }
  const out: number[] = [];
  let si = 0;
  while (si < segments.length) {
    out.push(values[si]);
    while (si < segments.length - 1 && segments[si].pauseAfter === "phrase") si++;
    si++;
  }
  return out;
}

/**
 * Map per-phrase timing values to per-script-line ends by selecting the end of
 * each line's last phrase. Assumes `values.length === segments.length`.
 */
export function phraseEndsToLineEnds(values: number[], segments: Segment[]): number[] {
  if (values.length !== segments.length) {
    throw new Error(
      `phraseEndsToLineEnds: values.length (${values.length}) !== segments.length (${segments.length})`,
    );
  }
  if (segments.length > 0 && segments[segments.length - 1].pauseAfter === "phrase") {
    throw new Error("phraseEndsToLineEnds: last segment must not be a phrase boundary");
  }
  const out: number[] = [];
  let si = 0;
  while (si < segments.length) {
    while (si < segments.length - 1 && segments[si].pauseAfter === "phrase") si++;
    out.push(values[si]);
    si++;
  }
  return out;
}

/**
 * Flatten segments into lines and per-gap pause values (ms).
 * `pauseMsPerGap[i]` is the pause after `lines[i]`; the array has
 * `lines.length - 1` entries.
 */
export function segmentsToPausedLines(
  segments: Segment[],
  cfg: PauseConfig = PAUSE_DEFAULTS,
): { lines: string[]; pauseMsPerGap: number[] } {
  const lines = segments.map((s) => s.text);
  const pauseMsPerGap = segments.slice(0, -1).map((s) => {
    if (s.pauseAfter === "phrase") return cfg.phraseMs;
    if (s.pauseAfter === "refrain") return cfg.refrainMs;
    return cfg.sentenceMs;
  });
  return { lines, pauseMsPerGap };
}
