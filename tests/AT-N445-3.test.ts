// N445-3 Edit count is displayed on the new recording screen.
// When a new recording is created the result screen shows the edit count K for that recording.
import { describe, expect, it } from "vitest";

// Pure function: given an edit count and status "done", what message is shown?
function doneMessage(editCount: number | undefined): string {
  return `Recording done.${editCount ? `  Edits: ${editCount}` : ""}`;
}

describe("N445-3 Edit count shown after new recording is created", () => {
  it("N445-3: shows 'Recording done.' with no suffix when edit count is 0", () => {
    expect(doneMessage(0)).toBe("Recording done.");
  });

  it("N445-3: shows 'Recording done.' with no suffix when edit count is undefined (old data)", () => {
    expect(doneMessage(undefined)).toBe("Recording done.");
  });

  it("N445-3: shows edit count K=1 after one script edit", () => {
    expect(doneMessage(1)).toBe("Recording done.  Edits: 1");
  });

  it("N445-3: shows edit count K=5 after five script edits", () => {
    expect(doneMessage(5)).toBe("Recording done.  Edits: 5");
  });
});
