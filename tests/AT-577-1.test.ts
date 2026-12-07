// AT-577-1: Free user with zero recordings taps Generate.
// Acceptance (SAT-577): upgrade sheet shows; no generation call is made; no charge.
import { describe, it, expect } from "vitest";
import { needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
import type { CreditsResponse } from "@/lib/api/client";

const base = (): CreditsResponse => ({
  balance: 1,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
  madeCount: 0,
});

describe("AT-577-1: preflight entitlement check before Generate", () => {
  it("AT-1: needsRecordingFirst is true when balance is 0 and paywall is on", () => {
    expect(needsRecordingFirst({ ...base(), balance: 0 })).toBe(true);
  });

  it("AT-2: needsRecordingFirst is false when balance > 0", () => {
    expect(needsRecordingFirst({ ...base(), balance: 1 })).toBe(false);
    expect(needsRecordingFirst({ ...base(), balance: 5 })).toBe(false);
  });

  it("AT-3: needsRecordingFirst is false when paywall is off", () => {
    expect(needsRecordingFirst({ ...base(), balance: 0, paywallEnabled: false })).toBe(false);
  });

  it("AT-4: needsRecordingFirst is false for unlimited testers even at zero balance", () => {
    expect(needsRecordingFirst({ ...base(), balance: 0, unlimited: true })).toBe(false);
  });

  it("AT-5: needsRecordingFirst is false when credits is null", () => {
    expect(needsRecordingFirst(null)).toBe(false);
  });
});

describe("AT-577-1 regression: sign-out stale-entitlement path", () => {
  // After sign-out the credits store retains the previous user's balance until clearCredits() runs.
  // create/index.tsx and library/[id].tsx gate needsRecordingFirst with signedIn so a signed-out
  // user with stale zero balance reaches the sign-in flow, not the purchase sheet.
  it("AT-6: stale null credits (after clearCredits on sign-out) returns false", () => {
    expect(needsRecordingFirst(null)).toBe(false);
  });

  it("AT-7: stale zero balance returns true — callers must guard with signedIn before calling", () => {
    // This confirms the caller guard is load-bearing: if signedIn is not checked first,
    // a signed-out user with stale credits would incorrectly see the purchase sheet.
    expect(needsRecordingFirst({ ...base(), balance: 0 })).toBe(true);
  });
});
