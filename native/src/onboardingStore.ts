// Controls whether the onboarding sheet is visible. Shared by Profile (button)
// and the sign-in trigger (first-sign-in auto-open).
import { useSyncExternalStore } from "react";
import { accountOnboardedKey } from "@/lib/onboarding";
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
 * Returns true the first time this userId signs in on this device.
 * Returns false immediately if the seen flag already exists OR if the write fails —
 * a failed write means the flag won't persist, so we treat it as already-seen to
 * prevent repeat nags on every subsequent sign-in.
 */
export async function checkFirstSignIn(userId: string, store = kv): Promise<boolean> {
  const key = accountOnboardedKey(userId);
  const seen = await store.get(key).catch(() => null);
  if (seen !== null) return false;
  const written = await store.set(key, JSON.stringify({ at: Date.now() })).catch(() => false);
  return written;
}
