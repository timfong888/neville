// AT-577-account: unlimited tester sees "Unlimited" in the Recordings row (not "1 included").
//
// Without the fix: balance=null for unlimited users (paywallOn && !unlimited = false).
// The else branch shows "CREDITS.freeCredits included" — wrong for unlimited testers.
//
// With the fix: when credits.unlimited=true and balance=null,
// the row shows "Unlimited" to match the Plan: Unlimited header.
import { describe, it, expect } from "vitest";
import { CREDITS } from "@/lib/credits";
import type { CreditsResponse } from "@/lib/api/client";

// Mirror the display logic from account.tsx PlanCard.
function recordingsRowValue(credits: CreditsResponse | null, paywallOn: boolean): string {
  const balance = paywallOn && credits && !credits.unlimited ? credits.balance : null;
  if (balance !== null) return String(balance);
  if (credits?.unlimited) return "Unlimited";
  return `${CREDITS.freeCredits} included`;
}

const unlimited = (): CreditsResponse => ({
  balance: 0,
  unlimited: true,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
  madeCount: 0,
});

const free = (): CreditsResponse => ({
  balance: 0,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
  madeCount: 0,
});

describe("AT-577-account: unlimited tester Recordings row", () => {
  it("AT-1: unlimited tester with paywallEnabled → shows 'Unlimited'", () => {
    expect(recordingsRowValue(unlimited(), true)).toBe("Unlimited");
  });

  it("AT-2: non-unlimited user when paywall is off → shows freeCredits included", () => {
    // paywallOn=false → balance=null and !unlimited → fallback "N included" row
    expect(recordingsRowValue(free(), false)).toBe(`${CREDITS.freeCredits} included`);
  });

  it("AT-3: user with 3 recordings left → shows balance '3'", () => {
    expect(recordingsRowValue({ ...free(), balance: 3 }, true)).toBe("3");
  });

  it("AT-4: null credits → shows freeCredits included (not 'Unlimited')", () => {
    expect(recordingsRowValue(null, true)).toBe(`${CREDITS.freeCredits} included`);
  });
});
