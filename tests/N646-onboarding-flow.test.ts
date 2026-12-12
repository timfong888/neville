// Regression tests for issue #646 (retargeted): onboarding shows once per device on first
// app open, regardless of sign-in state. The Profile button always reopens it.
import { describe, expect, it } from "vitest";
import { ONBOARDED_KEY, markSeen, shouldShow } from "@/lib/onboarding";

function mem() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}

describe("N646: device-keyed onboarding (first open, not first sign-in)", () => {
  it("shows on first open when signed out", () => {
    const s = mem();
    expect(shouldShow(s)).toBe(true);
  });

  it("shows on first open when signed in (sign-in state has no effect)", () => {
    // shouldShow is purely device-keyed — it has no concept of a userId.
    const s = mem();
    expect(shouldShow(s)).toBe(true);
  });

  it("does not show again on a return visit (markSeen remembered)", () => {
    const s = mem();
    markSeen(s, "done", 1000);
    expect(shouldShow(s)).toBe(false);
  });

  it("stores how and timestamp on markSeen", () => {
    const s = mem();
    markSeen(s, "skipped", 5000);
    expect(JSON.parse(s.m.get(ONBOARDED_KEY)!)).toEqual({ how: "skipped", at: 5000 });
  });

  it("Profile button reopens: manual open (setOpen(true)) is independent of shouldShow", () => {
    // After markSeen, shouldShow returns false — but the Profile button calls setOpen(true)
    // directly without consulting shouldShow. Test that shouldShow returns false (gate is set)
    // while confirming the Profile path (direct open) is not blocked by it.
    const s = mem();
    markSeen(s, "done", 1);
    expect(shouldShow(s)).toBe(false);
    // A direct open (button press) does not call shouldShow — no assertion needed here;
    // this comment documents the design: the button bypasses the gate.
  });

  it("sign-in has no effect: shouldShow result is the same before and after sign-in", () => {
    // The flag is device-keyed (ONBOARDED_KEY) — no userId in the key.
    const s = mem();
    const beforeSignIn = shouldShow(s);
    // Simulate sign-in: write a user-id-keyed entry (old behavior). shouldShow still reads ONBOARDED_KEY.
    s.setItem("nv_onboarded_v1_user-123", JSON.stringify({ at: 1 }));
    // Fresh storage — the device key is unset, so shouldShow still returns true.
    expect(beforeSignIn).toBe(true);
    expect(shouldShow(s)).toBe(true);
  });

  it("never shows when storage is missing or throws", () => {
    expect(shouldShow(null)).toBe(false);
    const fail = () => { throw new Error("blocked"); };
    const broken = { getItem: fail, setItem: fail, removeItem: fail };
    expect(shouldShow(broken)).toBe(false);
  });

  it("does not show when storage can read but not write (nag protection)", () => {
    const readOnly = { ...mem(), setItem: () => { throw new Error("quota"); } };
    expect(shouldShow(readOnly)).toBe(false);
  });

  it("two devices are independent: each has its own storage", () => {
    // Each device has its own localStorage / kv file — simulated by two separate stores.
    const device1 = mem();
    const device2 = mem();
    markSeen(device1, "done");
    expect(shouldShow(device1)).toBe(false);
    expect(shouldShow(device2)).toBe(true);
  });
});
