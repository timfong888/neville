// AT-577-7: computeFailMessage includes refund confirmation when creditReturned is set.
//
// Failure scenario: a Deepen/Record fails and the server sets creditReturned=true (the spend was
// refunded), but failReason does not contain the phrase "recording balance was restored". The
// displayed failMessage was just failReason with no refund note, so the user saw no confirmation.
//
// Fix: computeFailMessage in lib/rerecordState.ts (extracted from library/[id].tsx IIFE)
// appends "Your recording balance was restored." when creditReturned=true and the phrase is absent.
//
// Tests here use the production function; they fail before the fix is applied.

import { describe, it, expect } from "vitest";
import { computeFailMessage } from "@/lib/rerecordState";

describe("AT-577-7: failMessage includes refund confirmation when creditReturned", () => {
  it("AT-1: creditReturned=true, no failReason → shows the restored message", () => {
    expect(computeFailMessage(null, true)).toBe("Your recording balance was restored.");
  });

  it("AT-2: creditReturned=true, failReason present → appends restored message", () => {
    expect(computeFailMessage("Recording failed.", true)).toBe(
      "Recording failed. Your recording balance was restored.",
    );
  });

  it("AT-3: creditReturned=true, failReason already contains phrase → no duplication", () => {
    expect(computeFailMessage("Your recording balance was restored.", true)).toBe(
      "Your recording balance was restored.",
    );
  });

  it("AT-4: creditReturned=false, failReason present → unchanged", () => {
    expect(computeFailMessage("Recording failed.", false)).toBe("Recording failed.");
  });

  it("AT-5: creditReturned=false, no failReason → empty string", () => {
    expect(computeFailMessage(null, false)).toBe("");
  });

  it("AT-6: creditReturned=true, failReason partial match (contains 'restored' not full phrase) → appends", () => {
    expect(computeFailMessage("restored.", true)).toBe(
      "restored. Your recording balance was restored.",
    );
  });
});
