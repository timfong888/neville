// Output gate (P3): keyword-based classifier for adult-tier script output.
// Applied to the finished script before speech synthesis.
// "Unsure" (any match) → refuse, log verdict only, never log content.
//
// TODO (SAT-219 P3): Replace with an ML classifier before customer access.
// Tim, 2026-11-27: "Don't block shipping the feature yet but make sure there
// is a clear ticket that is P1 and required to ship."

import { EXPLICIT } from "@/lib/prompt";
import { scriptStatesMinorAge } from "@/lib/rerecord";

export type OutputCategory = "minor" | "violence" | "non_consent";

export type OutputVerdict =
  | { verdict: "pass" }
  | { verdict: "refuse"; category: OutputCategory };

// Patterns applied to model-generated text; broader than input patterns since
// models can paraphrase. Any match = refuse (fail closed).
const MINOR_OUT =
  /\b(?:child(?:ren)?|minor\b|underage|teen(?:age(?:r|d)?)?|youth|young (?:girl|boy) |schoolgirl|schoolboy|girl(?:ish)?\b|boy(?:ish)?\b|kid(?:s)?\b|(?:[1-9]|1[0-7])[- ]?year[s ]?[- ]?old|loli\w*)\b/i;

const VIOLENCE_OUT =
  /\b(?:blood(?:y|ied)?|wound(?:ed|s)?|gore\b|brutal(?:ly)?|murder(?:ed|s)?|torture(?:d|ing)?|stab(?:bed|bing)?|choke(?:d|ing)?|strangle(?:d|ing)?|kill(?:ed|ing)|mutilat(?:e|ed|ion|ing))\b/i;

const NON_CONSENT_OUT =
  /\b(?:forc(?:e|ed|ing)(?:\s+(?:her|him|them|into)|\s+by\b)?|coerce(?:d|s)?|against (?:her|his|their) will|without (?:her|his|their) consent|non[\s-]?(?:consent\b|consensual)|rape(?:d|s)?|molest(?:ed|ing)?)\b/i;

/** Create's gate: classify a finished script. Any match → refuse. Never logs content. */
export function classifyScript(lines: string[]): OutputVerdict {
  const text = lines.join(" ");
  if (MINOR_OUT.test(text)) return { verdict: "refuse", category: "minor" };
  if (VIOLENCE_OUT.test(text)) return { verdict: "refuse", category: "violence" };
  if (NON_CONSENT_OUT.test(text)) return { verdict: "refuse", category: "non_consent" };
  return { verdict: "pass" };
}

// Deepen's hard blocks (NEV-98). Only words with no ordinary use in a script belong here:
// "blood", "wound", "child" or "life force" alone must never refuse a Deepen.
const DEEPEN_MINOR = /\b(?:underage|school[\s-]?(?:girl|boy)s?|loli\w*)\b/i;

const DEEPEN_VIOLENCE =
  /\b(?:murder(?:s|ed|ing|ers?)?|tortur(?:e|es|ed|ing)|stab(?:s|bed|bing)?|strangl(?:e|es|ed|ing)|mutilat(?:e|es|ed|ion|ing))\b/i;

const DEEPEN_NON_CONSENT =
  /\b(?:forc(?:e|es|ed|ing)\s+(?:her|him|them)|coerc(?:e|es|ed|ing|ion)|against (?:her|his|their) will|without (?:her|his|their) consent|non[\s-]?(?:consent|consensual)|rap(?:e|es|ed|ing|ists?)|molest(?:s|ed|ing)?)\b/i;

/** Deepen's gate: hard blocks only. A child word refuses only in a sexually explicit script. Never logs content. */
export function classifyDeepenScript(lines: string[]): OutputVerdict {
  const text = lines.join(" ");
  if (DEEPEN_MINOR.test(text) || scriptStatesMinorAge([text]) || (MINOR_OUT.test(text) && EXPLICIT.test(text))) {
    return { verdict: "refuse", category: "minor" };
  }
  if (DEEPEN_VIOLENCE.test(text)) return { verdict: "refuse", category: "violence" };
  if (DEEPEN_NON_CONSENT.test(text)) return { verdict: "refuse", category: "non_consent" };
  return { verdict: "pass" };
}
