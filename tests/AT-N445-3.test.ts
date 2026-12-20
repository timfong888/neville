// N445-3 Edit count is displayed on the new recording screen.
// When a new recording is created the result screen shows the edit count K for that recording.
import { describe, expect, it } from "vitest";
import { doneMessage } from "@/lib/library/model";

describe("N445-3 Edit count shown after new recording is created", () => {
  it("N445-3: shows ready message with no suffix when edit count is 0", () => {
    expect(doneMessage(0)).toBe("Recording ready — tap Play to hear it.");
  });

  it("N445-3: shows ready message with no suffix when edit count is undefined (old data)", () => {
    expect(doneMessage(undefined)).toBe("Recording ready — tap Play to hear it.");
  });

  it("N445-3: shows edit count K=1 after one script edit", () => {
    expect(doneMessage(1)).toBe("Recording ready — tap Play to hear it. Edits: 1");
  });

  it("N445-3: shows edit count K=5 after five script edits", () => {
    expect(doneMessage(5)).toBe("Recording ready — tap Play to hear it. Edits: 5");
  });
});
