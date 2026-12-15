// AT-577-6: Edit script is gated only for free users (paywall on, balance ≤0, never purchased).
//
// Issue: madeCount counts spends, not purchases. A free user who used their free recording
// returns {balance:0, madeCount:1} and the madeCount-based gate fails to fire.
// Fix: use hasPurchased (a purchase/pack row in the ledger with delta>0) as the paid signal.
//
// Free = paywallEnabled + balance ≤0 + not unlimited + hasPurchased=false.
// Paid users (hasPurchased=true) keep local editing even at zero balance.
//
// Gate helper: isEditScriptGated(credits) in lib/paywall.ts
// Screen condition: PAYWALL_ENABLED && signedIn && isEditScriptGated(credits) → setPaywallOpen
import { describe, it, expect } from "vitest";
import { isEditScriptGated } from "@/lib/paywall";
import type { CreditsResponse } from "@/lib/api/client";

const base = (): CreditsResponse => ({
  balance: 1,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
  madeCount: 0,
  hasPurchased: false,
});

describe("AT-577-6: isEditScriptGated — only free users (never purchased) are gated", () => {
  it("AT-1: free user who spent the free recording {balance:0, madeCount:1, hasPurchased:false} → gated", () => {
    // Realistic server data: free credit used, never purchased.
    // madeCount=1 (the free spend), hasPurchased=false (no purchase row).
    expect(isEditScriptGated({ ...base(), balance: 0, madeCount: 1, hasPurchased: false })).toBe(true);
  });

  it("AT-2: paid user at zero {balance:0, hasPurchased:true} → NOT gated", () => {
    // Spent all purchased recordings but has a purchase row → still a paid user.
    expect(isEditScriptGated({ ...base(), balance: 0, madeCount: 3, hasPurchased: true })).toBe(false);
  });

  it("AT-3: unlimited user → NOT gated", () => {
    expect(isEditScriptGated({ ...base(), balance: 0, unlimited: true })).toBe(false);
  });

  it("AT-4: null credits (failed fetch) → NOT gated (never block on a network error)", () => {
    expect(isEditScriptGated(null)).toBe(false);
  });

  it("AT-5: balance 2 → NOT gated (user still has recordings)", () => {
    expect(isEditScriptGated({ ...base(), balance: 2 })).toBe(false);
  });

  it("AT-6: paywallEnabled=false → NOT gated", () => {
    expect(isEditScriptGated({ ...base(), balance: 0, paywallEnabled: false })).toBe(false);
  });

  it("AT-7: hasPurchased field drives the gate decision (true → not gated, false → gated at zero balance)", () => {
    const zeroBalance = { ...base(), balance: 0 };
    expect(isEditScriptGated({ ...zeroBalance, hasPurchased: false })).toBe(true);
    expect(isEditScriptGated({ ...zeroBalance, hasPurchased: true })).toBe(false);
  });
});
