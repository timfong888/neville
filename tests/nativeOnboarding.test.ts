// Native KV path tests for checkFirstSignIn (N646).
// Lives in tests/native*.test.ts so it runs in the native CI job with Expo modules available.
import { describe, expect, it } from "vitest";
import { accountOnboardedKey } from "@/lib/onboarding";
import { checkFirstSignIn } from "@/native/src/onboardingStore";
import type { KV } from "@/native/src/seams/kv.types";

function kvMem(): KV & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key) { return store.get(key) ?? null; },
    async set(key, value) { store.set(key, value); return true; },
    async remove(key) { store.delete(key); },
  };
}

describe("N646: checkFirstSignIn (native kv path)", () => {
  it("returns true on first sign-in and writes the key", async () => {
    const store = kvMem();
    expect(await checkFirstSignIn("user-1", store)).toBe(true);
    expect(store.store.has(accountOnboardedKey("user-1"))).toBe(true);
  });

  it("returns false on second call (key already exists)", async () => {
    const store = kvMem();
    await checkFirstSignIn("user-1", store);
    expect(await checkFirstSignIn("user-1", store)).toBe(false);
  });

  it("returns false when kv.set returns false (disk full / private mode)", async () => {
    // set resolves false without rejecting — the nag-protection case fixed by this PR
    const failWrite: KV = {
      async get() { return null; },
      async set() { return false; },
      async remove() {},
    };
    expect(await checkFirstSignIn("user-1", failWrite)).toBe(false);
  });

  it("returns false when kv.set rejects", async () => {
    const throwWrite: KV = {
      async get() { return null; },
      async set() { throw new Error("disk error"); },
      async remove() {},
    };
    expect(await checkFirstSignIn("user-1", throwWrite)).toBe(false);
  });

  it("returns true when kv.get throws but kv.set succeeds (treat as first sign-in)", async () => {
    // A transient read error should not suppress onboarding when the write can persist the flag.
    const throwRead: KV = {
      async get() { throw new Error("unreadable"); },
      async set() { return true; },
      async remove() {},
    };
    expect(await checkFirstSignIn("user-1", throwRead)).toBe(true);
  });

  it("independent keys per userId", async () => {
    const store = kvMem();
    await checkFirstSignIn("user-1", store);
    expect(await checkFirstSignIn("user-2", store)).toBe(true);
  });
});
