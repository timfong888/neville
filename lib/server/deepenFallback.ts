import { DURATION_WORD_BUDGET, MAX_LINE, MAX_LINES, type VariationDuration } from "@/lib/library/model";

/** Reuse sentences and any trailing text from the source, repeating them to fit the requested duration. */
export function deepenFallback(source: string, duration: VariationDuration): string[] | null {
  const sentences = source.match(/[^.!?]+(?:[.!?]+(?:["'”’])?(?=\s|$)|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const budget = DURATION_WORD_BUDGET[duration];
  if (!sentences.length || sentences.some((s) => s.length > MAX_LINE)) return null;
  const lines: string[] = [];
  let words = 0;
  for (let i = 0; words < budget; i++) {
    const sentence = sentences[i % sentences.length];
    const count = sentence.split(/\s+/).length;
    if (words + count > budget) break;
    const last = lines.length - 1;
    if (last >= 0 && lines[last].length + sentence.length + 1 <= MAX_LINE) {
      lines[last] += ` ${sentence}`;
    } else {
      if (lines.length === MAX_LINES) return null;
      lines.push(sentence);
    }
    words += count;
  }
  return words >= Math.floor(budget * 0.85) ? lines : null;
}
