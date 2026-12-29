// Credits balance, shared across screens. Pattern follows accountStore.ts.
import { useSyncExternalStore } from "react";
import type { CreditsResponse } from "@/lib/api/client";
import { api } from "./api";

type CreditsState = { credits: CreditsResponse | null };

let state: CreditsState = { credits: null };
const subs = new Set<() => void>();
// Incremented by clearCredits(); any in-flight fetch that captured an older
// generation discards its result so stale balances can never overwrite a clear.
let generation = 0;

function setState(next: CreditsState): void {
  state = next;
  subs.forEach((f) => f());
}

const subscribe = (f: () => void): (() => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

const snapshot = (): CreditsResponse | null => state.credits;

export const useCredits = (): CreditsResponse | null =>
  useSyncExternalStore(subscribe, snapshot, snapshot);

/** For tests: synchronously read the current credits value without subscribing. */
export const _snapshotForTest = snapshot;

/** Fetches latest credits from the server; silently keeps old value on error. */
export async function refreshCredits(): Promise<void> {
  const mine = generation;
  try {
    const credits = await api.credits();
    if (mine === generation) setState({ credits });
  } catch {
    // Keep old value on error.
  }
}

/** Same as refreshCredits but propagates the error — use when the caller handles it. */
export async function fetchCredits(): Promise<void> {
  const mine = generation;
  const credits = await api.credits();
  if (mine === generation) setState({ credits });
}

/** The server refused for want of credits, so a higher cached balance is out of date. */
export function markCreditsSpent(): void {
  if (state.credits) setState({ credits: { ...state.credits, balance: 0 } });
}

/** Resets the credits cache to null — call on sign-out so the previous user's balance does not persist. */
export function clearCredits(): void {
  generation++;
  setState({ credits: null });
}

/** How the balance is polled after a purchase: the webhook usually lands within a few seconds. */
export const SETTLE_POLL = { attempts: 10, intervalMs: 1500 };

/**
 * After a store purchase, credits are added by the RevenueCat webhook, which arrives after the store
 * confirms the sale. One refresh straight away usually reads the old balance, and the next record tap
 * would answer 402 and reopen the paywall. So poll until the balance rises above `previousBalance`,
 * or give up after ~15 s (the balance still refreshes on the next screen focus).
 */
export async function settleCreditsAfterPurchase(
  previousBalance: number,
  opts: { attempts?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<boolean> {
  const mine = generation;
  const attempts = opts.attempts ?? SETTLE_POLL.attempts;
  const intervalMs = opts.intervalMs ?? SETTLE_POLL.intervalMs;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = 0; i < attempts; i++) {
    try {
      const credits = await api.credits();
      if (mine !== generation) return false;
      setState({ credits });
      if (credits.balance > previousBalance) return true;
    } catch {
      // Keep old value; try again.
    }
    if (i < attempts - 1) await sleep(intervalMs);
  }
  return false;
}
