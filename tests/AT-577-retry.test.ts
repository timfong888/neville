// AT-577-retry: After failed focus-fetch and failed retry-fetch,
// Create button is NOT permanently locked.
//
// Without the fix: retry() calls refreshCredits().catch(() => undefined), which swallows errors.
// setCreditsError(false) clears the flag and no re-set happens → creditsError stays false in next
// render → createDisabledWhileCreditsLoading(null, true, true) returns true → button permanently
// disabled.
//
// With the fix: retry() calls fetchCredits().catch(() => setCreditsError(true)).
// After a failed retry, creditsError=true (fetchFailed=true),
// createDisabledWhileCreditsLoading(null, true, true, true) returns false → button enabled.
import { describe, it, expect } from "vitest";
import { createDisabledWhileCreditsLoading } from "@/lib/createGate";

describe("AT-577-retry: 503 on focus + 503 on retry → Create NOT locked", () => {
  it("AT-1: after two 503s, fetchFailed=true → createDisabledWhileCreditsLoading returns false (not locked)", () => {
    // Scenario: focus-fetch → 503 (setCreditsError(true))
    // retry() → setCreditsError(false), then fetchCredits() → 503 again (setCreditsError(true))
    // Result: credits=null, creditsError=true → fetchFailed=true
    expect(createDisabledWhileCreditsLoading(null, true, true, true)).toBe(false);
  });

  it("AT-2: without fetchFailed flag, null credits + signed-in → button IS locked (the unfixed state)", () => {
    // This is what happens when retry swallows the error: creditsError stays false,
    // credits stays null → permanently disabled
    expect(createDisabledWhileCreditsLoading(null, true, true)).toBe(true);
    expect(createDisabledWhileCreditsLoading(null, true, true, false)).toBe(true);
  });

  it("AT-3: signed-out user with null credits is never locked (bypass for sign-in flow)", () => {
    expect(createDisabledWhileCreditsLoading(null, false, true)).toBe(false);
  });
});
