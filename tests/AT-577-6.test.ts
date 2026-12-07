// AT-577-6: Edit script is gated only for free users (paywall on, balance 0, never purchased).
//
// Issue 577: "No edit-script for free users."
// Free = paywallEnabled + balance 0 + not unlimited + madeCount === 0 (never bought a recording).
// A paid user who spent their last recording keeps madeCount > 0 → NOT gated (keeps local editing).
//
// Gate helper: isEditScriptGated(credits) in lib/paywall.ts
// Screen condition: PAYWALL_ENABLED && signedIn && isEditScriptGated(credits) → setPaywallOpen
// Both Edit script entry points use the same handleEditScript handler.
// When credits is null (failed fetch): isEditScriptGated returns false — no gate.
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
});

describe("AT-577-6: isEditScriptGated — only free users (never purchased) are gated", () => {
  it("AT-1: zero balance + madeCount 0 → gated (free user, never purchased)", () => {
    expect(isEditScriptGated({ ...base(), balance: 0, madeCount: 0 })).toBe(true);
  });

  it("AT-2: zero balance + madeCount 3 → NOT gated (paid user spent their last recording)", () => {
    expect(isEditScriptGated({ ...base(), balance: 0, madeCount: 3 })).toBe(false);
  });

  it("AT-3: balance 2 → NOT gated (user still has recordings)", () => {
    expect(isEditScriptGated({ ...base(), balance: 2 })).toBe(false);
  });

  it("AT-4: unlimited user → NOT gated", () => {
    expect(isEditScriptGated({ ...base(), balance: 0, unlimited: true })).toBe(false);
  });

  it("AT-5: null credits (failed fetch) → NOT gated (never block on a network error)", () => {
    expect(isEditScriptGated(null)).toBe(false);
  });

  it("AT-6: paywallEnabled=false → NOT gated", () => {
    expect(isEditScriptGated({ ...base(), balance: 0, paywallEnabled: false })).toBe(false);
  });
});
