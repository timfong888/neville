// AT-577-6: Edit script is gated for free users with zero balance (paywall enabled).
//
// Issue 577: "No Create, Deepen or edit-script for free users."
// Gate condition: PAYWALL_ENABLED && signedIn && credits !== null && needsRecordingFirst(credits)
// When gated: Edit script opens the upgrade sheet (setPaywallOpen) instead of the editor.
// When credits is null (failed fetch): no gate — editing remains available.
// Unlimited users: needsRecordingFirst=false → no gate.
//
// Tests here use the pure gate functions to verify the invariant at the logic layer.
import { describe, it, expect } from "vitest";
import { needsRecordingFirst } from "@/lib/paywall";
import { createDisabledWhileCreditsLoading } from "@/lib/createGate";
import type { CreditsResponse } from "@/lib/api/client";

const base = (): CreditsResponse => ({
  balance: 1,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
});

describe("AT-577-6: Edit script gate for zero-balance free users", () => {
  it("AT-1: zero-balance free user has needsRecordingFirst=true → Edit script gate fires", () => {
    // Gate condition uses needsRecordingFirst; true here means Edit script opens upgrade sheet
    expect(needsRecordingFirst({ ...base(), balance: 0 })).toBe(true);
  });

  it("AT-2: null credits (failed fetch) → gate condition short-circuits (credits !== null is false)", () => {
    // Gate: PAYWALL_ENABLED && signedIn && credits !== null && needsRecordingFirst(credits)
    // credits === null → third condition false → no gate, editing proceeds normally
    const gateCondition = (credits: CreditsResponse | null) =>
      credits !== null && needsRecordingFirst(credits);
    expect(gateCondition(null)).toBe(false);
  });

  it("AT-3: unlimited user has needsRecordingFirst=false → Edit script not gated", () => {
    expect(needsRecordingFirst({ ...base(), balance: 0, unlimited: true })).toBe(false);
  });

  it("AT-4: user with recordings left has needsRecordingFirst=false → Edit script not gated", () => {
    expect(needsRecordingFirst({ ...base(), balance: 1 })).toBe(false);
  });

  it("AT-5: failed credits fetch (fetchFailed=true) does not lock credits-loading gate", () => {
    // createDisabledWhileCreditsLoading with fetchFailed=true returns false
    // so a failed fetch also does not trigger the Edit script gate
    expect(createDisabledWhileCreditsLoading(null, true, true, true)).toBe(false);
  });
});
