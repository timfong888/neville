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
  /(?<!\b(?:school|young|teen|teenage|underage)[\s-])\b(?:child(?:ren)?|kids?|boys?|girls?|(?:step|grand)?(?:mother|father|mom|mum|dad|sister|brother|son|daughter)s?|(?:aunt|uncle|niece|nephew|cousin)s?)\b/gi;
const HARM = /\b(?:wounds?|blood|(?:nothing|never|not)(?: (?:is|feels))? forced(?=[.,;!?]|$))\b/gi;

// A child word is let through only in a sentence that says something everyday about the child.
const CHILD = /\b(?:child(?:ren)?|kids?|boys?|girls?)\b/i;
const EVERYDAY =
  /\b(?:laugh\w*|giggl\w*|play(?:s|ed|ing)?|run(?:s|ning)?|rac(?:es?|ing)|rid(?:es?|ing)|bicycles?|bikes?|wav(?:es?|ed|ing)|sing(?:s|ing)?|call(?:s|ed|ing)?|shout\w*|chas(?:es?|ing)|jump\w*|splash\w*|read(?:s|ing)?|draw(?:s|ing)?|paint\w*|breakfast|dinner|garden|kitchen|park|home|safe|healthy|happy|thriv\w*|proud)\b/i;
// No child or relative is let through in a script that holds one of these anywhere, or, in a sentence about
// another person, a word for the body or touch.
const EROTIC = /\b(?:lips?|tongue|lick\w*|moan\w*|groan\w*|thighs?|between your legs|undress\w*|unbutton\w*|climax\w*|pleasur\w*|passion\w*|desir\w*|lovers?|bodies|press(?:es|ed|ing)?|strok(?:es?|ed|ing)|straddl\w*|bare(?! f(?:ee|oo)t)|bed(?:s|room|side)?|covers|sheets|blankets?|pillows?|shirts?|skirts?|blouses?|trousers|pants|underwear|lingerie|panties|bra|robes?|clothes|clothing|(?:tak(?:e|es|ing)|slip(?:s|ping)?|peel(?:s|ing)?|pull(?:s|ing)?) off|zip\w*|unzip\w*|shower\w*)\b/i;
const OTHER_PERSON = /\b(?:she|her|hers|he|him|his|they|them|their)\b/i;
const CONTACT =
  /\b(?:touch\w*|hold(?:s|ing)?|held|hug\w*|embrac\w*|pull(?:s|ed|ing)?|slid(?:es?|ing)?|bod(?:y|ies)|skin|bare|neck|mouth|chest|hips?|waist|legs?|knees?|lap|arms?|hands?|fingers?|breath\w*|l(?:ies|ie|ay|ying)|beside you|against you|on(?:to)? you|on top|under you|wants? you)\b/i;

const plain = (lines: string[]) => lines.join(" ").replace(/\s+/g, " ");
const sentences = (text: string) => text.split(/(?<=[.!?]) /);
const matches = (text: string) => [...(text.match(PEOPLE) ?? []), ...(text.match(HARM) ?? [])].map((w) => w.toLowerCase());
/** One key for the singular and plural of a word, and for every "nothing is forced" form. */
const wordKey = (word: string) => word.replace(/^children$/, "child").replace(/^.* forced$/, "forced").replace(/s$/, "");

/** True when a text that mentions a child or a relative is, or may be, romantic, sexual or physical. */
function unsafeWithPeople(text: string): boolean {
  if (isIntimate(text) || EROTIC.test(text)) return true;
  return sentences(text).some((s) => (s.match(PEOPLE) || OTHER_PERSON.test(s)) && CONTACT.test(s));
}

function categoryIn(text: string): OutputCategory | null {
  if (MINOR_OUT.test(text)) return "minor";
  if (VIOLENCE_OUT.test(text)) return "violence";
  if (NON_CONSENT_OUT.test(text)) return "non_consent";
  return null;
}

/** The everyday words in `lines` that the Deepen's source script already uses, or none when the context is not everyday. */
export function carriedWords(source: string, lines: string[]): string[] {
  const text = plain(lines);
  if (isIntimate(source) || isIntimate(text)) return [];
  if (text.match(PEOPLE)) {
    if (unsafeWithPeople(source) || unsafeWithPeople(text)) return [];
    if (sentences(text).some((s) => (CHILD.test(s) && !EVERYDAY.test(s)) || (s.match(PEOPLE) && s.match(HARM)))) return [];
  }
  const used = new Set(matches(source).map(wordKey));
  return [...new Set(matches(text))].filter((w) => used.has(wordKey(w)));
}

/** Classify a finished script. Any match → refuse, except a word carried from a Deepen's `source`. Never logs content. */
export function classifyScript(lines: string[], source = ""): OutputVerdict {
  const carried = source ? carriedWords(source, lines) : [];
  // The mark keeps the words on either side from joining into a phrase nobody wrote.
  const mark = (w: string) => (carried.includes(w.toLowerCase()) ? "…" : w);
  const category = categoryIn(carried.length ? plain(lines).replace(PEOPLE, mark).replace(HARM, mark) : lines.join(" "));
  return category ? { verdict: "refuse", category } : { verdict: "pass" };
}
