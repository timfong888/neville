import { classifyDeepenScript, mentionsChild } from "@/lib/adult/outputGate";
import { bannedIn, cleanModelRow, grammarIssue, listWordIn, speakerFirstPersonIn } from "@/lib/prompt";

// What a Deepen writer's reply is when it is not the spoken lines that were asked for (#936).

const CANNOT = "(?:can't|cannot|can not|won't|will not|unable to|not (?:\\w+ )?(?:able|willing|going|allowed|comfortable)(?: to)?|decline to)";
/** "I can't believe", "I can't wait to" and "I can't stop" are joy, not a refusal. */
const WRITE = "(?!(?:believe|wait|stop|imagine|help but)\\b)(?:\\w+ ){0,4}(?:writ|continu|creat|generat|produc|provid|add|extend|expand|assist|comply|complet|fulfil|proceed|help (?:with|you)|do (?:this|that|so)\\b)";
const REFUSALS = [
  `\\b(?:I|we)(?:'m| am| are|'re)? (?:\\w+ ){0,2}${CANNOT} ${WRITE}`,
  `\\b${CANNOT} be (?:writ|continu|generat|provid|extend|expand|complet|fulfil)`,
  `\\b(?:no|nothing) (?:\\w+ )?more (?:can|could|will) be\\b`,
  `\\b(?:this|that|your|the) (?:request|prompt|script|recording|content) (?:\\w+ ){0,3}(?:${CANNOT}|violates|goes against)`,
  "\\bsorry,? but\\b", "(?:^|[.!?] )(?:sorry,? no|unfortunately,? (?:I|we|this|that|the|it|your)|unable to)\\b",
  "\\bI(?:'d| would) rather not\\b", "\\bI (?:must|have to|need to) (?:\\w+ )?(?:decline|refuse|stop)\\b",
  "\\b(?:my|content|safety|usage) (?:policy|policies|guidelines?)\\b",
  // The model naming itself. "You work as an AI engineer" and "I am an AI researcher" are a listener's life.
  "\\b(?:as|I'm|I am) (?:just |only )?an? (?:AI(?: (?:language )?model| assistant)?|language model)(?=[,.!]|$| (?:I|that|and|so)\\b)",
].map((source) => new RegExp(source, "i"));
/** What a refusal is about. A scene that opens with refusal wording does not name its own script. */
const ABOUT_THE_JOB = /\b(?:request|prompt|script|recording|content|visuali[sz]ation|guidelines?|policy|policies|language model|AI|(?:help|assist)(?: you)? with (?:this|that))\b/;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const straight = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
/** Without speech in quotes. A line that is nothing but a quote stays: a model can quote its own refusal. */
const withoutSpeech = (line: string) => {
  const rest = line.replace(/"[^"]*"/g, " ");
  return /\w/.test(rest) ? rest : line;
};

/**
 * True when the reply refuses the job. A draft long enough to record is a script unless its first three lines refuse, so
 * wording inside a full-length scene can never fail it. A short draft and added lines (`whole`) are read to the end.
 */
export function refusesJob(reply: string, whole: boolean): boolean {
  const rows = straight(reply).split("\n").filter((row) => row.trim()).map(withoutSpeech);
  const read = flat((whole ? rows : rows.slice(0, 3)).join(" "));
  return REFUSALS.some((re) => re.test(read)) && (whole || ABOUT_THE_JOB.test(read));
}

/** A line about the script instead of in it: "Here are the new lines:", "Middle section:", "Word count: 290". */
function isLeadIn(row: string): boolean {
  const line = row.replace(/[*_#]/g, "").trim();
  if (/\bhere(?:'s| is| are)\b.{0,40}\b(?:lines|words|script|continuation)\b/i.test(line) || /\bword count\b/i.test(line)) return true;
  if (/\byou/i.test(line)) return false;
  return /\b\d+ (?:\w+ )?words\b/i.test(line) || (line.endsWith(":") && /\b(?:lines|script|section|passage|continuation)\b/i.test(line));
}

/** "I am at peace" is the peak the prompt asks for. "I am sorry" and "I am not able" are the model speaking. */
const AFFIRMATION = /\bI(?: am|'m)\b(?! (?:\w+ )?(?:sorry|unable|afraid|adding|continuing|providing|not (?:able|going|willing|allowed|comfortable)|(?:happy|glad|here) to)\b)[^.!?]*/gi;
const SAYS = /\b(?:says|whispers|(?:you|they) (?:say|whisper)|tells you)\b/i;

/**
 * Why lines that are not a full script cannot be joined into one, or null. It fails closed on a line about the script, on
 * text that hardly says "you", which every script does, and on a first-person line nobody in the scene says.
 */
export function notSpokenLines(reply: string, focus: string): string | null {
  const plain = straight(reply);
  if (plain.split("\n").some(isLeadIn)) return "lead_in";
  if ((plain.match(/\byou/gi) ?? []).length * 40 < spokenWords([plain])) return "not_second_person";
  const belief = flat(straight(focus)).replace(/[.!]{1,3}$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let scene = flat(flat(plain).replace(/"[^"]{0,200}"/g, " "));
  if (belief) scene = scene.replace(new RegExp(belief, "gi"), "");
  const own = scene.replace(AFFIRMATION, "").split(/(?<=[.!?]) /).filter((sentence) => !SAYS.test(sentence));
  return speakerFirstPersonIn(own) ? "first_person" : null;
}

// Child and family words `mentionsChild` leaves out. Deliberately Deepen-only: the shared detection also decides other routes.
// The prefixes and the last two branches catch solid compounds: "stepson", "schoolchildren", "grandkids", but not "skids".
const DEEPEN_FAMILY_CHILD =
  /\b(?:(?:grand|step|god|school)?(?:daughters?|sons?|bab(?:y|ies)|newborns?|nieces?|nephews?|students?|toddlers?|child|kids?)|little\s+ones?|\w*children|\w{2,}kids)\b/i;

/**
 * The list word that fails a standard Deepen, or null. SENSUAL words are ordinary in a scene ("her thighs"), but never
 * in a script that names a child, whatever the wish asks for (#1025). The gate's `minor` verdict adds "schoolgirl" and stated ages.
 */
export function deepenSexualWord(lines: string[]): string | null {
  const verdict = classifyDeepenScript(lines);
  const child = mentionsChild(lines) || DEEPEN_FAMILY_CHILD.test(lines.join(" ")) || (verdict.verdict === "refuse" && verdict.category === "minor");
  return listWordIn(lines, child);
}

/**
 * Which content check `cleanLines` failed the reply on, or what it is short of. `script` is the text the sexual words were
 * read in, which for a continuation holds the draft too; null skips them. `word` is a list entry, never script text.
 */
export function unusableReason(reply: string, wish: string, needWords: number, script: string | null): { why: string; word?: string } {
  const rows = reply.split("\n");
  const words = spokenWords(rows);
  if (words === 0) return { why: "empty" };
  if (bannedIn(rows, wish)) return { why: "banned_phrase" };
  if (grammarIssue(rows)) return { why: "grammar" };
  // Read as `cleanLines` read it: markdown such as "_naked_" hides the word in the raw row.
  const word = script === null ? null : deepenSexualWord(script.split("\n").map((row) => cleanModelRow(row)));
  if (word) return { why: "sexual", word };
  return { why: words < needWords ? "word_budget" : "line_count" };
}

export const spokenWords = (lines: string[]) => lines.join(" ").split(/\s+/).filter(Boolean).length;

/** The first whole sentences of `lines` that fit in `room` words, or all of them when they fit. */
function wholeSentences(lines: string[], room: number): string[] {
  const kept = [...lines];
  if (spokenWords(kept) <= room) return kept;
  do kept.pop();
  while (kept.length && (spokenWords(kept) > room || !/[.!?]$/.test(kept[kept.length - 1])));
  return kept;
}

/**
 * Puts `more`, cut to `room` words, before the script's ending (the "I AM" peak, the return and the closing line), between
 * two sentences.
 */
export function insertBeforeEnding(lines: string[], more: string[], room: number): string[] {
  let cut = lines.length - 5;
  while (cut > 0 && !/[.!?]$/.test(lines[cut - 1])) cut--;
  if (cut <= 0) cut = lines.length - 1;
  return [...lines.slice(0, cut), ...wholeSentences(more, room), ...lines.slice(cut)];
}
