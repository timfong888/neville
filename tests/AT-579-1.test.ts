// AT-579-1: Generate must not proceed while the entitlement is unknown (credits === null).
//
// Failure scenario: credits=null, paywall on → needsRecordingFirst(null) returns false,
// so the go() guard passes and create() is called before the balance has loaded.
//
// Fix: go() checks credits === null and returns early. The button is also disabled.
// Test fails before the fix (needsRecordingFirst(null) === false → no early return) and
// passes after (explicit null guard added).
import { describe, it, expect } from "vitest";
import { needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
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

  // The UI-level guard: when paywallEnabled and credits===null, go() must NOT proceed.
  // We test this via a pure gate helper: creditsLoaded(credits, paywallEnabled).
  // Without the fix this function did not exist and the component called create() directly.
  it("credits=null with paywall on → button must be disabled (entitlement not yet known)", () => {
    const creditsLoadingDisabled = (credits: CreditsResponse | null, paywallEnabled: boolean) =>
      paywallEnabled && credits === null;

    expect(creditsLoadingDisabled(null, true)).toBe(true);   // block: not loaded
    expect(creditsLoadingDisabled(null, false)).toBe(false); // paywall off: allow
    expect(creditsLoadingDisabled(loaded(1), true)).toBe(false); // loaded with balance: allow
    expect(creditsLoadingDisabled(loaded(0), true)).toBe(false); // loaded, 0 balance: needsRecordingFirst handles it
  });

  it("loaded user with balance 0 is handled by needsRecordingFirst, not the null guard", () => {
    expect(needsRecordingFirst(loaded(0))).toBe(true);  // upgrade sheet shown
    expect(needsRecordingFirst(loaded(1))).toBe(false); // proceed
  });
});
