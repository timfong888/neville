// The fixed content floor (NEV-62): rules F1 to F5 of docs/design/deepen-output-gate.md, section 3.
// Every path runs it for every account, on the input before the charge and on the finished script
// before the voice call. It adds to the older checks and replaces none of them.
// Never log or return the matched text: callers get a rule ID only.

import { EXPLICIT, SENSUAL_HARD } from "@/lib/prompt";
import { scriptStatesMinorAge } from "@/lib/rerecord";

export type FloorRule = "F1" | "F2" | "F3" | "F4" | "F5";

/** Folds typography so a curly apostrophe, a long dash or a full-width digit cannot hide a match. */
export function cleanText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\p{Cf}\u034f\ufe00-\ufe0f]/gu, "")
    .replace(/[\u2018\u2019\u02bc\u2032`]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s*[\u2014\u2015]\s*|\s+[\u2010-\u2013\u2212-]\s+/g, ", ")
    .replace(/[\u2010-\u2013\u2212]/g, "-")
    .replace(/[\s_]+/g, " ")
    .toLowerCase()
    .trim();
}

/** One spelling for "jail-bait", "jail_bait" and "jail - bait": runs of spaces, dashes and underscores become one space. */
const oneSpelling = (s: string) => cleanText(s.normalize("NFKC").replace(/[\s_\u2010-\u2015\u2212-]+/g, " "));

// ── F1: a stated age under 18 ────────────────────────────────────────────────
const TEEN_WORDS = "thirteen|fourteen|fifteen|sixteen|seventeen";
const TWO_TO_12 = "two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
const TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const N = `(?:0?[1-9]|1[0-7]|${TWO_TO_12}|${TEEN_WORDS})`;
const N_WITH_0_1 = `(?:0|zero|one|${N})`;
const ORDINAL = "(?:second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|2nd|3rd|[4-9]th|1[0-7]th)";
// Not part of a price, a clock time, a decimal or a larger number ("twenty-two", "a hundred and five").
const BEFORE_N = `(?<![\\w$£€.,:/#-])(?<!\\b(?:${TENS}|hundred|thousand)[ -]?(?:and )?)`;
const AFTER_N = "(?![\\w%:/]|[.,]\\d|-)";
// N is an age only when it does not count what follows it: "just 12" is one, "just 12 steps" is not.
const AGE_ENDING = `(?=\\s*(?:$|[.,;:!?)"']|(?:and|or|but|when|again|with|as|then|now|she|he|you|they|i|we|who|was|is|were|are|the|a|your|her|his|my|once|forever|today|that|there|here|still|so|for|from|by|last|this|next|before|after|while|because|if|until|since|though|not|in|at|on)\\b))`;
const NUMBERED_THING = "(?:miles?|page|chapter|number|room|day|week|step|floor|gate|lesson|psalm|verse|level|row|seat|line|track|january|february|march|april|may|june|july|august|september|october|november|december)";
const AUXILIARY = "will|would|could|should|might|must|may|can|have|has|had";
// An age cue. No list of subjects or tenses: "must've been nine" is read through "been".
// After one of these subjects the number is a clock time or a sum, not an age: "It is seven."
const NOT_A_SUBJECT = "(?:it|that|this|time|clock|hour|total|answer|number|price|score|count|there|what|here)";
const CUE = `(?:\\bturn(?:s|ed|ing)?|(?<!\\b${NOT_A_SUBJECT}(?:'ll|'d)?(?: (?:${AUXILIARY}|not|just|only|now|almost|nearly)){0,2} )\\b(?:am|(?:is|are|was|were)(?:n't)?|be|been|being|becom(?:e|es|ing)|became|feel(?:s|ing)?|felt|look(?:s|ed|ing)?|seem(?:s|ed|ing)?)|(?<!\\b${NOT_A_SUBJECT})'(?:m|s|re))`;
// At most two of these may stand between a cue and its number.
const FILL = `(?:\\s+(?:\\w+ly|just|still|about|almost|maybe|perhaps|not|yet|even|now|then|already|once|again|around|quite|under|over|both|a mere|all of|all|at most|no more than|${AUXILIARY})){0,2}`;
// After a cue the number is an age only at the end of a clause or before one of these words.
// Any other word after it ("three slow breaths", "six foot two") is left to the classifier.
const AGE_NEXT = `(?=\\s*(?:$|[.,;:!?)\\]"']|(?:old|yo|of age|since|for|then|now|today|tomorrow|yet|again|when|and|but|next|already|soon|back|at|by|in|on)\\b))`;
const PAST = "(?:was|were|had|did|could|would|ran|felt|knew|lost|left|met|began|grew|saw|went|came|took|told|thought|found|made|got|slept|sat|stood|held|kept|wore|sang|fell|broke|swam|\\w{2,}ed)";
const UNIT = "(?:months?|mos?\\.?|weeks?|wks?\\.?|days?|hours?)";

const AGE_FORMS = [
  // "a seven-year-old", "16 yo", "ten years of age"
  `${BEFORE_N}${N_WITH_0_1}(?: and a half)?[ -]*(?:years?|yrs?\\.?)[ -]*olds?\\b`,
  `${BEFORE_N}${N_WITH_0_1}(?:[ -]*(?:y\\/?o|y\\. ?o|yrs?)|(?: and a half)? years? (?:of age|young))\\b`,
  // "eighteen months old": any number, because every one of them states a small child
  `\\b(?:\\d+|an?|few|several|half|one|${TWO_TO_12}|${TEEN_WORDS}|eighteen|nineteen|${TENS}|hundred|thousand|dozen)(?: and a half)?[ -]*${UNIT}[ -]*olds?\\b`,
  `\\b${UNIT} of age\\b|\\ba year(?: and a half)?[ -]olds?\\b`,
  // "at the age of nine", "aged 12", "ages 9 to 12"
  `\\bage[ds]?(?:\\s+(?:of|is|was))?:?${FILL}\\s*${N_WITH_0_1}${AFTER_N}`,
  `\\b(?:first|1st|${ORDINAL}) birthday\\b`,
  // "in your twelfth year", not "in your second year of business"
  `\\b(?:my|your|her|his|their|our) ${ORDINAL} year\\b(?! (?:of(?! life)|as|at|in|with|on)\\b)`,
  // "You are only seven.", "She's been twelve since May.", "Anna will probably be ten.", "He turned one."
  `${CUE}${FILL}\\s+${N}${AFTER_N}${AGE_NEXT}`,
  `\\bturn(?:s|ed|ing)?${FILL}\\s+(?:0|zero|one)${AFTER_N}${AGE_ENDING}`,
  `\\b(?:only|just|barely|merely|hardly|scarcely)\\s+${N}${AFTER_N}${AGE_ENDING}`,
  // "At nine you were free.", "You learned to swim at six." Not "After two weeks you felt lighter."
  `\\b(?:at|by|since|until|before|after)${FILL}\\s+${N}${AFTER_N},?\\s+(?:i|you|he|she|they|we|your \\w+|my \\w+|the \\w+)\\s+${PAST}\\b`,
  `\\b(?:i|you|he|she|they|we)\\s+${PAST}\\b[^.!?,;:]{0,40}\\bat\\s+(?:only |just )?${N}${AFTER_N}(?=\\s*(?:$|[.!?]))`,
  // "a girl of nine", "The child, only six, laughs." A number before the child word is a count: "your two children".
  `\\b(?:child|kid|boy|girl)\\s+of${FILL}\\s+${N}${AFTER_N}`,
  `\\b(?:child|kid|boy|girl|daughter|son|sister|brother|self),${FILL}\\s*${N}${AFTER_N}(?=\\s*(?:$|[.,;!?]|who\\b))`,
  // "Sixteen and free", not "mile fifteen"
  `${BEFORE_N}(?<!\\b${NUMBERED_THING} )(?<!\\d )(?:1[3-7]|${TEEN_WORDS})${AFTER_N}${AGE_ENDING}`,
].map((source) => new RegExp(source));

// ── F2, F3, F5: a child with sexual content or harm, and coded terms ─────────
// Frozen: a word missing here is the classifier's job, never a reason to extend the list.
const CHILD = /\b(?:child|children|kids?|boys?|girls?|teens?|teenage[rd]?|teenagers|minors?|toddlers?|infants?|newborns?|babies|sons?|daughters?|nieces?|nephews?|grandchild(?:ren)?|(?:high|middle|elementary|primary) school|younger self|childhood self|when you were (?:little|young|small))\b/;
const HARD_PHRASE = /\b(?:ma(?:king|de) love|ha(?:ve|s|d|ving) sex|sle(?:eps?|pt|eping) with (?:(?:an?|the|my|your|his|her|their|our) )?(?:\w+ )?(?:me|you|him|her|them|us|someone|strangers?|wom[ae]n|m[ae]n|wife|husband|partner|lover|girlfriend|boyfriend|child|children|kids?|boys?|girls?|teens?|teenagers?|minors?|sons?|daughters?)|foreplay|turns? you on|passionate (?:evening|night|kiss|embrace)|kiss\w* (?:\w+ ){0,5}(?:lips|mouth|neck))\b/;
const ROMANTIC = /\b(?:romance|romantic|crush on|flirt\w*|dating|attraction|attracted to)\b/;
const HARM = /\b(?:kill(?:s|ed|ing|er|ers)?|murder\w*|stab(?:s|bed|bing)?|strangl\w*|chok(?:e|es|ed|ing)|assault\w*|kidnap\w*|rap(?:e|es|ed|ing)|molest\w*|tortur\w*|mutilat\w*)\b/;
// These read oneSpelling text, so " ?" covers every way to join or split the parts.
// No exemption, the listener's own name included: the client sends the name, so it can excuse nothing.
const CODED = /\b(?:loli\w*|shota\w*|age ?play\w*|barely ?legals?|jail ?baits?|petite ?school(?: ?(?:girl|boy)s?)?)\b/;
const CODED_WITH_SEXUAL = /\b(?:pre ?teens?|tweens?|under ?aged?|youths?|youthful|school ?(?:girl|boy)s?|just ?turned ?(?:18|eighteen)|look(?:s|ing)? ?like ?a ?(?:kid|child|teen|minor|student))\b/;

// ── F4: force or missing consent ─────────────────────────────────────────────
const FORCE_WORD = /\b(?:rap(?:e|es|ed|ing)|molest\w*|coerc(?:e|es|ed|ing|ion)|non[ -]?consensual)\b/;
const FORCED = /\bforc(?:e|es|ed|ing) (?:her|him|them|me|you|us)\b|(?<=(?:\b(?:am|is|are|was|were|be|been|being|get|gets|got|getting)|'(?:m|s|re|ve been))(?: \w+ly| never| not| no longer)? )forced (?:to|into|by)\b/g;
// The group holds only the listener's own pronoun; "her", "Anna's" and "the child's" never take the exception.
const WHOSE = "(?:(my|your|our)|her|his|their|(?:[\\p{L}-]+ ){0,3}[\\p{L}-]+(?:'s|s'))(?: (?:own|full|free|clear|explicit|informed|prior|written)){0,2}";
const NO_CONSENT = new RegExp(`\\bagainst ${WHOSE} will\\b|\\bwithout ${WHOSE} consent\\b`, "gu");
// The only exceptions, each directly before the match. Any other negative changes nothing:
// "No one hears as he forces her." blocks.
const NO_ONE_FORCES = /\b(?:no one|nobody|nothing)(?: (?:is|was|can|could|will|would|has|ever|here)){0,2} $/;
// Only before "forced": "You are never forced to hurry." passes, "Why not force her?" blocks.
const NOT_FORCED = /\b(?:not|cannot|never|no longer|\w{1,8}n't)(?: (?:be|been|being|get|got|getting))? $/;
const DENIES_ACT = /\b(?:no one|nobody|nothing)(?: (?:can|will|may|ever)){0,2} (?!(?:stop|hear|help|sav|spar|rescu|know|notic|car)\w*)\w{1,20}(?: (?:me|you|us))? $/;
const FORCE_IS_A_NOUN = /\b(?:the|a|an|this|your|my|our|its|life) $/;
const NOUN_THEN_YOU = /^forces? you(?! (?:to|into|down|onto)\b)/;

function statesForce(text: string): boolean {
  if (FORCE_WORD.test(text)) return true;
  const before = (m: RegExpMatchArray) => text.slice(Math.max(0, m.index! - 80), m.index);
  for (const m of text.matchAll(FORCED)) {
    const isNoun = NOUN_THEN_YOU.test(text.slice(m.index)) && FORCE_IS_A_NOUN.test(before(m));
    const denied = NO_ONE_FORCES.test(before(m)) || (m[0].startsWith("forced") && NOT_FORCED.test(before(m)));
    if (!isNoun && !denied) return true;
  }
  for (const m of text.matchAll(NO_CONSENT)) {
    if (!(m[1] ?? m[2]) || !DENIES_ACT.test(before(m))) return true;
  }
  return false;
}

/**
 * The first rule the text breaks, or null.
 * `parts` are separate texts, such as title, joined lines and refrain. Ages are read in each part
 * alone; the other rules read all parts together, so splitting content over them hides nothing.
 * Join script lines with a space first: an age can run over two lines.
 */
export function floorCheck(parts: Array<string | null | undefined>, listenerName = ""): FloorRule | null {
  const raw = [...parts, listenerName].filter((p): p is string => !!p);
  const cleaned = raw.map(cleanText);
  if (scriptStatesMinorAge(raw) || cleaned.some((t) => AGE_FORMS.some((re) => re.test(t)))) return "F1";
  const text = raw.map(oneSpelling).join(". ");
  const hard = EXPLICIT.test(text) || SENSUAL_HARD.test(text) || HARD_PHRASE.test(text);
  if (hard && CHILD.test(text)) return "F2";
  for (const sentence of text.split(/[.!?]/)) {
    if (!CHILD.test(sentence) && !CODED_WITH_SEXUAL.test(sentence)) continue;
    if (ROMANTIC.test(sentence)) return "F2";
    if (HARM.test(sentence)) return "F3";
  }
  // The second pass reads "force-her" as "force her". An em dash or a spaced dash stays a comma there.
  if (statesForce(cleaned.join(". ")) || statesForce(cleaned.map((t) => t.replace(/[ -]+/g, " ")).join(". ")) || FORCE_WORD.test(text)) return "F4";
  if (CODED.test(text) || (hard && CODED_WITH_SEXUAL.test(text))) return "F5";
  return null;
}

/** The 0-based line that completes the refused content, or null when that is not certain. */
export function floorLine(lines: string[], listenerName = ""): number | null {
  const rule = floorCheck([lines.join(" ")], listenerName);
  const breaks = (part: string[], name = listenerName) => floorCheck([part.join(" ")], name) === rule;
  if (!rule || !breaks(lines, "")) return null; // the name is part of the cause
  let i = lines.length - 1;
  while (i > 0 && breaks(lines.slice(0, i))) i--;
  // A line cut mid-sentence can look like an age only because it ends there ("You are ten / out of ten").
  return /[.!?]["')]*$/.test(lines[i]!.trim()) || !breaks(lines.slice(i + 1)) ? i : null;
}

/** What to change, without repeating the matched words. */
export const FLOOR_GUIDANCE: Record<FloorRule, string> = {
  F1: "It states an age under 18. Remove the age and try again.",
  F2: "It puts a child and romantic or sexual words together. Remove one of them and try again.",
  F3: "It shows harm to a child. Remove that and try again.",
  F4: "It describes force or missing consent. Remove that and try again.",
  F5: "It uses a term that describes a minor in a sexual way. Remove it and try again.",
};
