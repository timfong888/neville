import { describe, expect, it } from "vitest";
import { findMinorAgeLine, parseRerecord } from "@/lib/rerecord";

describe("POST /api/rerecord input policy", () => {
  it("finds a stated minor age before recording", () => {
    expect(findMinorAgeLine(["A 17-year-old is here."])).toBe(0);
  });

  it("does not block ordinary friendship wording", () => {
    const parsed = parseRerecord({ lines: ["Tim, she gave you confidence to make friends with anyone."] }, 700);

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(findMinorAgeLine(parsed.value.lines)).toBeNull();
  });
});