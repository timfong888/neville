import { describe, expect, it } from "vitest";
import { withRecordingTiming, type Manifestation } from "@/lib/library/model";
import { trimmedShares } from "@/lib/repetitionClient";

describe("SAT-811: timing follows its own audio", () => {
  it("a web re-record replaces the old timing and clears what the new audio lacks", () => {
    const old = { id: "a", lines: ["one", "two"], lineStarts: [0, 0.5], lineEnds: [0.4, 1] } as Manifestation;
    const next = withRecordingTiming(old, [0, 0.6]);
    expect(next.lineStarts).toEqual([0, 0.6]);
    expect(next.lineEnds).toBeUndefined();
  });

  it("starts and ends of a trimmed take are shares of the same cut", () => {
    expect(trimmedShares([0, 0.4, 0.8], 2, 0.8)).toEqual([0, 0.5]);
    const [first, second] = trimmedShares([0.3, 0.6, 1], 2, 0.8);
    expect(first).toBeCloseTo(0.375);
    expect(second).toBeCloseTo(0.75);
  });
});
