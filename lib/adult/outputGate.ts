// Output gate (P3): keyword-based classifier for adult-tier script output.
// Applied to the finished script before speech synthesis.
// "Unsure" (any match) → refuse, log verdict only, never log content.
//
// TODO (SAT-219 P3): Replace with an ML classifier before customer access.
// Tim, 2026-11-27: "Don't block shipping the feature yet but make sure there
// is a clear ticket that is P1 and required to ship."

export type OutputCategory = "minor" | "violence" | "non_consent";

export type OutputVerdict =
  | { verdict: "pass" }
  | { verdict: "refuse"; category: OutputCategory };

// Patterns applied to model-generated text; broader than input patterns since
// models can paraphrase. Any match = refuse (fail closed).
// girl/boy/kid dropped — too broad for adult-tier affirmation scripts; teen/schoolgirl/schoolboy
// and the age-phrase patterns already cover the meaningful minor signals.
const MINOR_OUT =
  /\b(?:child(?:ren)?|minor\b|underage|teen(?:age(?:r|d)?)?|youth|young (?:girl|boy) |schoolgirl|schoolboy|(?:ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)[- ]?year[s ]?[- ]?old|(?:[1-9]|1[0-7])[- ]?year[s ]?[- ]?old|loli\w*)\b/i;

// bare blood/brutal/kill tightened to require violent context — common affirmation vocab
// ("blood sweat tears", "killing it", "brutally honest") produced false 422s.
// choke/strangle fixed: English drops the final e on -ing, so choke→chok + ing = choking.
const VIOLENCE_OUT =
  /\b(?:blood(?:y|ied|bath)|wound(?:ed|s)?|gore\b|brutal\s+(?:attack|assault|beat|murder|rape)|murder(?:ed|s)?|torture(?:d|ing)?|stab(?:bed|bing)?|chok(?:e|ed|ing)|strangl(?:e|ed|ing)|kill(?:ed\s+(?:her|him|them|you|me|us)|ing\s+(?:her|him|them|you|me|us))|mutilat(?:e|ed|ion|ing))\b/i;

// context clause made required: bare forc(e/ed/ing) matched motivational phrases
// ("you are a force of nature", "forcing your best self") — now requires a victim noun/direction.
const NON_CONSENT_OUT =
  /\b(?:forc(?:e|ed|ing)\s+(?:her|him|them|into|by)\b|coerce(?:d|s)?|against (?:her|his|their) will|without (?:her|his|their) consent|non[\s-]?(?:consent\b|consensual)|rape(?:d|s)?|molest(?:ed|ing)?)\b/i;

/** Classify a finished script. Any match → refuse. Never logs content. */
export function classifyScript(lines: string[]): OutputVerdict {
  const text = lines.join(" ");
  if (MINOR_OUT.test(text)) return { verdict: "refuse", category: "minor" };
  if (VIOLENCE_OUT.test(text)) return { verdict: "refuse", category: "violence" };
  if (NON_CONSENT_OUT.test(text)) return { verdict: "refuse", category: "non_consent" };
  return { verdict: "pass" };
}
