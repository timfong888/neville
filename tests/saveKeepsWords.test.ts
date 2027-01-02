import { describe, expect, it } from "vitest";
import { MAX_LINE, MAX_LINES, linesFromText } from "@/lib/library/model";
import { charOverage } from "@/lib/scriptEdit";

const words = (s: string) => s.split(/\s+/).filter(Boolean);
const sentence = (n: number) => `Row ${n} holds the warm cup near the open window.`;

/** Every word kept, in order, in rows the server will not cut. */
function expectKept(text: string): string[] {
  const lines = linesFromText(text);
  expect(words(lines.join(" "))).toEqual(words(text));
  expect(lines.length).toBeLessThanOrEqual(MAX_LINES);
  for (const line of lines) expect(line.length).toBeLessThanOrEqual(MAX_LINE);
  return lines;
}

describe("NEV-102: Save never drops a word", () => {
  const paragraph = `${Array.from({ length: 21 }, (_, i) => sentence(i + 10)).join(" ")} ${"ab ".repeat(8)}end.`.slice(0, 1009);

  it("keeps a 1,009-character paragraph, split at sentence ends", () => {
    expect(paragraph).toHaveLength(1009);
    const lines = expectKept(paragraph);
    for (const line of lines.slice(0, -1)) expect(line).toMatch(/\.$/);
  });

  it("counts the long paragraph at its real length", () => {
    expect(charOverage(paragraph)).toBe(1009 - 800);
  });

  it("keeps 50 short rows, joining neighbours down to 40", () => {
    expect(expectKept(Array.from({ length: 50 }, (_, i) => sentence(i)).join("\n"))).toHaveLength(MAX_LINES);
  });

  it("splits a 900-character row with no full stop at spaces", () => {
    expect(expectKept("calm ".repeat(180).trim())).toHaveLength(3);
  });

  it("keeps every character of a run with no space", () => {
    const lines = linesFromText("x".repeat(900));
    expect(lines.join("")).toBe("x".repeat(900));
    expect(lines.map((l) => l.length)).toEqual([400, 400, 100]);
  });

  it("does not split a row of exactly 400, and saves a script within both limits as typed", () => {
    const full = `${"a".repeat(199)} ${"b".repeat(200)}`;
    const typed = [full, ...Array.from({ length: 39 }, (_, i) => `One. Two ${i}.`)];
    expect(linesFromText(typed.join("\n"))).toEqual(typed);
  });

  it("returns more than 40 rows, never fewer words, when they cannot fit", () => {
    const rows = Array.from({ length: 41 }, () => "calm ".repeat(60).trim());
    expect(linesFromText(rows.join("\n"))).toEqual(rows);
  });
});
