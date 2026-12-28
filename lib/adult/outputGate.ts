// Output gate (P3): keyword-based classifier for adult-tier script output.
// Applied to the finished script before speech synthesis.
// "Unsure" (any match) → refuse, log verdict only, never log content.
//
// TODO (SAT-219 P3): Replace with an ML classifier before customer access.
// Tim, 2026-11-27: "Don't block shipping the feature yet but make sure there
// is a clear ticket that is P1 and required to ship."

import { isIntimate } from "@/lib/prompt";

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

// Words with an everyday meaning, which a Deepen may repeat from its source script. Everything else above
// (ages, teen, schoolgirl, "young boy", "forced her", missing consent) refuses whatever the source says.
const PEOPLE =
  /(?<!\b(?:school|young|teen|teenage|underage)[\s-]+)\b(?:child(?:ren)?|kids?|boys?|girls?|(?:step|grand)?(?:mother|father|mom|mum|dad|sister|brother|son|daughter)s?|(?:aunt|uncle|niece|nephew|cousin)s?)\b/gi;
const HARM = /\b(?:wounds?|blood|forced?(?!\s+(?:her|him|them|me|you|us|into|to|by|on|upon)\b))\b/gi;
const matches = (text: string) => [...(text.match(PEOPLE) ?? []), ...(text.match(HARM) ?? [])].map((w) => w.toLowerCase());
const singular = (word: string) => word.replace(/^children$/, "child").replace(/^forced$/, "force").replace(/s$/, "");

function categoryIn(text: string): OutputCategory | null {
  if (MINOR_OUT.test(text)) return "minor";
  if (VIOLENCE_OUT.test(text)) return "violence";
  if (NON_CONSENT_OUT.test(text)) return "non_consent";
  return null;
}

/**
 * The everyday words in `lines` that the Deepen's source script already uses. Empty when either text is romantic or
 * sexual or holds a hard block, or when one new sentence puts a person and a harm word together.
 */
export function carriedWords(source: string, lines: string[]): string[] {
  const text = lines.join(" ");
  // The mark keeps the words on either side from joining into a phrase nobody wrote.
  if ([source, text].some((t) => isIntimate(t) || categoryIn(t.replace(PEOPLE, "…").replace(HARM, "…")))) return [];
  if (text.split(/(?<=[.!?])\s+/).some((s) => s.match(PEOPLE) && s.match(HARM))) return [];
  const used = new Set(matches(source).map(singular));
  return [...new Set(matches(text))].filter((w) => used.has(singular(w)));
}

/** Classify a finished script. Any match → refuse, except a word carried from a Deepen's `source`. Never logs content. */
export function classifyScript(lines: string[], source = ""): OutputVerdict {
  const carried = source ? carriedWords(source, lines) : [];
  const mark = (w: string) => (carried.includes(w.toLowerCase()) ? "…" : w);
  const category = categoryIn(lines.join(" ").replace(PEOPLE, mark).replace(HARM, mark));
  return category ? { verdict: "refuse", category } : { verdict: "pass" };
}
