// Generation-guard regression tests for N579 — imports the PRODUCTION creditsStore.
//
// These tests live here (native*.test.ts) rather than in creditsStore579.test.ts because
// importing native/src/creditsStore pulls in native/ source files, which would leak into
// the web tsconfig scope and break `next build` on Vercel.
//
// Failure condition: removing `const mine = generation` / `if (mine === generation)` from
// native/src/creditsStore.ts:30-37 must cause the stale-result tests below to fail.

import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { createDisabledWhileCreditsLoading } from "@/lib/createGate";
import type { CreditsResponse } from "@/lib/api/client";

// ─── API mock ─────────────────────────────────────────────────────────────────

const { mockCredits } = vi.hoisted(() => ({ mockCredits: vi.fn() }));
vi.mock("@/native/src/api", () => ({ api: { credits: mockCredits } }));

// ─── Production module ────────────────────────────────────────────────────────

type CreditsStoreModule = typeof import("@/native/src/creditsStore");
let refreshCredits: CreditsStoreModule["refreshCredits"];
let fetchCredits: CreditsStoreModule["fetchCredits"];
let clearCredits: CreditsStoreModule["clearCredits"];
let _snapshotForTest: CreditsStoreModule["_snapshotForTest"];

beforeAll(async () => {
  ({ refreshCredits, fetchCredits, clearCredits, _snapshotForTest } =
    await import("@/native/src/creditsStore"));
});

beforeEach(() => {
  mockCredits.mockReset();
  clearCredits(); // reset module state to null between tests
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

const response = (balance: number): CreditsResponse => ({
  balance,
  unlimited: false,
  paywallEnabled: true,
  signInRequired: false,
  packs: [],
});

// ─── Generation guard ─────────────────────────────────────────────────────────

describe("N579: generation guard — stale in-flight result is discarded (production module)", () => {
  it("refresh started before clearCredits does not overwrite null", async () => {
    let resolveStale!: (c: CreditsResponse) => void;
    mockCredits.mockReturnValueOnce(new Promise<CreditsResponse>((r) => { resolveStale = r; }));

    // User A: start a fetch that is still in flight.
    const staleRefresh = refreshCredits(); // captures generation = G

    // Sign-out: clear credits (generation becomes G+1, state → null).
    clearCredits();
    expect(_snapshotForTest()).toBeNull();

    // User A's fetch resolves with balance=0.
    resolveStale(response(0));
    await staleRefresh;

    // Guard must have blocked setState: state stays null, NOT {balance: 0}.
    expect(_snapshotForTest()).toBeNull();
  });

  it("refresh started after clearCredits updates state normally", async () => {
    mockCredits.mockResolvedValueOnce(response(3));
    await refreshCredits();
    expect(_snapshotForTest()).toEqual(response(3));
  });

  it("two clears followed by one refresh: result lands", async () => {
    clearCredits(); // second clear (beforeEach already called one)
    mockCredits.mockResolvedValueOnce(response(5));
    await refreshCredits();
    expect(_snapshotForTest()).toEqual(response(5));
  });

  it("user-switch: stale User-A response after sign-in as User-B does not overwrite B's balance", async () => {
    let resolveA!: (c: CreditsResponse) => void;
    let callCount = 0;
    mockCredits.mockImplementation(() => {
      const idx = callCount++;
      if (idx === 0) return new Promise<CreditsResponse>((r) => { resolveA = r; });
      return Promise.resolve(response(7));
    });

    const fetchA = refreshCredits(); // User A starts a fetch
    clearCredits(); // sign out
    await refreshCredits(); // sign in as User B; resolves immediately
    expect(_snapshotForTest()).toEqual(response(7));

    resolveA(response(0)); // User A's stale response arrives
    await fetchA;

    expect(_snapshotForTest()).toEqual(response(7)); // User B's credits intact
  });
});

// ─── P1: fetchCredits propagates errors (the .catch fires) ───────────────────

describe("N579 P1: fetchCredits rejects when api fails → caller .catch fires → Create not disabled", () => {
  it("fetchCredits rejects when api.credits throws", async () => {
    mockCredits.mockRejectedValueOnce(new Error("503 Service Unavailable"));
    await expect(fetchCredits()).rejects.toThrow("503");
  });

  it("fetchFailed=true → createDisabledWhileCreditsLoading returns false — Create is NOT disabled", () => {
    // After fetchCredits rejects the caller sets creditsError=true which is passed as fetchFailed.
    expect(createDisabledWhileCreditsLoading(null, true, true, true)).toBe(false);
  });
});

// ─── _layout fix: refreshCredits on sign-in keeps Profile current ────────────

describe("N577 P2 / _layout fix: refreshCredits is called on sign-in so Profile shows the right plan", () => {
  it("after sign-out clear + sign-in refresh, store shows new user's balance (not null)", async () => {
    mockCredits.mockResolvedValueOnce(response(4));
    clearCredits(); // sign-out: credits go null
    expect(_snapshotForTest()).toBeNull();
    await refreshCredits(); // sign-in: _layout now triggers this when userId is non-null
    expect(_snapshotForTest()).not.toBeNull();
    expect(_snapshotForTest()?.balance).toBe(4);
  });

  it("without refresh after clear, credits stay null and Profile shows no plan", () => {
    clearCredits();
    expect(_snapshotForTest()).toBeNull();
  });
});
