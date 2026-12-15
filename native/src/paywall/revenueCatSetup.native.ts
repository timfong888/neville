import Purchases from "react-native-purchases";
import { RC_IOS_KEY } from "../config";

/** True when this build carries a RevenueCat key; without one every store call would throw. */
export const revenueCatConfigured = (): boolean => RC_IOS_KEY !== "";

/** Called once at launch. A build without EXPO_PUBLIC_RC_IOS_KEY has no SDK instance, and the paywall says so. */
export function configureRevenueCat(): void {
  if (!revenueCatConfigured()) return;
  Purchases.configure({ apiKey: RC_IOS_KEY });
}

/**
 * Identifies the RevenueCat customer as our account id (README "Id mapping": the app must not buy while anonymous).
 * Idempotent: a second call for the same id does nothing, so the purchase client can repeat it before every buy.
 */
export async function loginRevenueCat(userId: string): Promise<void> {
  if (!revenueCatConfigured()) return;
  if ((await Purchases.getAppUserID()) === userId) return;
  await Purchases.logIn(userId);
}

/** After sign-out: back to an anonymous customer, so the next account on this device cannot buy as the last one. */
export async function logoutRevenueCat(): Promise<void> {
  if (!revenueCatConfigured()) return;
  if (await Purchases.isAnonymous()) return;
  await Purchases.logOut();
}

/** The id RevenueCat would attach to a purchase right now. */
export async function currentRevenueCatUser(): Promise<string> {
  return Purchases.getAppUserID();
}
