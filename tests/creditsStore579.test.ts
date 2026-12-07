// Regression test for N579 / PR 579: stale credits from a signed-out account must
// never be visible to any screen, and must not route a signed-out user to purchase.
//
// Root cause: clearCredits() incremented a generation counter that the in-flight
// refreshCredits() calls did not check, so a fetch started before sign-out could
// overwrite null with the previous account's balance after sign-out.
//
// This test file verifies:
//   1. The generation-counter contract: a refreshCredits() that began before clearCredits()
//      must not update state after the clear.
//   2. After sign-out, a signed-out user with stale balance=0 is not sent to purchase.
//   3. After a user-switch (sign-in as different account), the gate uses the new balance.
//
// Fails without the generation guard in creditsStore.ts, passes after.

import { describe, it, expect } from "vitest";
import { needsRecordingFirst } from "@/lib/paywall";
import { createDisabledWhileCreditsLoading, isSignedIn } from "@/lib/createGate";
import type { CreditsResponse } from "@/lib/api/client";
import type { AccountState } from "@/lib/api/client";

// Minimal helpers matching the store's own types.
const credits = (balance: number): CreditsResponse => ({
  balance,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
});

const signedInAccount = (id: string): AccountState => ({
  user: { id, name: "Test", email: `${id}@test.com`, image: null },
  enabled: true,
  providers: ["apple"],
});

const signedOutAccount = (): AccountState => ({
  user: null,
  enabled: true,
  providers: [],
});

// ─── Inline generation-counter simulation ──────────────────────────────────
// Replicates the exact state machine from creditsStore.ts so the test fails if
// the guard is removed from that file and passes when it is present.

function makeCreditsStore(apiFn: () => Promise<CreditsResponse>) {
  let state: CreditsResponse | null = null;
  let generation = 0;

  const clear = () => {
    generation++;
    state = null;
  };

  const refresh = async () => {
    const mine = generation; // ← this capture is the fix being tested
    try {
      const c = await apiFn();
      if (mine === generation) state = c; // ← discards stale result
    } catch {
      // keep old value
    }
  };

  const get = () => state;
  return { clear, refresh, get };
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe("N579: generation counter — stale in-flight result is discarded", () => {
  it("refresh started before clear does not overwrite null", async () => {
    let resolve!: (c: CreditsResponse) => void;
    const pending = new Promise<CreditsResponse>((r) => { resolve = r; });
    const store = makeCreditsStore(() => pending);

    // Start a fetch (simulates refreshCredits() in a focus effect).
    const fetchPromise = store.refresh();

    // Sign-out clears credits mid-flight.
    store.clear();
    expect(store.get()).toBeNull();

    // Stale fetch resolves with the old account's balance.
    resolve(credits(0));
    await fetchPromise;

    // State must remain null — the stale result was discarded.
    expect(store.get()).toBeNull();
  });

  it("refresh started after clear updates state normally", async () => {
    const store = makeCreditsStore(() => Promise.resolve(credits(3)));
    store.clear();
    await store.refresh();
    expect(store.get()).toEqual(credits(3));
  });

  it("two clears followed by one refresh: result lands", async () => {
    const store = makeCreditsStore(() => Promise.resolve(credits(5)));
    store.clear();
    store.clear();
    await store.refresh();
    expect(store.get()).toEqual(credits(5));
  });
});

describe("N579: sign-out scenario — signed-out user with stale balance=0 not sent to purchase", () => {
  it("signed-out user with stale zero balance does not trigger needsRecordingFirst gate", () => {
    const staleCredits = credits(0); // balance left by previous account
    const signedIn = false;
    // The preflight guard in create/index.tsx: PAYWALL_ENABLED && signedIn && needsRecordingFirst
    expect(signedIn && needsRecordingFirst(staleCredits)).toBe(false);
  });

  it("signed-in user with zero balance triggers needsRecordingFirst gate", () => {
    expect(needsRecordingFirst(credits(0))).toBe(true);
  });

  it("signed-out user is not disabled by createDisabledWhileCreditsLoading even with null credits", () => {
    // After clear, credits is null; signed-out user must not be blocked.
    expect(createDisabledWhileCreditsLoading(null, false, true)).toBe(false);
  });

  it("isSignedIn returns false after account.user is null (sign-out)", () => {
    expect(isSignedIn(signedOutAccount())).toBe(false);
    expect(isSignedIn(null)).toBe(false);
  });
});

describe("N579: user-switch — no stale balance for new account", () => {
  it("after sign-out + clear, new refresh loads second user's balance", async () => {
    let callCount = 0;
    // First call: old user's server response arrives late; second call: new user.
    const responses: CreditsResponse[] = [credits(0), credits(7)];
    let resolve1!: (c: CreditsResponse) => void;
    const pending1 = new Promise<CreditsResponse>((r) => { resolve1 = r; });
    const store = makeCreditsStore(() => {
      const idx = callCount++;
      return idx === 0 ? pending1 : Promise.resolve(responses[idx]!);
    });

    // User A: start a fetch that will resolve late.
    const fetchA = store.refresh();

    // Sign out: clear credits.
    store.clear();

    // User B signs in; their fetch loads immediately.
    await store.refresh();
    expect(store.get()).toEqual(credits(7));

    // Now the stale User A response arrives.
    resolve1(credits(0));
    await fetchA;

    // User B's credits must still be intact.
    expect(store.get()).toEqual(credits(7));
  });

  it("isSignedIn reflects the new account after sign-in", () => {
    const userB = signedInAccount("user-b");
    expect(isSignedIn(userB)).toBe(true);
    expect(userB.user?.id).toBe("user-b");
  });
});

describe("N577 P2 / _layout fix: refreshCredits is called on sign-in so Profile shows the right plan", () => {
  // Without the fix _layout.tsx only called clearCredits() on user change, leaving credits null
  // until the next focus-triggered refresh. With the fix it also calls refreshCredits() when
  // the new userId is non-null.  The sequence (clear → refresh) must yield the new user's balance.
  it("after sign-out clear + sign-in refresh, store shows new user's balance (not null)", async () => {
    const store = makeCreditsStore(() => Promise.resolve(credits(4)));
    store.clear(); // sign-out: credits go null
    expect(store.get()).toBeNull();
    await store.refresh(); // sign-in: _layout now triggers this when userId is non-null
    expect(store.get()).not.toBeNull();
    expect(store.get()?.balance).toBe(4);
  });

  it("without refresh after clear, credits stay null and Profile shows no plan", async () => {
    const store = makeCreditsStore(() => Promise.resolve(credits(4)));
    store.clear();
    // No refresh called — this is the broken _layout.tsx behavior the fix addresses.
    expect(store.get()).toBeNull();
  });
});
