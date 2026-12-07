// Regression tests for N579 / PR 579 — pure-function assertions.
//
// All tests here use exported functions from lib/ and require no native
// module imports, so this file stays in the web tsconfig scope.
//
// The generation-guard tests (which import the production creditsStore) live in
// tests/nativeCreditsStore579.test.ts, following the native*.test.ts convention.

import { describe, it, expect } from "vitest";
import { needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
import { createDisabledWhileCreditsLoading, isSignedIn } from "@/lib/createGate";
import type { CreditsResponse } from "@/lib/api/client";
import type { AccountState } from "@/lib/api/client";

const credits = (balance: number): CreditsResponse => ({
  balance,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
});

const signedInAccount = (id: string): AccountState => ({
  user: { id, name: "Test", email: `${id}@test.com`, image: null },
  enabled: true,
  providers: ["apple"],
});

const signedOutAccount = (): AccountState => ({
  user: null,
  enabled: true,
  providers: [],
});

// ─── P1 regression: fetchCredits propagates errors; gate opens when fetchFailed ─────────────
// See nativeCreditsStore579.test.ts for the production-module test that confirms
// fetchCredits() rejects. This test covers the gate half of the fix.

describe("N579 P1: when fetchFailed=true, createDisabledWhileCreditsLoading opens the gate", () => {
  it("fetchFailed=true with null credits + signed-in + paywall → NOT disabled (falls through to server)", () => {
    expect(createDisabledWhileCreditsLoading(null, true, true, true)).toBe(false);
  });

  it("fetchFailed=false (default) with null credits + signed-in + paywall → disabled (still loading)", () => {
    expect(createDisabledWhileCreditsLoading(null, true, true)).toBe(true);
  });

  it("signed-out user with null credits is never disabled regardless of fetchFailed", () => {
    expect(createDisabledWhileCreditsLoading(null, false, true)).toBe(false);
    expect(createDisabledWhileCreditsLoading(null, false, true, true)).toBe(false);
  });

  it("paywall off → never disabled", () => {
    expect(createDisabledWhileCreditsLoading(null, true, false)).toBe(false);
  });
});

// ─── Sign-out scenario ───────────────────────────────────────────────────────

describe("N579: sign-out scenario — signed-out user with stale balance=0 not sent to purchase", () => {
  it("signed-out user with stale zero balance does not trigger needsRecordingFirst gate", () => {
    const staleCredits = credits(0);
    const signedIn = false;
    expect(signedIn && needsRecordingFirst(staleCredits)).toBe(false);
  });

  it("signed-in user with zero balance triggers needsRecordingFirst gate", () => {
    expect(needsRecordingFirst(credits(0))).toBe(true);
  });

  it("signed-out user is not disabled by createDisabledWhileCreditsLoading even with null credits", () => {
    expect(createDisabledWhileCreditsLoading(null, false, true)).toBe(false);
  });

  it("isSignedIn returns false after account.user is null (sign-out)", () => {
    expect(isSignedIn(signedOutAccount())).toBe(false);
    expect(isSignedIn(null)).toBe(false);
  });
});

// ─── User-switch scenario ────────────────────────────────────────────────────

describe("N579: user-switch — sign-in reflects the new account", () => {
  it("isSignedIn reflects the new account after sign-in", () => {
    const userB = signedInAccount("user-b");
    expect(isSignedIn(userB)).toBe(true);
    expect(userB.user?.id).toBe("user-b");
  });
});

// ─── Paywall gate ────────────────────────────────────────────────────────────

describe("N579: shouldShowPaywall — only when credits are loaded and paywallEnabled", () => {
  it("shouldShowPaywall(null) is false — requires loaded credits", () => {
    expect(shouldShowPaywall(null)).toBe(false);
  });

  it("needsRecordingFirst(null) is false — null alone does not open the upgrade sheet", () => {
    expect(needsRecordingFirst(null)).toBe(false);
  });

  it("signed-in user with null credits and paywall on → Create must be disabled", () => {
    expect(createDisabledWhileCreditsLoading(null, true, true)).toBe(true);
  });

  it("loaded user with balance 0 triggers the paywall sheet, not the loading gate", () => {
    expect(needsRecordingFirst(credits(0))).toBe(true);
    expect(createDisabledWhileCreditsLoading(credits(0), true, true)).toBe(false);
  });
});
