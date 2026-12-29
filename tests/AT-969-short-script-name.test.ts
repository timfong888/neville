// NEV-85 (#969): a short script in exact-words mode says the listener's first name.
import { describe, expect, it } from "vitest";
import { exactLines, firstToSecond } from "@/lib/prompt";
import { segmentLines } from "@/lib/speech/pauses";

const named = (lines: string[]) => lines.filter((l) => /\bTim\b/.test(l));
const count = (lines: string[]) => lines.join(" ").match(/\bTim\b/g)?.length ?? 0;
const atStart = (l: string) => l.startsWith("Tim,");

describe("#969: exact-words scripts use the first name", () => {
  it.each([
    "I run my own business and I set the hours.", // one 9 or 10 word line
    "I run my own business and my team trusts me fully.",
    "I am calm and confident when I speak out. I am rested and ready for every single day ahead.",
  ])("AC1: a short script gets the name: %s", (wish) => {
    const { lines } = exactLines(wish, "Tim");
    expect(named(lines).length).toBeGreaterThan(0);
    // Only the name is added: no other word changes.
    expect(lines.join(" ").replace(/Tim, |, Tim/g, "").toLowerCase().replace(/\./g, ""))
      .toBe(exactLines(wish).lines.join(" ").toLowerCase().replace(/\./g, ""));
  });

  it("AC1: naming a full line adds no spoken segment, so no provider call", () => {
    const wish = "I am calm and confident when I speak out.";
    expect(firstToSecond(wish).split(" ")).toHaveLength(9);
    const { lines } = exactLines(wish, "Tim");
    expect(count(lines)).toBe(1);
    expect(segmentLines(lines, 0, undefined, "Tim")).toHaveLength(segmentLines(exactLines(wish).lines).length);
  });

  it.each([[5, 2], [10, 4]])("AC2: %i lines name about 2 in 5, never on neighbours", (total, expected) => {
    const wish = Array.from({ length: total }, (_, i) => `I am ready for day ${i}.`).join(" ");
    const { lines } = exactLines(wish, "Tim");
    expect(named(lines)).toHaveLength(expected);
    expect(lines.some((l, i) => i > 0 && /\bTim\b/.test(l) && /\bTim\b/.test(lines[i - 1]))).toBe(false);
  });

  it("AC3: the name is not always at the start", () => {
    for (let n = 0; n < 10; n++) {
      const wish = Array.from({ length: 5 }, (_, i) => `I am ready for task ${n}${i}.`).join(" ");
      const hits = named(exactLines(wish, "Tim").lines);
      expect(hits.some(atStart)).toBe(true);
      expect(hits.some((l) => !atStart(l))).toBe(true);
    }
  });

  it("AC4: a name already in the user's words is not added again", () => {
    expect(count(exactLines("Tim, I am calm. I am strong.", "Tim").lines)).toBe(1);
    expect(exactLines("I am José and I am calm.", "José").lines.join(" ").match(/José/g)).toHaveLength(1);
  });

  it("AC4: a name that is also an ordinary word still gets added", () => {
    expect(exactLines("I am full of hope.", "Hope").lines.join(" ")).toContain("Hope");
  });

  it("AC5: without a known name the script is unchanged", () => {
    expect(exactLines("I am calm. I am strong.", "").lines).toEqual(["You are calm.", "You are strong."]);
  });
});
