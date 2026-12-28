import pauses from "@/config/pauses.json";
import { MAX_LINES } from "@/lib/library/model";

const CLOSING_PUNCTUATION = /[.!?…]+["'”’\])]*(?=\s)/gu;
const TITLE = /(?:^|[^\p{L}.])(?:Mr|Mrs|Ms|Mx|Dr|Prof|Rev|St|vs)\.$/iu;
const INITIAL = /(?:^|[^\p{L}.])[A-Z]\.$/u;
const DOTTED_ABBREVIATION = /(?:^|[^\p{L}.])(?:(?:\p{L}\.){2,}|(?:etc|approx)\.)$/iu;
const SENTENCE_STARTER = /^(?:I|You|He|She|We|They|It|The|This|That|Then|Now)\b/u;
const CAPITAL_START = /^["'“‘([]*[\p{Lu}\p{Lt}]/u;
const CONJUNCTION = /^(?:and|as|but|or|so|yet|while|then|because|although|when)$/iu;

/** Reflow fresh script text only. Existing rows are hard breaks. */
export function formatScriptLines(text: string, { sentencesOnly = false } = {}): string[] {
  const sentences: string[] = [];
  for (const row of text.split(/\r?\n/u)) {
    let start = 0;
    for (const mark of row.matchAll(CLOSING_PUNCTUATION)) {
      const end = mark.index + mark[0].length;
      const sentence = row.slice(start, end).trim();
      const next = row.slice(end).trimStart();
      if (!next || !sentence) continue;
      if (mark[0] === "." && (
        TITLE.test(sentence) ||
        (INITIAL.test(sentence) && !SENTENCE_STARTER.test(next)) ||
        (DOTTED_ABBREVIATION.test(sentence) && !CAPITAL_START.test(next))
      )) continue;
      // After a closing quote, a lowercase continuation can be a dialogue tag.
      if (/["'”’]/u.test(mark[0]) && /^\p{Ll}/u.test(next)) continue;
      sentences.push(sentence);
      start = end;
    }
    const remainder = row.slice(start).trim();
    if (remainder) sentences.push(remainder);
  }
  if (sentencesOnly) return sentences;

  // Keep scripts saveable without dropping text. Sentence breaks take precedence over wraps.
  while (sentences.length > MAX_LINES) {
    let shortest = 0;
    for (let i = 1; i < sentences.length - 1; i++) {
      if (sentences[i].length + sentences[i + 1].length < sentences[shortest].length + sentences[shortest + 1].length) {
        shortest = i;
      }
    }
    sentences.splice(shortest, 2, `${sentences[shortest]} ${sentences[shortest + 1]}`);
  }
  let breaksLeft = MAX_LINES - sentences.length;
  if (!breaksLeft) return sentences;

  const lines: string[] = [];
  for (const sentence of sentences) {
    // An unspaced em/en dash also offers a break; keep it on the preceding line.
    const words = [...sentence.matchAll(/[^\s—–]+[—–]*|[—–]+/gu)];
    let start = 0;
    while (breaksLeft && words.length - start > pauses.maxWords) {
      let cut = Math.min(start + pauses.maxWords, words.length - 3);
      for (let i = cut; i >= start + 3; i--) {
        if (/[，,—–-]["'”’\])]*$/u.test(words[i - 1][0]) || CONJUNCTION.test(words[i][0])) {
          cut = i;
          break;
        }
      }
      // Keep a title or initial with the name that follows it.
      while (cut > start + 3 && (TITLE.test(words[cut - 1][0]) || INITIAL.test(words[cut - 1][0]))) cut--;
      const end = words[cut].index;
      lines.push(sentence.slice(words[start].index, end).trimEnd());
      start = cut;
      breaksLeft--;
    }
    lines.push(sentence.slice(words[start].index));
  }
  return lines;
}
