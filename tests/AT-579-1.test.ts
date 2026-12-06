// AT-579-1: Generate must not proceed while the entitlement is unknown (credits === null).
//
// Failure scenario: credits=null, paywall on, signed-in user → needsRecordingFirst(null) returns false,
// so the go() guard passes and create() is called before the balance has loaded.
//
// Fix: go() calls createDisabledWhileCreditsLoading() which returns true for signed-in + null.
// The button is also disabled in this state.
// Test fails before the fix (needsRecordingFirst(null) === false → no early return) and
// passes after (createDisabledWhileCreditsLoading added).
import { describe, it, expect } from "vitest";
import { needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
import { createDisabledWhileCreditsLoading } from "@/lib/createGate";
import type { CreditsResponse } from "@/lib/api/client";

const loaded = (balance: number): CreditsResponse => ({
  balance,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
});

describe("AT-579-1: entitlement guard — Generate blocked while balance unknown", () => {
  it("needsRecordingFirst(null) is false — null alone does not open the upgrade sheet", () => {
    // Existing behavior: null credits don't trigger the paywall sheet
    expect(needsRecordingFirst(null)).toBe(false);
  });

  it("shouldShowPaywall(null) is false — paywall sheet requires loaded credits", () => {
    expect(shouldShowPaywall(null)).toBe(false);
  });

  it("signed-in user with null credits and paywall on → Create must be disabled", () => {
    expect(createDisabledWhileCreditsLoading(null, true, true)).toBe(true);
  });

  it("signed-out user with null credits → Create must NOT be disabled (gate/sign-in flow handles it)", () => {
    expect(createDisabledWhileCreditsLoading(null, false, true)).toBe(false);
  });

  it("paywall off → Create is never disabled by this helper", () => {
    expect(createDisabledWhileCreditsLoading(null, true, false)).toBe(false);
  });

  it("loaded user with balance 0 is handled by needsRecordingFirst, not the null guard", () => {
    expect(needsRecordingFirst(loaded(0))).toBe(true);  // upgrade sheet shown
    expect(needsRecordingFirst(loaded(1))).toBe(false); // proceed
    expect(createDisabledWhileCreditsLoading(loaded(0), true, true)).toBe(false); // credits loaded → not disabled by this
  });
});
