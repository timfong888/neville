// N645: Free library plays at once — a fresh account with zero credits plays any
// pre-built library recording. The play path must NEVER check credits or entitlement.
//
// Regression rule: isLibraryPlayAllowed() must return true for every possible
// credit state. If this test fails, someone added a credit check to the play path.
//
// Production coverage: play() in [id].tsx calls isLibraryPlayAllowed(credits) as
// its first guard (N645 regression guard comment). Changing that function to gate
// on credits would both disable the Play button AND cause play() to return early —
// and this test would catch it.
//
// Without the invariant function: this file cannot import isLibraryPlayAllowed.
import { describe, it, expect } from "vitest";
import { isLibraryPlayAllowed } from "@/lib/paywall";
import type { CreditsResponse } from "@/lib/api/client";

const freeZero = (): CreditsResponse => ({
  balance: 0,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
  madeCount: 0,
  hasPurchased: false,
});

describe("N645: library play is never credit-gated", () => {
  it("N645-1: fresh account, zero credits — play is allowed", () => {
    expect(isLibraryPlayAllowed(freeZero())).toBe(true);
  });

  it("N645-2: null credits (still loading) — play is allowed", () => {
    expect(isLibraryPlayAllowed(null)).toBe(true);
  });

  it("N645-3: paywall on, zero balance — play is still allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), paywallEnabled: true, balance: 0 })).toBe(true);
  });

  it("N645-4: paywall off — play is allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), paywallEnabled: false })).toBe(true);
  });

  it("N645-5: unlimited tester — play is allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), unlimited: true })).toBe(true);
  });

  it("N645-6: paid user with 5 credits — play is allowed", () => {
    expect(isLibraryPlayAllowed({ ...freeZero(), balance: 5, hasPurchased: true })).toBe(true);
  });
});
