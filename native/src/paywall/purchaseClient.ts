import type { PurchaseClient, PurchaseResult } from "./types";

// The web build. Metro picks purchaseClient.native.ts (the RevenueCat SDK) on iOS and this file on the web,
// so react-native-purchases never reaches the web bundle. Web checkout (RevenueCat Web Billing) is not built
// yet (#93), and the paywall must say so rather than pretend a tap was a cancel.
const WEB_NOT_READY = "Buying credits on the web is not available yet. Use the Neville iOS app to buy, and your credits will show here.";

export const purchaseClient: PurchaseClient = {
  async purchase(_productId: string): Promise<PurchaseResult> {
    throw new Error(WEB_NOT_READY);
  },
  async restore(): Promise<void> {
    throw new Error(WEB_NOT_READY);
  },
  async getPrices(): Promise<Record<string, string>> {
    return {};
  },
};
