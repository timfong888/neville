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
 * Sets the seen flag immediately so a second call returns false.
 */
export async function checkFirstSignIn(userId: string): Promise<boolean> {
  const key = accountOnboardedKey(userId);
  const seen = await kv.get(key).catch(() => null);
  if (seen !== null) return false;
  await kv.set(key, JSON.stringify({ at: Date.now() })).catch(() => {});
  return true;
}
