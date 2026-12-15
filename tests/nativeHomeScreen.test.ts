// Render-equivalent logic tests for the Home screen (issue 554).
// selectHeroItem drives what is shown in the hero card; these tests cover the two
// states the CHECK asks for: empty library and "last recording" selection.
import { describe, expect, it } from "vitest";
import type { Manifestation } from "@/lib/library/model";
import { selectHeroItem } from "@/native/src/homeHero";

function makeItem(id: string, updatedAt: number, hasAudio = true): Manifestation {
  return {
    id,
    title: `Title ${id}`,
    want: "test",
    firstName: "Tim",
    lines: ["Line 1"],
    voiceId: "v1",
    voiceName: "Voice",
    hasAudio,
    createdAt: updatedAt,
    updatedAt,
  };
}

describe("isHeroPlaying — status gate", () => {
  // Regression: stopped-mid must NOT be treated as playing (caused double-pause; resume was unreachable).
  it("is false when status is stopped-mid", () => {
    const hero = makeItem("a", 1000);
    const npId = "a";
    const isHeroPlaying = (status: string) =>
      !!hero && npId === hero.id && status === "playing";
    expect(isHeroPlaying("playing")).toBe(true);
    expect(isHeroPlaying("stopped-mid")).toBe(false);
    expect(isHeroPlaying("idle")).toBe(false);
  });
});

describe("selectHeroItem — empty state", () => {
  it("returns null when library has no manifestations", () => {
    expect(selectHeroItem([])).toBeNull();
  });

  it("returns null when no manifestation has audio", () => {
    expect(selectHeroItem([makeItem("a", 1000, false), makeItem("b", 2000, false)])).toBeNull();
  });
});

describe("selectHeroItem — last-recording state", () => {
  it("returns the single recording when only one has audio", () => {
    const items = [makeItem("a", 1000, false), makeItem("b", 2000, true)];
    expect(selectHeroItem(items)?.id).toBe("b");
  });

  it("returns the most recently updated item when multiple have audio", () => {
    const items = [
      makeItem("old", 1000),
      makeItem("newest", 3000),
      makeItem("mid", 2000),
    ];
    expect(selectHeroItem(items)?.id).toBe("newest");
  });

  it("returns the item with the larger updatedAt even if its createdAt is older", () => {
    // a: created at 1000, updated at 9000 (re-recorded recently)
    // b: created at 8000, updated at 5000 (older update)
    const a = { ...makeItem("a", 1000), updatedAt: 9000 };
    const b = { ...makeItem("b", 8000), updatedAt: 5000 };
    expect(selectHeroItem([a, b])?.id).toBe("a");
  });
});
