// Render-logic tests for the Generating and Generating Failed screens (issue #554).
// Tests the pure step-state functions that drive which steps show done/active/pending.
// Fails without generatingSteps.ts or if the step logic regresses.
import { describe, expect, it } from "vitest";
import {
  stepStates,
  stepStatesOnFail,
  failedStepIndex,
  primaryError,
  STEP_NAMES,
} from "@/native/src/create/generatingSteps";

describe("stepStates — generating in progress", () => {
  it("Understanding is active at 0 ms; others pending", () => {
    const steps = stepStates(0);
    expect(steps[0]).toEqual({ name: "Understanding", status: "active" });
    expect(steps[1]).toEqual({ name: "Writing", status: "pending" });
    expect(steps[2]).toEqual({ name: "Recording", status: "pending" });
    expect(steps[3]).toEqual({ name: "Saving", status: "pending" });
  });

  it("Writing is active at 10 s; Understanding is done", () => {
    const steps = stepStates(10_000);
    expect(steps[0]).toEqual({ name: "Understanding", status: "done" });
    expect(steps[1]).toEqual({ name: "Writing", status: "active" });
    expect(steps[2]).toEqual({ name: "Recording", status: "pending" });
  });

  it("Recording is active at 25 s", () => {
    const steps = stepStates(25_000);
    expect(steps[1]).toEqual({ name: "Writing", status: "done" });
    expect(steps[2]).toEqual({ name: "Recording", status: "active" });
    expect(steps[3]).toEqual({ name: "Saving", status: "pending" });
  });

  it("Saving is active at 50 s", () => {
    const steps = stepStates(50_000);
    expect(steps[2]).toEqual({ name: "Recording", status: "done" });
    expect(steps[3]).toEqual({ name: "Saving", status: "active" });
  });

  it("always returns exactly 4 steps", () => {
    expect(stepStates(0)).toHaveLength(4);
    expect(stepStates(60_000)).toHaveLength(4);
  });

  it("step names match the token contract order", () => {
    expect(STEP_NAMES).toEqual(["Understanding", "Writing", "Recording", "Saving"]);
  });
});

describe("stepStatesOnFail — generation failed", () => {
  it("marks Understanding as failed step when elapsed is 0", () => {
    const steps = stepStatesOnFail(0);
    expect(steps[0]).toEqual({ name: "Understanding", status: "active" });
    expect(steps[1]).toEqual({ name: "Writing", status: "pending" });
  });

  it("marks Writing as failed step when elapsed is 15 s", () => {
    const steps = stepStatesOnFail(15_000);
    expect(steps[0]).toEqual({ name: "Understanding", status: "done" });
    expect(steps[1]).toEqual({ name: "Writing", status: "active" });
    expect(steps[2]).toEqual({ name: "Recording", status: "pending" });
  });

  it("marks Recording as failed when elapsed is 30 s", () => {
    const steps = stepStatesOnFail(30_000);
    expect(steps[0]).toEqual({ name: "Understanding", status: "done" });
    expect(steps[1]).toEqual({ name: "Writing", status: "done" });
    expect(steps[2]).toEqual({ name: "Recording", status: "active" });
    expect(steps[3]).toEqual({ name: "Saving", status: "pending" });
  });

  it("always returns exactly 4 steps", () => {
    expect(stepStatesOnFail(0)).toHaveLength(4);
    expect(stepStatesOnFail(30_000)).toHaveLength(4);
  });
});

describe("failedStepIndex", () => {
  it("returns 0 for very early failure (< 8 s)", () => {
    expect(failedStepIndex(0)).toBe(0);
    expect(failedStepIndex(5_000)).toBe(0);
    expect(failedStepIndex(7_999)).toBe(0);
  });

  it("returns 1 for failure in Writing window (8–22 s)", () => {
    expect(failedStepIndex(8_000)).toBe(1);
    expect(failedStepIndex(20_000)).toBe(1);
  });

  it("returns 2 for failure in Recording window (22–48 s)", () => {
    expect(failedStepIndex(22_000)).toBe(2);
    expect(failedStepIndex(40_000)).toBe(2);
  });

  it("returns 3 for failure in Saving window (>= 48 s)", () => {
    expect(failedStepIndex(48_000)).toBe(3);
    expect(failedStepIndex(90_000)).toBe(3);
  });
});

describe("primaryError", () => {
  it("strips the script-offer tail from a timeout error", () => {
    const note = "This is taking too long. A credit may already have been used. Here is a general version to read.";
    expect(primaryError(note)).toBe(
      "This is taking too long. A credit may already have been used.",
    );
  });

  it("returns the full note when no 'Here is' present", () => {
    const note = "Recording is not available just now.";
    expect(primaryError(note)).toBe("Recording is not available just now.");
  });

  it("trims whitespace", () => {
    expect(primaryError("  Oops.  ")).toBe("Oops.");
  });
});
