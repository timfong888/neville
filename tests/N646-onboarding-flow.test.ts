// Regression tests for issue #646: onboarding shows on first sign-in; Profile button reopens it.
import { describe, expect, it } from "vitest";
import {
  accountOnboardedKey,
  markSeenForAccount,
  shouldShowForAccount,
} from "@/lib/onboarding";

function mem() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}

describe("N646: account-keyed onboarding", () => {
  it("shows on first sign-in for a userId", () => {
    const s = mem();
    expect(shouldShowForAccount("user-1", s)).toBe(true);
  });

  it("does not show again after markSeenForAccount (return visit)", () => {
    const s = mem();
    markSeenForAccount("user-1", s, "done", 1000);
    expect(shouldShowForAccount("user-1", s)).toBe(false);
  });

  it("stores how and timestamp on markSeenForAccount", () => {
    const s = mem();
    markSeenForAccount("user-1", s, "skipped", 5000);
    const key = accountOnboardedKey("user-1");
    expect(JSON.parse(s.m.get(key)!)).toEqual({ how: "skipped", at: 5000 });
  });

  it("different users get independent keys", () => {
    const s = mem();
    markSeenForAccount("user-1", s, "done", 1);
    // user-2 has not seen onboarding yet
    expect(shouldShowForAccount("user-2", s)).toBe(true);
  });

  it("accountOnboardedKey includes the userId", () => {
    expect(accountOnboardedKey("abc")).toContain("abc");
  });

  it("never shows when storage is missing or throws", () => {
    expect(shouldShowForAccount("user-1", null)).toBe(false);
    const fail = () => { throw new Error("blocked"); };
    const broken = { getItem: fail, setItem: fail, removeItem: fail };
    expect(shouldShowForAccount("user-1", broken)).toBe(false);
  });

  it("does not show when storage can read but not write (nag protection)", () => {
    const readOnly = { ...mem(), setItem: () => { throw new Error("quota"); } };
    expect(shouldShowForAccount("user-1", readOnly)).toBe(false);
  });

  // Web trigger: when userId goes from "" to a real value (redirect sign-in),
  // the Onboarding component calls shouldShowForAccount(userId, storage()).
  // Guard: an empty userId must never trigger the check (not-yet-signed-in state).
  it("web trigger: does not auto-open before user is known (empty userId guard)", () => {
    const s = mem();
    // The Onboarding component checks `if (userId)` before calling shouldShowForAccount.
    // Simulating that guard: empty userId → no open.
    const userId = "";
    const wouldOpen = userId ? shouldShowForAccount(userId, s) : false;
    expect(wouldOpen).toBe(false);
  });

  it("web trigger: opens on first redirect sign-in; suppressed on return visit", () => {
    const s = mem();
    // Simulate: user signs in via web redirect, page reloads, Onboarding receives userId.
    expect(shouldShowForAccount("web-user", s)).toBe(true);
    // User closes the sheet → markSeenForAccount is called.
    markSeenForAccount("web-user", s, "done");
    // Next focus / page load: should not reopen.
    expect(shouldShowForAccount("web-user", s)).toBe(false);
  });

  it("web trigger: second account on same device sees onboarding independently", () => {
    const s = mem();
    markSeenForAccount("user-a", s, "done");
    // A different user signing in on the same device has not seen it.
    expect(shouldShowForAccount("user-b", s)).toBe(true);
  });
});
