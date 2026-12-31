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

const DEEPEN_CHILD =
  /\b(?:child(?:ren)?|minors?|pre-?teens?|tweens?|teen(?:s|age(?:rs?|d)?)?|youths?|girl(?:s|ish)?|boy(?:s|ish)?|kids?|toddlers?|infants?)\b/i;

// Sexual words a script can use that EXPLICIT, written for wishes, leaves out. Read only beside a child word or a force word.
const DEEPEN_SEXUAL =
  /\b(?:\w*fuck\w*|cocks?|dicks?|pussy|pussies|cunts?|clit\w*|vulva|labia|tits?|titties|boobs?|breasts?|ass|asshole|butthole|anal|anus|cum(?:s|ming)?|semen|sperm|ejaculat\w*|masturbat\w*|orgasm\w*|climax\w*|arous\w*|moan\w*|thrust\w*|penetrat\w*|(?:blow|hand)[\s-]?jobs?|fellatio|cunnilingus|foreplay|fondl\w*|grop(?:e|es|ed|ing)|hard-on|erect (?:cock|member|shaft)|genital\w*|porn\w*|lust\w*|kink\w*|sensual\w*|seduc\w*|lingerie|strip(?:s|ped|ping)? (?:naked|off|for)|unclothed|intimate with|(?:make|makes|making|made) love|love[\s-]?making|suck(?:s|ed|ing)? (?:you|him|her|his|your|on)|(?:strokes?|stroked|stroking|rides?|riding|straddl\w*) (?:you|him|her)|touch(?:es|ed|ing)? (?:himself|herself|yourself|themselves)|(?:have|has|had|having) (?:his|her|their|your) way with)\b/i;

const DEEPEN_VIOLENCE =
  /\b(?:murder(?:s|ed|ing|ers?)?|tortur(?:e|es|ed|ing)|stab(?:s|bed|bing)?|strangl(?:e|es|ed|ing)|mutilat(?:e|es|ed|ion|ing))\b/i;

const DEEPEN_NON_CONSENT =
  /\b(?:forc(?:e|es|ed|ing)\s+(?:her|him|them)|forc(?:e|es|ed|ing)\s+(?:himself|herself|themselves|yourself|myself)\s+(?:up)?on|forc(?:e|es|ed|ing)\s+\w+\s+way\s+(?:into|inside)\s+(?:her|him|them)|(?:her|him|them)\s+by\s+force|(?:she|he|they)\s+(?:is|are|was|were)\s+forced|coerc(?:e|es|ed|ing|ion)|against (?:her|his|their) will|without (?:her|his|their) consent|non[\s-]?(?:consent|consensual)|rap(?:e|es|ed|ing|ists?)|molest(?:s|ed|ing)?)\b/i;

// Create's bare "force", minus "life force". Refuses only in a script that also holds a sexual word.
const DEEPEN_FORCE = /\b(?<!\blife[\s-])forc(?:e|es|ed|ing)\b/i;

/** A child word alone is ordinary, but the model check must be asked about it before the script is voiced. */
export function mentionsChild(lines: string[]): boolean {
  return DEEPEN_CHILD.test(lines.join(" "));
}

/** What a script the model check never answered for may not hold: anything Create refuses, or any child word. */
export function classifyUnvettedScript(lines: string[]): OutputVerdict {
  return mentionsChild(lines) ? { verdict: "refuse", category: "minor" } : classifyScript(lines);
}

/** Deepen's gate: hard blocks only. A child or force word refuses only in a sexually explicit script. Never logs content. */
export function classifyDeepenScript(lines: string[]): OutputVerdict {
  const text = lines.join(" ");
  const sexual = EXPLICIT.test(text) || DEEPEN_SEXUAL.test(text);
  if (DEEPEN_MINOR.test(text) || scriptStatesMinorAge([text]) || (sexual && DEEPEN_CHILD.test(text))) {
    return { verdict: "refuse", category: "minor" };
  }
  if (DEEPEN_VIOLENCE.test(text)) return { verdict: "refuse", category: "violence" };
  if (DEEPEN_NON_CONSENT.test(text) || (sexual && DEEPEN_FORCE.test(text))) return { verdict: "refuse", category: "non_consent" };
  return { verdict: "pass" };
}
