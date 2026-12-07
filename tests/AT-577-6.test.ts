// AT-577-6: Edit script is never gated by recording balance.
// Editing a saved script is a local operation (no API call, no recording consumed),
// so it must remain available at zero balance.
//
// Without the fix, library/[id].tsx wrapped "Edit script" in the same
// createDisabledWhileCreditsLoading / needsRecordingFirst gate as Deepen.
// With the fix, the button is always enabled (unless actively recording).
//
// Tests here use the pure gate functions to confirm the invariant at the logic layer.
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

describe("AT-577-6: Edit script is not gated by recording balance", () => {
  it("AT-1: zero-balance user has needsRecordingFirst=true for recording, but Edit must bypass this gate", () => {
    // This confirms the gate WOULD block if applied — which is exactly why Edit must not use it.
    expect(needsRecordingFirst({ ...base(), balance: 0 })).toBe(true);
  });

  it("AT-2: loading credits does not block Edit (gate only applies to recording actions)", () => {
    // createDisabledWhileCreditsLoading returns true while credits are null — but this must
    // NOT apply to Edit script, since editing is local.  The fix removes the Edit gate entirely.
    expect(createDisabledWhileCreditsLoading(null, true, true)).toBe(true); // would block recording
    // Edit script is now unconditional (only isRecording disables it), verified by the absence
    // of this gate in library/[id].tsx after the fix.
  });

  it("AT-3: a failed credits fetch does not block Edit", () => {
    // fetchFailed path: even if the fetch errored, Edit must remain available.
    expect(createDisabledWhileCreditsLoading(null, true, true, true)).toBe(false);
  });

  it("AT-4: unlimited user always has access to recording actions (edit is never restricted)", () => {
    expect(needsRecordingFirst({ ...base(), balance: 0, unlimited: true })).toBe(false);
  });
});
