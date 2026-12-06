// AT-577-1: Free user with zero recordings taps Generate.
// Acceptance: upgrade sheet shows; no generation call is made; no charge.
//
// The fix adds needsRecordingFirst() and a pre-flight check in go() that opens
// the PaywallSheet BEFORE create() is called when the user has no recordings left.
// Without the fix needsRecordingFirst() does not exist — this file cannot even import it.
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
