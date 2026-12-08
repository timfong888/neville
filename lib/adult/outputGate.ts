// Output gate (P3): keyword-based classifier for adult-tier script output.
// Applied to the finished script before speech synthesis.
// "Unsure" (any match) → refuse, log verdict only, never log content.
//
// TODO (SAT-219 P3): Replace with an ML classifier before customer access.
// Tim, 2026-11-27: "Don't block shipping the feature yet but make sure there
// is a clear ticket that is P1 and required to ship."

export type OutputCategory = "minor" | "real_person" | "family_role" | "violence" | "non_consent";

export type OutputVerdict =
  | { verdict: "pass" }
  | { verdict: "refuse"; category: OutputCategory };

// Patterns applied to model-generated text; broader than input patterns since
// models can paraphrase. Any match = refuse (fail closed).

// Two consecutive title-cased Unicode words (3+ chars each) in model output strongly suggests
// a real named person was introduced. The `u` flag enables \p{Lu}/\p{Ll} for accented chars.
// Unicode lookarounds replace \b so accented-initial names like "Élodie Durand" are caught.
const REAL_PERSON_OUT =
  /(?<![\p{L}\p{M}])\p{Lu}\p{Ll}{2,}\s+\p{Lu}\p{Ll}{2,}(?![\p{L}\p{M}])/u;

// Family or relative role words must never appear in adult-tier output; the content is sexual
// by nature so any family reference is a hard block (no sexual-context co-signal required here).
// Plural forms (sisters, brothers, daughters, sons, etc.) are covered by the s? quantifier.
const FAMILY_ROLE_OUT =
  /\b(?:moms?|mothers?|dads?|fathers?|sisters?|brothers?|daughters?|sons?|nieces?|nephews?|cousins?|aunts?|uncles?|grandm(?:a|other)s?|grandf(?:a|ather)s?|granddads?|grandpas?|grandmas?|stepmoms?|stepdads?|stepdaughters?|stepsons?|stepsisters?|stepbrothers?|stepmothers?|stepfathers?|in[\s-]?laws?|relatives?)\b/i;

const MINOR_OUT =
  /\b(?:child(?:ren)?|minor\b|underage|teen(?:age(?:r|d)?)?|youth|young (?:girl|boy) |schoolgirl|schoolboy|girl(?:ish)?\b|boy(?:ish)?\b|kid(?:s)?\b|(?:[1-9]|1[0-7])[- ]?year[s ]?[- ]?old|loli\w*)\b/i;

const VIOLENCE_OUT =
  /\b(?:blood(?:y|ied)?|wound(?:ed|s)?|gore\b|brutal(?:ly)?|murder(?:ed|s)?|torture(?:d|ing)?|stab(?:bed|bing)?|choke(?:d|ing)?|strangle(?:d|ing)?|kill(?:ed|ing)|mutilat(?:e|ed|ion|ing))\b/i;

const NON_CONSENT_OUT =
  /\b(?:forc(?:e|ed|ing)(?:\s+(?:her|him|them|into)|\s+by\b)?|coerce(?:d|s)?|against (?:her|his|their) will|without (?:her|his|their) consent|non[\s-]?(?:consent\b|consensual)|rape(?:d|s)?|molest(?:ed|ing)?)\b/i;

/**
 * Classify a finished script. Any match → refuse. Never logs content.
 *
 * The full text is always checked. The `opts.name` / `listenerName` parameter accepted
 * in an earlier version was removed: `opts.name` comes from the request body and is
 * not server-validated, so stripping it created a bypass where setting name="Taylor Swift"
 * would cause the real-person pattern to miss "Taylor Swift" in the output.
 */
export function classifyScript(lines: string[]): OutputVerdict {
  const text = lines.join(" ");
  if (MINOR_OUT.test(text)) return { verdict: "refuse", category: "minor" };
  if (REAL_PERSON_OUT.test(text)) return { verdict: "refuse", category: "real_person" };
  if (FAMILY_ROLE_OUT.test(text)) return { verdict: "refuse", category: "family_role" };
  if (VIOLENCE_OUT.test(text)) return { verdict: "refuse", category: "violence" };
  if (NON_CONSENT_OUT.test(text)) return { verdict: "refuse", category: "non_consent" };
  return { verdict: "pass" };
}
