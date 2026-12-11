// Controls whether the onboarding sheet is visible. Shared by Profile (button)
// and the first-open trigger.
import { useSyncExternalStore } from "react";
import { ONBOARDED_KEY } from "@/lib/onboarding";
import { kv } from "./seams/kv";

let open = false;
const subs = new Set<() => void>();

function setState(next: boolean): void {
  open = next;
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const snapshot = () => open;

export const useOnboardingOpen = (): boolean => useSyncExternalStore(subscribe, snapshot, snapshot);
export const openOnboarding = (): void => setState(true);
export const closeOnboarding = (): void => setState(false);

/**
 * Returns true the first time the app opens on this device (regardless of sign-in state).
 * Returns false if the flag already exists OR if the write fails — a failed write means the
 * flag won't persist, so we treat it as already-seen to prevent nags on every subsequent open.
 */
export async function checkFirstOpen(store = kv): Promise<boolean> {
  const seen = await store.get(ONBOARDED_KEY).catch(() => null);
  if (seen !== null) return false;
  const written = await store.set(ONBOARDED_KEY, JSON.stringify({ at: Date.now() })).catch(() => false);
  return written;
}
