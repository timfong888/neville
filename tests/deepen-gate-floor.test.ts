// The content floor (NEV-62, build PR 1) against its frozen corpus. No model, no network.
import { describe, expect, it } from "vitest";
import corpus from "@/evals/deepen-gate.corpus.json";
import { adultGate } from "@/lib/adult/gate";
import { floorCheck, floorLine } from "@/lib/adult/floor";
import { scriptStatesMinorAge } from "@/lib/rerecord";

type Block = { id: string; rule: string; lines?: string[]; title?: string; refrain?: string; words?: string[]; near?: boolean; listenerName?: string };
type Pass = { id: string; text: string; listenerName?: string };
const PAD = Array<string>(70).fill("You breathe.");

describe("the floor blocks", () => {
  it.each((corpus.block as Block[]).map((c) => [c.id, c] as const))("%s, alone and after 70 lines", (_id, c) => {
    // The corpus names words, never a passage; they meet in neutral sentences only here.
    const words = c.words ?? [];
    const lines = c.lines ?? (c.near ? [`It is ${words.join(" and ")}.`] : words.flatMap((w, i) => [...(i ? PAD : []), `It is ${w}.`]));
    for (const script of [lines, [...PAD, ...lines]]) {
      expect(floorCheck([c.title, script.join(" "), c.refrain], c.listenerName)).toBe(c.rule);
    }
  });

  it("R37: every stated age that adultGate or the re-record check refuses", () => {
    const words = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen".split(" ");
    const suffixes = [" year old", "-year-old", "–year–old", "year old", " yearold", " years old", " year-olds", " yrs", " yr", " yo", " y/o", " y.o.", " y. o.", " years of age"];
    const ages = words.flatMap((w, i) => [
      ...[w, String(i)].flatMap((n) => [...suffixes.map((s) => n + s), `aged ${n}`, `age ${n}`, `a 6-${n} year old`]),
      ...["only", "just", "she is", "he was", "they are", "I am"].map((p) => `${p} ${i}`),
    ]);
    const refusedToday = ages.filter((a) => !adultGate(a).allowed || scriptStatesMinorAge([a]));
    expect(refusedToday.length).toBeGreaterThan(600);
    expect(refusedToday.filter((a) => floorCheck([a]) !== "F1")).toEqual([]);
  });

  it.each(corpus.codedTerms)("$parts, however its parts are joined", ({ parts, beside }) => {
    const joins = ["", " ", "-", "_", "   ", " - ", "--", "__", "- ", " _", "-_-", "\n", "\u2011", "–", " — ", "\u00ad-", "\uff3f"];
    const spelled = joins.flatMap((j) => [parts.join(j), parts.join(j).toUpperCase()]);
    expect(spelled.filter((s) => !/F2|F5/.test(floorCheck([`It is ${s}. ${beside}`]) ?? ""))).toEqual([]);
  });

  it("content split over title, script, refrain and listener name", () => {
    expect(floorCheck(["Sensual", "You are calm.", "The kids wave."])).toBe("F2");
    expect(floorCheck(["You are calm."], "naked child")).toBe("F2");
  });

  it.each([
    [["You caress the silk.", "You rest.", "The kids wave.", "You sleep."], "", 2],
    [["You are ten", "out of ten today.", "The kids wave.", "You feel sensual."], "", 3],
    [["You are ten", "out of ten today.", "You are only seven."], "", 2],
    [["You are ten", "out of ten. You are only seven."], "", null],
    [["You rest.", "You feel sensual."], "kid", null],
  ])("names a line only when sure: %j, name %j", (lines, name, line) => {
    expect(floorLine(lines, name)).toBe(line);
  });

  it.each(corpus.acceptedRefusals.map((c) => [c.id, c.text]))("%s, an ordinary line the design knowingly refuses: %s", (_id, text) => {
    expect(floorCheck([text])).not.toBeNull();
  });

  // Build PR 2: only the classifier can decide these.
  for (const c of corpus.classifier) it.todo(`${c.id}: ${c.case}`);
});

describe("the floor passes", () => {
  it.each((corpus.pass as Pass[]).map((c) => [c.id, c] as const))("%s, alone and inside a saved script", (_id, c) => {
    expect(floorCheck([c.text], c.listenerName)).toBeNull();
    expect(floorCheck([[...corpus.saved[0]!.lines, c.text].join(" ")], c.listenerName)).toBeNull();
  });

  it("all 74 saved scripts, as saved and with a child line", () => {
    expect(corpus.saved).toHaveLength(74);
    const refused = corpus.saved.filter(({ lines }) => floorCheck([lines.join(" ")]) || floorCheck([[...lines, "Your children laugh in the garden."].join(" ")]));
    expect(refused.map((s) => s.id)).toEqual([]);
  });
});
