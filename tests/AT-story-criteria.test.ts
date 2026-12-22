/**
 * Unmet Done-when criteria from the user stories (#227, #233/#532, #305).
 * These fail on purpose until the behaviour is fixed. Tests only.
 */
import { describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";
import { MOMENTS } from "@/lib/prompt";
import { scoreVividness } from "@/lib/script/vividness";

vi.mock("server-only", () => ({}));
const { buildFallbackIAmTitle } = await import("@/lib/server/titleWriter");

describe("#233 / #532: the post-check accepts the name frequency the prompt asks for", () => {
  it("does not reject a 15-line script with the name on 6 lines (40%)", () => {
    const filler = "you see the warm light on your hands";
    const lines = Array.from({ length: 15 }, (_, i) =>
      [0, 2, 5, 7, 10, 12].includes(i) ? (i % 5 === 0 ? `Tim, ${filler}` : `${filler}, Tim.`) : `${filler}.`,
    );
    const { reasons } = scoreVividness(lines, "Tim", limits);
    expect(reasons.filter((r) => r.startsWith("name_count"))).toEqual([]);
  });
});

describe("#227: no thanks language, including in what the writer is asked for", () => {
  it("asks for no moment about thanks or gratitude", () => {
    expect(MOMENTS.filter((m) => /thank|grateful|gratitude|blessed/i.test(m))).toEqual([]);
  });
});

describe("#305: a title states a belief, also when the title model fails", () => {
  it("builds a fallback that is not a clipped script line", () => {
    const title = buildFallbackIAmTitle(["You breathe slowly and feel the", "warmth in your chest."]);
    expect(title).not.toMatch(/^I AM I\b/);
  });
});
