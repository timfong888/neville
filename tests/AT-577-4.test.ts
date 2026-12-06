// AT-577-4: Free user can play every fixed-library recording; cannot open Create.
// Tests the needsRecordingFirst() / shouldShowPaywall() logic used to gate Create.
//
// The library is always playable (no credit needed to play). Create is gated.
// Without the fix: needsRecordingFirst() does not exist — this file cannot even import it.
import { describe, it, expect } from "vitest";
import { needsRecordingFirst, shouldShowPaywall } from "@/lib/paywall";
import type { CreditsResponse } from "@/lib/api/client";

const freeUser = (): CreditsResponse => ({
  balance: 0,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
  madeCount: 0,
});

describe("AT-577-4: free-library access and Create gate", () => {
  it("AT-1: free user (zero balance) needs to get recordings before creating", () => {
    expect(needsRecordingFirst(freeUser())).toBe(true);
  });

  it("AT-2: free user still sees the paywall sheet (shouldShowPaywall)", () => {
    expect(shouldShowPaywall(freeUser())).toBe(true);
  });

  it("AT-3: a user with 1 recording can create without the upgrade sheet", () => {
    expect(needsRecordingFirst({ ...freeUser(), balance: 1 })).toBe(false);
  });

  it("AT-4: when paywall is off (flag not set), no entitlement check is needed", () => {
    expect(needsRecordingFirst({ ...freeUser(), paywallEnabled: false })).toBe(false);
    expect(shouldShowPaywall({ ...freeUser(), paywallEnabled: false })).toBe(false);
  });
});
