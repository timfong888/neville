// AT-577-deepen-pending: DeepenPanel stays mounted when it has a pending paid result or is
// actively running the API request, even when needsRecordingFirst becomes true (balance=0).
//
// Without the fix: the parent unmounts DeepenPanel when needsRecordingFirst(credits) is true,
// losing pendingRef.current (the generated audio awaiting save retry).
//
// With the fix:
// - DeepenPanel calls onPendingChange(true) immediately when submit() starts (before the first
//   await), so the parent knows the panel is active before any credits refresh can fire.
// - Gate condition uses shouldGateDeepenPanel from lib/createGate, which bypasses the gate
//   when deepenIsActive=true (covers both loading and pending-save states).
import { describe, it, expect } from "vitest";
import { shouldGateDeepenPanel } from "@/lib/createGate";
import type { CreditsResponse } from "@/lib/api/client";

const zeroBalance: CreditsResponse = {
  balance: 0, unlimited: false, paywallEnabled: true, signInRequired: false, packs: [],
};

describe("AT-577-deepen-pending: DeepenPanel not gated when active (busy or pending)", () => {
  it("AT-1: zero-balance signed-in user → gate fires (DeepenPanel would be hidden)", () => {
    expect(shouldGateDeepenPanel(zeroBalance, true, true, false, false)).toBe(true);
  });

  it("AT-2: same user, deepenIsActive=true → gate does NOT fire (panel stays mounted)", () => {
    expect(shouldGateDeepenPanel(zeroBalance, true, true, false, true)).toBe(false);
  });

  it("AT-3: credits null while loading → gate fires (spinner shown)", () => {
    expect(shouldGateDeepenPanel(null, true, true, false, false)).toBe(true);
  });

  it("AT-4: credits null, deepenIsActive=true → gate does NOT fire (pending save protected)", () => {
    expect(shouldGateDeepenPanel(null, true, true, false, true)).toBe(false);
  });

  it("AT-5: credits null, fetchFailed=true → gate does NOT fire (server-side enforcement)", () => {
    expect(shouldGateDeepenPanel(null, true, true, true, false)).toBe(false);
  });

  it("AT-6: paywall disabled → gate never fires", () => {
    expect(shouldGateDeepenPanel(zeroBalance, true, false, false, false)).toBe(false);
  });
});
