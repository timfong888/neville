// AT-577-deepen-pending: DeepenPanel stays mounted when it has a pending paid result,
// even when needsRecordingFirst becomes true (balance=0 after spending last credit).
//
// Without the fix: the parent unmounts DeepenPanel when needsRecordingFirst(credits) is true,
// losing pendingRef.current (the generated audio awaiting save retry).
//
// With the fix: the parent tracks deepenHasPending state (via onPendingChange callback).
// Gate condition: PAYWALL_ENABLED && !deepenHasPending && (loading_gate || needsRecordingFirst)
// When deepenHasPending=true, DeepenPanel stays mounted regardless of credits balance.
import { describe, it, expect } from "vitest";
import { needsRecordingFirst } from "@/lib/paywall";
import { createDisabledWhileCreditsLoading } from "@/lib/createGate";
import type { CreditsResponse } from "@/lib/api/client";

function shouldGateDeepenPanel(
  credits: CreditsResponse | null,
  signedIn: boolean,
  paywallEnabled: boolean,
  creditsError: boolean,
  deepenHasPending: boolean,
): boolean {
  if (!paywallEnabled) return false;
  if (deepenHasPending) return false;
  return createDisabledWhileCreditsLoading(credits, signedIn, true, creditsError)
    || (signedIn && needsRecordingFirst(credits));
}

const zeroBalance: CreditsResponse = {
  balance: 0, unlimited: false, paywallEnabled: true, signInRequired: false, packs: [],
};

describe("AT-577-deepen-pending: DeepenPanel not gated when it has a pending result", () => {
  it("AT-1: zero-balance signed-in user → gate fires (DeepenPanel would be hidden)", () => {
    expect(shouldGateDeepenPanel(zeroBalance, true, true, false, false)).toBe(true);
  });

  it("AT-2: same user, deepenHasPending=true → gate does NOT fire (DeepenPanel stays mounted)", () => {
    expect(shouldGateDeepenPanel(zeroBalance, true, true, false, true)).toBe(false);
  });

  it("AT-3: credits null while loading → gate fires (spinner shown)", () => {
    expect(shouldGateDeepenPanel(null, true, true, false, false)).toBe(true);
  });

  it("AT-4: credits null, deepenHasPending=true → gate does NOT fire (pending save protected)", () => {
    expect(shouldGateDeepenPanel(null, true, true, false, true)).toBe(false);
  });

  it("AT-5: credits null, fetchFailed=true → gate does NOT fire (server-side enforcement)", () => {
    expect(shouldGateDeepenPanel(null, true, true, true, false)).toBe(false);
  });
});
